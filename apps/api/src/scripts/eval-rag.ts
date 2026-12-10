// `npm run eval:rag`: end-to-end RAG eval over the running stack, after the Hugging Face RAG-evaluation cookbook.
//
//   1. Uploads the test documents through the real API as a fresh user and waits for ingestion.
//   2. Questions: the hand-written set (known answers) + generated ones (docs/eval/generated-questions.json;
//      regenerate with --generate). Generated = written by Sonnet from whole pages, checked word for word, filtered by Haiku.
//   3. Runs every question under several retrieval settings through the app's real retrieve() and answer step.
//   4. Grades each answer with Sonnet (correct / partial / wrong / declined; "not found" needs no grading), checks
//      every cited claim against its passage, and checks the grader against the hand-written answers.
//
// Writes docs/eval/rag-eval.md (the report), docs/eval/rag-eval.html (the same report as one standalone page, to share)
// and docs/eval/rag-eval-results.json (every answer and grade).
// Options: --name=NAME  --generate  --runs=N  --limit=N (first N questions, for a smoke test)  --configs=a,b  --concurrency=N
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, withUser } from "../db/pool.js";
import { env } from "../env.js";
import { generateQuestions, type GeneratedQuestion, type GenerationStats, type Page } from "../eval/generate.js";
import { checkCitations, citedClaims, FILTER_MODEL, gradeAnswer, GRADER_MODEL, type Support } from "../eval/judge.js";
import { markdownToHtml } from "../eval/html.js";
import { FIXTURES, REFERENCES } from "../eval/questions.js";
import { answerFromChunks } from "../services/answer.js";
import { retrieve, type RetrieveOptions } from "../services/retrieve.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const OUT = path.join(ROOT, "docs/eval");
const GENERATED = path.join(OUT, "generated-questions.json");
const API = process.env.API_URL ?? `http://localhost:${env.API_PORT}`;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const RUNS = Number(arg("runs") ?? 1);
const LIMIT = arg("limit") ? Number(arg("limit")) : undefined;
const CONCURRENCY = Number(arg("concurrency") ?? 4);
const REGENERATE = process.argv.includes("--generate");
/** Output name: docs/eval/<NAME>.md, .html and -results.json. Lets runs with different models sit side by side. */
const NAME = arg("name") ?? "rag-eval";

const ALL_CONFIGS: { key: string; label: string; opts: RetrieveOptions }[] = [
  { key: "default", label: "Hybrid + reranker, cutoff 0.5 (app default)", opts: {} },
  { key: "cutoff-0.3", label: "Cutoff 0.3", opts: { minScore: 0.3 } },
  { key: "cutoff-0.7", label: "Cutoff 0.7", opts: { minScore: 0.7 } },
  { key: "no-rerank", label: "No reranker (so no cutoff)", opts: { rerank: false } },
  { key: "vector-only", label: "Vector search only", opts: { search: "vector" } },
  { key: "keyword-only", label: "Keyword search only", opts: { search: "keyword" } },
];
const CONFIGS = arg("configs") ? ALL_CONFIGS.filter((c) => arg("configs")!.split(",").includes(c.key)) : ALL_CONFIGS;

type EvalQuestion = { id: string; source: "hand-written" | "generated"; document: string; kind: string; q: string; reference: string | null; pattern?: RegExp };
type Outcome = "correct" | "partial" | "wrong" | "abstained" | "declined";
type Result = {
  config: string;
  run: number;
  questionId: string;
  answer: string;
  abstained: boolean;
  abstainReason?: string;
  /** When the grounding check withheld an answer: the draft and why, for a human to read. */
  withheld?: { draft: string; citations: number; invalid: number; unsupportedNumbers: string[] };
  passages: number;
  citations: { marker: number; document: string; page: number | null; quote: string }[];
  outcome: Outcome;
  graderReason?: string;
  patternOutcome?: Outcome;
  claims: { claim: string; marker: number; support: Support; reason: string }[];
};

