"use client";

// Tells the user when a document finishes processing (or fails), on whichever page they are: an in-app toast,
// and a browser notification too when the tab is in the background and they have allowed notifications.
// Mounted once in the root layout. Polls GET /documents only while something it knows about is processing.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { DocumentRow } from "@/lib/types";

const CHANGED = "docchat:documents-changed";
const POLL_MS = 3000;
const READY_TOAST_MS = 10_000;

/** Fired when a document finishes or fails, so pages can refresh what they show. */
export const DOCUMENTS_UPDATED = "docchat:documents-updated";

/** Call after an upload so the notifier starts watching right away. */
export const documentsChanged = () => window.dispatchEvent(new Event(CHANGED));

export const canAskForBrowserNotifications = () =>
  typeof window !== "undefined" && "Notification" in window && Notification.permission === "default";

/** Must be called from a click: browsers only show the permission prompt for a user gesture. */
export async function askForBrowserNotifications(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  return (await Notification.requestPermission()) === "granted";
}

type Toast = { key: string; kind: "ready" | "failed"; title: string; detail: string };
type Tracked = { versionNo: number; title: string };

const signedInPage = (p: string | null) => !!p && (p.startsWith("/documents") || p.startsWith("/chat"));

export default function ProcessingNotifier() {
  const pathname = usePathname();
  const tracked = useRef(new Map<string, Tracked>());
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((key: string) => setToasts((t) => t.filter((x) => x.key !== key)), []);

  const check = useCallback(async () => {
    let docs: DocumentRow[];
    try {
      docs = await api<DocumentRow[]>("/documents");
    } catch {
      tracked.current.clear(); // signed out, or the API is unreachable: nothing to report
      setBusy(false);
      return;
    }
    const processing = new Map<string, Tracked>();
    for (const d of docs) {
      if (d.pending && d.pending.status !== "failed") processing.set(d.id, { versionNo: d.pending.versionNo, title: d.title });
    }
    const finished: Toast[] = [];
    for (const [id, t] of tracked.current) {
      if (processing.has(id)) continue;
      const d = docs.find((x) => x.id === id);
      if (!d) continue; // deleted while processing: nothing to announce
      const key = `${id}:${t.versionNo}`;
      if (d.pending?.status === "failed" && d.pending.versionNo === t.versionNo) {
        finished.push({ key, kind: "failed", title: `"${d.title}" couldn't be processed`, detail: "See Documents for the reason." });
      } else if (d.current?.versionNo === t.versionNo) {
        finished.push({
          key,
          kind: "ready",
          title: `"${d.title}" is ready`,
          detail: t.versionNo > 1 ? `Answers now come from version ${t.versionNo}.` : "You can ask questions about it now.",
        });
      }
    }
    tracked.current = processing;
    setBusy(processing.size > 0);
    if (finished.length === 0) return;
    window.dispatchEvent(new Event(DOCUMENTS_UPDATED));

    setToasts((old) => [...old.filter((o) => !finished.some((f) => f.key === o.key)), ...finished]);
    for (const f of finished) if (f.kind === "ready") setTimeout(() => dismiss(f.key), READY_TOAST_MS);
    if (document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted") {
      for (const f of finished) {
        const n = new Notification(f.kind === "ready" ? "Document ready" : "Document failed", { body: `${f.title}. ${f.detail}`, tag: f.key });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      }
    }
  }, [dismiss]);

  // Look on every signed-in page change, after an upload, and when the tab comes back into focus.
  useEffect(() => {
    if (!signedInPage(pathname)) return;
    (async () => {
      await check();
    })();
    const onChange = () => void check();
    window.addEventListener(CHANGED, onChange);
    window.addEventListener("focus", onChange);
    return () => {
      window.removeEventListener(CHANGED, onChange);
      window.removeEventListener("focus", onChange);
    };
  }, [pathname, check]);

  // Poll only while something is processing.
  useEffect(() => {
    if (!busy || !signedInPage(pathname)) return;
    const t = setInterval(() => void check(), POLL_MS);
    return () => clearInterval(t);
  }, [busy, pathname, check]);

  if (toasts.length === 0 || !signedInPage(pathname)) return null;
  return (
    <div aria-live="polite" className="fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.key}
          role="status"
          className={`rounded-lg border p-3 text-sm shadow-lg ${
            t.kind === "ready"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
              : "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium">{t.title}</p>
            <button onClick={() => dismiss(t.key)} aria-label="Dismiss" className="-mt-0.5 opacity-60 hover:opacity-100">
              ×
            </button>
          </div>
          <p className="mt-0.5 opacity-80">{t.detail}</p>
          <Link
            href={t.kind === "ready" ? "/chat" : "/documents"}
            onClick={() => dismiss(t.key)}
            className="mt-1 inline-block font-medium underline"
          >
            {t.kind === "ready" ? "Ask a question" : "Open Documents"}
          </Link>
        </div>
      ))}
    </div>
  );
}
