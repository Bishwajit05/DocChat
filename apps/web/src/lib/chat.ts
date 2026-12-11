import { ApiError } from "./api";
import type { ChatMessage, Intent } from "./types";

export type AskHandlers = {
  onConversation: (id: string) => void;
  onRoute?: (intent: Intent, documents: number) => void;
  onSources: (count: number) => void;
  onDelta: (text: string) => void;
  onFinal: (message: ChatMessage, conversationTitle: string | null) => void;
};

/** POST a question and read the server-sent events from the response body. */
export async function ask(
  question: string,
  conversationId: string | null,
  h: AskHandlers,
  opts: { signal?: AbortSignal; documentIds?: string[] } = {},
) {
  const { signal, documentIds } = opts;
  const res = await fetch("/api/chat/ask", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      ...(conversationId ? { conversationId } : {}),
      ...(documentIds?.length ? { documentIds } : {}),
    }),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, data.code, data);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const event = /^event: (.*)$/m.exec(raw)?.[1];
      const data = /^data: (.*)$/m.exec(raw)?.[1];
      if (!event || data === undefined) continue;
      const payload = JSON.parse(data);
      if (event === "meta") h.onConversation(payload.conversationId);
      else if (event === "route") h.onRoute?.(payload.intent, payload.documents);
      else if (event === "sources") h.onSources(payload.count);
      else if (event === "delta") h.onDelta(payload.text);
      else if (event === "final") {
        finished = true;
        h.onFinal(payload.message, payload.conversationTitle ?? null);
      } else if (event === "error") throw new ApiError(500, payload.error);
    }
  }
  if (!finished) throw new ApiError(500, "The answer was interrupted. Please try again.");
}
