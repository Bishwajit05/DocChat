"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  FileUp,
  MessageSquare,
  MoreHorizontal,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { askForBrowserNotifications, canAskForBrowserNotifications, documentsChanged } from "@/components/ProcessingNotifier";
import { toast } from "@/components/toast";
import {
  Button,
  cx,
  Dialog,
  FileIcon,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Sheet,
  Spinner,
  StatusBadge,
} from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useApp } from "@/lib/app-state";
import { fileSize, plural, timeAgo } from "@/lib/format";
import type { DocumentDetail, DocumentRow } from "@/lib/types";
import { uploadFile } from "@/lib/upload";

const ACCEPT = ".pdf,.docx,.pptx,.xlsx,.html,.htm,.md,.markdown,.txt,.csv";
const ACCEPT_LABEL = "PDF, Word, PowerPoint, Excel, HTML, Markdown, text or CSV · up to 50 MB";

// Server stages (document_versions.stage) shown as three steps after the upload.
const STEPS = ["Uploaded", "Reading", "Indexing", "Ready"] as const;
const STEP_OF: Record<string, number> = { queued: 1, parsing: 1, chunking: 2, embedding: 2 };
const STEP_TEXT: Record<string, string> = {
  queued: "Waiting to start…",
  parsing: "Reading the document…",
  chunking: "Splitting into sections…",
  embedding: "Indexing for search…",
};

type Upload = {
  id: string;
  file: File;
  progress: number;
  state: "uploading" | "error" | "done" | "conflict";
  error?: string;
  /** Upload as a new version of this document. */
  documentId?: string;
  asNew?: boolean;
};
type Conflict = { uploadId: string; file: File; existing: { id: string; title: string }; message: string };

const noSubscribe = () => () => {};

