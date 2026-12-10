import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { z } from "zod";

// Load the repo-root .env (src/env.ts and dist/env.js are both 3 levels deep).
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../.env"), quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  API_PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  SESSION_SECRET: z.string().min(16, "SESSION_SECRET must be at least 16 chars"),
  UPLOAD_DIR: z.string().default("./uploads"),
  MAX_UPLOAD_MB: z.coerce.number().default(50),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5-5"),
  // Our own setting, so an ANTHROPIC_BASE_URL left in someone's shell can't redirect requests.
  ANTHROPIC_API_URL: z.string().url().default("https://api.anthropic.com"),
  // "local-hash" is a deterministic fake for tests without API keys; refused in production.
  EMBEDDING_PROVIDER: z.enum(["voyage", "openai", "local-hash"]).default("voyage"),
  VOYAGE_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_DIM: z.coerce.number().default(1024),
  VOYAGE_EMBED_MODEL: z.string().default("voyage-4"),
  VOYAGE_RERANK_MODEL: z.string().default("rerank-3"),
  // Chunks the reranker scores below this are treated as "not evidence" (see `npm run calibrate`).
  // Measured on the handbook fixture: answerable 0.80-0.93, unanswerable 0.26-0.56.
  RERANK_MIN_SCORE: z.coerce.number().default(0.5),
  SUMMARY_MODEL: z.string().default("claude-haiku-5-5"),
  DOCLING_URL: z.string().url().default("http://localhost:5001"),
  DOCLING_TIMEOUT_SECONDS: z.coerce.number().default(900),
  MAX_PAGES: z.coerce.number().default(500),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:\n" + z.prettifyError(parsed.error));
  process.exit(1);
}
export const env = parsed.data;
if (env.NODE_ENV === "production" && env.EMBEDDING_PROVIDER === "local-hash") {
  console.error("EMBEDDING_PROVIDER=local-hash is for tests only");
  process.exit(1);
}
export const isProd = env.NODE_ENV === "production";

// Fail at startup, not three retries into the first upload.
const missingKeys = [
  env.EMBEDDING_PROVIDER === "voyage" && !env.VOYAGE_API_KEY && "VOYAGE_API_KEY (embeddings and reranking)",
  env.EMBEDDING_PROVIDER === "openai" && !env.OPENAI_API_KEY && "OPENAI_API_KEY (embeddings)",
  !env.ANTHROPIC_API_KEY && "ANTHROPIC_API_KEY (answers and summaries)",
].filter((k): k is string => !!k);
if (missingKeys.length) {
  const msg = `Missing API keys in .env: ${missingKeys.join(", ")}`;
  if (isProd) {
    console.error(msg);
    process.exit(1);
  }
  console.warn(`WARNING: ${msg}. Uploads will fail until they are set.`);
}
