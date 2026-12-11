import { ApiError } from "./api";

/** Upload one file with byte progress (fetch can't report upload progress; XMLHttpRequest can). */
export function uploadFile(
  file: File,
  opts: { documentId?: string; asNew?: boolean; onProgress?: (fraction: number) => void } = {},
): Promise<{ documentId: string; versionId: string; versionNo: number }> {
  const form = new FormData();
  form.append("file", file);
  if (opts.documentId) form.append("documentId", opts.documentId);
  if (opts.asNew) form.append("asNew", "true");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/documents");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.(e.loaded / e.total);
    xhr.onerror = () => reject(new ApiError(0, "Network error: the upload didn't reach the server."));
    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as never);
      else if (xhr.status === 413) reject(new ApiError(413, "This file is too large."));
      else reject(new ApiError(xhr.status, (data.error as string) ?? `Upload failed (${xhr.status})`, data.code as string, data));
    };
    xhr.send(form);
  });
}
