// Hybrid retrieval over the user's *current* document versions only.
//   1. vector search (pgvector cosine) and keyword search (Postgres full-text), 40 candidates each
//   2. fused with Reciprocal Rank Fusion (k = 60), top 25
//   3. reranked by a cross-encoder (Voyage); chunks below RERANK_MIN_SCORE are dropped
// An empty result means "no evidence": callers must abstain rather than answer.
import { withUser } from "../db/pool.js";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";
import { embed, rerank, rerankAvailable } from "./voyage.js";

export type RetrievedChunk = {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNo: number;
  kind: "text" | "table";
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string | null;
  content: string;
  fusedScore: number;
  rerankScore: number | null;
};

export type RetrieveOptions = { candidates?: number; topK?: number; minScore?: number };

export async function retrieve(userId: string, query: string, opts: RetrieveOptions = {}): Promise<RetrievedChunk[]> {
  const candidates = opts.candidates ?? 25;
  const topK = opts.topK ?? 8;
  const minScore = opts.minScore ?? env.RERANK_MIN_SCORE;

  const [queryVector] = await embed([query], "query");
  const fused = await withUser(userId, async (db) => {
    // HNSW does not see the user/version filter while walking the graph; without iterative scans a
    // user with few chunks among many could get zero results. relaxed_order keeps scanning until
    // enough rows pass the filter. (pgvector >= 0.8)
    await db.query("SET LOCAL hnsw.ef_search = 100");
    await db.query("SET LOCAL hnsw.iterative_scan = relaxed_order");
    const { rows } = await db.query<RetrievedChunk & { fused_score: number }>(
      `WITH active AS (
         SELECT current_version_id AS vid FROM documents
          WHERE user_id = $1 AND current_version_id IS NOT NULL
       ),
       vec AS (
         SELECT id, row_number() OVER (ORDER BY dist) AS r FROM (
           SELECT c.id, c.embedding <=> $2::vector AS dist
             FROM chunks c
            WHERE c.user_id = $1 AND c.version_id IN (SELECT vid FROM active)
            ORDER BY c.embedding <=> $2::vector
            LIMIT 40) s
       ),
       q AS (
         -- websearch syntax tolerates any user punctuation; OR the terms so long questions still match.
         SELECT nullif(replace(websearch_to_tsquery('english', $3)::text, ' & ', ' | '), '')::tsquery AS tsq
       ),
       fts AS (
         SELECT id, row_number() OVER (ORDER BY rank DESC) AS r FROM (
           SELECT c.id, ts_rank_cd(c.tsv, q.tsq) AS rank
             FROM chunks c, q
            WHERE q.tsq IS NOT NULL AND c.user_id = $1 AND c.version_id IN (SELECT vid FROM active) AND c.tsv @@ q.tsq
            ORDER BY rank DESC
            LIMIT 40) s
       ),
       fused AS (
         SELECT coalesce(vec.id, fts.id) AS id,
                coalesce(1.0 / (60 + vec.r), 0) + coalesce(1.0 / (60 + fts.r), 0) AS fused_score
           FROM vec FULL OUTER JOIN fts ON fts.id = vec.id
          ORDER BY fused_score DESC
          LIMIT $4
       )
       SELECT c.id AS "chunkId", c.document_id AS "documentId", d.title AS "documentTitle", v.version_no AS "versionNo",
              c.kind, c.page_start AS "pageStart", c.page_end AS "pageEnd", c.heading_path AS "headingPath",
              c.content, f.fused_score::float8 AS "fusedScore"
         FROM fused f
         JOIN chunks c ON c.id = f.id
         JOIN documents d ON d.id = c.document_id
         JOIN document_versions v ON v.id = c.version_id
        ORDER BY f.fused_score DESC`,
      [userId, `[${queryVector!.join(",")}]`, query, candidates],
    );
    return rows;
  });
  if (fused.length === 0) return [];

  if (!rerankAvailable()) {
    // Without a reranker there is no calibrated relevance score, so nothing can be dropped as
    // irrelevant. Only acceptable for local tests.
    return fused.slice(0, topK).map((c) => ({ ...c, rerankScore: null }));
  }
  const scores = await rerank(
    query,
    fused.map((c) => [c.documentTitle, c.headingPath, c.content].filter(Boolean).join("\n")),
  );
  const ranked = fused
    .map((c, i) => ({ ...c, rerankScore: scores[i] ?? 0 }))
    .sort((a, b) => b.rerankScore - a.rerankScore);
  const kept = ranked.filter((c) => c.rerankScore >= minScore).slice(0, topK);
  logger.debug({ candidates: fused.length, kept: kept.length, best: ranked[0]?.rerankScore }, "retrieval");
  return kept;
}