// ---------- setup: a fresh user with the test documents ----------
async function setupUser(): Promise<{ userId: string; cleanup: () => Promise<void> }> {
  let cookie = "";
  const call = async (method: string, p: string, body?: BodyInit, json = false) => {
    const res = await fetch(`${API}/api${p}`, { method, body, headers: { cookie, ...(json ? { "content-type": "application/json" } : {}) } });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const email = `rag-eval-${Date.now().toString(36)}@eval.test`;
  const signup = await call("POST", "/auth/signup", JSON.stringify({ email, password: "rag-eval-password-1" }), true);
  if (signup.status !== 201) throw new Error(`signup failed at ${API}: ${signup.status}. Is the stack running?`);
  for (const fx of FIXTURES) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(await fs.readFile(path.join(ROOT, "fixtures", fx.file)))]), fx.file);
    const up = await call("POST", "/documents", form);
    if (up.status !== 202) throw new Error(`upload of ${fx.file} failed: ${JSON.stringify(up.json)}`);
  }
  const deadline = Date.now() + 300_000;
  for (;;) {
    const { json } = await call("GET", "/documents");
    if (json.some((d: any) => d.pending?.status === "failed")) throw new Error("ingestion failed");
    if (json.length === FIXTURES.length && json.every((d: any) => d.current && !d.pending)) break;
    if (Date.now() > deadline) throw new Error("ingestion timed out");
    await new Promise((r) => setTimeout(r, 2000));
  }
  const cleanup = async () => {
    const { json } = await call("GET", "/documents");
    for (const d of json ?? []) await call("DELETE", `/documents/${d.id}`);
  };
  return { userId: signup.json.id as string, cleanup };
}

/** Page text for question generation: the user's chunks regrouped by page, in reading order. */
async function pagesFor(userId: string): Promise<{ pages: Page[]; full: Record<string, string> }> {
  const rows = await withUser(userId, async (db) =>
    (
      await db.query<{ title: string; page: number; content: string }>(
        `SELECT d.title, coalesce(c.page_start, 1) AS page, c.content
           FROM chunks c JOIN documents d ON d.id = c.document_id
          WHERE c.user_id = $1 ORDER BY d.title, c.ordinal`,
        [userId],
      )
    ).rows,
  );
  const pages = new Map<string, Page>();
  const full: Record<string, string> = {};
  for (const r of rows) {
    const k = `${r.title}#${r.page}`;
    if (!pages.has(k)) pages.set(k, { document: r.title, page: r.page, text: "" });
    pages.get(k)!.text += `${r.content}\n\n`;
    full[r.title] = (full[r.title] ?? "") + `${r.content}\n\n`;
  }
  return { pages: [...pages.values()], full };
}

async function loadQuestions(userId: string): Promise<{ questions: EvalQuestion[]; generation: { generatedAt: string; stats: GenerationStats } | null }> {
  const hand: EvalQuestion[] = FIXTURES.flatMap((fx) =>
    fx.questions.map((q, i) => ({
      id: `${fx.title}-hand-${i + 1}`,
      source: "hand-written" as const,
      document: fx.title,
      kind: q.kind,
      q: q.q,
      reference: q.answer ? (REFERENCES[q.q] ?? null) : null,
      pattern: q.answer ?? undefined,
    })),
  );
  let file: { generatedAt: string; stats: GenerationStats; questions: GeneratedQuestion[] } | null = null;
  if (REGENERATE) {
    console.log("Generating questions from pages (Sonnet), filtering (Haiku)…");
    const { pages, full } = await pagesFor(userId);
    const g = await generateQuestions(pages, full);
    file = { generatedAt: new Date().toISOString(), stats: g.stats, questions: g.questions };
    await fs.mkdir(OUT, { recursive: true });
    await fs.writeFile(GENERATED, JSON.stringify(file, null, 2) + "\n");
    console.log(`  ${JSON.stringify(g.stats)}`);
  } else {
    file = JSON.parse(await fs.readFile(GENERATED, "utf8").catch(() => "null"));
    if (!file) console.log("No generated questions yet (run with --generate). Using the hand-written set only.");
  }
  const generated: EvalQuestion[] = (file?.questions ?? []).map((g) => ({
    id: g.id,
    source: "generated",
    document: g.document,
    kind: g.reference === null ? "not in document" : "generated",
    q: g.q,
    reference: g.reference,
  }));
  const all = [...hand, ...generated];
  return { questions: LIMIT !== undefined ? all.slice(0, LIMIT) : all, generation: file ? { generatedAt: file.generatedAt, stats: file.stats } : null };
}

