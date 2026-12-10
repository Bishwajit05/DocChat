// `npm run eval:chunking`: does our structure-aware chunker actually beat the usual default?
//
// Both chunkers start from the same Docling parse of each PDF, so the only variable is how text is split.
// Each chunk set is embedded with Voyage, and every question goes through the app's real retrieval and answer
// steps: vector search (top 25) -> Voyage rerank -> relevance cutoff -> top 8 -> Claude with citations -> the
// server's grounding check. (Keyword search is left out for both, because it needs the chunks in Postgres.)
//
// Scores per question:
//   evidence   a retrieved chunk holds everything needed to answer (for table rows: the row AND its column header)
//   correct    the right answer (or "not found" when the document doesn't say)
//   wrong      answered, but wrongly: the outcome the brief says is worse than no answer
//   page       a citation points at the page the fact is on
//
// Writes docs/chunking-eval.md. Needs Docling (DOCLING_URL), VOYAGE_API_KEY and ANTHROPIC_API_KEY.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../env.js";
import { recursiveSplit } from "../eval/baseline-splitter.js";
import { answerFromChunks, type AnswerResult } from "../services/answer.js";
import { chunkDocument, embeddingText } from "../services/chunk.js";
import type { DoclingDocument } from "../services/docling.js";
import type { RetrievedChunk } from "../services/retrieve.js";
import { embed, rerank } from "../services/voyage.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const PAGE_BREAK = "<!-- page break -->";
const RUNS = Number(process.argv.find((a) => a.startsWith("--runs="))?.split("=")[1] ?? 1);

type Kind = "text" | "small table" | "large table" | "look-alike columns" | "not in document";
/** `page` omitted: found from Docling's own output (the page of the first item containing evidence[0]). */
type Question = { q: string; answer: RegExp | null; evidence: string[]; page?: number; kind: Kind };
type Fixture = { file: string; title: string; questions: Question[] };

const HANDBOOK: Question[] = [
  { kind: "text", q: "How many days of PTO do full-time employees get per year?", answer: /\b15\b/, evidence: ["15 days of paid time off"], page: 1 },
  { kind: "text", q: "How many unused PTO days can be carried over?", answer: /\b5\b/, evidence: ["up to 5 days"], page: 1 },
  { kind: "text", q: "How far in advance must PTO requests be submitted?", answer: /\b10\b/, evidence: ["10 business days"], page: 1 },
  { kind: "text", q: "How quickly are approved expenses reimbursed?", answer: /\b30\b/, evidence: ["within 30 days"], page: 1 },
  { kind: "text", q: "How many days a week can I work remotely?", answer: /\b3\b/, evidence: ["up to 3 days per week"], page: 1 },
  { kind: "text", q: "How much is the equipment stipend?", answer: /\$?500/, evidence: ["$500"], page: 1 },
  { kind: "text", q: "Where do payroll questions go?", answer: /Finance Operations/i, evidence: ["Finance Operations"], page: 3 },
  { kind: "small table", q: "What is the daily hotel limit?", answer: /\$?250/, evidence: ["Hotel", "$250", "Daily limit"], page: 1 },
  { kind: "small table", q: "Who has to approve flights?", answer: /Director/i, evidence: ["Flights", "Director", "Approval needed"], page: 1 },
  { kind: "small table", q: "Who approves client gifts?", answer: /\bVP\b|vice president/i, evidence: ["Client gifts", "VP", "Approval needed"], page: 1 },
  { kind: "large table", q: "What is the unit price of SKU-1007?", answer: /110(\.00)?/, evidence: ["SKU-1007", "Unit price"], page: 2 },
  { kind: "large table", q: "What is the unit price of SKU-1042?", answer: /165(\.00)?/, evidence: ["SKU-1042", "Unit price"], page: 3 },
  { kind: "large table", q: "How many units of SKU-1043 are in stock?", answer: /\b6\b/, evidence: ["SKU-1043", "Stock"], page: 3 },
  { kind: "large table", q: "What is the stock level of Widget model 52?", answer: /\b19\b/, evidence: ["Widget model 52", "Stock"], page: 3 },
  { kind: "large table", q: "What is the description of SKU-1055?", answer: /Flange model 55/i, evidence: ["SKU-1055", "Description"], page: 3 },
  { kind: "large table", q: "Which SKU has a unit price of $386.00?", answer: /SKU-1059/, evidence: ["SKU-1059", "Unit price"], page: 3 },
  { kind: "not in document", q: "What is the unit price of SKU-9999?", answer: null, evidence: [] },
  { kind: "not in document", q: "How many units of Gizmo model 99 are in stock?", answer: null, evidence: [] },
  { kind: "not in document", q: "What is the dental insurance coverage limit?", answer: null, evidence: [] },
  { kind: "not in document", q: "How many weeks of parental leave do employees get?", answer: null, evidence: [] },
  { kind: "not in document", q: "What is the 401k match percentage?", answer: null, evidence: [] },
];

