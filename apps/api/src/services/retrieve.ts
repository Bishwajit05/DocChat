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

export type RetrieveOptions = {
  candidates?: number;
  topK?: number;
  minScore?: number;
  /** Which searches feed the fusion. Default: both. (The other values exist for the eval's comparisons.) */
  search?: "hybrid" | "vector" | "keyword";
  /** Rerank and apply the relevance cutoff. Default: true when a reranker is configured. */
  rerank?: boolean;
  /** Search only these documents (the user's "ask about" choice). Default: all of the user's documents. */
  documentIds?: string[];
};

export async function retrieve(userId: string, query: string, opts: RetrieveOptions = {}): Promise<RetrievedChunk[]> {
  const candidates = opts.candidates ?? 25;
  const topK = opts.topK ?? 8;
  const minScore = opts.minScore ?? env.RERANK_MIN_SCORE;
  const search = opts.search ?? "hybrid";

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
          WHERE user_id = $1 AND current_version_id IS NOT NULL AND ($7::uuid[] IS NULL OR id = ANY($7::uuid[]))
       ),
       vec AS (
         SELECT id, row_number() OVER (ORDER BY dist) AS r FROM (
           SELECT c.id, c.embedding <=> $2::vector AS dist
             FROM chunks c
            WHERE $5::boolean AND c.user_id = $1 AND c.version_id IN (SELECT vid FROM active)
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
            WHERE $6::boolean AND q.tsq IS NOT NULL AND c.user_id = $1 AND c.version_id IN (SELECT vid FROM active) AND c.tsv @@ q.tsq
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
      [userId, `[${queryVector!.join(",")}]`, query, candidates, search !== "keyword", search !== "vector", opts.documentIds?.length ? opts.documentIds : null],
    );
    return rows;
  });
  if (fused.length === 0) return [];

  if (!rerankAvailable() || opts.rerank === false) {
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

// ---------- overview questions ----------
// "What is this document about?" matches no single passage closely, so the relevance cutoff would always abstain.
// For those questions we skip search and hand over passages spread across the document, in reading order.

// Only questions about a whole document; "what does the handbook say about PTO?" stays a normal search.
const DOC = String.raw`(?:it|this|that|these|the|my|all(?: the| my)?)?\s*(?:docs?|documents?|files?|pdfs?|handbook|reports?|contracts?|manuals?|policy|policies|uploads?|slides?|deck|spreadsheets?)?`;
// "... for me", "... please" at the end.
const END = String.raw`(?:\s+(?:for me|please))?\s*[?.!]*\s*$`;
const OVERVIEW = [
  // "Give me a summary of the doc", "a summary about the pdf", "summary please", "tl;dr"
  new RegExp(String.raw`^\s*(?:please\s+)?(?:(?:can|could) you\s+)?(?:give me|write|provide|show me|i (?:want|need))?\s*(?:a|an|the)?\s*(?:short|brief|quick|high-level)?\s*(?:summary|overview|tl;?dr|gist|outline)(?:\s+(?:of|about|for|on))?\s*${DOC}${END}`, "i"),
  // "Summarize this document", "Can you summarize the pdf for me?", "Explain this document"
  new RegExp(String.raw`^\s*(?:please\s+)?(?:(?:can|could) you\s+)?(?:summari[sz]e|outline|describe|explain)\s*${DOC}${END}`, "i"),
  // "What is the doc about?", "what is this pdf is about?", "What is this file all about?"
  new RegExp(String.raw`\bwhat(?:'s| is| are)?\s+${DOC}\s+(?:(?:is|are)\s+)?(?:all\s+)?(?:about|for)${END}`, "i"),
  // "What does the handbook cover?"
  new RegExp(String.raw`\bwhat (?:do|does)\s+${DOC}\s+(?:cover|contain|include|say|talk about)${END}`, "i"),
  // "What's in this pdf?"
  new RegExp(String.raw`\bwhat(?:'s| is)\s+in\s+${DOC}${END}`, "i"),
  // "Tell me about this document"
  new RegExp(String.raw`^\s*(?:(?:can|could) you\s+)?tell me (?:more\s+)?about\s+${DOC}${END}`, "i"),
  // "What are the main points of my documents?"
  new RegExp(String.raw`\b(?:main|key) (?:points|topics|ideas|takeaways)(?:\s+(?:of|in|from))?\s*${DOC}${END}`, "i"),
];

export const isOverviewQuestion = (q: string) => OVERVIEW.some((re) => re.test(q));

export type OverviewChunk = { id: string; ordinal: number; tokens: number; heading: string | null };

/**
 * Which passages of one document to read for an overview, within a token budget:
 *   - the whole document when it fits;
 *   - otherwise the first passage of every section (heading) in order, then evenly spaced passages to fill.
 * Returns ids in reading order, and whether that is the whole document.
 */
export function selectOverviewChunks(list: OverviewChunk[], budget: number): { ids: string[]; whole: boolean } {
  const sorted = [...list].sort((a, b) => a.ordinal - b.ordinal);
  const total = sorted.reduce((n, c) => n + c.tokens, 0);
  if (total <= budget) return { ids: sorted.map((c) => c.id), whole: true };

  const chosen = new Set<string>();
  let used = 0;
  const take = (c: OverviewChunk) => {
    if (chosen.has(c.id) || used + c.tokens > budget) return;
    chosen.add(c.id);
    used += c.tokens;
  };
  // 1. Every section's opening passage, so no part of the document is missing from the overview.
  let lastHeading: string | null | undefined;
  for (const c of sorted) {
    if (c.heading !== lastHeading) take(c);
    lastHeading = c.heading;
  }
  // 2. Fill what's left with passages spread evenly through the document.
  const rest = sorted.filter((c) => !chosen.has(c.id));
  const room = Math.max(1, Math.floor((budget - used) / Math.max(1, Math.round(total / sorted.length))));
  const step = Math.max(1, rest.length / room);
  for (let i = 0; i < rest.length && used < budget; i += step) take(rest[Math.floor(i)]!);
  return { ids: sorted.filter((c) => chosen.has(c.id)).map((c) => c.id), whole: false };
}

/** Token budget for an overview, shared across the documents it covers (~30K tokens of Sonnet input is ~6 cents). */
export const OVERVIEW_BUDGET = 30_000;

export async function overviewChunks(
  userId: string,
  opts: { titles?: string[]; maxDocs?: number; budget?: number; documentIds?: string[] } = {},
): Promise<{ chunks: RetrievedChunk[]; whole: boolean }> {
  const maxDocs = opts.maxDocs ?? 3;
  const budget = opts.budget ?? OVERVIEW_BUDGET;
  return withUser(userId, async (db) => {
    const { rows: docs } = await db.query<{ id: string; title: string; vid: string }>(
      `SELECT id, title, current_version_id AS vid FROM documents
        WHERE user_id = $1 AND current_version_id IS NOT NULL AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
        ORDER BY updated_at DESC`,
      [userId, opts.documentIds?.length ? opts.documentIds : null],
    );
    // The documents the question is about; otherwise the most recently updated ones.
    const named = opts.titles?.length ? docs.filter((d) => opts.titles!.includes(d.title)) : [];
    const chosen = (named.length ? named : docs).slice(0, maxDocs);
    if (chosen.length === 0) return { chunks: [], whole: false };

    const { rows: all } = await db.query<OverviewChunk & { documentId: string }>(
      `SELECT id, document_id AS "documentId", ordinal, coalesce(token_count, ceil(length(content) / 4.0)::int) AS tokens,
              heading_path AS heading
         FROM chunks WHERE user_id = $1 AND version_id = ANY($2::uuid[]) ORDER BY document_id, ordinal`,
      [userId, chosen.map((d) => d.vid)],
    );
    const perDoc = Math.floor(budget / chosen.length);
    const picks = chosen.map((d) => selectOverviewChunks(all.filter((c) => c.documentId === d.id), perDoc));
    const pick = picks.flatMap((p) => p.ids);
    const { rows } = await db.query<RetrievedChunk>(
      `SELECT c.id AS "chunkId", c.document_id AS "documentId", d.title AS "documentTitle", v.version_no AS "versionNo",
              c.kind, c.page_start AS "pageStart", c.page_end AS "pageEnd", c.heading_path AS "headingPath",
              c.content, 0::float8 AS "fusedScore", NULL::float8 AS "rerankScore"
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         JOIN document_versions v ON v.id = c.version_id
        WHERE c.user_id = $1 AND c.id = ANY($2::uuid[])
        ORDER BY d.updated_at DESC, c.ordinal`,
      [userId, pick],
    );
    return { chunks: rows, whole: picks.every((p) => p.whole) };
  });
}
