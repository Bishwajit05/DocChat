"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, ApiError, type User } from "@/lib/api";
import type { DocumentRow, SearchResult } from "@/lib/types";
import { askForBrowserNotifications, canAskForBrowserNotifications, documentsChanged } from "@/components/ProcessingNotifier";

const ACCEPT = ".pdf,.docx,.pptx,.xlsx,.html,.htm,.md,.markdown,.txt,.csv";
const STAGE_LABEL: Record<string, string> = {
  queued: "Queued",
  parsing: "Reading document",
  chunking: "Splitting into sections",
  embedding: "Indexing",
};

const noSubscribe = () => () => {};

type VersionPrompt = { file: File; existing: { id: string; title: string }; message: string };

export default function DocumentsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [prompt, setPrompt] = useState<VersionPrompt | null>(null);
  // Browser-only state: false on the server, the real permission once hydrated.
  const [asked, setAsked] = useState(false);
  const canAsk = useSyncExternalStore(noSubscribe, canAskForBrowserNotifications, () => false) && !asked;
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setDocs(await api<DocumentRow[]>("/documents"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
    }
  }, [router]);

  useEffect(() => {
    (async () => {
      try {
        setUser(await api<User>("/auth/me"));
        await refresh();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) router.replace("/login");
      }
    })();
  }, [router, refresh]);

  // Poll while anything is being processed.
  const busy = docs.some((d) => d.pending && d.pending.status !== "failed");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [busy, refresh]);

  async function upload(file: File, opts: { documentId?: string; asNew?: boolean } = {}) {
    const form = new FormData();
    form.append("file", file);
    if (opts.documentId) form.append("documentId", opts.documentId);
    if (opts.asNew) form.append("asNew", "true");
    setUploading(true);
    setNotice(null);
    try {
      await api("/documents", { method: "POST", body: form });
      setNotice({ kind: "info", text: `Uploaded ${file.name}. Processing…` });
      documentsChanged();
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "possible_new_version" && err.body?.existing) {
        setPrompt({ file, existing: err.body.existing as VersionPrompt["existing"], message: err.message });
      } else {
        setNotice({ kind: "error", text: `${file.name}: ${(err as Error).message}` });
      }
    } finally {
      setUploading(false);
    }
  }

  async function remove(doc: DocumentRow) {
    if (!confirm(`Delete "${doc.title}" and all its versions? This cannot be undone.`)) return;
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      setNotice({ kind: "info", text: `Deleted "${doc.title}".` });
      await refresh();
    } catch (err) {
      setNotice({ kind: "error", text: (err as Error).message });
    }
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  // "Processing…" is stale once nothing is processing.
  const shownNotice = notice?.kind === "info" && notice.text.endsWith("Processing…") && !busy ? null : notice;

  if (!user) return null;
  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-10">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <h1 className="whitespace-nowrap text-2xl font-semibold">Your documents</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link href="/chat" className="whitespace-nowrap rounded-md bg-zinc-900 px-3 py-1.5 text-white dark:bg-white dark:text-black">
            Ask a question
          </Link>
          <span className="text-zinc-500">{user.email}</span>
          <button onClick={logout} className="whitespace-nowrap underline">Sign out</button>
        </div>
      </header>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) upload(f);
        }}
        className="mb-4 flex items-center justify-between rounded-lg border border-dashed border-zinc-300 p-5 dark:border-zinc-700"
      >
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          Drop a file here, or choose one. PDF, Word, PowerPoint, Excel, HTML, Markdown, text or CSV.
        </div>
        <button
          disabled={uploading}
          onClick={() => fileInput.current?.click()}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-black"
        >
          {uploading ? "Uploading…" : "Upload"}
        </button>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) upload(f);
        }} />
        <input ref={versionInput} type="file" accept={ACCEPT} hidden onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f && versionTarget.current) upload(f, { documentId: versionTarget.current });
        }} />
      </div>

      {shownNotice && (
        <p role="status" className={`mb-4 text-sm ${shownNotice.kind === "error" ? "text-red-600" : "text-zinc-600 dark:text-zinc-400"}`}>
          {shownNotice.text}
          {busy && canAsk && (
            <>
              {" "}
              <button
                onClick={async () => {
                  await askForBrowserNotifications();
                  setAsked(true);
                }}
                className="underline"
              >
                Notify me in the browser when it&apos;s done
              </button>
            </>
          )}
        </p>
      )}

      {prompt && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950">
          <p className="mb-3">
            <strong>{prompt.file.name}</strong>: {prompt.message} Uploading it as a new version means answers will only use
            the new file.
          </p>
          <div className="flex gap-2">
            <button className="rounded-md bg-zinc-900 px-3 py-1.5 text-white dark:bg-white dark:text-black" onClick={() => {
              const p = prompt; setPrompt(null); upload(p.file, { documentId: p.existing.id });
            }}>Upload as new version</button>
            <button className="rounded-md border border-zinc-300 px-3 py-1.5 dark:border-zinc-700" onClick={() => {
              const p = prompt; setPrompt(null); upload(p.file, { asNew: true });
            }}>Keep as a separate document</button>
            <button className="px-3 py-1.5 underline" onClick={() => setPrompt(null)}>Cancel</button>
          </div>
        </div>
      )}

      {docs.length === 0 ? (
        <p className="rounded-md border border-zinc-200 p-10 text-center text-zinc-500 dark:border-zinc-800">
          No documents yet.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {docs.map((d) => (
            <DocumentItem
              key={d.id}
              doc={d}
              onNewVersion={() => {
                versionTarget.current = d.id;
                versionInput.current?.click();
              }}
              onDelete={() => remove(d)}
            />
          ))}
        </ul>
      )}

      {/* Remount (clearing results) whenever the set of searchable versions changes, so text from a
          deleted or replaced document never stays on screen. */}
      <SearchPanel
        key={docs.map((d) => d.current?.id ?? "").join(",")}
        disabled={!docs.some((d) => d.current)}
      />
    </main>
  );
}

