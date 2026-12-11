"use client";

// State shared by every signed-in page: the user, their documents, their conversations, which conversation is
// open, and which documents questions are limited to. Provided once by the (app) layout.

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DOCUMENTS_CHANGED, DOCUMENTS_UPDATED } from "@/components/ProcessingNotifier";
import { api, ApiError, type User } from "./api";
import type { ConversationSummary, DocumentRow } from "./types";

type AppState = {
  user: User | null;
  docs: DocumentRow[] | null;
  refreshDocs: () => Promise<void>;
  conversations: ConversationSummary[] | null;
  refreshConversations: () => Promise<void>;
  /** The conversation open in the chat page; null is a new chat. */
  activeId: string | null;
  openConversation: (id: string | null) => void;
  /** Documents questions are limited to; empty = all documents. */
  scope: string[];
  setScope: (ids: string[]) => void;
  /** A question to put in the chat box (e.g. a suggested question picked on the Documents page). */
  draft: string | null;
  setDraft: (q: string | null) => void;
  /** Bumped when "New chat" is chosen, so the chat page can reset and focus the question box. */
  newChatKey: number;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}

/** The conversation id in the address (/chat?c=...), read once on load. */
const initialConversation = () =>
  typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("c");

export function AppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [docs, setDocs] = useState<DocumentRow[] | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(initialConversation);
  const [scope, setScope] = useState<string[]>([]);
  const [newChatKey, setNewChatKey] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const redirecting = useRef(false);

  const onError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        if (!redirecting.current) {
          redirecting.current = true;
          router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        }
        return;
      }
      console.error(err);
    },
    [router],
  );

  const refreshDocs = useCallback(async () => {
    try {
      setDocs(await api<DocumentRow[]>("/documents"));
    } catch (err) {
      onError(err);
    }
  }, [onError]);

  const refreshConversations = useCallback(async () => {
    try {
      setConversations(await api<ConversationSummary[]>("/chat/conversations"));
    } catch (err) {
      onError(err);
    }
  }, [onError]);

  useEffect(() => {
    (async () => {
      try {
        setUser(await api<User>("/auth/me"));
      } catch (err) {
        return onError(err);
      }
      await Promise.all([refreshDocs(), refreshConversations()]);
    })();
  }, [onError, refreshDocs, refreshConversations]);

  // Documents change after uploads, deletes and when processing finishes.
  useEffect(() => {
    const on = () => void refreshDocs();
    window.addEventListener(DOCUMENTS_UPDATED, on);
    window.addEventListener(DOCUMENTS_CHANGED, on);
    window.addEventListener("focus", on);
    return () => {
      window.removeEventListener(DOCUMENTS_UPDATED, on);
      window.removeEventListener(DOCUMENTS_CHANGED, on);
      window.removeEventListener("focus", on);
    };
  }, [refreshDocs]);

  // While something is processing, refresh often enough to show each step.
  const busy = !!docs?.some((d) => d.pending && d.pending.status !== "failed");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void refreshDocs(), 2000);
    return () => clearInterval(t);
  }, [busy, refreshDocs]);

  // A scoped document that is deleted (or no longer searchable) leaves the scope.
  const readyIds = useMemo(() => new Set(docs?.filter((d) => d.current).map((d) => d.id) ?? []), [docs]);
  const shownScope = useMemo(() => scope.filter((id) => readyIds.has(id)), [scope, readyIds]);

  const openConversation = useCallback(
    (id: string | null) => {
      setActiveId(id);
      if (id === null) setNewChatKey((k) => k + 1);
      const url = id ? `/chat?c=${id}` : "/chat";
      if (pathname !== "/chat") router.push(url);
      else window.history.replaceState(null, "", url);
    },
    [pathname, router],
  );

  const signOut = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }, [router]);

  const value = useMemo<AppState>(
    () => ({
      user,
      docs,
      refreshDocs,
      conversations,
      refreshConversations,
      activeId,
      openConversation,
      scope: shownScope,
      setScope,
      draft,
      setDraft,
      newChatKey,
      signOut,
    }),
    [user, docs, refreshDocs, conversations, refreshConversations, activeId, openConversation, shownScope, draft, newChatKey, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
