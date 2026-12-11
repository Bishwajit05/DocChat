"use client";

// The cited passage beside the answer. Always read live from the server (GET /passages/:id): if the document was
// deleted or replaced, the passage is gone and this says so. Nothing is cached in the page.

import { ChevronLeft, ChevronRight, FileText, FileX, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/api";
import type { Citation, Passage } from "@/lib/types";
import { Button, cx, Spinner } from "../ui";
import { pageLabel } from "./Message";

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const numbers = (s: string) => new Set((s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "")));
const STOP = new Set(["the", "and", "for", "are", "with", "that", "this", "from", "per", "each", "your", "you", "have", "must", "will", "may", "can"]);
const words = (s: string) => new Set(norm(s).match(/[a-z][a-z-]{2,}/g)?.filter((w) => !STOP.has(w)) ?? []);

/**
 * What the answer took from this passage: the claim (the answer's sentences that cite it) is matched against the
 * passage's sentences and table rows. A sentence or row counts if it holds a number the claim uses, or most of
 * the claim's words. Citations point at whole passages, so this is what lets the reader find the exact line.
 */
function makeMatcher(claim: string) {
  const nums = numbers(claim);
  const ws = words(claim);
  const c = norm(claim);
  return {
    sentence(text: string) {
      const n = numbers(text);
      if ([...n].some((x) => nums.has(x) && x.length > 0)) return true;
      const w = words(text);
      if (w.size === 0 || ws.size === 0) return false;
      const shared = [...w].filter((x) => ws.has(x)).length;
      return shared >= 3 && shared / Math.min(w.size, ws.size) >= 0.5;
    },
    row(cells: string[]) {
      const filled = cells.filter((x) => x.trim());
      const named = filled.filter((x) => x.length >= 3 && !/^[\d$,.%\s-]+$/.test(x) && c.includes(norm(x)));
      const valued = filled.filter((x) => [...numbers(x)].some((n) => nums.has(n)));
      // The row's label (e.g. "Store 1060") is in the claim, or two of its values are.
      return (named.length > 0 && named.some((x) => /\d/.test(x) || valued.length > 0)) || valued.length >= 2 || (named.length > 0 && filled.length <= 3);
    },
  };
}

function markSentences(text: string, match: (s: string) => boolean): { node: ReactNode; hits: number } {
  const parts = text.match(/[^.!?]+(?:[.!?]+|$)\s*/g) ?? [text];
  let hits = 0;
  const node = parts.map((p, i) => {
    if (!match(p)) return <Fragment key={i}>{p}</Fragment>;
    hits++;
    return (
      <mark key={i} data-hit className="rounded bg-accent-soft px-0.5 text-fg ring-1 ring-accent/25">
        {p}
      </mark>
    );
  });
  // Marking most of a passage tells the reader nothing.
  return hits > 0 && hits <= Math.max(1, Math.ceil(parts.length / 2)) ? { node, hits } : { node: text, hits: 0 };
}

const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, "|").trim());
const isRule = (line: string) => /^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line.trim());