// ---------- one question under one setting ----------
async function evaluate(userId: string, q: EvalQuestion, config: (typeof ALL_CONFIGS)[number], run: number): Promise<Result> {
  const chunks = await retrieve(userId, q.q, config.opts);
  let withheld: Result["withheld"];
  const r = await answerFromChunks(q.q, chunks, [], {}, { onWithheld: (w) => (withheld = w) });
  const answerable = q.reference !== null;
  const base: Result = {
    config: config.key,
    run,
    questionId: q.id,
    answer: r.text,
    abstained: r.abstained,
    abstainReason: r.reason,
    withheld,
    passages: chunks.length,
    citations: r.citations.map((c) => ({ marker: c.marker, document: c.documentTitle, page: c.pageStart, quote: c.quote })),
    outcome: answerable ? "abstained" : "declined",
    claims: [],
  };
  if (r.abstained) return base;

  const g = await gradeAnswer(q.q, q.reference, r.text);
  let outcome: Outcome = g.grade === "declined" ? (answerable ? "abstained" : "declined") : g.grade;
  if (!answerable && (outcome === "correct" || outcome === "partial")) outcome = "wrong";
  const patternOutcome: Outcome | undefined = q.pattern ? (q.pattern.test(r.text) ? "correct" : "wrong") : q.source === "hand-written" ? "wrong" : undefined;

  const pairs = citedClaims(r.text).flatMap((c) =>
    c.markers.map((m) => {
      const cite = r.citations.find((x) => x.marker === m);
      const passage = chunks.find((x) => x.chunkId === cite?.chunkId)?.content ?? "";
      const chunk = chunks.find((x) => x.chunkId === cite?.chunkId);
      const source = chunk ? `${chunk.documentTitle} (version ${chunk.versionNo}, page ${chunk.pageStart})` : undefined;
      return { claim: c.claim, marker: m, passage, source };
    }),
  );
  const checks = await checkCitations(pairs.map((p) => ({ claim: p.claim, passage: p.passage, source: p.source })));
  return {
    ...base,
    outcome,
    graderReason: g.reason,
    patternOutcome,
    claims: pairs.map((p, i) => ({ claim: p.claim, marker: p.marker, support: checks[i]!.support, reason: checks[i]!.reason })),
  };
}

async function inPool<T>(tasks: (() => Promise<T>)[], limit: number, onDone: () => void): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]!();
        onDone();
      }
    }),
  );
  return out;
}

// ---------- report ----------
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");
const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

