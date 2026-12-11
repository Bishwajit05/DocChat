"use client";

// The signed-in frame: a sidebar (new chat, navigation, chat history, account) and the page beside it.
// On small screens the sidebar becomes a drawer opened from a top bar.

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Check,
  FileText,
  LogOut,
  Menu as MenuIcon,
  Monitor,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Sun,
  Trash2,
  UserX,
  MessageSquare,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/api";
import { useApp } from "@/lib/app-state";
import type { ConversationSummary } from "@/lib/types";
import { setTheme, useTheme, type ThemeChoice } from "./theme";
import { toast } from "./toast";
import { Brand, Button, cx, Dialog, Input, Kbd, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Sheet, Spinner } from "./ui";

export default function AppShell({ children }: { children: ReactNode }) {
  const { user, openConversation } = useApp();
  const [drawer, setDrawer] = useState(false);
  const pathname = usePathname();

  // ⌘K / Ctrl+K starts a new chat from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openConversation(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openConversation]);

  // Close the drawer after navigating.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setDrawer(false);
  }

  if (!user)
    return (
      <div className="grid flex-1 place-items-center">
        <Spinner className="size-5" />
      </div>
    );

  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <aside className="hidden w-[264px] shrink-0 border-r border-line bg-surface md:flex">
        <Sidebar onNavigate={() => {}} />
      </aside>
      <Sheet open={drawer} onOpenChange={setDrawer} title="Menu" side="left">
        <div className="flex h-full">
          <Sidebar onNavigate={() => setDrawer(false)} />
        </div>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 md:hidden">
          <Button variant="ghost" size="icon" aria-label="Open menu" onClick={() => setDrawer(true)}>
            <MenuIcon className="size-5" />
          </Button>
          <Brand />
          <Button variant="ghost" size="icon" className="ml-auto" aria-label="New chat" onClick={() => openConversation(null)}>
            <Plus className="size-5" />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Sidebar({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  const { docs, openConversation } = useApp();
  const ready = docs?.filter((d) => d.current).length ?? 0;
  const processing = docs?.filter((d) => d.pending && d.pending.status !== "failed").length ?? 0;

  return (
    <div className="flex w-full min-w-0 flex-col">
      <div className="px-4 pt-4 pb-3">
        <Link href="/chat" className="inline-block" onClick={onNavigate}>
          <Brand />
        </Link>
      </div>
      <div className="space-y-0.5 px-2.5">
        <button
          onClick={() => {
            openConversation(null);
            onNavigate();
          }}
          className="flex w-full items-center gap-2.5 rounded-lg border border-line bg-raised px-2.5 py-2 text-sm font-medium shadow-sm transition-colors hover:border-line-strong"
        >
          <Plus className="size-4 text-accent" />
          New chat
          <span className="ml-auto hidden md:inline">
            <Kbd>⌘K</Kbd>
          </span>
        </button>
        <NavLink href="/chat" active={pathname === "/chat"} icon={<MessageSquare />} onClick={onNavigate}>
          Chat
        </NavLink>
        <NavLink href="/documents" active={pathname === "/documents"} icon={<FileText />} onClick={onNavigate}>
          Documents
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted">
            {processing > 0 && <span className="size-1.5 animate-pulse rounded-full bg-warn" title={`${processing} processing`} />}
            {docs ? ready : ""}
          </span>
        </NavLink>
      </div>
      <History onNavigate={onNavigate} />
      <AccountMenu />
    </div>
  );
}

function NavLink({
  href,
  active,
  icon,
  children,
  onClick,
}: {
  href: string;
  active: boolean;
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors [&>svg]:size-4",
        active ? "bg-sunken font-medium text-fg" : "text-muted hover:bg-sunken hover:text-fg",
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

// ---------- chat history ----------

function groupOf(c: ConversationSummary, now: Date): string {
  if (c.pinned) return "Pinned";
  const t = new Date(c.lastMessageAt ?? c.createdAt);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(t)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 days";
  if (days < 30) return "Previous 30 days";
  return "Older";
}

function History({ onNavigate }: { onNavigate: () => void }) {
  const { conversations, refreshConversations, activeId, openConversation } = useApp();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ConversationSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  // Search titles and your questions on the server (debounced).
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await api<ConversationSummary[]>(`/chat/conversations?q=${encodeURIComponent(q)}`);
        if (!cancelled) setResults(r);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  const list = query.trim() ? results : conversations;
  const groups = useMemo(() => {
    const now = new Date();
    const out = new Map<string, ConversationSummary[]>();
    for (const c of list ?? []) {
      const g = query.trim() ? "Results" : groupOf(c, now);
      out.set(g, [...(out.get(g) ?? []), c]);
    }
    return [...out];
  }, [list, query]);

  async function patch(id: string, body: { title?: string; pinned?: boolean }) {
    try {
      await api(`/chat/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      await refreshConversations();
      if (query.trim()) setResults((r) => r?.map((c) => (c.id === id ? { ...c, ...body } : c)) ?? null);
    } catch (err) {
      toast({ kind: "error", title: "Couldn't update the chat", detail: (err as Error).message });
    }
  }

  async function remove(c: ConversationSummary) {
    try {
      await api(`/chat/conversations/${c.id}`, { method: "DELETE" });
      if (activeId === c.id) openConversation(null);
      setResults((r) => r?.filter((x) => x.id !== c.id) ?? null);
      await refreshConversations();
      toast({ kind: "success", title: "Chat deleted" });
    } catch (err) {
      toast({ kind: "error", title: "Couldn't delete the chat", detail: (err as Error).message });
    }
  }

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      <div className="px-2.5">
        <label className="flex h-8 items-center gap-2 rounded-lg border border-transparent bg-sunken px-2.5 text-sm text-muted focus-within:border-accent">
          <Search className="size-3.5 shrink-0" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) setResults(null);
            }}
            placeholder="Search chats"
            aria-label="Search chats"
            className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-subtle"
          />
          {searching ? (
            <Spinner className="size-3.5" />
          ) : query ? (
            <button
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setResults(null);
              }}
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </label>
      </div>
      <nav aria-label="Chat history" className="mt-2 min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {list === null && (
          <div className="space-y-2 px-2.5 pt-3">
            {[70, 55, 80].map((w) => (
              <div key={w} className="skeleton h-4" style={{ width: `${w}%` }} />
            ))}
          </div>
        )}
        {list && list.length === 0 && (
          <p className="px-2.5 pt-3 text-[13px] text-muted">{query.trim() ? "No chats match." : "Your chats will appear here."}</p>
        )}
        {groups.map(([group, items]) => (
          <div key={group} className="mt-3">
            <p className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-subtle uppercase">{group}</p>
            {items.map((c) =>
              renaming === c.id ? (
                <RenameField
                  key={c.id}
                  initial={c.title ?? ""}
                  onDone={(title) => {
                    setRenaming(null);
                    if (title && title !== c.title) void patch(c.id, { title });
                  }}
                />
              ) : (
                <div
                  key={c.id}
                  className={cx(
                    "group flex items-center rounded-lg text-sm",
                    activeId === c.id ? "bg-sunken text-fg" : "text-muted hover:bg-sunken hover:text-fg",
                  )}
                >
                  <button
                    onClick={() => {
                      openConversation(c.id);
                      onNavigate();
                    }}
                    onDoubleClick={() => setRenaming(c.id)}
                    aria-current={activeId === c.id ? "true" : undefined}
                    className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-2.5 text-left"
                  >
                    {c.pinned && <Pin className="size-3 shrink-0 text-subtle" aria-label="Pinned" />}
                    <span className="truncate">{c.title || "Untitled chat"}</span>
                  </button>
                  <Menu>
                    <MenuTrigger asChild>
                      <button
                        aria-label={`Options for ${c.title || "chat"}`}
                        className="mr-1 rounded-md p-1 text-muted opacity-0 group-hover:opacity-100 hover:text-fg focus-visible:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    </MenuTrigger>
                    <MenuContent align="start">
                      <MenuItem icon={<Pencil />} onSelect={() => setRenaming(c.id)}>
                        Rename
                      </MenuItem>
                      <MenuItem icon={c.pinned ? <PinOff /> : <Pin />} onSelect={() => void patch(c.id, { pinned: !c.pinned })}>
                        {c.pinned ? "Unpin" : "Pin to top"}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem danger icon={<Trash2 />} onSelect={() => setDeleting(c)}>
                        Delete
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                </div>
              ),
            )}
          </div>
        ))}
      </nav>
      <Dialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this chat?"
        description={
          <>
            <b className="text-fg">{deleting?.title || "Untitled chat"}</b> and all its messages will be deleted. Your documents
            aren&apos;t affected.
          </>
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const c = deleting!;
                setDeleting(null);
                void remove(c);
              }}
            >
              Delete chat
            </Button>
          </>
        }
      />
    </div>
  );
}

function RenameField({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  return (
    <input
      ref={ref}
      defaultValue={initial}
      maxLength={120}
      aria-label="Chat name"
      onBlur={(e) => onDone(e.currentTarget.value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(null);
      }}
      className="my-0.5 h-8 w-full rounded-lg border border-accent bg-raised px-2.5 text-sm outline-none"
    />
  );
}

// ---------- account ----------

function AccountMenu() {
  const { user, signOut } = useApp();
  const theme = useTheme();
  const [deleting, setDeleting] = useState(false);
  const themes: [ThemeChoice, string, ReactNode][] = [
    ["system", "System", <Monitor key="s" />],
    ["light", "Light", <Sun key="l" />],
    ["dark", "Dark", <Moon key="d" />],
  ];
  return (
    <div className="border-t border-line p-2.5">
      <Menu>
        <MenuTrigger asChild>
          <button className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-sunken">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-text uppercase">
              {user?.email[0]}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px]">{user?.email}</span>
            <MoreHorizontal className="size-4 text-muted" />
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-60">
          <MenuLabel>Theme</MenuLabel>
          {themes.map(([value, label, icon]) => (
            <MenuItem key={value} icon={icon} onSelect={() => setTheme(value)}>
              {label}
              {theme === value && <Check className="ml-auto size-4 text-accent" />}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem icon={<UserX />} danger onSelect={() => setDeleting(true)}>
            Delete account…
          </MenuItem>
          <MenuItem icon={<LogOut />} onSelect={() => void signOut()}>
            Sign out
          </MenuItem>
        </MenuContent>
      </Menu>
      <DeleteAccountDialog open={deleting} onOpenChange={setDeleting} />
    </div>
  );
}

function DeleteAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const { docs } = useApp();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = docs?.length ?? 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/me", { method: "DELETE", body: JSON.stringify({ password }) });
      router.replace("/?deleted=1");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setPassword("");
          setError(null);
        }
      }}
      title="Delete your account?"
      description={`This permanently deletes your account, ${n} document${n === 1 ? "" : "s"} with every version and stored file, and all your chats. It can't be undone.`}
    >
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm font-medium" htmlFor="delete-password">
          Enter your password to confirm
        </label>
        <Input
          id="delete-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          invalid={!!error}
          autoFocus
        />
        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={busy} disabled={!password}>
            Delete everything
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
