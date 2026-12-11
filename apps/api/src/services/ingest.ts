// Background ingestion of one document version:
//   parse (Docling) -> chunk -> embed -> store + make current (one transaction) -> summarize.
// The previous version keeps answering questions until the new one is completely ready.
import type pg from "pg";
import { withUser } from "../db/pool.js";
import { logger } from "../lib/logger.js";
import { convertToDoclingDocument, DoclingError } from "./docling.js";
import { chunkDocument, embeddingText, type Chunk } from "./chunk.js";
import { embed, ProviderError } from "./voyage.js";
import { deleteFile, readFile } from "./storage.js";
import { summarizeDocument } from "./summary.js";
import { scanForInjection } from "./warnings.js";
import type { FileKind } from "./filetypes.js";

type VersionRow = {
  id: string;
  document_id: string;
  version_no: number;
  status: string;
  storage_key: string;
  mime_type: string;
  title: string;
};

const KIND_BY_MIME: Record<string, FileKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/html": "html",
  "text/markdown": "md",
  "text/csv": "csv",
};

const setStage = (userId: string, versionId: string, stage: string) =>
  withUser(userId, (db) =>
    db.query("UPDATE document_versions SET status = 'processing', stage = $2, error = NULL WHERE id = $1", [versionId, stage]),
  );

/** Messages safe to show the user (no document content, no provider internals). */
function userFacingError(err: unknown): string {
  if (err instanceof DoclingError) return err.message;
  if (err instanceof ProviderError) return "The embedding service failed. Please try again later.";
  return "Processing failed. Please try again.";
}

export async function ingestVersion(userId: string, versionId: string, isFinalAttempt: boolean, signal?: AbortSignal) {
  const version = await withUser(userId, async (db) => {
    const { rows } = await db.query<VersionRow>(
      `SELECT v.id, v.document_id, v.version_no, v.status, v.storage_key, v.mime_type, d.title
         FROM document_versions v JOIN documents d ON d.id = v.document_id
        WHERE v.id = $1`,
      [versionId],
    );
    return rows[0];
  });
  if (!version) return logger.info({ versionId }, "version gone before ingestion; skipping");
  if (version.status === "ready") return;

  try {
    await setStage(userId, versionId, "parsing");
    const file = await readFile(version.storage_key);
    const kind = KIND_BY_MIME[version.mime_type];
    if (!kind) throw new DoclingError("Unsupported file type");
    const doc = await convertToDoclingDocument(file, kind, signal);
    const pageCount = Object.keys(doc.pages ?? {}).length || null;

    await setStage(userId, versionId, "chunking");
    const chunks = chunkDocument(doc);
    if (chunks.length === 0) throw new DoclingError("No readable text was found in this document (is it a scanned image without text?)");

    await setStage(userId, versionId, "embedding");
    const vectors = await embed(chunks.map((c) => embeddingText(version.title, c)), "document");
    const warnings = scanForInjection(chunks);

    const superseded = await withUser(userId, (db) =>
      storeAndActivate(db, userId, version, chunks, vectors, pageCount, warnings),
    );
    if (superseded === null) return logger.info({ versionId }, "version deleted during ingestion; discarded");
    // Old versions can never be retrieved again; drop their files too.
    for (const key of superseded) await deleteFile(key).catch((err) => logger.warn({ err }, "could not delete old file"));

    await setSummary(userId, version, chunks);
    logger.info({ versionId, chunks: chunks.length, pages: pageCount }, "version ready");
  } catch (err) {
    logger.error({ versionId, err: err instanceof Error ? err.message : err }, "ingestion failed");
    await withUser(userId, (db) =>
      db.query(
        `UPDATE document_versions SET status = $2, stage = NULL, error = $3 WHERE id = $1 AND status <> 'ready'`,
        [versionId, isFinalAttempt ? "failed" : "pending", isFinalAttempt ? userFacingError(err) : "Retrying…"],
      ),
    ).catch(() => {});
    throw err; // let pg-boss retry
  }
}