function report(questions: EvalQuestion[], results: Result[], generation: { generatedAt: string; stats: GenerationStats } | null): string {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const qOf = (r: Result) => byId.get(r.questionId)!;
  const answerable = (r: Result) => qOf(r).reference !== null;
  const count = (rs: Result[], o: Outcome) => rs.filter((r) => r.outcome === o).length;
  const hand = questions.filter((q) => q.source === "hand-written");
  const gen = questions.filter((q) => q.source === "generated");

  const L: string[] = [];
  L.push(`# RAG eval: answers by \`${env.ANTHROPIC_MODEL}\`, graded by \`${GRADER_MODEL}\``, ``);
  L.push(`Generated by \`npm run eval:rag\` on ${new Date().toISOString().slice(0, 10)}. Raw results: [${NAME}-results.json](${NAME}-results.json).`, ``);
  L.push(`- **Documents:** ${FIXTURES.map((f) => `\`${f.file}\``).join(", ")} (uploaded and ingested through the real API).`);
  L.push(`- **Questions:** ${questions.length}: ${hand.length} hand-written with known answers, ${gen.length} generated. ` +
    `${questions.filter((q) => q.reference !== null).length} answerable, ${questions.filter((q) => q.reference === null).length} not in the documents.`);
  if (generation) {
    const s = generation.stats;
    L.push(`- **Generation:** ${s.candidates} candidates written by \`${GRADER_MODEL}\` from whole pages; ${s.quoteMissing} dropped because the evidence quote wasn't on the page word for word, ${s.filteredOut} dropped by the \`${FILTER_MODEL}\` filter (grounded, standalone, realistic: all ≥ 4 of 5), ${s.duplicates} duplicates; ${s.kept} kept.`);
  }
  L.push(`- **Answers:** \`${env.ANTHROPIC_MODEL}\`, through the app's real retrieval and answer step (citations and grounding check). ${RUNS} run(s) per setting.`);
  L.push(`- **Grading:** \`${GRADER_MODEL}\` grades each answer against its reference as correct, partial, wrong or declined. An answer the app withholds as "not found" needs no grading. The grader also checks every cited claim against the passage it cites.`, ``);

  L.push(`## The headline`, ``);
  const d = results.filter((r) => r.config === "default");
  const dA = d.filter(answerable);
  const dU = d.filter((r) => !answerable(r));
  L.push(`With the app's default settings: **${count(d, "wrong")} wrong answers out of ${d.length}** (${pct(count(d, "wrong"), d.length)}). ` +
    `${count(dA, "correct")}/${dA.length} answerable questions answered correctly, ${count(dA, "abstained")} answered "not found", ` +
    `and ${count(dU, "declined")}/${dU.length} unanswerable questions correctly declined.`, ``);

  L.push(`## Settings compared`, ``);
  L.push(`| Setting | Correct | Partial | **Wrong** | "Not found" on answerable | Declined when not in doc | Cited claims supported |`);
  L.push(`|---|---|---|---|---|---|---|`);
  for (const c of CONFIGS) {
    const rs = results.filter((r) => r.config === c.key);
    const a = rs.filter(answerable);
    const u = rs.filter((r) => !answerable(r));
    const claims = rs.flatMap((r) => r.claims);
    L.push(`| ${c.label} | ${pct(count(a, "correct"), a.length)} | ${pct(count(a, "partial"), a.length)} | **${count(rs, "wrong")}** (${pct(count(rs, "wrong"), rs.length)}) | ${pct(count(a, "abstained"), a.length)} | ${pct(count(u, "declined"), u.length)} | ${pct(claims.filter((x) => x.support === "supported").length, claims.length)} |`);
  }
  L.push(``, `Answerable-question percentages are of ${questions.filter((q) => q.reference !== null).length * RUNS} answers per setting; "wrong" counts every answer, answerable or not.`, ``);

  L.push(`## Can the grader be trusted?`, ``);
  const checked = results.filter((r) => r.patternOutcome && !r.abstained);
  const agree = checked.filter((r) => (r.outcome === "correct") === (r.patternOutcome === "correct"));
  L.push(`For hand-written questions the right answer is known, so the grader's verdict can be compared with a pattern check ` +
    `(does the answer contain the known value?). Across all settings, the grader agreed on **${agree.length}/${checked.length}** ` +
    `answers (${pct(agree.length, checked.length)}). Disagreements, for a human to read:`, ``);
  const dis = checked.filter((r) => !agree.includes(r));
  if (dis.length === 0) L.push(`_None._`, ``);
  else {
    L.push(`| Setting | Question | Answer | Grader | Pattern | Grader's reason |`, `|---|---|---|---|---|---|`);
    for (const r of dis.slice(0, 30)) L.push(`| ${r.config} | ${esc(qOf(r).q)} | ${esc(r.answer).slice(0, 220)} | ${r.outcome} | ${r.patternOutcome} | ${esc(r.graderReason ?? "")} |`);
    L.push(``);
  }

  L.push(`## Default settings by question type`, ``);
  L.push(`| Source | Type | Questions | Correct | Partial | Wrong | "Not found" / declined |`, `|---|---|---|---|---|---|---|`);
  const groups = new Map<string, Result[]>();
  for (const r of d) {
    const k = `${qOf(r).source}|${qOf(r).kind}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, rs] of [...groups.entries()].sort()) {
    const [source, kind] = k.split("|");
    L.push(`| ${source} | ${kind} | ${rs.length} | ${count(rs, "correct")} | ${count(rs, "partial")} | ${count(rs, "wrong")} | ${count(rs, "abstained") + count(rs, "declined")} |`);
  }
  L.push(``);

  const listing = (title: string, rs: Result[], note: (r: Result) => string) => {
    L.push(`## ${title}`, ``);
    if (rs.length === 0) return void L.push(`_None._`, ``);
    L.push(`| Question | Reference | Answer | Why |`, `|---|---|---|---|`);
    for (const r of rs.slice(0, 40)) L.push(`| ${esc(qOf(r).q)} | ${esc(qOf(r).reference ?? "not in the documents")} | ${esc(r.answer).slice(0, 300)} | ${esc(note(r))} |`);
    L.push(``);
  };
  listing("Wrong answers (default settings)", d.filter((r) => r.outcome === "wrong"), (r) => r.graderReason ?? "");
  listing(`"Not found" on answerable questions (default settings)`, dA.filter((r) => r.outcome === "abstained"), (r) =>
    r.withheld
      ? `withheld by the grounding check (numbers not in the cited text: ${r.withheld.unsupportedNumbers.join(", ") || "none"}; invalid citations: ${r.withheld.invalid}). Draft: ${r.withheld.draft.slice(0, 300)}`
      : (r.abstainReason ?? ""));
  L.push(`## Cited claims not fully supported (default settings)`, ``);
  const weak = d.flatMap((r) => r.claims.filter((c) => c.support !== "supported").map((c) => ({ r, c })));
  if (weak.length === 0) L.push(`_None._`, ``);
  else {
    L.push(`| Question | Claim | Support | Why |`, `|---|---|---|---|`);
    for (const { r, c } of weak.slice(0, 40)) L.push(`| ${esc(qOf(r).q)} | ${esc(c.claim)} [${c.marker}] | ${c.support} | ${esc(c.reason)} |`);
    L.push(``);
  }
  return L.join("\n") + "\n";
}

