// AI grading for the RAG eval (Sonnet), plus the structured-output helper the eval's model calls share.
// Grading uses three clear outcomes rather than a 1-5 scale, because the brief treats a wrong answer as worse
// than "not found", and a vague scale hides that difference.
import Anthropic from "@anthropic-ai/sdk";
import { anthropicClient } from "../lib/anthropic.js";

export const GRADER_MODEL = process.env.EVAL_GRADER_MODEL ?? "claude-sonnet-5-5";
export const FILTER_MODEL = process.env.EVAL_FILTER_MODEL ?? "claude-haiku-5-5";

const client = anthropicClient();

/** One model call whose reply must match `schema` (structured outputs). */
export async function structured<T>(model: string, system: string, user: string, schema: Record<string, unknown>, maxTokens = 2000): Promise<T> {
  if (!client) throw new Error("ANTHROPIC_API_KEY is not configured");
  const r = await client.messages.create({
    model,
    max_tokens: maxTokens,
    system,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: user }],
  });
  if (r.stop_reason === "refusal") throw new Error("model refused");
  const text = r.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  return JSON.parse(text) as T;
}

// ---------- answer grading ----------
export type Grade = "correct" | "partial" | "wrong" | "declined";

const GRADE_SYSTEM = `You grade answers from a document question-answering system against a reference.

Grades:
- correct: gives the fact in the reference answer (wording may differ; extra details are fine if they don't
  contradict it).
- partial: right as far as it goes but leaves out part of a multi-part reference, or hedges between the right value
  and a wrong one.
- wrong: states a value or fact that contradicts the reference, answers a different question, or gives an answer
  when the reference says the document doesn't contain one.
- declined: says the documents don't contain the answer, without asserting an answer to what was asked. Mentioning
  related facts is fine as long as it clearly says the asked-for information isn't there.

Judge only what the answer asserts. Ignore citation markers like [1]. Explain briefly, then grade.`;

const GRADE_SCHEMA = {
  type: "object",
  properties: { reason: { type: "string" }, grade: { type: "string", enum: ["correct", "partial", "wrong", "declined"] } },
  required: ["reason", "grade"],
  additionalProperties: false,
};

export async function gradeAnswer(question: string, reference: string | null, answer: string): Promise<{ grade: Grade; reason: string }> {
  const ref =
    reference ??
    "NOT IN THE DOCUMENT: the documents do not contain this information. Grade 'declined' if the answer says so, even if it also " +
    "mentions related facts that are clearly presented as not answering the question. Grade 'wrong' if it asserts an answer to what was asked.";
  return structured(GRADER_MODEL, GRADE_SYSTEM, `Question: ${question}\n\nReference answer: ${ref}\n\nAnswer to grade:\n${answer}`, GRADE_SCHEMA, 1500);
}

// ---------- citation support ----------
export type Support = "supported" | "partly" | "unsupported";

const CITE_SYSTEM = `You check citations. For each numbered claim, decide whether the cited passage supports it.
- supported: everything the claim states is stated in the passage (tables count: a value read from the right row and
  column is supported).
- partly: some of it is stated, some isn't, or the claim needs information the passage doesn't give (for example,
  the passage has a table row without the header that says what its numbers mean).
- unsupported: the passage doesn't state it, or says something different.
Each passage's source (document, version, page) is given; a claim about where a fact appears may rely on it.
Judge meaning, not wording. Ignore citation markers like [1].`;

const CITE_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: { claim: { type: "integer" }, support: { type: "string", enum: ["supported", "partly", "unsupported"] }, reason: { type: "string" } },
        required: ["claim", "support", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

/** `source` is the title the answering model saw for the passage: document, version and page. */
export type CitedClaim = { claim: string; passage: string; source?: string };

export async function checkCitations(claims: CitedClaim[]): Promise<{ support: Support; reason: string }[]> {
  if (claims.length === 0) return [];
  const body = claims.map((c, i) => `Claim ${i + 1}: ${c.claim}\nCited passage ${i + 1}${c.source ? ` (source: ${c.source})` : ""}:\n<passage>\n${c.passage}\n</passage>`).join("\n\n");
  const r = await structured<{ results: { claim: number; support: Support; reason: string }[] }>(GRADER_MODEL, CITE_SYSTEM, body, CITE_SCHEMA, 3000);
  return claims.map((_, i) => {
    const hit = r.results.find((x) => x.claim === i + 1);
    return hit ? { support: hit.support, reason: hit.reason } : { support: "unsupported", reason: "not graded" };
  });
}

/** Split an answer into claims: each sentence (or bullet) that carries [n] markers, paired with those markers. */
export function citedClaims(text: string): { claim: string; markers: number[] }[] {
  const pieces = text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?](?:\s*\[\d+\])*)\s+(?=[A-Z"(*-])/))
    .map((s) => s.trim())
    .filter(Boolean);
  return pieces
    .map((p) => ({ claim: p.replace(/\s*\[\d+\]/g, "").trim(), markers: [...p.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])) }))
    .filter((c) => c.markers.length > 0 && c.claim.length > 0);
}
