"use client";

import { ArrowUp, ChevronDown, Library, Square } from "lucide-react";
import { forwardRef } from "react";
import type { DocumentRow } from "@/lib/types";
import { cx, FileIcon, Menu, MenuCheckbox, MenuContent, MenuLabel, MenuSeparator, MenuTrigger } from "../ui";

export function ScopePicker({ docs, scope, onChange }: { docs: DocumentRow[]; scope: string[]; onChange: (ids: string[]) => void }) {
  const ready = docs.filter((d) => d.current);
  const label =
    scope.length === 0
      ? "All documents"
      : scope.length === 1
        ? (ready.find((d) => d.id === scope[0])?.title ?? "1 document")
        : `${scope.length} documents`;
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          disabled={ready.length === 0}
          className={cx(
            "inline-flex h-7 max-w-[60vw] items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors disabled:opacity-50 sm:max-w-xs",
            scope.length ? "border-accent/40 bg-accent-soft text-accent-text" : "border-line text-muted hover:text-fg",
          )}
        >
          <Library className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3 shrink-0" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
        <MenuLabel>Answer from</MenuLabel>
        <MenuCheckbox checked={scope.length === 0} onCheckedChange={() => onChange([])}>
          All documents
          <span className="ml-auto text-xs text-muted">{ready.length}</span>
        </MenuCheckbox>
        <MenuSeparator />
        {ready.map((d) => (
          <MenuCheckbox
            key={d.id}
            checked={scope.includes(d.id)}
            onCheckedChange={(on) => onChange(on ? [...scope, d.id] : scope.filter((x) => x !== d.id))}
          >
            <FileIcon filename={d.current?.filename} className="h-6 w-5 text-[6px]" />
            <span className="truncate">{d.title}</span>
          </MenuCheckbox>
        ))}
      </MenuContent>
    </Menu>
  );
}

type ComposerProps = {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  disabled?: boolean;
  placeholder: string;
  hero?: boolean;
  picker?: React.ReactNode;
};

export const Composer = forwardRef<HTMLTextAreaElement, ComposerProps>(function Composer(
  { value, onChange, onSubmit, onStop, busy, disabled, placeholder, hero, picker },
  ref,
) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className={cx(
        "w-full rounded-2xl border border-line bg-raised p-2.5 transition-shadow focus-within:border-accent/60 focus-within:shadow-[var(--ring)]",
        hero ? "shadow-pop" : "shadow-sm",
      )}
    >
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSubmit();
          }
        }}
        rows={hero ? 2 : 1}
        maxLength={2000}
        placeholder={placeholder}
        disabled={disabled}
        aria-label="Your question"
        className="field-sizing-content block max-h-48 min-h-10 w-full resize-none bg-transparent px-1.5 py-1 text-[15px] leading-relaxed outline-none placeholder:text-subtle disabled:opacity-60"
      />
      <div className="mt-1.5 flex items-center gap-2">
        {picker}
        <span className="ml-auto hidden text-[11px] text-subtle sm:inline">{busy ? "" : "Enter to send · Shift+Enter for a new line"}</span>
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop"
            className="grid size-8 place-items-center rounded-lg bg-fg text-bg transition-opacity hover:opacity-80"
          >
            <Square className="size-3 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Send"
            disabled={!value.trim() || disabled}
            className="grid size-8 place-items-center rounded-lg bg-accent text-white transition-colors hover:bg-accent-hover disabled:bg-sunken disabled:text-subtle"
          >
            <ArrowUp className="size-4" />
          </button>
        )}
      </div>
    </form>
  );
});