async function main() {
  console.log(`Setting up an eval user at ${API}…`);
  const { userId, cleanup } = await setupUser();
  const { questions, generation } = await loadQuestions(userId);
  const tasks = CONFIGS.flatMap((c) => Array.from({ length: RUNS }, (_, run) => questions.map((q) => () => evaluate(userId, q, c, run)))).flat();
  console.log(`${questions.length} questions × ${CONFIGS.length} settings × ${RUNS} run(s) = ${tasks.length} answers`);
  let done = 0;
  const results = await inPool(tasks, CONCURRENCY, () => {
    if (++done % 25 === 0 || done === tasks.length) console.log(`  ${done}/${tasks.length}`);
  });

  await fs.mkdir(OUT, { recursive: true });
  const md = report(questions, results, generation);
  await fs.writeFile(path.join(OUT, `${NAME}.md`), md);
  await fs.writeFile(path.join(OUT, `${NAME}.html`), markdownToHtml(md, `RAG eval (${env.ANTHROPIC_MODEL})`));
  await fs.writeFile(
    path.join(OUT, `${NAME}-results.json`),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        models: { answers: env.ANTHROPIC_MODEL, grader: GRADER_MODEL, filter: FILTER_MODEL, embeddings: env.VOYAGE_EMBED_MODEL, reranker: env.VOYAGE_RERANK_MODEL },
        configs: CONFIGS,
        questions: questions.map(({ pattern, ...q }) => ({ ...q, pattern: pattern?.source })),
        results,
      },
      null,
      2,
    ) + "\n",
  );
  console.log("\n" + md.split("## Can the grader")[0]);
  console.log(`Report: docs/eval/${NAME}.md  (shareable page: docs/eval/${NAME}.html)   Raw: docs/eval/${NAME}-results.json`);

  // Delete the eval user's documents (files, chunks and vectors go with them).
  await cleanup();
  await pool.end();
}

await main();
