"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Check, FileText, Loader2, RefreshCw, Sparkles, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AssistantMessage, CiteMarker, RichText, UserBubble } from "@/components/chat/Message";
import { Composer, ScopePicker } from "@/components/chat/Composer";
import { SourcesPanel } from "@/components/chat/SourcesPanel";
import { Button, cx, Sheet, Spinner } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useApp } from "@/lib/app-state";
import { ask } from "@/lib/chat";
import type { ChatMessage, Citation, Conversation, DocumentRow, Intent } from "@/lib/types";

type Pending = { question: string; draft: string; intent: Intent | null; documents: number | null; sources: number | null };
type OpenSource = { messageId: string; citation: Citation };

const wide = () => matchMedia("(min-width: 1024px)").matches;
const subscribeWide = (cb: () => void) => {
  const mq = matchMedia("(min-width: 1024px)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

export default function ChatPage() {
  const router = useRouter();
  const { docs, activeId, openConversation, refreshConversations, scope, setScope, draft, setDraft, newChatKey } = useApp();
  const [conv, setConv] = useState<Conversation | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<{ message: string; question: string } | null>(null);
  const [question, setQuestion] = useState("");
  const [source, setSource] = useState<OpenSource | null>(null);
  const isWide = useSyncExternalStore(subscribeWide, wide, () => true);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const ready = useMemo(() => docs?.filter((d) => d.current) ?? [], [docs]);
  const processing = docs?.some((d) => d.pending && d.pending.status !== "failed" && !d.current) ?? false;
  const scopeTitles = ready.filter((d) => scope.includes(d.id)).map((d) => d.title);

  useEffect(() => {
    document.title = `${conv?.title ?? "New chat"} · DocChat`;
  }, [conv?.title]);

  const load = useCallback(async (id: string, quiet = false) => {
    try {
      const c = await api<Conversation>(`/chat/conversations/${id}`);
      setConv((cur) => (quiet && cur && cur.id !== id ? cur : c));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setConv(null);
        window.history.replaceState(null, "", "/chat");
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  // Open the conversation chosen in the sidebar (or from the address). A conversation that was just created by
  // asking is already shown (conv.id is set before the address changes), so it isn't reloaded.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const toLoad = activeId && activeId !== conv?.id ? activeId : null;
  if (activeId !== shownFor) {
    setShownFor(activeId);
    if (toLoad) {
      setPending(null);
      setError(null);
      setSource(null);
      setLoading(true);
    }
  }
  useEffect(() => {
    if (!toLoad) return;
    abortRef.current?.abort();
    let cancelled = false;
    api<Conversation>(`/chat/conversations/${toLoad}`)
      .then((c) => !cancelled && setConv(c))
      .catch((err) => {
        if (!cancelled && err instanceof ApiError && err.status === 404) {
          setConv(null);
          window.history.replaceState(null, "", "/chat");
        }
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [toLoad]);

  // "New chat": clear everything and put the cursor in the question box.
  const [chatKey, setChatKey] = useState(newChatKey);
  if (chatKey !== newChatKey) {
    setChatKey(newChatKey);
    setConv(null);
    setPending(null);
    setError(null);
    setSource(null);
  }
  useEffect(() => {
    if (newChatKey === 0) return;
    abortRef.current?.abort();
    abortRef.current = null;
    inputRef.current?.focus();
  }, [newChatKey]);

  // Sources are read live; re-read when the tab regains focus so a document deleted elsewhere shows as removed.
  useEffect(() => {
    const onFocus = () => {
      if (conv && !pending) void load(conv.id, true);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [conv, pending, load]);

  // Follow the answer as it streams, unless the reader scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [conv?.messages.length, pending?.draft, pending?.sources, error]);

  const send = useCallback(
    async (text: string) => {
      const q = text.trim();
      if (!q || pending) return;
      setQuestion("");
      setError(null);
      stick.current = true;
      setPending({ question: q, draft: "", intent: null, documents: null, sources: null });
      const controller = new AbortController();
      abortRef.current = controller;
      let convId = conv?.id ?? null;
      try {
        await ask(
          q,
          convId,
          {
            onConversation: (id) => {
              if (!convId) {
                convId = id;
                setConv({ id, title: q, messages: [] });
                openConversation(id);
              }
            },
            onRoute: (intent, documents) => setPending((p) => p && { ...p, intent, documents }),
            onSources: (count) => setPending((p) => p && { ...p, sources: count }),
            onDelta: (t) => setPending((p) => p && { ...p, draft: p.draft + t }),
            onFinal: (message, title) => {
              const userMsg: ChatMessage = { id: `local-${message.id}`, role: "user", content: q, abstained: false, createdAt: message.createdAt, citations: [] };
              setConv((c) => ({
                id: convId!,
                title: title ?? c?.title ?? q,
                messages: [...(c?.id === convId ? c.messages : []), userMsg, message],
              }));
            },
          },
          { signal: controller.signal, documentIds: scope },
        );
        void refreshConversations();
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) return router.replace("/login?next=/chat");
        setError({ message: err instanceof Error ? err.message : "Something went wrong", question: q });
      } finally {
        if (abortRef.current === controller) {
          setPending(null);
          abortRef.current = null;
        }
      }
    },
    [pending, conv?.id, scope, openConversation, refreshConversations, router],
  );

  // A question chosen elsewhere (a suggestion on the Documents page) is asked as soon as we get here.
  useEffect(() => {
    if (!draft || !docs || pending) return;
    const t = setTimeout(() => {
      setDraft(null);
      void send(draft);
    }, 0);
    return () => clearTimeout(t);
  }, [draft, docs, pending, send, setDraft]);

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    if (pending) setQuestion(pending.question);
    setPending(null);
    if (conv?.id) void load(conv.id, true);
  }

  const openSource = (messageId: string, c: Citation) =>
    setSource((s) => (s && s.messageId === messageId && s.citation.marker === c.marker && isWide ? null : { messageId, citation: c }));
  const sourceMessage = source ? conv?.messages.find((m) => m.id === source.messageId) : null;

  const empty = !conv && !pending && !loading;
  const noDocs = docs !== null && ready.length === 0;
  const picker = docs ? <ScopePicker docs={docs} scope={scope} onChange={setScope} /> : null;
  const placeholder = noDocs ? (processing ? "Your documents are still processing…" : "Upload a document to start asking") : conv ? "Ask a follow-up…" : "Ask anything about your documents…";

  const panel =
    source && sourceMessage ? (
      <SourcesPanel
        citation={source.citation}
        claim={claimFor(sourceMessage.content, source.citation.marker)}
        all={sourceMessage.citations}
        onSelect={(c) => setSource({ messageId: source.messageId, citation: c })}
        onClose={() => setSource(null)}
      />
    ) : null;

  return (
    <div className="flex min-h-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="hidden h-14 shrink-0 items-center gap-3 border-b border-line px-6 md:flex">
          <h1 className="min-w-0 truncate text-sm font-medium">{conv ? conv.title || "Untitled chat" : "New chat"}</h1>
          {scope.length > 0 && (
            <span className="shrink-0 rounded-md bg-accent-soft px-2 py-0.5 text-xs text-accent-text">
              Only {scopeTitles.length === 1 ? `“${scopeTitles[0]}”` : `${scopeTitles.length} documents`}
            </span>
          )}
        </header>

        {empty ? (
          <EmptyState
            docs={docs}
            ready={ready}
            processing={processing}
            scope={scope}
            onAsk={(q) => void send(q)}
            composer={
              <Composer
                ref={inputRef}
                hero
                value={question}
                onChange={setQuestion}
                onSubmit={() => void send(question)}
                onStop={stop}
                busy={!!pending}
                disabled={noDocs}
                placeholder={placeholder}
                picker={picker}
              />
            }
          />
        ) : (
          <>
            <div
              ref={scrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
              className="min-h-0 flex-1 overflow-y-auto"
            >
              <div className="mx-auto w-full max-w-3xl space-y-7 px-5 py-8 md:px-8">
                {loading && (
                  <div className="space-y-4">
                    <div className="skeleton ml-auto h-10 w-1/2 rounded-2xl" />
                    <div className="skeleton h-4 w-5/6" />
                    <div className="skeleton h-4 w-2/3" />
                  </div>
                )}
                {conv?.messages.map((m) =>
                  m.role === "user" ? (
                    <UserBubble key={m.id} text={m.content} />
                  ) : (
                    <AssistantMessage
                      key={m.id}
                      message={m}
                      activeMarker={source?.messageId === m.id ? source.citation.marker : null}
                      onCite={(c) => openSource(m.id, c)}
                      scopeTitles={[]}
                    />
                  ),
                )}
                {pending && <PendingAnswer pending={pending} scoped={scope.length > 0} />}
                {error && (
                  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm">
                    <AlertCircle className="size-4 shrink-0 text-danger" />
                    <span className="min-w-0 flex-1">{error.message}</span>
                    <Button size="sm" variant="outline" onClick={() => void send(error.question)}>
                      <RefreshCw className="size-3.5" /> Try again
                    </Button>
                  </div>
                )}
              </div>
            </div>
            <div className="shrink-0 px-4 pt-2 pb-4 md:px-8">
              <div className="mx-auto max-w-3xl">
                <Composer
                  ref={inputRef}
                  value={question}
                  onChange={setQuestion}
                  onSubmit={() => void send(question)}
                  onStop={stop}
                  busy={!!pending}
                  disabled={noDocs}
                  placeholder={placeholder}
                  picker={picker}
                />
                <p className="mt-2 text-center text-[11px] text-subtle">Answers come only from your documents. Click a number to see the passage.</p>
              </div>
            </div>
          </>
        )}
      </section>

      {isWide && panel && <aside className="w-[400px] shrink-0 border-l border-line bg-surface animate-slide-in">{panel}</aside>}
      {!isWide && (
        <Sheet open={!!panel} onOpenChange={(o) => !o && setSource(null)} title="Source" bare>
          {panel}
        </Sheet>
      )}
    </div>
  );
}

// ---------- pieces ----------

/** The sentences (or list items) of an answer that carry citation [n]; the whole answer if none do. */
function claimFor(answer: string, marker: number): string {
  // "… a year. [1]" → "… a year [1]." so the marker stays with the sentence it supports.
  const moved = answer.replace(/([.!?])((?:\s*\[\d+\])+)/g, "$2$1");
  const parts = moved.split(/(?<=[.!?])\s+|\n+/).filter((p) => p.includes(`[${marker}]`));
  return (parts.length ? parts.join(" ") : answer).replace(/\[\d+\]/g, "");
}

function PendingAnswer({ pending, scoped }: { pending: Pending; scoped: boolean }) {
  const { intent, documents, sources, draft } = pending;
  const docsLabel = documents == null ? "your documents" : `${documents} document${documents === 1 ? "" : "s"}`;
  const steps: { label: string; done: boolean; active: boolean }[] = [];
  steps.push({ label: "Understanding your question", done: intent !== null, active: intent === null });
  if (intent === "lookup" || intent === "overview") {
    steps.push({
      label: intent === "overview" ? `Reading ${scoped ? "the chosen" : "the"} document${documents === 1 ? "" : "s"}` : `Searching ${docsLabel}`,
      done: sources !== null,
      active: intent !== null && sources === null,
    });
    if (sources !== null)
      steps.push({
        label: sources === 0 ? "No matching passages" : `Found ${sources} passage${sources === 1 ? "" : "s"}, writing a cited answer`,
        done: !!draft,
        active: !draft && sources > 0,
      });
  }
  return (
    <>
      <UserBubble text={pending.question} />
      <div className="animate-fade-in">
        {(!draft || intent === "lookup" || intent === "overview") && (
          <ol className="mb-3 space-y-1.5" aria-live="polite">
            {steps.map((s) => (
              <li key={s.label} className={cx("flex items-center gap-2 text-[13px]", s.done ? "text-muted" : "text-fg")}>
                {s.done ? <Check className="size-3.5 text-ok" /> : s.active ? <Loader2 className="size-3.5 animate-spin text-accent" /> : <span className="size-3.5" />}
                {s.label}
              </li>
            ))}
          </ol>
        )}
        {draft && (
          <div className="caret text-fg/90">
            <RichText text={draft} renderCite={(n, key) => <CiteMarker key={key} n={n} active={false} onClick={() => {}} />} />
          </div>
        )}
        {draft && (intent === "lookup" || intent === "overview") && (
          <p className="mt-2 text-xs text-subtle">Checking every citation against your documents before showing the final answer…</p>
        )}
      </div>
    </>
  );
}

function EmptyState({
  docs,
  ready,
  processing,
  scope,
  onAsk,
  composer,
}: {
  docs: DocumentRow[] | null;
  ready: DocumentRow[];
  processing: boolean;
  scope: string[];
  onAsk: (q: string) => void;
  composer: React.ReactNode;
}) {
  // Suggested questions: written per document at processing time, else generic ones from the titles.
  const suggestions = useMemo(() => {
    const pool = scope.length ? ready.filter((d) => scope.includes(d.id)) : ready;
    const out: { q: string; title: string; filename?: string }[] = [];
    for (let i = 0; i < 3 && out.length < 4; i++)
      for (const d of pool) {
        const q = d.current?.suggestions[i];
        if (q && out.length < 4) out.push({ q, title: d.title, filename: d.current?.filename });
      }
    for (const d of pool) {
      if (out.length >= 4) break;
      if (!out.some((o) => o.title === d.title)) out.push({ q: `What is ${d.title} about?`, title: d.title, filename: d.current?.filename });
    }
    if (out.length < 4 && pool.length > 1) out.push({ q: "Give me an overview of all my documents", title: `${pool.length} documents` });
    return out.slice(0, 4);
  }, [ready, scope]);

  if (docs === null)
    return (
      <div className="grid flex-1 place-items-center">
        <Spinner className="size-5" />
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="m-auto w-full max-w-2xl px-5 py-10 animate-fade-in">
        <div className="text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent-text">
            <Sparkles className="size-6" />
          </span>
          <h2 className="mt-5 text-2xl font-semibold tracking-tight md:text-3xl">What do you want to know?</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            {ready.length > 0
              ? `Answers come only from your ${ready.length === 1 ? "document" : `${ready.length} documents`}, with the page each fact came from.`
              : processing
                ? "Your documents are being processed. You can ask as soon as one is ready."
                : "Upload a document first. Answers come only from your documents, with the page each fact came from."}
          </p>
        </div>
        <div className="mt-7">{composer}</div>
        {ready.length > 0 ? (
          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            {suggestions.map((s) => (
              <button
                key={s.q}
                onClick={() => onAsk(s.q)}
                className="group flex items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 text-left transition-colors hover:border-accent/50 hover:bg-accent-soft/40"
              >
                <FileText className="mt-0.5 size-4 shrink-0 text-subtle group-hover:text-accent-text" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{s.q}</span>
                  <span className="block truncate text-xs text-muted">{s.title}</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="mt-6 flex justify-center">
            <Link
              href="/documents"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-medium text-white shadow-sm hover:bg-accent-hover"
            >
              {processing ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              {processing ? "See processing progress" : "Upload documents"}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
