import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { withUser } from "../db/pool.js";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { cancelIngest, enqueueIngest } from "../lib/queue.js";
import { requireAuth, uid } from "../middleware/requireAuth.js";
import { detectKind, MIME } from "../services/filetypes.js";
import { deleteFile, saveFile, storageKey } from "../services/storage.js";
import { matchKey, titleFromFilename } from "../services/title.js";

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
});

const uuid = z.uuid();
// Browsers send multipart filenames as latin1-decoded UTF-8.
const decodeFilename = (name: string) => Buffer.from(name, "latin1").toString("utf8");

// ---------- list ----------
documentsRouter.get("/", async (req, res) => {
  const docs = await withUser(uid(req), async (db) => {
    const { rows } = await db.query(
      `SELECT d.id, d.title, d.updated_at AS "updatedAt",
              CASE WHEN v.id IS NULL THEN NULL ELSE json_build_object(
                'id', v.id, 'versionNo', v.version_no, 'filename', v.filename, 'pageCount', v.page_count,
                'summary', v.summary, 'suggestions', v.suggestions, 'warnings', v.warnings, 'readyAt', v.ready_at) END AS current,
              (SELECT json_build_object('id', p.id, 'versionNo', p.version_no, 'filename', p.filename,
                                        'status', p.status, 'stage', p.stage, 'error', p.error)
                 FROM document_versions p
                WHERE p.document_id = d.id AND p.status IN ('pending', 'processing', 'failed')
                  AND p.version_no > coalesce(v.version_no, 0)
                ORDER BY p.version_no DESC LIMIT 1) AS pending
         FROM documents d
         LEFT JOIN document_versions v ON v.id = d.current_version_id
        ORDER BY d.updated_at DESC`,
    );
    return rows;
  });
  res.json(docs);
});

// ---------- upload (new document, or new version of an existing one) ----------
// Body: multipart `file`; optional `documentId` (upload as a new version of that document);
// optional `asNew=true` (skip the "same title already exists" check).
documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "No file uploaded");
  const documentId = req.body?.documentId ? uuid.parse(req.body.documentId) : null;
  const result = await addUpload(uid(req), decodeFilename(file.originalname), file.buffer, {
    documentId,
    asNew: req.body?.asNew === "true",
  });
  if ("existing" in result) return res.status(409).json(result);
  res.status(202).json(result);
});

// ---------- sample documents: try the app without your own files ----------
// The synthetic handbook and sales report from fixtures/, added as ordinary documents the user can delete.
const SAMPLES_DIR = process.env.SAMPLES_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../fixtures");
const SAMPLES = ["handbook-v1.pdf", "sales-report.pdf"];

documentsRouter.post("/samples", async (req, res) => {
  const added: string[] = [];
  const skipped: string[] = [];
  for (const name of SAMPLES) {
    const buffer = await fs.readFile(path.join(SAMPLES_DIR, name)).catch(() => null);
    if (!buffer) throw new HttpError(503, "Sample documents aren't available on this server.");
    const result = await addUpload(uid(req), name, buffer, { documentId: null, asNew: false });
    ("existing" in result ? skipped : added).push(titleFromFilename(name));
  }
  res.status(202).json({ added, skipped });
});

type Added = { documentId: string; versionId: string; versionNo: number };
type SameTitle = { error: string; code: "possible_new_version"; existing: { id: string; title: string } | undefined };

