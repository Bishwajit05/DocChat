// `npm run eval:router`: how well the router understands questions, against labelled cases, compared with the
// pattern matcher it replaced. Needs ANTHROPIC_API_KEY only (no database, no documents). Costs well under 5 cents.
// Writes docs/eval/router-eval.md.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fallbackRoute, routeQuestion, ROUTER_MODEL, type Intent, type Route } from "../services/router.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const TWO = ["handbook-v1", "sales-report"];
const ONE = ["handbook-v1"];

type Turn = { role: "user" | "assistant"; content: string };
type Case = {
  q: string;
  intent: Intent;
  titles?: string[];
  /** Documents the router must name (exact set). Omitted: not checked. */
  docs?: string[];
  /** Each pattern must match at least one of the router's queries (follow-ups resolved, parts split). */
  queries?: RegExp[];
  minQueries?: number;
  history?: Turn[];
  note?: string;
};

const PTO: Turn[] = [
  { role: "user", content: "How many PTO days do full-time employees get?" },
  { role: "assistant", content: "Full-time employees get 15 days of PTO per calendar year. [1]" },
];
const STORE: Turn[] = [
  { role: "user", content: "What were Store 1012's sales in Q3 2025?" },
  { role: "assistant", content: "Store 1012 had $18,200 in Q3 2025. [1]" },
];
const LIST: Turn[] = [
  { role: "user", content: "What documents do I have?" },
  { role: "assistant", content: "You have 2 documents, 2 searchable:\n- **handbook-v1** (version 1, 3 pages)\n- **sales-report** (version 1, 3 pages)" },
];

const CASES: Case[] = [
  // Whole-document questions, including the two a user reported.
  { q: "what is this pdf is about?", intent: "overview", titles: ONE, docs: ["handbook-v1"], note: "reported" },
  { q: "Can you give me a summary about the pdf?", intent: "overview", titles: ONE, docs: ["handbook-v1"], note: "reported" },
  { q: "Summarize the sales report", intent: "overview", docs: ["sales-report"] },
  { q: "What's the gist of the handbook?", intent: "overview", docs: ["handbook-v1"] },
  // Naming every document and naming none mean the same here: the overview covers all of them either way.
  { q: "give me an overview of all my documents", intent: "overview", docs: TWO, note: "all documents" },
  { q: "What are the key takeaways from the report?", intent: "overview", docs: ["sales-report"] },
  { q: "tl;dr of the handbook", intent: "overview", docs: ["handbook-v1"] },
  { q: "What kind of document is sales-report?", intent: "overview", docs: ["sales-report"] },
  { q: "Explain what this file covers", intent: "overview", titles: ONE, docs: ["handbook-v1"] },
  { q: "Main points please", intent: "overview", titles: ONE },
  { q: "summarize the second one", intent: "overview", history: LIST, docs: ["sales-report"], note: "follow-up" },
  // Specific questions, including topic summaries that must still search.
  { q: "How many PTO days do I get?", intent: "lookup" },
  { q: "Summarize the travel policy", intent: "lookup", queries: [/travel/i], note: "topic, not the whole document" },
  { q: "What does the handbook say about remote work?", intent: "lookup", queries: [/remote/i] },
  { q: "What were Store 1012's Q3 2025 sales?", intent: "lookup", queries: [/1012/] },
  { q: "Which store had the highest Q4 sales?", intent: "lookup" },
  { q: "What's the hotel limit and who approves flights?", intent: "lookup", queries: [/hotel/i, /flight/i], minQueries: 2, note: "two parts" },
  { q: "Tell me about the PTO policy", intent: "lookup", queries: [/PTO|paid time off/i] },
  { q: "What is the capital of France?", intent: "lookup", note: "off-topic: searched, then 'not found'" },
  { q: "Explain the expense reimbursement rules", intent: "lookup", queries: [/expense|reimburs/i] },
  { q: "What's in the Q3 2025 column for Store 1074?", intent: "lookup", queries: [/1074/] },
  { q: "Compare Q1 and Q4 sales for Store 1031", intent: "lookup", queries: [/1031/] },
  { q: "Is my expense report approved?", intent: "lookup" },
  { q: "What is SKU-1042's price?", intent: "lookup", queries: [/SKU-?1042/i] },
  { q: "What's the unit price of SKU-1007 and how many SKU-1043 are in stock?", intent: "lookup", queries: [/1007/, /1043/], minQueries: 2, note: "two parts" },
  { q: "and how many carry over?", intent: "lookup", history: PTO, queries: [/carr(y|ied)[ -]?over/i], note: "follow-up" },
  { q: "what about Q4?", intent: "lookup", history: STORE, queries: [/1012/], note: "follow-up" },
  // The document list.
  { q: "What documents do I have?", intent: "library" },
  { q: "How many files have I uploaded?", intent: "library" },
  { q: "Is my sales report still processing?", intent: "library" },
  { q: "List my documents", intent: "library" },
  { q: "Do I have any PDFs?", intent: "library" },
  // Greetings and the assistant itself.
  { q: "hi", intent: "chat" },
  { q: "Thanks!", intent: "chat" },
  { q: "What can you do?", intent: "chat" },
  { q: "hello, how are you?", intent: "chat" },
  { q: "who are you?", intent: "chat" },
  { q: "ok great", intent: "chat" },
];

