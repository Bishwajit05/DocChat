// `npm run calibrate -- <email>`: prints rerank scores for answerable vs unanswerable questions
// against a user's documents, to choose RERANK_MIN_SCORE. Uses retrieve() with the cutoff disabled.
import { pool } from "../db/pool.js";
import { retrieve } from "../services/retrieve.js";

const email = process.argv[2];
if (!email) throw new Error("usage: calibrate <email>");

// [question, should the handbook answer it?]
const QUESTIONS: [string, boolean][] = [
  ["How many days of PTO do full-time employees get?", true],
  ["What is the daily hotel limit?", true],
  ["Who approves flights?", true],
  ["How much is the equipment stipend for remote work?", true],
  ["What is the unit price of SKU-1042?", true],
  ["How much stock is there of Flange model 59?", true],
  ["Where do I send payroll questions?", true],
  ["What does section 3.2(b) say?", true],
  ["How many days a week can I work from home?", true],
  ["Can I carry over unused vacation?", true],
  ["What is the dental insurance coverage limit?", false],
  ["What is the company's parental leave policy?", false],
  ["Who is the CEO of Acme?", false],
  ["What is the capital of France?", false],
  ["How do I reset my laptop password?", false],
  ["What is the 401k match percentage?", false],
  ["What is the price of SKU-9999?", false],
  ["What is the per diem for international travel in Japan?", false],
];

const { rows } = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
const userId = rows[0]?.id;
if (!userId) throw new Error("no such user");

const best: { q: string; answerable: boolean; score: number; top: string }[] = [];
for (const [q, answerable] of QUESTIONS) {
  const r = await retrieve(userId, q, { minScore: -1, topK: 3 });
  const top = r[0];
  best.push({ q, answerable, score: top?.rerankScore ?? 0, top: (top?.content ?? "").replace(/\s+/g, " ").slice(0, 70) });
}
for (const b of best.sort((a, z) => z.score - a.score)) {
  console.log(`${b.answerable ? "ANSWERABLE  " : "UNANSWERABLE"} ${b.score.toFixed(3)}  ${b.q.padEnd(58)} | ${b.top}`);
}
const minAns = Math.min(...best.filter((b) => b.answerable).map((b) => b.score));
const maxUn = Math.max(...best.filter((b) => !b.answerable).map((b) => b.score));
console.log(`\nlowest answerable: ${minAns.toFixed(3)}   highest unanswerable: ${maxUn.toFixed(3)}`);
await pool.end();