/** Passage text with markdown tables (as the chunker writes them) shown as real tables. */
function PassageBody({ content, claim }: { content: string; claim: string }) {
  const lines = content.split("\n");
  const blocks: { table: boolean; lines: string[] }[] = [];
  for (const l of lines) {
    const table = l.trim().startsWith("|");
    const last = blocks.at(-1);
    if (last && last.table === table) last.lines.push(l);
    else blocks.push({ table, lines: [l] });
  }
  const m = makeMatcher(claim);
  return (
    <div className="space-y-3 text-[13.5px] leading-relaxed">
      {blocks.map((b, i) => {
        if (!b.table)
          return (
            <Fragment key={i}>
              {b.lines
                .join("\n")
                .split(/\n{2,}/)
                .filter((p) => p.trim())
                .map((p, j) => (
                  <p key={j} className="whitespace-pre-wrap">
                    {markSentences(p, m.sentence).node}
                  </p>
                ))}
            </Fragment>
          );
        const ruleAt = b.lines.findIndex(isRule);
        const header = ruleAt > 0 ? cellsOf(b.lines[ruleAt - 1]!) : null;
        const rows = b.lines.filter((_, k) => k !== ruleAt && !(header && k === ruleAt - 1)).map(cellsOf);
        const hits = rows.map((r) => m.row(r));
        const useful = hits.filter(Boolean).length <= Math.max(2, Math.ceil(rows.length / 3));
        const hit = (k: number) => useful && hits[k];
        return (
          <div key={i} className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-left text-[12.5px]">
              {header && (
                <thead>
                  <tr>
                    {header.map((h, k) => (
                      <th key={k} className="border-b border-line bg-surface px-2.5 py-1.5 font-medium whitespace-nowrap text-muted">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {rows.map((r, k) => (
                  <tr key={k} data-hit={hit(k) || undefined} className={hit(k) ? "bg-accent-soft font-medium" : ""}>
                    {r.map((c, m) => (
                      <td key={m} className={cx("border-t border-line px-2.5 py-1.5 align-top", m === 0 && "whitespace-nowrap")}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

export function SourcesPanel({
  citation,
  claim,
  all,
  onSelect,
  onClose,
}: {
  citation: Citation;
  /** The answer's sentences that cite this source. */
  claim: string;
  all: Citation[];
  onSelect: (c: Citation) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ id: string; passage: Passage | null; error: string | null } | null>(null);
  const id = citation.chunkId;

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    api<Passage>(`/passages/${id}`)
      .then((p) => !cancelled && setState({ id, passage: p, error: null }))
      .catch((err) => !cancelled && setState({ id, passage: null, error: err instanceof ApiError && err.status === 404 ? "removed" : (err as Error).message }));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const loaded = state && state.id === id ? state : null;
  const removed = citation.removed || !id || loaded?.error === "removed";
  const p = loaded?.passage ?? null;
  const index = all.findIndex((c) => c.marker === citation.marker);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Bring the matched line into view (long tables put it far down).
  useEffect(() => {
    bodyRef.current?.querySelector("[data-hit]")?.scrollIntoView({ block: "center" });
  }, [p, claim]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="grid size-6 place-items-center rounded-md bg-accent text-xs font-bold text-white">{citation.marker}</span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">Source {citation.marker}</p>
        {all.length > 1 && (
          <div className="flex items-center">
            <Button size="icon" variant="ghost" aria-label="Previous source" disabled={index <= 0} onClick={() => onSelect(all[index - 1]!)}>
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-xs text-muted tabular-nums">
              {index + 1}/{all.length}
            </span>
            <Button size="icon" variant="ghost" aria-label="Next source" disabled={index >= all.length - 1} onClick={() => onSelect(all[index + 1]!)}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
        <Button size="icon" variant="ghost" aria-label="Close sources" onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-4">
        {removed ? (
          <div className="rounded-xl border border-line bg-surface p-4 text-center">
            <FileX className="mx-auto size-6 text-subtle" />
            <p className="mt-2 text-sm font-medium">Source removed</p>
            <p className="mt-1 text-[13px] text-muted">Its document was deleted or replaced by a newer version, so its text is gone.</p>
          </div>
        ) : !p ? (
          loaded?.error ? (
            <p className="text-sm text-danger">{loaded.error}</p>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs text-muted">
                <Spinner className="size-3" /> Loading passage…
              </div>
              <div className="skeleton h-4 w-3/4" />
              <div className="skeleton h-4" />
              <div className="skeleton h-4 w-5/6" />
            </div>
          )
        ) : (
          <div className="animate-fade-in">
            <div className="flex items-start gap-2.5">
              <FileText className="mt-0.5 size-4 shrink-0 text-muted" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{p.documentTitle}</p>
                <p className="text-xs text-muted">
                  Version {p.versionNo}
                  {pageLabel(p) ? ` · ${pageLabel(p)?.replace("p.", "page").replace("pp.", "pages")}` : ""}
                  {!p.current && " · replaced since"}
                </p>
                {p.headingPath && <p className="mt-1 truncate text-xs text-subtle">{p.headingPath}</p>}
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-line bg-raised p-3.5">
              <PassageBody content={p.content} claim={claim} />
            </div>
            <p className="mt-3 text-xs text-subtle">Shown live from your document. If you delete it, this passage disappears too.</p>
          </div>
        )}
      </div>
    </div>
  );
}