type Row = { c: Case; model: Route; fallback: Route; ms: number; intentOk: boolean; docsOk: boolean | null; queriesOk: boolean | null };

function check(c: Case, r: Route) {
  const intentOk = r.intent === c.intent;
  const docsOk = c.docs ? JSON.stringify([...r.documents].sort()) === JSON.stringify([...c.docs].sort()) : null;
  const queriesOk =
    c.queries || c.minQueries
      ? (c.queries ?? []).every((re) => r.queries.some((q) => re.test(q))) && r.queries.length >= (c.minQueries ?? 1)
      : null;
  return { intentOk, docsOk, queriesOk };
}

async function main() {
  const rows: Row[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < CASES.length) {
        const c = CASES[next++]!;
        const t0 = Date.now();
        const model = await routeQuestion(c.q, c.history ?? [], c.titles ?? TWO);
        const ms = Date.now() - t0;
        rows.push({ c, model, fallback: fallbackRoute(c.q), ms, ...check(c, model) });
      }
    }),
  );
  rows.sort((a, b) => CASES.indexOf(a.c) - CASES.indexOf(b.c));

  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");
  const intents: Intent[] = ["overview", "lookup", "library", "chat"];
  const fellBack = rows.filter((r) => r.model.by === "fallback").length;
  const docsRows = rows.filter((r) => r.docsOk !== null);
  const qRows = rows.filter((r) => r.queriesOk !== null);
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  const L: string[] = [];
  L.push(`# Router eval`, ``);
  L.push(`Generated by \`npm run eval:router\` on ${new Date().toISOString().slice(0, 10)}. Router model: \`${ROUTER_MODEL}\`. ${CASES.length} labelled questions.`, ``);
  L.push(`| | Router (${ROUTER_MODEL}) | Patterns (the fallback) |`, `|---|---|---|`);
  L.push(`| **Right intent, all questions** | **${rows.filter((r) => r.intentOk).length}/${rows.length}** | ${rows.filter((r) => r.fallback.intent === r.c.intent).length}/${rows.length} |`);
  for (const i of intents) {
    const rs = rows.filter((r) => r.c.intent === i);
    L.push(`| Right intent: ${i} | ${rs.filter((r) => r.intentOk).length}/${rs.length} | ${rs.filter((r) => r.fallback.intent === i).length}/${rs.length}${i === "library" || i === "chat" ? " (can't)" : ""} |`);
  }
  L.push(`| Named the right document(s) | ${docsRows.filter((r) => r.docsOk).length}/${docsRows.length} | – |`);
  L.push(`| Search queries right (follow-ups resolved, parts split) | ${qRows.filter((r) => r.queriesOk).length}/${qRows.length} | ${qRows.filter((r) => check(r.c, r.fallback).queriesOk).length}/${qRows.length} |`);
  L.push(`| Fell back to patterns (error or timeout) | ${fellBack} | – |`);
  L.push(`| Router time, median / slowest | ${times[Math.floor(times.length / 2)]} ms / ${times.at(-1)} ms | 0 ms |`, ``);
  L.push(`## Every question`, ``, `| Question | Expected | Router | Documents | Queries | Patterns | Note |`, `|---|---|---|---|---|---|---|`);
  const mark = (ok: boolean | null) => (ok === null ? "" : ok ? "✅" : "❌");
  for (const r of rows) {
    const q = (r.c.history ? `(after: "${r.c.history[0]!.content}") ` : "") + r.c.q;
    L.push(
      `| ${q.replace(/\|/g, "\\|")} | ${r.c.intent} | ${mark(r.intentOk)} ${r.model.intent} | ${mark(r.docsOk)} ${r.model.documents.join(", ")} | ${mark(r.queriesOk)} ${r.model.queries.join(" · ").replace(/\|/g, "\\|")} | ${r.fallback.intent === r.c.intent ? "✅" : "❌"} ${r.fallback.intent} | ${r.c.note ?? ""} |`,
    );
  }
  const md = L.join("\n") + "\n";
  await fs.mkdir(path.join(ROOT, "docs/eval"), { recursive: true });
  await fs.writeFile(path.join(ROOT, "docs/eval/router-eval.md"), md);
  console.log(md);
}

await main();