/** Store the file, create the document (or version) and queue ingestion. */
async function addUpload(
  userId: string,
  filename: string,
  buffer: Buffer,
  opts: { documentId: string | null; asNew: boolean },
): Promise<Added | SameTitle> {
  const detected = detectKind(filename, buffer);
  if ("error" in detected) throw new HttpError(415, detected.error, "unsupported_file");

  const { documentId, asNew } = opts;
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const title = titleFromFilename(filename);
  const key_ = matchKey(title);
  const versionId = crypto.randomUUID();
  const key = storageKey(userId, versionId);

  // Write the file first; if the DB transaction fails we remove it again.
  await saveFile(key, buffer);
  try {
    return await withUser(userId, async (db) => {
      let docId = documentId;
      if (docId) {
        const { rowCount } = await db.query("SELECT 1 FROM documents WHERE id = $1 FOR UPDATE", [docId]);
        if (rowCount === 0) throw new HttpError(404, "Document not found");
      } else if (!asNew) {
        const { rows } = await db.query<{ id: string; title: string }>(
          "SELECT id, title FROM documents WHERE user_id = $1 AND match_key = $2 ORDER BY updated_at DESC LIMIT 1",
          [userId, key_],
        );
        if (rows[0]) {
          throw new HttpError(409, `This looks like a new version of "${rows[0].title}".`, "possible_new_version");
        }
      }

      if (docId) {
        // Same bytes as the latest version: nothing to do.
        const { rows } = await db.query<{ sha256: string; version_no: number }>(
          `SELECT sha256, version_no FROM document_versions WHERE document_id = $1 AND status <> 'failed'
            ORDER BY version_no DESC LIMIT 1`,
          [docId],
        );
        if (rows[0]?.sha256 === sha256) {
          throw new HttpError(409, `This file is identical to version ${rows[0].version_no}.`, "duplicate_version");
        }
      } else {
        const { rows } = await db.query<{ id: string }>(
          "INSERT INTO documents (user_id, title, match_key) VALUES ($1, $2, $3) RETURNING id",
          [userId, title, key_],
        );
        docId = rows[0]!.id;
      }

      const { rows } = await db.query<{ version_no: number }>(
        `INSERT INTO document_versions (id, document_id, user_id, version_no, filename, mime_type, size_bytes, sha256, storage_key, stage)
         VALUES ($1, $2, $3, (SELECT coalesce(max(version_no), 0) + 1 FROM document_versions WHERE document_id = $2),
                 $4, $5, $6, $7, $8, 'queued')
         RETURNING version_no`,
        [versionId, docId, userId, filename, MIME[detected.kind], buffer.length, sha256, key],
      );
      const jobId = await enqueueIngest(db, { versionId, userId });
      await db.query("UPDATE document_versions SET job_id = $2 WHERE id = $1", [versionId, jobId]);
      return { documentId: docId, versionId, versionNo: rows[0]!.version_no };
    });
  } catch (err) {
    await deleteFile(key).catch(() => {});
    if (err instanceof HttpError && err.code === "possible_new_version") {
      // Tell the client which document matched so it can offer "upload as new version".
      const match = await withUser(userId, (db) =>
        db.query<{ id: string; title: string }>(
          "SELECT id, title FROM documents WHERE user_id = $1 AND match_key = $2 ORDER BY updated_at DESC LIMIT 1",
          [userId, key_],
        ),
      );
      return { error: err.message, code: "possible_new_version", existing: match.rows[0] };
    }
    throw err;
  }
}

// ---------- detail ----------
documentsRouter.get("/:id", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const doc = await withUser(uid(req), async (db) => {
    const { rows } = await db.query(
      `SELECT d.id, d.title, d.current_version_id AS "currentVersionId",
              coalesce((SELECT json_agg(json_build_object(
                  'id', v.id, 'versionNo', v.version_no, 'filename', v.filename, 'status', v.status,
                  'stage', v.stage, 'error', v.error, 'pageCount', v.page_count, 'sizeBytes', v.size_bytes,
                  'summary', v.summary, 'warnings', v.warnings,
                  'createdAt', v.created_at, 'readyAt', v.ready_at) ORDER BY v.version_no DESC)
                FROM document_versions v WHERE v.document_id = d.id), '[]') AS versions
         FROM documents d WHERE d.id = $1`,
      [id],
    );
    return rows[0];
  });
  if (!doc) throw new HttpError(404, "Document not found");
  res.json(doc);
});

// ---------- delete: everything, now ----------
documentsRouter.delete("/:id", async (req, res) => {
  const userId = uid(req);
  const id = uuid.parse(req.params.id);
  const removed = await withUser(userId, async (db) => {
    const { rows } = await db.query<{ storage_key: string; job_id: string | null }>(
      "SELECT storage_key, job_id FROM document_versions WHERE document_id = $1",
      [id],
    );
    // Cascades to versions, chunks (text, embeddings, full-text index); citations lose their chunk.
    const del = await db.query("DELETE FROM documents WHERE id = $1", [id]);
    return del.rowCount ? rows : null;
  });
  if (!removed) throw new HttpError(404, "Document not found");

  await cancelIngest(removed.map((r) => r.job_id).filter((j): j is string => !!j));
  const failures: string[] = [];
  for (const r of removed) await deleteFile(r.storage_key).catch(() => failures.push(r.storage_key));
  if (failures.length) logger.error({ count: failures.length }, "stored files could not be deleted");
  res.status(204).end();
});
