"use client";

import { Check, Copy, FileText, SearchX } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import type { ChatMessage, Citation } from "@/lib/types";
import { cx, Tip } from "../ui";

const ABSTAIN_REASON: Record<string, string> = {
  no_evidence: "Nothing in your documents matched this question closely enough.",
  not_found: "The closest passages in your documents don't answer it.",
  unsupported: "A draft answer couldn't be fully backed by your documents, so it was withheld.",
};

export function pageLabel(c: { pageStart: number | null; pageEnd: number | null }) {
  if (c.pageStart == null) return null;
  return c.pageEnd && c.pageEnd !== c.pageStart ? `pp. ${c.pageStart}–${c.pageEnd}` : `p. ${c.pageStart}`;
}

export function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end animate-fade-in">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-sunken px-4 py-2.5 leading-relaxed whitespace-pre-wrap">{text}</p>
    </div>
  );
}

/** Light formatting for answers: paragraphs, "- " and "1. " lists, **bold**, and [n] citation markers. */
export function RichText({
  text,
  renderCite,
}: {
  text: string;
  renderCite?: (n: number, key: string) => ReactNode;
}) {
  const inline = (s: string, key: string) =>
    s.split(/(\[\d+\]|\*\*[^*\n]+\*\*)/g).map((part, i) => {
      const k = `${key}-${i}`;
      const m = /^\[(\d+)\]$/.exec(part);
      if (m) return renderCite ? renderCite(Number(m[1]), k) : null;
      if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={k} className="font-semibold">{part.slice(2, -2)}</strong>;
      return <Fragment key={k}>{part}</Fragment>;
    });

  const blocks: { kind: "p" | "ul" | "ol"; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const kind = bullet ? "ul" : num ? "ol" : "p";
    const content = bullet?.[1] ?? num?.[1] ?? line;
    const last = blocks.at(-1);
    if (kind !== "p" && last?.kind === kind) last.lines.push(content);
    else blocks.push({ kind, lines: [content] });
  }
  return (
    <div className="space-y-3 leading-[1.7]">
      {blocks.map((b, i) =>
        b.kind === "p" ? (
          <p key={i}>{inline(b.lines[0]!, `${i}`)}</p>
        ) : (
          <Fragment key={i}>
            {b.kind === "ul" ? (
              <ul className="list-disc space-y-1.5 pl-5 marker:text-subtle">
                {b.lines.map((l, j) => (
                  <li key={j}>{inline(l, `${i}-${j}`)}</li>
                ))}
              </ul>
            ) : (
              <ol className="list-decimal space-y-1.5 pl-5 marker:text-subtle">
                {b.lines.map((l, j) => (
                  <li key={j}>{inline(l, `${i}-${j}`)}</li>
                ))}
              </ol>
            )}
          </Fragment>
        ),
      )}
    </div>
  );
}

export function CiteMarker({ n, active, removed, onClick }: { n: number; active: boolean; removed?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={`Source ${n}`}
      className={cx(
        "mx-0.5 inline-grid h-[18px] min-w-[18px] place-items-center rounded-[5px] px-1 align-[2px] text-[11px] font-bold transition-colors",
        removed ? "bg-sunken text-subtle line-through" : active ? "bg-accent text-white" : "bg-accent-soft text-accent-text hover:bg-accent hover:text-white",
      )}
    >
      {n}
    </button>
  );
}

export function SourceChip({ c, active, onClick }: { c: Citation; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors",
        active ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-muted hover:border-line-strong hover:text-fg",
      )}
    >
      <span className={cx("font-semibold", active ? "text-accent-text" : "")}>{c.marker}</span>
      {c.removed ? (
        <span className="italic">Source removed</span>
      ) : (
        <>
          <FileText className="size-3 shrink-0" />
          <span className="truncate">
            {c.documentTitle} · v{c.versionNo}
            {pageLabel(c) ? ` · ${pageLabel(c)}` : ""}
          </span>
        </>
      )}
    </button>
  );
}

export function AssistantMessage({
  message,
  activeMarker,
  onCite,
  scopeTitles,
}: {
  message: ChatMessage;
  activeMarker: number | null;
  onCite: (c: Citation) => void;
  scopeTitles: string[];
}) {
  const [copied, setCopied] = useState(false);
  if (message.abstained) return <NotFound reason={message.reason} scopeTitles={scopeTitles} />;

  const byMarker = new Map(message.citations.map((c) => [c.marker, c]));
  const docs = new Set(message.citations.filter((c) => !c.removed).map((c) => c.documentTitle));
  return (
    <div className="group animate-fade-in">
      <RichText
        text={message.content}
        renderCite={(n, key) => {
          const c = byMarker.get(n);
          if (!c) return null;
          return <CiteMarker key={key} n={n} active={activeMarker === n} removed={c.removed} onClick={() => onCite(c)} />;
        }}
      />
      {message.citations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {message.citations.map((c) => (
            <SourceChip key={c.marker} c={c} active={activeMarker === c.marker} onClick={() => onCite(c)} />
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center gap-3 text-xs text-muted opacity-70 transition-opacity group-hover:opacity-100">
        <Tip label={copied ? "Copied" : "Copy answer"}>
          <button
            aria-label="Copy answer"
            onClick={async () => {
              await navigator.clipboard.writeText(message.content.replace(/\s*\[\d+\]/g, ""));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="rounded-md p-1 hover:bg-sunken hover:text-fg"
          >
            {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
          </button>
        </Tip>
        {message.citations.length > 0 && (
          <span>
            {message.citations.length} source{message.citations.length === 1 ? "" : "s"}
            {docs.size > 0 ? ` from ${docs.size} document${docs.size === 1 ? "" : "s"}` : ""}
          </span>
        )}
      </div>
    </div>
  );
}

function NotFound({ reason, scopeTitles }: { reason?: string; scopeTitles: string[] }) {
  return (
    <div className="rounded-2xl border border-warn-line bg-warn-soft px-4 py-3.5 animate-fade-in">
      <p className="flex items-center gap-2 font-medium">
        <SearchX className="size-4 text-warn" /> Not found in your documents
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">
        {reason ? ABSTAIN_REASON[reason] : "Your documents don't answer this."}{" "}
        {scopeTitles.length > 0 ? `Searched only ${scopeTitles.map((t) => `“${t}”`).join(", ")}. ` : ""}
        Try different words, ask about a specific part, or upload a document that covers it. DocChat doesn&apos;t guess.
      </p>
    </div>
  );
}
