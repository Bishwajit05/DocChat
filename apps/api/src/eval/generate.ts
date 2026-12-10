// Synthetic eval questions, after the Hugging Face RAG-evaluation cookbook, with three changes:
//   1. Generated from whole pages, not chunks, so no chunker gets questions shaped to its own boundaries.
//   2. Near-miss questions the document can't answer are generated too, because abstaining is half of the brief.
//   3. Every answerable question's evidence quote must appear word for word on its page before any model filter.
// Sonnet writes the questions; Haiku filters them (groundedness, standalone, realistic; each 1-5, keep >= 4).
import { FILTER_MODEL, GRADER_MODEL, structured } from "./judge.js";

export type GeneratedQuestion = {
  id: string;
  document: string;
  page: number;
  q: string;
  /** null when the document doesn't contain the answer. */
  reference: string | null;
  evidence?: string;
  why?: string;
};

const GEN_SYSTEM = `You write test questions for a system that answers questions about a user's own documents.

You get one page of a document. Write:
1. ANSWERABLE questions whose answer is stated on this page. Each has a short reference answer and a short evidence
   quote copied word for word from the page (for a table, copy the row exactly as it appears in the page text).
   Mix single facts, table lookups (including values in the middle of large tables), and a few two-part questions.
2. NEAR-MISS questions that a user of this document might plausibly ask, but that the whole document cannot answer:
   a row or item that doesn't exist, a different year or period, an attribute the document doesn't record, or a
   policy it doesn't cover. Say briefly why it's unanswerable.

Phrase questions the way a person would type them, standalone: never say "this page", "the passage" or "the text".`;

const GEN_SCHEMA = {
  type: "object",
  properties: {
    answerable: {
      type: "array",
      items: {
        type: "object",
        properties: { question: { type: "string" }, answer: { type: "string" }, evidence: { type: "string" } },
        required: ["question", "answer", "evidence"],
        additionalProperties: false,
      },
    },
    near_miss: {
      type: "array",
      items: {
        type: "object",
        properties: { question: { type: "string" }, why: { type: "string" } },
        required: ["question", "why"],
        additionalProperties: false,
      },
    },
  },
  required: ["answerable", "near_miss"],
  additionalProperties: false,
};

const FILTER_SYSTEM = `You review test questions for a document question-answering system. Rate each 1-5:
- grounded: for an answerable question, the page clearly and unambiguously supports the reference answer.
  For a near-miss question, the full document does NOT contain the answer (5 = certainly absent).
- standalone: makes sense on its own, without seeing the document.
- realistic: a real user of this document might ask it.
Give a short reason first.`;

const FILTER_SCHEMA = {
  type: "object",
  properties: {
    reason: { type: "string" },
    grounded: { type: "integer" },
    standalone: { type: "integer" },
    realistic: { type: "integer" },
  },
  required: ["reason", "grounded", "standalone", "realistic"],
  additionalProperties: false,
};

type Rating = { reason: string; grounded: number; standalone: number; realistic: number };
const keep = (r: Rating) => r.grounded >= 4 && r.standalone >= 4 && r.realistic >= 4;
const norm = (s: string) => s.replace(/\s+/g, " ").replace(/[|]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

export type Page = { document: string; page: number; text: string };
export type GenerationStats = { candidates: number; quoteMissing: number; filteredOut: number; duplicates: number; kept: number };

export async function generateQuestions(
  pages: Page[],
  fullText: Record<string, string>,
  opts: { answerablePerPage?: number; nearMissPerPage?: number } = {},
): Promise<{ questions: GeneratedQuestion[]; stats: GenerationStats }> {
  const nA = opts.answerablePerPage ?? 12;
  const nN = opts.nearMissPerPage ?? 6;
  const stats: GenerationStats = { candidates: 0, quoteMissing: 0, filteredOut: 0, duplicates: 0, kept: 0 };
  const out: GeneratedQuestion[] = [];
  const seen = new Set<string>();

  for (const p of pages) {
    const gen = await structured<{ answerable: { question: string; answer: string; evidence: string }[]; near_miss: { question: string; why: string }[] }>(
      GRADER_MODEL,
      GEN_SYSTEM,
      `Document: ${p.document}\nWrite ${nA} answerable and ${nN} near-miss questions.\n\n<page number="${p.page}">\n${p.text}\n</page>`,
      GEN_SCHEMA,
      6000,
    );
    const candidates = [
      ...gen.answerable.map((a) => ({ q: a.question, reference: a.answer, evidence: a.evidence })),
      ...gen.near_miss.map((n) => ({ q: n.question, reference: null, why: n.why })),
    ];
    stats.candidates += candidates.length;

    for (const c of candidates) {
      const key = norm(c.q);
      if (seen.has(key)) { stats.duplicates++; continue; }
      if (c.reference !== null && !norm(p.text).includes(norm(c.evidence ?? ""))) { stats.quoteMissing++; continue; }
      const context = c.reference === null ? `<document>\n${fullText[p.document]}\n</document>` : `<page>\n${p.text}\n</page>`;
      const r = await structured<Rating>(
        FILTER_MODEL,
        FILTER_SYSTEM,
        `${context}\n\n${c.reference === null ? "Near-miss question" : "Answerable question"}: ${c.q}\n${c.reference === null ? `Why it should be unanswerable: ${"why" in c ? c.why : ""}` : `Reference answer: ${c.reference}`}`,
        FILTER_SCHEMA,
        800,
      );
      if (!keep(r)) { stats.filteredOut++; continue; }
      seen.add(key);
      out.push({
        id: `${p.document}-p${p.page}-${out.length + 1}`,
        document: p.document,
        page: p.page,
        q: c.q,
        reference: c.reference,
        ...(c.reference !== null ? { evidence: c.evidence } : { why: "why" in c ? c.why : undefined }),
      });
    }
  }
  stats.kept = out.length;
  return { questions: out, stats };
}
