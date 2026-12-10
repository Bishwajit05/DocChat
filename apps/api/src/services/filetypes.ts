// Decide what a file is from its bytes, not its name or Content-Type header.

export type FileKind = "pdf" | "docx" | "pptx" | "xlsx" | "html" | "md" | "csv";

const EXT_TO_KIND: Record<string, FileKind> = {
  pdf: "pdf", docx: "docx", pptx: "pptx", xlsx: "xlsx",
  html: "html", htm: "html", md: "md", markdown: "md", txt: "md", csv: "csv",
};

export const ACCEPTED_EXTENSIONS = Object.keys(EXT_TO_KIND).map((e) => `.${e}`);

export const MIME: Record<FileKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  html: "text/html",
  md: "text/markdown",
  csv: "text/csv",
};

function looksLikeText(buf: Buffer): boolean {
  const sample = buf.subarray(0, 64 * 1024);
  if (sample.includes(0)) return false;
  try {
    // stream: true tolerates a multi-byte character cut off at the end of the sample.
    new TextDecoder("utf-8", { fatal: true }).decode(sample, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/** Returns the file kind, or an error message for the user. */
export function detectKind(filename: string, buf: Buffer): { kind: FileKind } | { error: string } {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  const claimed = EXT_TO_KIND[ext];
  if (!claimed) return { error: `Unsupported file type. Accepted: ${ACCEPTED_EXTENSIONS.join(", ")}` };
  if (buf.length === 0) return { error: "The file is empty" };

  const isPdf = buf.subarray(0, 1024).includes(Buffer.from("%PDF-"));
  const isZip = buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

  if (claimed === "pdf") return isPdf ? { kind: "pdf" } : { error: "This file is not a valid PDF" };
  if (claimed === "docx" || claimed === "pptx" || claimed === "xlsx") {
    // OOXML files are zips whose entries live under word/, ppt/ or xl/.
    const marker = { docx: "word/", pptx: "ppt/", xlsx: "xl/" }[claimed];
    return isZip && buf.includes(Buffer.from(marker))
      ? { kind: claimed }
      : { error: `This file is not a valid .${claimed} document` };
  }
  return looksLikeText(buf) ? { kind: claimed } : { error: "This file does not look like text" };
}
