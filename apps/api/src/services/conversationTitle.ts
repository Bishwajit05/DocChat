// A short title for a new conversation, written by Haiku from its first question, for the history sidebar.
// Falls back to the question itself if the model is unavailable, slow, or returns something odd.
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env.js";
import { anthropicClient } from "../lib/anthropic.js";
import { logger } from "../lib/logger.js";

const client = anthropicClient();
const TIMEOUT_MS = 5000;

const SYSTEM = `Write a title for a chat that starts with the user's question below, for a list of past chats.
2 to 6 words, sentence case, no quotes, no trailing punctuation, no emoji. Name the topic, not the act of asking
("PTO carry-over rules", not "Question about PTO"). For a greeting, write "Getting started".`;

/** The question itself, cut at a word boundary: the title when no model is used. */
export function fallbackTitle(question: string): string {
  const q = question.replace(/\s+/g, " ").trim();
  if (q.length <= 60) return q;
  const cut = q.slice(0, 60);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 30 ? cut.lastIndexOf(" ") : 60)}…`;
}

export function cleanTitle(raw: string, question: string): string {
  const t = raw
    .replace(/[\r\n]+/g, " ")
    .replace(/^["'“”‘’\s]+|["'“”‘’.\s]+$/g, "")
    .trim();
  return t.length >= 2 && t.length <= 80 ? t : fallbackTitle(question);
}

export async function conversationTitle(question: string): Promise<string> {
  if (!client) return fallbackTitle(question);
  try {
    const r = await client.messages.create(
      {
        model: env.SUMMARY_MODEL,
        max_tokens: 40,
        thinking: { type: "disabled" },
        system: SYSTEM,
        messages: [{ role: "user", content: `<question>\n${question}\n</question>` }],
      },
      { timeout: TIMEOUT_MS, maxRetries: 0 },
    );
    const text = r.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
    return cleanTitle(text, question);
  } catch (err) {
    logger.warn({ err: (err as Error).name }, "conversation title failed; using the question"); // never the text
    return fallbackTitle(question);
  }
}