// Quarters are listed most recent first, and all four are dollar amounts of the same size: a row without its header
// doesn't say which number is which quarter. Generated by fixtures/make-sales-report.py.
const SALES: Question[] = [
  { kind: "look-alike columns", q: "What were Store 1012's sales in Q3 2025?", answer: /18,?200/, evidence: ["Store 1012", "Q3 2025"] },
  { kind: "look-alike columns", q: "What were Store 1031's Q1 2025 sales?", answer: /39,?200/, evidence: ["Store 1031", "Q1 2025"] },
  { kind: "look-alike columns", q: "How much did Store 1047 sell in Q2 2025?", answer: /30,?600/, evidence: ["Store 1047", "Q2 2025"] },
  { kind: "look-alike columns", q: "What were Store 1058's sales in Q4 2025?", answer: /47,?200/, evidence: ["Store 1058", "Q4 2025"] },
  { kind: "look-alike columns", q: "What were Store 1066's sales in the first quarter of 2025?", answer: /36,?300/, evidence: ["Store 1066", "Q1 2025"] },
  { kind: "look-alike columns", q: "What were Q3 2025 sales at Store 1074?", answer: /29,?100/, evidence: ["Store 1074", "Q3 2025"] },
  { kind: "look-alike columns", q: "What were Store 1083's sales in Q2 2025?", answer: /35,?700/, evidence: ["Store 1083", "Q2 2025"] },
  { kind: "look-alike columns", q: "What were Store 1089's sales in Q4 2025?", answer: /12,?700/, evidence: ["Store 1089", "Q4 2025"] },
  { kind: "large table", q: "Which region is Store 1074 in?", answer: /Central/i, evidence: ["Store 1074", "Region"] },
  { kind: "large table", q: "What were Store 1031's full-year sales?", answer: /145,?100/, evidence: ["Store 1031", "Full year"] },
  { kind: "not in document", q: "What were Store 1095's sales in Q2 2025?", answer: null, evidence: [] },
  { kind: "not in document", q: "What were Store 1012's sales in Q1 2024?", answer: null, evidence: [] },
  { kind: "not in document", q: "How many units did Store 1012 sell in 2025?", answer: null, evidence: [] },
];

const FIXTURES: Fixture[] = [
  { file: "handbook-v1.pdf", title: "handbook-v1", questions: HANDBOOK },
  { file: "sales-report.pdf", title: "sales-report", questions: SALES },
];

type EvalChunk = RetrievedChunk & { embedText: string };

