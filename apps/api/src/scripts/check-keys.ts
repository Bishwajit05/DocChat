// `npm run check:keys`: makes one tiny request to each provider and reports whether the key works.
// Never prints the keys themselves.
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env.js";
import { anthropicClient } from "../lib/anthropic.js";

const shape = (k: string | undefined, prefix: string) => ({
  set: !!k,
  expectedPrefix: k ? k.startsWith(prefix) : false,
  whitespace: k ? /\s/.test(k) : false,
  quotes: k ? /["']/.test(k) : false,
});

async function checkAnthropic() {
  console.log("Anthropic key shape:", shape(env.ANTHROPIC_API_KEY, "sk-ant-"));
  try {
    const r = await anthropicClient()!.messages.create({
      model: env.SUMMARY_MODEL,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with: ok" }],
    });
    console.log(`Anthropic (${env.SUMMARY_MODEL}): OK, stop_reason=${r.stop_reason}`);
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      const body = e.error as { error?: { type?: string; message?: string } } | undefined;
      console.log(`Anthropic: FAILED ${e.status} ${body?.error?.type ?? ""}: ${body?.error?.message ?? e.message}`);
    } else console.log("Anthropic: FAILED", (e as Error).message);
  }
}

/** Same check without the SDK, so SDK credential resolution can be ruled out. */
async function checkAnthropicRaw() {
  const res = await fetch(`${env.ANTHROPIC_API_URL}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({ model: env.SUMMARY_MODEL, max_tokens: 16, messages: [{ role: "user", content: "Reply with: ok" }] }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { type?: string; message?: string } };
  console.log(`Anthropic (plain HTTP, x-api-key): ${res.ok ? "OK" : `FAILED ${res.status} ${body.error?.type}: ${body.error?.message}`}`);
}

async function voyage(path: string, body: unknown) {
  const res = await fetch(`https://api.voyageai.com/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.VOYAGE_API_KEY}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, json: res.ok ? JSON.parse(text) : null, detail: res.ok ? "" : text.slice(0, 200) };
}

async function checkVoyage() {
  console.log("Voyage key shape:", shape(env.VOYAGE_API_KEY, "pa-"));
  const e = await voyage("embeddings", { input: ["hello"], model: env.VOYAGE_EMBED_MODEL, input_type: "query", output_dimension: env.EMBEDDING_DIM });
  console.log(
    e.ok
      ? `Voyage embeddings (${env.VOYAGE_EMBED_MODEL}): OK, dim=${e.json.data[0].embedding.length}`
      : `Voyage embeddings: FAILED ${e.status} ${e.detail}`,
  );
  const r = await voyage("rerank", { query: "hotel limit", documents: ["Hotel: $250 per night", "Payroll contacts"], model: env.VOYAGE_RERANK_MODEL });
  console.log(
    r.ok
      ? `Voyage rerank (${env.VOYAGE_RERANK_MODEL}): OK, scores=${r.json.data.map((d: { relevance_score: number }) => d.relevance_score.toFixed(3)).join(", ")}`
      : `Voyage rerank: FAILED ${r.status} ${r.detail}`,
  );
}

await checkAnthropic();
await checkAnthropicRaw();
if (env.EMBEDDING_PROVIDER === "voyage") await checkVoyage();