/**
 * One transaction: insert chunks, mark the version ready, point the document at it (only if it is
 * newer than the current one), and remove chunks of superseded versions. Returns storage keys of
 * superseded versions, or null if this version was deleted meanwhile.
 */
async function storeAndActivate(
  db: pg.PoolClient,
  userId: string,
  version: VersionRow,
  chunks: Chunk[],
  vectors: number[][],
  pageCount: number | null,
  warnings: unknown[],
): Promise<string[] | null> {
  // Lock the document row so a concurrent upload/delete serializes with us.
  const doc = await db.query("SELECT id FROM documents WHERE id = $1 FOR UPDATE", [version.document_id]);
  const still = await db.query("SELECT 1 FROM document_versions WHERE id = $1", [version.id]);
  if (doc.rowCount === 0 || still.rowCount === 0) return null;

  await db.query("DELETE FROM chunks WHERE version_id = $1", [version.id]); // idempotent on retry
  await db.query(
    `INSERT INTO chunks (version_id, document_id, user_id, ordinal, kind, page_start, page_end, heading_path, content, token_count, embedding)
     SELECT $1, $2, $3, t.ord, t.kind::chunk_kind, t.ps, t.pe, t.hp, t.content, t.tok, t.emb::vector
       FROM unnest($4::int[], $5::text[], $6::int[], $7::int[], $8::text[], $9::text[], $10::int[], $11::text[])
         AS t(ord, kind, ps, pe, hp, content, tok, emb)`,
    [
      version.id,
      version.document_id,
      userId,
      chunks.map((_, i) => i),
      chunks.map((c) => c.kind),
      chunks.map((c) => c.pageStart),
      chunks.map((c) => c.pageEnd),
      chunks.map((c) => c.headingPath),
      chunks.map((c) => c.content),
      chunks.map((c) => c.tokenCount),
      vectors.map((v) => `[${v.join(",")}]`),
    ],
  );
  await db.query(
    `UPDATE document_versions
        SET status = 'ready', stage = NULL, error = NULL, page_count = $2, warnings = $3, ready_at = now()
      WHERE id = $1`,
    [version.id, pageCount, JSON.stringify(warnings)],
  );
  // Only move forward: an older version finishing late must not replace a newer current one.
  await db.query(
    `UPDATE documents d SET current_version_id = $2, updated_at = now()
      WHERE d.id = $1
        AND (d.current_version_id IS NULL
             OR (SELECT version_no FROM document_versions WHERE id = d.current_version_id) < $3)`,
    [version.document_id, version.id, version.version_no],
  );
  // Everything older than the current version is superseded: its chunks go now.
  const { rows } = await db.query<{ id: string; storage_key: string }>(
    `SELECT v.id, v.storage_key FROM document_versions v
       JOIN documents d ON d.id = v.document_id
      WHERE v.document_id = $1 AND v.version_no < (SELECT version_no FROM document_versions WHERE id = d.current_version_id)
        AND v.status = 'ready'`,
    [version.document_id],
  );
  if (rows.length) {
    await db.query("DELETE FROM chunks WHERE version_id = ANY($1::uuid[])", [rows.map((r) => r.id)]);
    await db.query("UPDATE document_versions SET status = 'ready', stage = 'superseded' WHERE id = ANY($1::uuid[])", [rows.map((r) => r.id)]);
  }
  return rows.map((r) => r.storage_key);
}

async function setSummary(userId: string, version: VersionRow, chunks: Chunk[]) {
  const outline = [...new Set(chunks.map((c) => c.headingPath).filter((h): h is string => !!h))];
  const text = chunks.map((c) => c.content).join("\n\n");
  const { summary, questions } = await summarizeDocument(version.title, outline, text);
  if (summary || questions.length) {
    // Stored on the version, so they go when the version or document is deleted.
    await withUser(userId, (db) =>
      db.query("UPDATE document_versions SET summary = $2, suggestions = $3 WHERE id = $1", [version.id, summary, JSON.stringify(questions)]),
    );
  }
}