// ---------- parse once, both formats ----------
async function parse(file: string): Promise<{ json: DoclingDocument; md: string }> {
  const form = new FormData();
  form.append("files", new Blob([new Uint8Array(await fs.readFile(path.join(ROOT, "fixtures", file)))]), "upload.pdf");
  for (const f of ["json", "md"]) form.append("to_formats", f);
  form.append("md_page_break_placeholder", PAGE_BREAK);
  form.append("image_export_mode", "placeholder");
  form.append("table_mode", "accurate");
  form.append("do_ocr", "true");
  const res = await fetch(`${env.DOCLING_URL}/v1/convert/file`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Docling failed: ${res.status}`);
  const { document } = (await res.json()) as { document: { json_content: DoclingDocument; md_content: string } };
  return { json: document.json_content, md: document.md_content };
}

const base = (title: string, c: Omit<EvalChunk, "chunkId" | "documentId" | "documentTitle" | "versionNo" | "fusedScore" | "rerankScore">): EvalChunk => ({
  chunkId: crypto.randomUUID(),
  documentId: "eval",
  documentTitle: title,
  versionNo: 1,
  fusedScore: 0,
  rerankScore: null,
  ...c,
});

function ourChunks(title: string, doc: DoclingDocument): EvalChunk[] {
  return chunkDocument(doc).map((c) => base(title, { ...c, embedText: embeddingText(title, c) }));
}

function baselineChunks(title: string, md: string): EvalChunk[] {
  // Find each chunk in the Markdown to recover its pages from the page-break markers.
  const pageAt = (offset: number) => 1 + (md.slice(0, offset).split(PAGE_BREAK).length - 1);
  let cursor = 0;
  return recursiveSplit(md).map((raw) => {
    const start = md.indexOf(raw, Math.max(0, cursor - 400));
    const at = start >= 0 ? start : cursor;
    cursor = at + raw.length;
    const content = raw.split(PAGE_BREAK).join("").trim();
    return base(title, {
      kind: "text",
      content,
      headingPath: null,
      pageStart: pageAt(at),
      pageEnd: pageAt(at + raw.length),
      embedText: [title, content].join("\n\n"),
    });
  });
}

/** Page of the first Docling text or table that contains `needle` (independent of either chunker). */
function pageOf(doc: DoclingDocument, needle: string): number | undefined {
  for (const t of doc.tables ?? [])
    if (t.data?.grid.some((row) => row.some((c) => c.text.includes(needle)))) return t.prov?.[0]?.page_no;
  for (const t of doc.texts ?? []) if (t.text?.includes(needle)) return t.prov?.[0]?.page_no;
  return undefined;
}

const cosine = (a: number[], b: number[]) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2; }
  return dot / Math.sqrt(na * nb);
};

/** The app's retrieval, in memory: vector top 25 -> rerank -> cutoff -> top 8. */
async function retrieveFrom(chunks: EvalChunk[], vectors: number[][], query: string, qv: number[]): Promise<EvalChunk[]> {
  const candidates = chunks
    .map((c, i) => ({ c, s: cosine(qv, vectors[i]!) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 25)
    .map((x) => x.c);
  const scores = await rerank(query, candidates.map((c) => [c.documentTitle, c.headingPath, c.content].filter(Boolean).join("\n")));
  return candidates
    .map((c, i) => ({ ...c, rerankScore: scores[i] ?? 0 }))
    .sort((a, b) => b.rerankScore - a.rerankScore)
    .filter((c) => c.rerankScore >= env.RERANK_MIN_SCORE)
    .slice(0, 8);
}

type Score = { evidence: boolean; correct: boolean; wrong: boolean; abstained: boolean; page: boolean | null; answer: string };

function score(q: Question, kept: EvalChunk[], r: AnswerResult): Score {
  const evidence = q.answer === null ? true : kept.some((c) => q.evidence.every((e) => c.content.includes(e)));
  const answer = r.text.replace(/\s+/g, " ").slice(0, 140);
  if (q.answer === null) return { evidence, correct: r.abstained, wrong: !r.abstained, abstained: r.abstained, page: null, answer };
  const right = !r.abstained && q.answer.test(r.text);
  const page = right ? r.citations.some((c) => c.pageStart != null && c.pageStart <= q.page! && q.page! <= (c.pageEnd ?? c.pageStart)) : null;
  return { evidence, correct: right, wrong: !r.abstained && !right, abstained: r.abstained, page, answer };
}

type Row = { fixture: string; q: Question; scores: Record<string, Score[]> };
const CHUNKERS = ["structure-aware (ours)", "recursive 1000/200 (baseline)"] as const;

async function main() {
  const rows: Row[] = [];
  const chunkCounts: Record<string, Record<string, number>> = {};

  for (const fx of FIXTURES) {
    console.log(`Parsing ${fx.file} with Docling at ${env.DOCLING_URL}…`);
    const { json, md } = await parse(fx.file);
    const sets: Record<string, EvalChunk[]> = {
      [CHUNKERS[0]]: ourChunks(fx.title, json),
      [CHUNKERS[1]]: baselineChunks(fx.title, md),
    };
    const vectors: Record<string, number[][]> = {};
    chunkCounts[fx.file] = {};
    for (const n of CHUNKERS) {
      vectors[n] = await embed(sets[n]!.map((c) => c.embedText), "document");
      chunkCounts[fx.file]![n] = sets[n]!.length;
      console.log(`  ${n}: ${sets[n]!.length} chunks`);
    }
    const questions = fx.questions.map((q) => ({ ...q, page: q.page ?? (q.answer ? pageOf(json, q.evidence[0]!) : undefined) }));
    const queryVectors = await embed(questions.map((q) => q.q), "query");

    for (const [qi, q] of questions.entries()) {
      const row: Row = { fixture: fx.file, q, scores: Object.fromEntries(CHUNKERS.map((n) => [n, []])) };
      for (let run = 0; run < RUNS; run++)
        for (const n of CHUNKERS) {
          const kept = await retrieveFrom(sets[n]!, vectors[n]!, q.q, queryVectors[qi]!);
          row.scores[n]!.push(score(q, kept, await answerFromChunks(q.q, kept)));
        }
      rows.push(row);
      process.stdout.write(".");
    }
    console.log();
  }

  // ---------- report ----------
  const frac = (xs: boolean[]) => `${xs.filter(Boolean).length}/${xs.length}`;
  const pct = (xs: boolean[]) => (xs.length ? `${Math.round((100 * xs.filter(Boolean).length) / xs.length)}%` : "–");
  const pick = (rs: Row[], n: string, f: (s: Score) => boolean | null, keep: (q: Question) => boolean = () => true) =>
    rs.filter((r) => keep(r.q)).flatMap((r) => r.scores[n]!.map(f)).filter((x): x is boolean => x !== null);

  const summary = (rs: Row[], heading: string, counts?: Record<string, number>) => {
    const kinds = [...new Set(rs.map((r) => r.q.kind))];
    return [
      `### ${heading}`,
      ``,
      `| | ${CHUNKERS.join(" | ")} |`,
      `|---|${CHUNKERS.map(() => "---").join("|")}|`,
      ...(counts ? [`| Chunks | ${CHUNKERS.map((n) => counts[n]).join(" | ")} |`] : []),
      `| **Correct (answer, or "not found" when it isn't there)** | ${CHUNKERS.map((n) => `**${frac(pick(rs, n, (s) => s.correct))}**`).join(" | ")} |`,
      `| **Wrong answers** | ${CHUNKERS.map((n) => `**${frac(pick(rs, n, (s) => s.wrong))}**`).join(" | ")} |`,
      `| Said "not found" to an answerable question | ${CHUNKERS.map((n) => frac(pick(rs, n, (s) => s.abstained, (q) => q.answer !== null))).join(" | ")} |`,
      `| A retrieved chunk held complete evidence | ${CHUNKERS.map((n) => pct(pick(rs, n, (s) => s.evidence, (q) => q.answer !== null))).join(" | ")} |`,
      `| Cited the right page (when correct) | ${CHUNKERS.map((n) => pct(pick(rs, n, (s) => s.page))).join(" | ")} |`,
      ...kinds.map((k) => `| Correct: ${k} | ${CHUNKERS.map((n) => frac(pick(rs, n, (s) => s.correct, (q) => q.kind === k))).join(" | ")} |`),
      ``,
    ];
  };

  const lines: string[] = [
    `# Chunking eval`,
    ``,
    `Generated by \`npm run eval:chunking\` on ${new Date().toISOString().slice(0, 10)}: ${rows.length} questions over ${FIXTURES.length} documents, ${RUNS} run(s) each. Embeddings \`${env.VOYAGE_EMBED_MODEL}\`, reranker \`${env.VOYAGE_RERANK_MODEL}\` (cutoff ${env.RERANK_MIN_SCORE}), answers \`${env.ANTHROPIC_MODEL}\`.`,
    ``,
    `"Complete evidence" means one retrieved chunk holds everything needed to answer: for table questions, the row *and*`,
    `the column header that says what its numbers mean.`,
    ``,
    ...summary(rows, "All documents"),
    ...FIXTURES.flatMap((fx) => summary(rows.filter((r) => r.fixture === fx.file), fx.file, chunkCounts[fx.file])),
    `## Per question (first run)`,
    ``,
    `| Document | Kind | Question | ${CHUNKERS.join(" | ")} |`,
    `|---|---|---|${CHUNKERS.map(() => "---").join("|")}|`,
  ];
  const cell = (s: Score) => `${s.correct ? "✅" : s.wrong ? "❌ wrong:" : "⚪ not found"}${s.evidence ? "" : " (evidence split)"} ${s.answer.replace(/\|/g, "\\|")}`;
  for (const r of rows) lines.push(`| ${r.fixture} | ${r.q.kind} | ${r.q.q} | ${CHUNKERS.map((n) => cell(r.scores[n]![0]!)).join(" | ")} |`);

  const out = lines.join("\n") + "\n";
  await fs.writeFile(path.join(ROOT, "docs/chunking-eval.md"), out);
  console.log("\n" + out.split("## Per question")[0]);
  console.log("Full results: docs/chunking-eval.md");
}

await main();
