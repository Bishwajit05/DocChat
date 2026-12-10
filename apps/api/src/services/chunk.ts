// Turns a DoclingDocument into retrieval chunks.
//
// Rules (see CLAUDE.md, "Tables matter"):
// - Every chunk keeps its page range and the heading path it sits under.
// - Text is packed into ~TARGET-token chunks along paragraph boundaries; it never crosses a heading.
// - Tables are their own chunks, rendered as Markdown with the header row. A table too big for one
//   chunk is split by rows and the header is repeated in every part.
// - A table that continues onto the next page (Docling returns it as a second table with no header)
//   inherits the previous table's header.
import type { DocItem, DoclingDocument } from "./docling.js";

export type Chunk = {
  kind: "text" | "table";
  content: string;
  headingPath: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
};

const TARGET_TOKENS = 400;
const MAX_TOKENS = 700;
const estimateTokens = (s: string) => Math.ceil(s.length / 4);

type Header = string[][];

export function chunkDocument(doc: DoclingDocument): Chunk[] {
  const lookup = new Map<string, DocItem>();
  for (const list of [doc.texts, doc.tables, doc.groups, doc.pictures]) for (const it of list ?? []) lookup.set(it.self_ref, it);

  const chunks: Chunk[] = [];
  const headings: { level: number; text: string }[] = [];
  let buf: { text: string; pages: number[] }[] = [];
  let lastTable: { cols: number; header: Header; page: number } | null = null;

  const headingPath = () => (headings.length ? headings.map((h) => h.text).join(" > ") : null);

  const flush = () => {
    if (buf.length === 0) return;
    const pages = buf.flatMap((b) => b.pages);
    const content = buf.map((b) => b.text).join("\n\n");
    chunks.push({
      kind: "text",
      content,
      headingPath: headingPath(),
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
      tokenCount: estimateTokens(content),
    });
    buf = [];
  };

  const addText = (text: string, pages: number[]) => {
    for (const piece of splitLongText(text)) {
      const current = buf.reduce((n, b) => n + estimateTokens(b.text), 0);
      if (current > 0 && current + estimateTokens(piece) > TARGET_TOKENS) flush();
      buf.push({ text: piece, pages });
    }
  };

  const addTable = (item: DocItem, pages: number[]) => {
    const grid = item.data?.grid ?? [];
    if (grid.length === 0) return;
    const cols = item.data?.num_cols ?? grid[0]!.length;

    // Leading rows where every cell is a column header form the header.
    let headerRows = 0;
    while (headerRows < grid.length && grid[headerRows]!.every((c) => c.column_header)) headerRows++;
    let header: Header = grid.slice(0, headerRows).map((r) => r.map((c) => c.text));
    let body = grid.slice(headerRows).map((r) => r.map((c) => c.text));
    let continued = false;

    const page = pages[0] ?? 0;
    const follows = !!lastTable && lastTable.cols === cols && page >= lastTable.page && page <= lastTable.page + 1;
    // Docling sometimes marks the first row of a continued table as a header even though it is data
    // ("Store 1061 | South | $30,900 | ..."). Put it back in the body so the real header can be re-attached.
    if (follows && headerRows > 0 && looksLikeData(header.at(-1)!, lastTable!.header.at(-1))) {
      body = [...header, ...body];
      header = [];
      headerRows = 0;
    }
    if (headerRows === 0 && follows) {
      header = lastTable!.header; // continuation of a table split across pages
      continued = true;
    }
    body = repairMergedCells(body);
    if (header.length === 0 && body.length > 1) {
      // No marked header: treat the first row as one so every split part stays labelled.
      header = [body[0]!];
      body = body.slice(1);
    }
    lastTable = { cols, header, page: pages.at(-1) ?? page };

    const captions = (item.captions ?? []).map((r) => lookup.get(r.$ref)?.text).filter(Boolean).join(" ");
    const title = [captions, continued ? "(table continued)" : ""].filter(Boolean).join(" ");
    const headerMd = header.length ? renderRows(header, cols, true) : "";

    // Split rows so each part stays under MAX_TOKENS, repeating the header.
    const parts: string[][] = [];
    let part: string[] = [];
    let size = estimateTokens(headerMd + title);
    for (const row of body) {
      const line = renderRow(row, cols);
      if (part.length > 0 && size + estimateTokens(line) > MAX_TOKENS) {
        parts.push(part);
        part = [];
        size = estimateTokens(headerMd + title);
      }
      part.push(line);
      size += estimateTokens(line);
    }
    if (part.length > 0 || parts.length === 0) parts.push(part);

    parts.forEach((rows, i) => {
      const label = parts.length > 1 ? `Table part ${i + 1} of ${parts.length}${title ? ` — ${title}` : ""}` : title;
      const content = [label, headerMd, ...rows].filter(Boolean).join("\n");
      chunks.push({
        kind: "table",
        content,
        headingPath: headingPath(),
        pageStart: pages.length ? Math.min(...pages) : null,
        pageEnd: pages.length ? Math.max(...pages) : null,
        tokenCount: estimateTokens(content),
      });
    });
  };

  const visit = (ref: string) => {
    const item = lookup.get(ref);
    if (!item || (item.content_layer && item.content_layer !== "body")) return; // skip page headers/footers
    const pages = [...new Set((item.prov ?? []).map((p) => p.page_no))];

    if (ref.startsWith("#/tables/")) {
      flush();
      addTable(item, pages);
      return;
    }
    if (ref.startsWith("#/texts/")) {
      const text = (item.text ?? "").trim();
      if (!text) return;
      if (item.label === "title" || item.label === "section_header") {
        flush();
        const level = item.label === "title" ? 0 : (item.level ?? 1);
        while (headings.length && headings.at(-1)!.level >= level) headings.pop();
        headings.push({ level, text });
        lastTable = null;
        return;
      }
      if (item.label === "caption") return; // attached to its table/picture
      addText(item.label === "list_item" ? `- ${text}` : text, pages);
      if (item.label !== "list_item") lastTable = null;
    }
    for (const child of item.children ?? []) visit(child.$ref);
  };

  for (const child of doc.body.children ?? []) visit(child.$ref);
  flush();
  return chunks;
}

