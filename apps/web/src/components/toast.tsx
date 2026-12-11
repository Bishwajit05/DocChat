"use client";

// App-wide toasts: toast({...}) from anywhere, <Toaster /> once in the root layout.

import Link from "next/link";
import { CheckCircle2, AlertTriangle, Info, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cx } from "./ui";

export type ToastInput = {
  id?: string;
  kind?: "success" | "error" | "info";
  title: string;
  detail?: string;
  action?: { label: string; href: string };
  /** Milliseconds; 0 keeps it until dismissed. Default 6 s (errors stay). */
  duration?: number;
};
type ToastItem = ToastInput & { id: string; kind: NonNullable<ToastInput["kind"]> };

let items: ToastItem[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const EMPTY: ToastItem[] = [];

export function dismissToast(id: string) {
  items = items.filter((t) => t.id !== id);
  emit();
}

export function toast(t: ToastInput) {
  const item: ToastItem = { ...t, id: t.id ?? crypto.randomUUID(), kind: t.kind ?? "info" };
  items = [...items.filter((x) => x.id !== item.id), item].slice(-4);
  emit();
  const duration = t.duration ?? (item.kind === "error" ? 0 : 6000);
  if (duration > 0) setTimeout(() => dismissToast(item.id), duration);
  return item.id;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => items, () => EMPTY);
  if (list.length === 0) return null;
  return (
    <div aria-live="polite" className="fixed right-4 bottom-4 z-[60] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {list.map((t) => {
        const Icon = t.kind === "success" ? CheckCircle2 : t.kind === "error" ? AlertTriangle : Info;
        return (
          <div key={t.id} role="status" className="flex gap-3 rounded-xl border border-line bg-raised p-3.5 shadow-pop animate-fade-in">
            <Icon
              className={cx("mt-0.5 size-[18px] shrink-0", t.kind === "success" ? "text-ok" : t.kind === "error" ? "text-danger" : "text-accent")}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t.title}</p>
              {t.detail && <p className="mt-0.5 text-[13px] text-muted">{t.detail}</p>}
              {t.action && (
                <Link href={t.action.href} onClick={() => dismissToast(t.id)} className="mt-1.5 inline-block text-[13px] font-medium text-accent-text hover:underline">
                  {t.action.label} →
                </Link>
              )}
            </div>
            <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="h-fit rounded p-0.5 text-muted hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
