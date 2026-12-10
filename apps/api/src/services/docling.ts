// Client for Docling Serve (https://github.com/docling-project/docling-serve).
// We ask for Docling's structured JSON (DoclingDocument) and chunk it ourselves,
// so tables, headings and page numbers stay under our control.
import { env } from "../env.js";
import type { FileKind } from "./filetypes.js";

// The subset of DoclingDocument we use.
export type DocRef = { $ref: string };
export type Prov = { page_no: number };
export type DocItem = {
  self_ref: string;
  label: string;
  children?: DocRef[];
  prov?: Prov[];
  text?: string;
  level?: number;
  content_layer?: string;
  captions?: DocRef[];
  data?: {
    num_rows: number;
    num_cols: number;
    grid: { text: string; column_header: boolean; row_header: boolean }[][];
  };
};
export type DoclingDocument = {
  body: DocItem;
  groups: DocItem[];
  texts: DocItem[];
  tables: DocItem[];
  pictures: DocItem[];
  pages: Record<string, unknown>;
};

export class DoclingError extends Error {}

const EXT: Record<FileKind, string> = { pdf: "pdf", docx: "docx", pptx: "pptx", xlsx: "xlsx", html: "html", md: "md", csv: "csv" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function convertToDoclingDocument(
  data: Buffer,
  kind: FileKind,
  signal?: AbortSignal,
): Promise<DoclingDocument> {
  const form = new FormData();
  // Docling picks the parser from the extension; the real name is not sent.
  form.append("files", new Blob([new Uint8Array(data)]), `upload.${EXT[kind]}`);
  form.append("to_formats", "json");
  form.append("image_export_mode", "placeholder");
  form.append("include_images", "false");
  form.append("table_mode", "accurate");
  form.append("do_ocr", "true");
  form.append("document_timeout", String(env.DOCLING_TIMEOUT_SECONDS));
  form.append("page_range", "1");
  form.append("page_range", String(env.MAX_PAGES));

  const submit = await fetch(`${env.DOCLING_URL}/v1/convert/file/async`, { method: "POST", body: form, signal });
  if (!submit.ok) throw new DoclingError(`Docling rejected the file (${submit.status})`);
  const { task_id } = (await submit.json()) as { task_id: string };

  const deadline = Date.now() + env.DOCLING_TIMEOUT_SECONDS * 1000;
  for (;;) {
    if (Date.now() > deadline) throw new DoclingError("Parsing timed out");
    const res = await fetch(`${env.DOCLING_URL}/v1/status/poll/${task_id}?wait=5`, { signal });
    if (!res.ok) throw new DoclingError(`Docling status check failed (${res.status})`);
    const status = (await res.json()) as { task_status: string; error_message?: string | null };
    if (status.task_status === "success" || status.task_status === "partial_success") break;
    if (status.task_status === "failure") throw new DoclingError("The document could not be parsed");
    await sleep(1000);
  }

  const result = await fetch(`${env.DOCLING_URL}/v1/result/${task_id}`, { signal });
  if (!result.ok) throw new DoclingError(`Docling result fetch failed (${result.status})`);
  const body = (await result.json()) as { document?: { json_content?: DoclingDocument | null } };
  const doc = body.document?.json_content;
  if (!doc) throw new DoclingError("Docling returned no document");
  return doc;
}
