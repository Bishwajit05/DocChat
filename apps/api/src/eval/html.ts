// Renders an eval report's Markdown as one self-contained HTML page (no scripts, no external files), so the
// report can be emailed, attached or opened offline. Handles only what the report uses: headings, paragraphs,
// bullet lists, pipe tables, **bold**, `code`, [links](url) and _italics_.

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function inline(s: string): string {
  return escape(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])_([^_]+)_(?=$|[\s).,])/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

export function markdownToHtml(md: string, title: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    const h = line.match(/^(#{1,3}) (.*)$/);
    if (h) {
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`);
    } else if (line.startsWith("|") && lines[i + 1]?.match(/^\|[-| ]+\|$/)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.startsWith("|")) rows.push(cells(lines[i++]!));
      i--;
      out.push(
        `<div class="table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") +
          `</tbody></table></div>`,
      );
    } else if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i]!.startsWith("- ")) items.push(lines[i++]!.slice(2));
      i--;
      out.push(`<ul>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>`);
    } else {
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  :root { color-scheme: light dark; --fg: #1d1d1f; --muted: #6e6e73; --line: #d9d9de; --bg: #fff; --head: #f5f5f7; --accent: #0b57d0; }
  @media (prefers-color-scheme: dark) { :root { --fg: #ececf1; --muted: #a1a1aa; --line: #3a3a40; --bg: #18181b; --head: #232329; --accent: #8ab4f8; } }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 1100px; margin: 0 auto; padding: 32px 24px 64px; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  h2 { font-size: 20px; margin: 36px 0 10px; padding-top: 12px; border-top: 1px solid var(--line); }
  p, li { max-width: 80ch; }
  ul { padding-left: 20px; }
  a { color: var(--accent); }
  code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--head); padding: 1px 5px; border-radius: 4px; }
  .table { overflow-x: auto; margin: 12px 0; border: 1px solid var(--line); border-radius: 8px; }
  table { border-collapse: collapse; width: 100%; font-size: 13.5px; }
  th, td { text-align: left; vertical-align: top; padding: 7px 10px; border-bottom: 1px solid var(--line); }
  th { background: var(--head); font-weight: 600; white-space: nowrap; }
  tr:last-child td { border-bottom: 0; }
  td:not(:first-child) { font-variant-numeric: tabular-nums; }
</style>
</head>
<body><main>
${out.join("\n")}
</main></body>
</html>
`;
}