function DocumentItem({ doc, onNewVersion, onDelete }: { doc: DocumentRow; onNewVersion: () => void; onDelete: () => void }) {
  const p = doc.pending;
  return (
    <li className="p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{doc.title}</span>
            {doc.current && (
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                v{doc.current.versionNo}{doc.current.pageCount ? ` · ${doc.current.pageCount} pages` : ""}
              </span>
            )}
            {p && p.status !== "failed" && (
              <span className="rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800 dark:bg-blue-950 dark:text-blue-200">
                v{p.versionNo}: {STAGE_LABEL[p.stage ?? ""] ?? "Processing"}…
              </span>
            )}
            {p?.status === "failed" && (
              <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">
                v{p.versionNo} failed: {p.error}
              </span>
            )}
          </div>
          {doc.current?.summary && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{doc.current.summary}</p>}
          {!doc.current && p && p.status !== "failed" && (
            <p className="mt-1 text-sm text-zinc-500">Not searchable until processing finishes.</p>
          )}
          {doc.current && p && p.status !== "failed" && (
            <p className="mt-1 text-sm text-zinc-500">Answers keep using v{doc.current.versionNo} until v{p.versionNo} is ready.</p>
          )}
          {doc.current?.warnings.map((w, i) => (
            <p key={i} className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              ⚠ {w.message}{w.page ? ` (page ${w.page})` : ""}: “{w.excerpt}”
            </p>
          ))}
        </div>
        <div className="flex shrink-0 gap-3 text-sm">
          <button onClick={onNewVersion} className="underline">New version</button>
          <button onClick={onDelete} className="text-red-600 underline">Delete</button>
        </div>
      </div>
    </li>
  );
}

/** Shows exactly which evidence a question retrieves. The chat view builds on this. */
function SearchPanel({ disabled }: { disabled: boolean }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ results: SearchResult[] }>("/search", { method: "POST", body: JSON.stringify({ query }) });
      setResults(res.results);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10">
      <h2 className="mb-3 text-lg font-semibold">Search your documents</h2>
      <form onSubmit={run} className="flex gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} disabled={disabled}
          placeholder={disabled ? "Upload a document first" : "e.g. What is the hotel limit?"}
          className="flex-1 rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900" />
        <button disabled={disabled || busy || !query.trim()}
          className="rounded-md bg-zinc-900 px-4 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-black">
          {busy ? "…" : "Search"}
        </button>
      </form>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {results && results.length === 0 && (
        <p className="mt-4 text-sm text-zinc-500">Nothing in your documents is relevant enough to answer this.</p>
      )}
      {results && results.length > 0 && (
        <ol className="mt-4 space-y-3">
          {results.map((r) => (
            <li key={r.chunkId} className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <div className="mb-1 text-xs text-zinc-500">
                {r.documentTitle} · v{r.versionNo}
                {r.pageStart ? ` · p. ${r.pageStart}${r.pageEnd && r.pageEnd !== r.pageStart ? `–${r.pageEnd}` : ""}` : ""}
                {r.headingPath ? ` · ${r.headingPath}` : ""}
                {r.rerankScore !== null ? ` · relevance ${r.rerankScore.toFixed(2)}` : ""}
              </div>
              <pre className="whitespace-pre-wrap font-sans">{r.content}</pre>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
