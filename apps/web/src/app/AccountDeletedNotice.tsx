"use client";

import { CheckCircle2 } from "lucide-react";
import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};
const deletedInUrl = () => new URLSearchParams(window.location.search).get("deleted") === "1";

/** Confirms an account deletion after the redirect to the landing page (/?deleted=1). */
export function AccountDeletedNotice() {
  const deleted = useSyncExternalStore(noSubscribe, deletedInUrl, () => false);
  if (!deleted) return null;
  return (
    <div className="mx-auto mt-2 flex max-w-xl items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-sm" role="status">
      <CheckCircle2 className="size-4 shrink-0 text-ok" />
      Your account, documents, files and chats have been deleted.
    </div>
  );
}
