"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { DOCUMENTS_UPDATED } from "@/components/ProcessingNotifier";
import { api, ApiError, type User } from "@/lib/api";
import { ask } from "@/lib/chat";
import type { ChatMessage, Citation, Conversation, ConversationSummary, DocumentRow } from "@/lib/types";

const ABSTAIN_REASON: Record<string, string> = {
  no_evidence: "Nothing in your documents matched this question closely enough.",
  not_found: "The closest passages in your documents don't answer it.",
  unsupported: "A draft answer couldn't be fully backed by your documents, so it was withheld.",
};

type Pending = { question: string; draft: string; sources: number | null };

export default function ChatPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [readyDocs, setReadyDocs] = useState<number | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const onAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      else throw err;
    },
    [router],
  );

  const loadConversations = useCallback(async () => {
    setConversations(await api<ConversationSummary[]>("/chat/conversations"));
  }, []);

  const openConversation = useCallback(async (id: string) => {
    try {
      setActive(await api<Conversation>(`/chat/conversations/${id}`));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setActive(null);
      else throw err;
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        setUser(await api<User>("/auth/me"));
        const docs = await api<DocumentRow[]>("/documents");
        setReadyDocs(docs.filter((d) => d.current).length);
        await loadConversations();
      } catch (err) {
        onAuthError(err);
      }
    })();
  }, [loadConversations, onAuthError]);

  // A document that finishes processing while this page is open becomes searchable here at once.
  useEffect(() => {
    const onUpdated = async () => {
      try {
        setReadyDocs((await api<DocumentRow[]>("/documents")).filter((d) => d.current).length);
      } catch (err) {
        onAuthError(err);
      }
    };
    window.addEventListener(DOCUMENTS_UPDATED, onUpdated);
    return () => window.removeEventListener(DOCUMENTS_UPDATED, onUpdated);
  }, [onAuthError]);

  // Sources are read live from the server. Re-read when the tab regains focus, so a document deleted or
  // replaced elsewhere stops showing its text here.
  useEffect(() => {
    const onFocus = () => {
      if (active && !pending) openConversation(active.id).catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, pending, openConversation]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [active?.messages.length, pending?.draft]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || pending) return;
    setQuestion("");
    setError(null);
    setPending({ question: q, draft: "", sources: null });
    const controller = new AbortController();
    abortRef.current = controller;
    let convId = active?.id ?? null;
    try {
      await ask(
        q,
        convId,
        {
          onConversation: (id) => {
            convId = id;
          },
          onSources: (count) => setPending((p) => p && { ...p, sources: count }),
          onDelta: (text) => setPending((p) => p && { ...p, draft: p.draft + text }),
          onFinal: (message) => {
            const userMsg: ChatMessage = {
              id: `local-${message.id}`,
              role: "user",
              content: q,
              abstained: false,
              createdAt: message.createdAt,
              citations: [],
            };
            setActive((a) => ({
              id: convId!,
              title: a?.title ?? q.slice(0, 80),
              messages: [...(a?.id === convId ? a.messages : []), userMsg, message],
            }));
          },
        },
        controller.signal,
      );
      await loadConversations();
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status === 401) return router.replace("/login");
      setError(err instanceof Error ? err.message : "Something went wrong");
      setQuestion(q);
    } finally {
      setPending(null);
      abortRef.current = null;
    }
  }

  function newChat() {
    abortRef.current?.abort();
    setActive(null);
    setError(null);
  }

  async function removeConversation(id: string) {
    if (!confirm("Delete this conversation?")) return;
    await api(`/chat/conversations/${id}`, { method: "DELETE" });
    if (active?.id === id) setActive(null);
    await loadConversations();
  }

  if (!user) return null;
  return (
    <main className="flex h-dvh w-full">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-200 p-3 md:flex dark:border-zinc-800">
        <button
          onClick={newChat}
          className="mb-3 rounded-md bg-zinc-900 px-3 py-2 text-sm text-white dark:bg-white dark:text-black"
        >
          New chat
        </button>
        <nav className="flex-1 space-y-0.5 overflow-y-auto text-sm">
          {conversations.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center rounded-md ${active?.id === c.id ? "bg-zinc-100 dark:bg-zinc-800" : "hover:bg-zinc-50 dark:hover:bg-zinc-900"}`}
            >
              <button onClick={() => !pending && openConversation(c.id)} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left">
                {c.title || "Untitled"}
              </button>
              <button
                onClick={() => removeConversation(c.id)}
                aria-label="Delete conversation"
                className="px-2 text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-red-600"
              >
                ×
              </button>
            </div>
          ))}
        </nav>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-zinc-200 px-6 py-3 text-sm dark:border-zinc-800">
          <div className="flex items-center gap-4">
            <span className="font-semibold">Ask your documents</span>
            <Link href="/documents" className="underline">
              Documents{readyDocs != null ? ` (${readyDocs})` : ""}
            </Link>
          </div>
          <span className="text-zinc-500">{user.email}</span>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-3xl space-y-6">
            {!active && !pending && (
              <EmptyState readyDocs={readyDocs} />
            )}
            {active?.messages.map((m) =>
              m.role === "user" ? <UserBubble key={m.id} text={m.content} /> : <AssistantMessage key={m.id} message={m} />,
            )}
            {pending && (
              <>
                <UserBubble text={pending.question} />
                <div className="text-sm text-zinc-500">
                  {pending.sources == null
                    ? "Searching your documents…"
                    : pending.sources === 0
                      ? "No matching passages."
                      : `Reading ${pending.sources} passage${pending.sources === 1 ? "" : "s"}…`}
                </div>
                {pending.draft && (
                  <p className="whitespace-pre-wrap leading-relaxed text-zinc-700 dark:text-zinc-300">{pending.draft}</p>
                )}
              </>
            )}
            {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
            <div ref={bottomRef} />
          </div>
        </div>

        <form onSubmit={submit} className="border-t border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div className="mx-auto flex max-w-3xl gap-2">
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder={readyDocs === 0 ? "Upload a document first" : "Ask a question about your documents"}
              disabled={readyDocs === 0}
              className="min-h-10 flex-1 resize-none rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm disabled:opacity-50 dark:border-zinc-700"
            />
            <button
              disabled={!question.trim() || !!pending || readyDocs === 0}
              className="rounded-md bg-zinc-900 px-4 text-sm text-white disabled:opacity-40 dark:bg-white dark:text-black"
            >
              {pending ? "Answering…" : "Ask"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}

function EmptyState({ readyDocs }: { readyDocs: number | null }) {
  if (readyDocs === 0)
    return (
      <div className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
        You have no searchable documents yet. <Link href="/documents" className="underline">Upload one</Link> to start asking.
      </div>
    );
  return (
    <div className="pt-16 text-center text-sm text-zinc-500">
      Answers come only from your documents, with the page each fact came from. If the answer isn&apos;t there, you&apos;ll be told.
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-zinc-100 px-4 py-2 dark:bg-zinc-800">{text}</p>
    </div>
  );
}

function pageLabel(c: Citation) {
  if (c.pageStart == null) return null;
  return c.pageEnd && c.pageEnd !== c.pageStart ? `pp. ${c.pageStart}–${c.pageEnd}` : `p. ${c.pageStart}`;
}

function AssistantMessage({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState<number | null>(null);
  if (message.abstained)
    return (
      <div className="rounded-lg border border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <p className="font-medium">{message.content}</p>
        {message.reason && <p className="mt-1 text-sm text-zinc-500">{ABSTAIN_REASON[message.reason]}</p>}
      </div>
    );

  // Light formatting: "- " bullet lines, **bold**, and [n] markers as buttons that open the matching source.
  const inline = (text: string, key: string) =>
    text.split(/(\[\d+\]|\*\*[^*\n]+\*\*)/g).map((part, i) => {
      const m = /^\[(\d+)\]$/.exec(part);
      if (m) {
        const n = Number(m[1]);
        return (
          <button
            key={`${key}-${i}`}
            onClick={() => setOpen(open === n ? null : n)}
            className={`mx-0.5 rounded px-1 align-super text-[0.7em] font-medium ${open === n ? "bg-blue-600 text-white" : "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"}`}
          >
            {n}
          </button>
        );
      }
      if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong>;
      return <Fragment key={`${key}-${i}`}>{part}</Fragment>;
    });

  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of message.content.split("\n")) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (!line.trim()) continue;
    const last = blocks.at(-1);
    if (bullet) {
      if (last?.list) last.lines.push(bullet[1]!);
      else blocks.push({ list: true, lines: [bullet[1]!] });
    } else blocks.push({ list: false, lines: [line] });
  }

  return (
    <div>
      <div className="space-y-2 leading-relaxed">
        {blocks.map((b, i) =>
          b.list ? (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {b.lines.map((l, j) => (
                <li key={j}>{inline(l, `${i}-${j}`)}</li>
              ))}
            </ul>
          ) : (
            <p key={i}>{inline(b.lines[0]!, `${i}`)}</p>
          ),
        )}
      </div>
      {message.citations.length > 0 && (
        <ol className="mt-3 space-y-1.5 text-sm">
          {message.citations.map((c) => (
            <li key={c.marker}>
              <button
                onClick={() => setOpen(open === c.marker ? null : c.marker)}
                className="flex w-full items-baseline gap-2 text-left text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                <span className="font-medium text-blue-700 dark:text-blue-300">[{c.marker}]</span>
                {c.removed ? (
                  <span className="italic">Source removed (document deleted or replaced)</span>
                ) : (
                  <span>
                    {c.documentTitle} · v{c.versionNo}
                    {pageLabel(c) ? ` · ${pageLabel(c)}` : ""}
                  </span>
                )}
              </button>
              {open === c.marker && !c.removed && c.quote && (
                <blockquote className="mt-1.5 ml-6 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border-l-4 border-blue-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-700 dark:border-blue-800 dark:bg-zinc-900 dark:text-zinc-300">
                  {c.quote}
                </blockquote>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