/** A value cell: a number, amount or percentage, with no letters ("$30,900", "49", "12.5%"). */
const isValue = (s: string) => /^[\s(]*[-+]?[$€£¥]?\s*\d[\d,]*(\.\d+)?\s*%?\)?\s*$/.test(s);

/**
 * Whether a row marked as a header is really data: several cells are plain values, while the previous table's
 * header (whose continuation this may be) has none in those places. Real headers are labels ("Q4 2025", "Stock").
 */
function looksLikeData(row: string[], previousHeader: string[] | undefined): boolean {
  const values = row.filter((c, i) => isValue(c) && !(previousHeader && isValue(previousHeader[i] ?? ""))).length;
  return values >= Math.max(1, Math.ceil(row.filter((c) => c.trim()).length / 3));
}

/**
 * Near a page break Docling can put two rows' values in one cell and leave the matching cell of the next (or
 * previous) row empty: "Store 1059 | … | $45,600 $13,500 |" above "Store 1060 | … |  |". A cell that holds exactly
 * two values, next to an empty cell in the same column, is split back across the two rows. Nothing else changes.
 */
export function repairMergedCells(rows: string[][]): string[][] {
  const out = rows.map((r) => [...r]);
  const blank = (s: string | undefined) => s !== undefined && s.trim() === "";
  for (let i = 0; i < out.length; i++) {
    for (let j = 0; j < out[i]!.length; j++) {
      const parts = out[i]![j]!.trim().split(/\s+/);
      if (parts.length !== 2 || !parts.every(isValue)) continue;
      if (i + 1 < out.length && blank(out[i + 1]![j])) {
        out[i]![j] = parts[0]!;
        out[i + 1]![j] = parts[1]!;
      } else if (i > 0 && blank(out[i - 1]![j])) {
        out[i - 1]![j] = parts[0]!;
        out[i]![j] = parts[1]!;
      }
    }
  }
  return out;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
const renderRow = (row: string[], cols: number) =>
  `| ${Array.from({ length: cols }, (_, i) => cell(row[i] ?? "")).join(" | ")} |`;
const renderRows = (rows: string[][], cols: number, withRule: boolean) =>
  [...rows.map((r) => renderRow(r, cols)), ...(withRule ? [`|${" --- |".repeat(cols)}`] : [])].join("\n");

/** Split a paragraph longer than MAX_TOKENS on sentence boundaries. */
function splitLongText(text: string): string[] {
  if (estimateTokens(text) <= MAX_TOKENS) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && estimateTokens(cur + s) > TARGET_TOKENS) {
      out.push(cur.trim());
      cur = "";
    }
    // A single "sentence" longer than the limit (e.g. no punctuation) is cut by length.
    if (estimateTokens(s) > MAX_TOKENS) {
      for (let i = 0; i < s.length; i += TARGET_TOKENS * 4) out.push(s.slice(i, i + TARGET_TOKENS * 4).trim());
      continue;
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Text that is embedded: document title + heading path give the chunk context it lacks on its own. */
export const embeddingText = (docTitle: string, c: Pick<Chunk, "headingPath" | "content">) =>
  [docTitle, c.headingPath, c.content].filter(Boolean).join("\n\n");
