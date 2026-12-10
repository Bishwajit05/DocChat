// Embeddings and reranking. Voyage by default; OpenAI embeddings as an alternative;
// "local-hash" is a deterministic stand-in so tests can run without API keys.
import crypto from "node:crypto";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";

export class ProviderError extends Error {}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postJson<T>(url: string, key: string | undefined, body: unknown, what: string): Promise<T> {
  if (!key) throw new ProviderError(`${what}: API key is not configured`);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (res.ok) return (await res.json()) as T;
    const retryable = res.status === 429 || res.status >= 500;
    // Accounts without a payment method are limited per minute, so keep trying for ~2 minutes.
    if (!retryable || attempt >= 7) {
      // Provider error bodies can echo input text, so log status only.
      throw new ProviderError(`${what} failed with HTTP ${res.status}`);
    }
    const retryAfter = Number(res.headers.get("retry-after"));
    const wait =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500;
    logger.warn({ status: res.status, attempt, wait }, `${what} rate-limited or failed; retrying`);
    await sleep(wait);
  }
}

// ---------- embeddings ----------
export type InputType = "query" | "document";

// Batches stay well under Voyage's per-request limits (1,000 inputs / 320K tokens).
const BATCH_ITEMS = 128;
const BATCH_CHARS = 400_000;

export async function embed(texts: string[], inputType: InputType): Promise<number[][]> {
  const out: number[][] = [];
  let batch: string[] = [];
  let chars = 0;
  const run = async () => {
    if (batch.length) out.push(...(await embedBatch(batch, inputType)));
    batch = [];
    chars = 0;
  };
  for (const t of texts) {
    if (batch.length >= BATCH_ITEMS || (batch.length && chars + t.length > BATCH_CHARS)) await run();
    batch.push(t);
    chars += t.length;
  }
  await run();
  for (const v of out) if (v.length !== env.EMBEDDING_DIM) throw new ProviderError(`Embedding size ${v.length} != EMBEDDING_DIM ${env.EMBEDDING_DIM}`);
  return out;
}

async function embedBatch(texts: string[], inputType: InputType): Promise<number[][]> {
  switch (env.EMBEDDING_PROVIDER) {
    case "voyage": {
      const res = await postJson<{ data: { embedding: number[]; index: number }[] }>(
        "https://api.voyageai.com/v1/embeddings",
        env.VOYAGE_API_KEY,
        { input: texts, model: env.VOYAGE_EMBED_MODEL, input_type: inputType, output_dimension: env.EMBEDDING_DIM },
        "Voyage embeddings",
      );
      return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    }
    case "openai": {
      const res = await postJson<{ data: { embedding: number[]; index: number }[] }>(
        "https://api.openai.com/v1/embeddings",
        env.OPENAI_API_KEY,
        { input: texts, model: "text-embedding-3-small", dimensions: env.EMBEDDING_DIM },
        "OpenAI embeddings",
      );
      return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    }
    case "local-hash":
      return texts.map(hashEmbedding);
  }
}

/** Bag-of-words hashed into a unit vector: crude, but deterministic and offline (tests only). */
function hashEmbedding(text: string): number[] {
  const v = new Array<number>(env.EMBEDDING_DIM).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9$.]+/g) ?? []) {
    const h = crypto.createHash("md5").update(word).digest();
    v[h.readUInt32LE(0) % env.EMBEDDING_DIM]! += h[4]! & 1 ? 1 : -1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

// ---------- reranking ----------
export const rerankAvailable = () => env.EMBEDDING_PROVIDER === "voyage" && !!env.VOYAGE_API_KEY;

/** Returns relevance scores aligned with `documents`. */
export async function rerank(query: string, documents: string[]): Promise<number[]> {
  if (documents.length === 0) return [];
  const res = await postJson<{ data: { index: number; relevance_score: number }[] }>(
    "https://api.voyageai.com/v1/rerank",
    env.VOYAGE_API_KEY,
    { query, documents, model: env.VOYAGE_RERANK_MODEL, truncation: true },
    "Voyage rerank",
  );
  const scores = new Array<number>(documents.length).fill(0);
  for (const d of res.data) scores[d.index] = d.relevance_score;
  return scores;
}
