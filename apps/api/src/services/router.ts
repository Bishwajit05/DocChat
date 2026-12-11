// Decides what kind of question this is before anything is retrieved (one small, fast model call).
//
//   lookup    a specific fact or topic           -> hybrid search, one search per query
//   overview  what a whole document is or covers -> the document itself, in reading order
//   library   about the user's documents as a set ("what files do I have?") -> the document list
//   chat      greetings, thanks, "what can you do?" -> a fixed reply, no documents involved
//
// The router only routes: it never answers, and it sees the question, the recent conversation and the document
// titles, never document text, so a document can't steer it. If the model call fails or is slow, the pattern
// matcher (isOverviewQuestion) decides between lookup and overview, as before.
import { env } from "../env.js";
import { anthropicClient } from "../lib/anthropic.js";
import { logger } from "../lib/logger.js";
import { isOverviewQuestion } from "./retrieve.js";

export type Intent = "lookup" | "overview" | "library" | "chat";
export type Route = {
  intent: Intent;
  /** Titles (exactly as listed) of the documents the question is about; empty when it doesn't say. */
  documents: string[];
  /** 1-3 standalone search queries: follow-ups resolved, multi-part questions split. */
  queries: string[];
  /** "model" when the router decided, "fallback" when the pattern matcher did. */
  by: "model" | "fallback";
};
type Turn = { role: "user" | "assistant"; content: string };

export const ROUTER_MODEL = env.SUMMARY_MODEL; // Haiku
const TIMEOUT_MS = 4000;

const SYSTEM = `You route questions for an app that answers questions using only the user's own documents.
You never answer the question. Choose:

- lookup: anything asking for specific information, facts, numbers, rules, or about a topic or section
  ("how many PTO days?", "summarize the travel policy", "compare the hotel limits", "what does it say about X?").
  Also questions on general knowledge or anything else: the app will look in the documents and say if it isn't there.
- overview: what a whole document (or the documents) is about, covers, or a summary of it as a whole
  ("what is this pdf about?", "summarize the report", "give me the gist", "main points of the handbook").
- library: about the set of documents itself: which documents exist, how many, their versions, which are processing.
- chat: greetings, thanks, small talk, or what this assistant can do. Nothing about document content.

documents: the titles, copied exactly from the list, of documents the question refers to by name or clearly means.
Empty if it doesn't single any out. With one document, "this pdf" or "the document" means that one.

queries: for lookup, 1 to 3 standalone search queries. Resolve references to the earlier conversation
("and for contractors?" -> the full question). Split a question that asks about separate things into one query each.
Keep the user's key terms, numbers and names. For other intents, give the question itself.`;

const SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: ["lookup", "overview", "library", "chat"] },
    documents: { type: "array", items: { type: "string" } },
    queries: { type: "array", items: { type: "string" } },
  },
  required: ["intent", "documents", "queries"],
  additionalProperties: false,
};

export const fallbackRoute = (question: string): Route => ({
  intent: isOverviewQuestion(question) ? "overview" : "lookup",
  documents: [],
  queries: [question],
  by: "fallback",
});

/** Keep only what the rest of the app can trust: known titles, sensible queries. */
export function cleanRoute(raw: { intent: string; documents: string[]; queries: string[] }, question: string, titles: string[]): Route {
  const intents: Intent[] = ["lookup", "overview", "library", "chat"];
  const intent = intents.includes(raw.intent as Intent) ? (raw.intent as Intent) : "lookup";
  const known = new Map(titles.map((t) => [t.toLowerCase(), t]));
  const documents = [...new Set(raw.documents.map((d) => known.get(d.trim().toLowerCase())).filter((d): d is string => !!d))];
  const queries = [...new Set(raw.queries.map((q) => q.trim()).filter((q) => q.length > 0 && q.length <= 500))].slice(0, 3);
  return { intent, documents, queries: queries.length ? queries : [question], by: "model" };
}

const client = anthropicClient();

export async function routeQuestion(question: string, history: Turn[], titles: string[]): Promise<Route> {
  if (!client) return fallbackRoute(question);
  const recent = history.slice(-6).map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content.slice(0, 800)}`);
  const prompt = [
    `Documents (${titles.length}):\n${titles.length ? titles.map((t) => `- ${t}`).join("\n") : "(none)"}`,
    recent.length ? `Earlier conversation:\n${recent.join("\n")}` : "",
    `Question: ${question}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  try {
    const r = await client.messages.create(
      {
        model: ROUTER_MODEL,
        max_tokens: 400,
        // Routing is classification: no thinking needed, and it would only add latency before the answer starts.
        thinking: { type: "disabled" },
        system: SYSTEM,
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        messages: [{ role: "user", content: prompt }],
      },
      { timeout: TIMEOUT_MS, maxRetries: 0 },
    );
    const text = r.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return cleanRoute(JSON.parse(text), question, titles);
  } catch (err) {
    logger.warn({ err: (err as Error).name }, "router failed; using the pattern fallback"); // never the question
    return fallbackRoute(question);
  }
}