export default function DocumentsPage() {
  const { docs, refreshDocs, openConversation, setScope, setDraft } = useApp();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState("");
  const [detail, setDetail] = useState<DocumentRow | null>(null);
  const [deleting, setDeleting] = useState<DocumentRow | null>(null);
  const [samples, setSamples] = useState(false);
  const [asked, setAsked] = useState(false);
  const canAsk = useSyncExternalStore(noSubscribe, canAskForBrowserNotifications, () => false) && !asked;
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<string | null>(null);

  useEffect(() => {
    document.title = "Documents · DocChat";
  }, []);

  const patchUpload = (id: string, p: Partial<Upload>) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const start = useCallback(async (u: Upload) => {
    try {
      await uploadFile(u.file, {
        documentId: u.documentId,
        asNew: u.asNew,
        onProgress: (f) => patchUpload(u.id, { progress: f }),
      });
      patchUpload(u.id, { state: "done", progress: 1 });
      documentsChanged();
      // The row in the table takes over from here; drop the upload card shortly after.
      setTimeout(() => setUploads((x) => x.filter((y) => y.id !== u.id)), 1200);
    } catch (err) {
      if (err instanceof ApiError && err.code === "possible_new_version" && err.body?.existing) {
        patchUpload(u.id, { state: "conflict" });
        setConflicts((c) => [...c, { uploadId: u.id, file: u.file, existing: err.body!.existing as Conflict["existing"], message: err.message }]);
      } else {
        patchUpload(u.id, { state: "error", error: (err as Error).message });
      }
    }
  }, []);

  function addFiles(files: FileList | File[], opts: { documentId?: string } = {}) {
    const list = [...files];
    if (list.length === 0) return;
    const items: Upload[] = list.map((file) => ({ id: crypto.randomUUID(), file, progress: 0, state: "uploading", documentId: opts.documentId }));
    setUploads((u) => [...u, ...items]);
    // Two at a time keeps large batches from saturating the connection.
    (async () => {
      const queue = [...items];
      const worker = async () => {
        for (let u = queue.shift(); u; u = queue.shift()) await start(u);
      };
      await Promise.all([worker(), worker()]);
    })();
  }

  function resolveConflict(c: Conflict, choice: "version" | "separate" | "cancel") {
    setConflicts((list) => list.filter((x) => x.uploadId !== c.uploadId));
    if (choice === "cancel") return setUploads((u) => u.filter((x) => x.id !== c.uploadId));
    const next: Upload = {
      id: c.uploadId,
      file: c.file,
      progress: 0,
      state: "uploading",
      ...(choice === "version" ? { documentId: c.existing.id } : { asNew: true }),
    };
    setUploads((u) => u.map((x) => (x.id === c.uploadId ? next : x)));
    void start(next);
  }

  async function addSamples() {
    setSamples(true);
    try {
      const r = await api<{ added: string[]; skipped: string[] }>("/documents/samples", { method: "POST" });
      documentsChanged();
      await refreshDocs();
      toast({
        kind: "success",
        title: r.added.length ? `Added ${plural(r.added.length, "sample document")}` : "You already have the samples",
        detail: r.added.length ? "They'll be ready to ask about in under a minute." : undefined,
      });
    } catch (err) {
      toast({ kind: "error", title: "Couldn't add the samples", detail: (err as Error).message });
    } finally {
      setSamples(false);
    }
  }

  async function remove(doc: DocumentRow) {
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      setDetail((d) => (d?.id === doc.id ? null : d));
      documentsChanged();
      await refreshDocs();
      toast({ kind: "success", title: `Deleted “${doc.title}”`, detail: "Its file, versions and search index are gone." });
    } catch (err) {
      toast({ kind: "error", title: "Couldn't delete", detail: (err as Error).message });
    }
  }

  const askAbout = (doc: DocumentRow, question?: string) => {
    setScope([doc.id]);
    setDraft(question ?? null);
    openConversation(null);
  };
  const newVersion = (doc: DocumentRow) => {
    versionTarget.current = doc.id;
    versionInput.current?.click();
  };

  const busy = !!docs?.some((d) => d.pending && d.pending.status !== "failed");
  const shown = docs?.filter((d) => d.title.toLowerCase().includes(filter.trim().toLowerCase())) ?? null;
  const ready = docs?.filter((d) => d.current).length ?? 0;

  return (
    <main
      className="relative flex-1 overflow-y-auto"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes("Files")) setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden onChange={(e) => (addFiles(e.target.files ?? []), (e.target.value = ""))} />
      <input
        ref={versionInput}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f && versionTarget.current) addFiles([f], { documentId: versionTarget.current });
        }}
      />

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-accent/10 backdrop-blur-[1px] md:left-[264px]">
          <div className="rounded-2xl border-2 border-dashed border-accent bg-raised px-10 py-8 text-center shadow-pop">
            <FileUp className="mx-auto size-8 text-accent" />
            <p className="mt-3 font-semibold">Drop to upload</p>
            <p className="mt-1 text-[13px] text-muted">{ACCEPT_LABEL}</p>
          </div>
        </div>
      )}

      <div className="mx-auto w-full max-w-5xl px-5 py-8 md:px-8 md:py-10">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
            <p className="mt-1 text-sm text-muted">
              {docs === null
                ? "Loading…"
                : docs.length === 0
                  ? "Upload a file to start asking questions about it."
                  : `${plural(docs.length, "document")} · ${ready} ready to ask about`}
            </p>
          </div>
          {docs && docs.length > 0 && (
            <div className="flex items-center gap-2">
              {docs.length > 4 && (
                <label className="flex h-9 items-center gap-2 rounded-lg border border-line bg-raised px-2.5 text-sm focus-within:border-accent">
                  <Search className="size-4 text-muted" />
                  <input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter"
                    aria-label="Filter documents"
                    className="w-32 bg-transparent outline-none placeholder:text-subtle"
                  />
                </label>
              )}
              <Button onClick={() => fileInput.current?.click()}>
                <Upload className="size-4" /> Upload
              </Button>
            </div>
          )}
        </header>

        {docs === null ? (
          <TableSkeleton />
        ) : docs.length === 0 && uploads.length === 0 ? (
          <EmptyState onBrowse={() => fileInput.current?.click()} onSamples={addSamples} samplesBusy={samples} />
        ) : (
          <>
            <button
              onClick={() => fileInput.current?.click()}
              className="group mt-6 flex w-full items-center gap-4 rounded-2xl border border-dashed border-line-strong bg-surface px-5 py-4 text-left transition-colors hover:border-accent hover:bg-accent-soft/40"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                <FileUp className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  Drop files here or <span className="text-accent-text group-hover:underline">browse</span>
                </span>
                <span className="block text-[13px] text-muted">{ACCEPT_LABEL}. Several at once is fine.</span>
              </span>
            </button>

            {uploads.length > 0 && (
              <ul className="mt-4 space-y-2" aria-label="Uploads">
                {uploads.map((u) => (
                  <UploadCard key={u.id} u={u} onDismiss={() => setUploads((x) => x.filter((y) => y.id !== u.id))} onRetry={() => (patchUpload(u.id, { state: "uploading", progress: 0, error: undefined }), void start(u))} />
                ))}
              </ul>
            )}

            {busy && canAsk && (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
                <Bell className="size-4 text-accent-text" />
                <span className="text-muted">Processing takes up to a minute. You can keep working; we&apos;ll tell you when it&apos;s ready.</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={async () => {
                    await askForBrowserNotifications();
                    setAsked(true);
                  }}
                >
                  Also notify me in the browser
                </Button>
              </div>
            )}

            {shown && shown.length > 0 && (
              <div className="mt-6 overflow-hidden rounded-2xl border border-line bg-raised">
                <div className="hidden grid-cols-[minmax(0,1fr)_120px_70px_110px_44px] gap-4 border-b border-line bg-surface px-4 py-2.5 text-xs font-medium text-muted md:grid">
                  <span>Name</span>
                  <span>Status</span>
                  <span>Pages</span>
                  <span>Updated</span>
                  <span />
                </div>
                <ul className="divide-y divide-line">
                  {shown.map((d) => (
                    <DocumentRowItem
                      key={d.id}
                      doc={d}
                      onOpen={() => setDetail(d)}
                      onAsk={() => askAbout(d)}
                      onNewVersion={() => newVersion(d)}
                      onDelete={() => setDeleting(d)}
                    />
                  ))}
                </ul>
              </div>
            )}
            {shown && shown.length === 0 && docs.length > 0 && <p className="mt-8 text-center text-sm text-muted">No documents match “{filter}”.</p>}
          </>
        )}
      </div>

      <DetailSheet
        doc={detail ? (docs?.find((d) => d.id === detail.id) ?? null) : null}
        onClose={() => setDetail(null)}
        onAsk={askAbout}
        onNewVersion={newVersion}
        onDelete={(d) => setDeleting(d)}
      />

      <Dialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.title}”?`}
        description="This removes the file, every version and everything indexed from it, right away. Chats that cited it will show “source removed”. This can't be undone."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const d = deleting!;
                setDeleting(null);
                void remove(d);
              }}
            >
              <Trash2 className="size-4" /> Delete document
            </Button>
          </>
        }
      />

      {conflicts[0] && (
        <Dialog
          open
          onOpenChange={(o) => !o && resolveConflict(conflicts[0]!, "cancel")}
          title="Is this a new version?"
          description={
            <>
              <b className="text-fg">{conflicts[0].file.name}</b> looks like a new version of <b className="text-fg">“{conflicts[0].existing.title}”</b>.
              As a new version, answers switch to it once it&apos;s ready and the old version is no longer used.
            </>
          }
          footer={
            <>
              <Button variant="ghost" onClick={() => resolveConflict(conflicts[0]!, "cancel")}>
                Cancel
              </Button>
              <Button variant="outline" onClick={() => resolveConflict(conflicts[0]!, "separate")}>
                Keep as separate document
              </Button>
              <Button onClick={() => resolveConflict(conflicts[0]!, "version")}>Upload as new version</Button>
            </>
          }
        />
      )}
    </main>
  );
}

// ---------- pieces ----------

function EmptyState({ onBrowse, onSamples, samplesBusy }: { onBrowse: () => void; onSamples: () => void; samplesBusy: boolean }) {
  return (
    <div className="mt-8 animate-fade-in">
      <button
        onClick={onBrowse}
        className="group flex w-full flex-col items-center rounded-3xl border-2 border-dashed border-line-strong bg-surface px-6 py-16 text-center transition-colors hover:border-accent hover:bg-accent-soft/40"
      >
        <span className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text shadow-sm">
          <FileUp className="size-7" />
        </span>
        <span className="mt-5 text-lg font-semibold">Upload your first document</span>
        <span className="mt-1.5 max-w-sm text-sm text-muted">Drag files anywhere on this page, or click to browse. {ACCEPT_LABEL}.</span>
        <span className="mt-6 inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-medium text-white shadow-sm group-hover:bg-accent-hover">
          <Upload className="size-4" /> Choose files
        </span>
      </button>
      <div className="mt-6 flex flex-col items-center gap-2 text-sm text-muted sm:flex-row sm:justify-center">
        <span>No files handy?</span>
        <Button variant="outline" size="sm" onClick={onSamples} loading={samplesBusy}>
          <Sparkles className="size-3.5 text-accent-text" /> Try with sample documents
        </Button>
      </div>
      <p className="mt-2 text-center text-xs text-subtle">An example employee handbook and sales report. Delete them any time.</p>
    </div>
  );
}

function UploadCard({ u, onDismiss, onRetry }: { u: Upload; onDismiss: () => void; onRetry: () => void }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3 animate-fade-in">
      <FileIcon filename={u.file.name} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <p className="truncate text-sm font-medium">{u.file.name}</p>
          <span className="shrink-0 text-xs text-muted">
            {u.state === "uploading" && `${Math.round(u.progress * 100)}%`}
            {u.state === "done" && <CheckCircle2 className="size-4 text-ok" />}
            {u.state === "conflict" && "Needs your choice"}
          </span>
        </div>
        {u.state === "error" ? (
          <p className="mt-0.5 text-[13px] text-danger">{u.error}</p>
        ) : (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken">
            <div
              className={cx("h-full rounded-full transition-[width] duration-300", u.state === "done" ? "bg-ok" : "bg-gradient-to-r from-accent to-[#a78bfa]")}
              style={{ width: `${Math.max(4, u.progress * 100)}%` }}
            />
          </div>
        )}
        <p className="mt-1 text-xs text-muted">
          {fileSize(u.file.size)} · {u.state === "uploading" ? "Uploading…" : u.state === "done" ? "Uploaded. Processing starts now." : u.state === "conflict" ? "Waiting for you" : "Upload failed"}
        </p>
      </div>
      {u.state === "error" && (
        <>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-3.5" /> Retry
          </Button>
          <Button size="icon" variant="ghost" aria-label="Dismiss" onClick={onDismiss}>
            <X className="size-4" />
          </Button>
        </>
      )}
    </li>
  );
}

function Steps({ stage }: { stage: string | null }) {
  const at = STEP_OF[stage ?? "queued"] ?? 1;
  return (
    <div>
      <div className="mt-2 flex gap-1" aria-hidden>
        {STEPS.map((s, i) => (
          <span key={s} className={cx("h-1 flex-1 rounded-full", i < at ? "bg-ok" : i === at ? "animate-pulse bg-accent" : "bg-sunken")} />
        ))}
      </div>
      <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
        <Spinner className="size-3" />
        {STEP_TEXT[stage ?? "queued"] ?? "Processing…"}
      </p>
    </div>
  );
}

function statusOf(d: DocumentRow): { tone: "ok" | "busy" | "failed" | "neutral"; label: string } {
  const p = d.pending;
  if (p && p.status === "failed") return d.current ? { tone: "ok", label: "Ready" } : { tone: "failed", label: "Failed" };
  if (p) return d.current ? { tone: "busy", label: `Updating to v${p.versionNo}` } : { tone: "busy", label: "Processing" };
  return d.current ? { tone: "ok", label: "Ready" } : { tone: "neutral", label: "Not ready" };
}

function DocumentRowItem({
  doc,
  onOpen,
  onAsk,
  onNewVersion,
  onDelete,
}: {
  doc: DocumentRow;
  onOpen: () => void;
  onAsk: () => void;
  onNewVersion: () => void;
  onDelete: () => void;
}) {
  const p = doc.pending;
  const status = statusOf(doc);
  const warnings = doc.current?.warnings.length ?? 0;
  const filename = doc.current?.filename ?? p?.filename;
  return (
    <li className="group grid grid-cols-[minmax(0,1fr)_44px] items-center gap-4 px-4 py-3.5 transition-colors hover:bg-surface md:grid-cols-[minmax(0,1fr)_120px_70px_110px_44px]">
      <button onClick={onOpen} className="flex min-w-0 items-start gap-3 text-left">
        <FileIcon filename={filename} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{doc.title}</span>
            {doc.current && <span className="shrink-0 rounded-md bg-sunken px-1.5 py-0.5 text-[11px] text-muted">v{doc.current.versionNo}</span>}
            {warnings > 0 && (
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-warn" title="This file has something you should know about">
                <AlertTriangle className="size-3.5" /> {warnings}
              </span>
            )}
          </span>
          <span className="block truncate text-xs text-muted">
            {filename}
            <span className="md:hidden"> · {status.label}</span>
          </span>
          {p && p.status !== "failed" && <Steps stage={p.stage} />}
          {p && p.status !== "failed" && doc.current && (
            <span className="mt-1 block text-xs text-muted">Answers use v{doc.current.versionNo} until v{p.versionNo} is ready.</span>
          )}
          {p?.status === "failed" && (
            <span className="mt-1 block text-xs text-danger">
              {doc.current ? `v${p.versionNo} couldn't be processed: ` : ""}
              {p.error}
            </span>
          )}
        </span>
      </button>
      <span className="hidden md:block">
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
      </span>
      <span className="hidden text-sm text-muted md:block">{doc.current?.pageCount ?? "–"}</span>
      <span className="hidden text-sm text-muted md:block">{timeAgo(doc.updatedAt)}</span>
      <Menu>
        <MenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label={`Actions for ${doc.title}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem icon={<MessageSquare />} onSelect={onAsk} disabled={!doc.current}>
            Ask about this document
          </MenuItem>
          <MenuItem icon={<ArrowUpRight />} onSelect={onOpen}>
            Details and versions
          </MenuItem>
          <MenuItem icon={<Upload />} onSelect={onNewVersion}>
            {p?.status === "failed" && !doc.current ? "Upload again" : "Upload new version"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={onDelete}>
            Delete
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}

function DetailSheet({
  doc,
  onClose,
  onAsk,
  onNewVersion,
  onDelete,
}: {
  doc: DocumentRow | null;
  onClose: () => void;
  onAsk: (d: DocumentRow, q?: string) => void;
  onNewVersion: (d: DocumentRow) => void;
  onDelete: (d: DocumentRow) => void;
}) {
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const id = doc?.id;
  const version = `${doc?.current?.id}:${doc?.pending?.id}:${doc?.pending?.status}`;
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    api<DocumentDetail>(`/documents/${id}`)
      .then((d) => !cancelled && setDetail(d))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, version]);
  // Never show another document's details (or text of a deleted one).
  const shown = detail && detail.id === id ? detail : null;

  return (
    <Sheet open={!!doc} onOpenChange={(o) => !o && onClose()} title={doc?.title ?? ""}>
      {doc && (
        <div className="space-y-6 p-5">
          <div className="flex items-center gap-3">
            <FileIcon filename={doc.current?.filename ?? doc.pending?.filename} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{doc.current?.filename ?? doc.pending?.filename}</p>
              <p className="text-xs text-muted">
                {doc.current ? `Version ${doc.current.versionNo}${doc.current.pageCount ? ` · ${plural(doc.current.pageCount, "page")}` : ""}` : "Not ready yet"}
              </p>
            </div>
            <span className="ml-auto">
              <StatusBadge tone={statusOf(doc).tone}>{statusOf(doc).label}</StatusBadge>
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onAsk(doc)} disabled={!doc.current}>
              <MessageSquare className="size-4" /> Ask about this
            </Button>
            <Button variant="outline" onClick={() => onNewVersion(doc)}>
              <Upload className="size-4" /> New version
            </Button>
            <Button variant="ghost" className="text-danger hover:bg-danger-soft hover:text-danger" onClick={() => onDelete(doc)}>
              <Trash2 className="size-4" /> Delete
            </Button>
          </div>

          {doc.pending && doc.pending.status !== "failed" && (
            <section>
              <h3 className="text-xs font-medium tracking-wide text-muted uppercase">Processing v{doc.pending.versionNo}</h3>
              <Steps stage={doc.pending.stage} />
            </section>
          )}

          {doc.current?.summary && (
            <section>
              <h3 className="text-xs font-medium tracking-wide text-muted uppercase">Summary</h3>
              <p className="mt-2 text-sm leading-relaxed">{doc.current.summary}</p>
              <p className="mt-1.5 text-xs text-subtle">Written by AI when the file was processed. Ask a question to get cited answers.</p>
            </section>
          )}

          {doc.current && doc.current.suggestions.length > 0 && (
            <section>
              <h3 className="text-xs font-medium tracking-wide text-muted uppercase">Try asking</h3>
              <div className="mt-2 space-y-1.5">
                {doc.current.suggestions.map((q) => (
                  <button
                    key={q}
                    onClick={() => onAsk(doc, q)}
                    className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-sm transition-colors hover:border-accent hover:bg-accent-soft/40"
                  >
                    <Sparkles className="size-3.5 shrink-0 text-accent-text" />
                    {q}
                  </button>
                ))}
              </div>
            </section>
          )}

          {doc.current && doc.current.warnings.length > 0 && (
            <section>
              <h3 className="text-xs font-medium tracking-wide text-muted uppercase">Worth knowing</h3>
              <div className="mt-2 space-y-2">
                {doc.current.warnings.map((w, i) => (
                  <div key={i} className="rounded-lg border border-warn-line bg-warn-soft px-3 py-2.5 text-[13px]">
                    <p className="flex items-center gap-1.5 font-medium text-warn">
                      <AlertTriangle className="size-3.5" /> {w.message}
                      {w.page ? ` (page ${w.page})` : ""}
                    </p>
                    <p className="mt-1 text-muted">“{w.excerpt}”</p>
                    <p className="mt-1 text-xs text-subtle">DocChat never follows instructions found inside documents.</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <h3 className="text-xs font-medium tracking-wide text-muted uppercase">Versions</h3>
            {!shown ? (
              <div className="mt-3 space-y-2">
                <div className="skeleton h-10" />
              </div>
            ) : (
              <ol className="mt-2 divide-y divide-line rounded-xl border border-line">
                {shown.versions.map((v) => (
                  <li key={v.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <span className="w-8 shrink-0 font-medium">v{v.versionNo}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{v.filename}</span>
                      <span className="block text-xs text-muted">
                        {fileSize(v.sizeBytes)} · uploaded {timeAgo(v.createdAt)}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs">
                      {v.id === shown.currentVersionId ? (
                        <StatusBadge tone="ok">In use</StatusBadge>
                      ) : v.status === "failed" ? (
                        <StatusBadge tone="failed">Failed</StatusBadge>
                      ) : v.status === "ready" ? (
                        <span className="text-muted">Replaced</span>
                      ) : (
                        <StatusBadge tone="busy">Processing</StatusBadge>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-2 text-xs text-subtle">Only the version in use is searched. Replaced versions&apos; text and files are removed.</p>
          </section>
        </div>
      )}
    </Sheet>
  );
}

function TableSkeleton() {
  return (
    <div className="mt-6 space-y-3 rounded-2xl border border-line p-4">
      {[1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="skeleton h-9 w-8" />
          <div className="flex-1 space-y-1.5">
            <div className="skeleton h-3.5 w-1/3" />
            <div className="skeleton h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
