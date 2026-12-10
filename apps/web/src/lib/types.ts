export type DocWarning = { code: string; message: string; page: number | null; excerpt: string };

export type DocumentRow = {
  id: string;
  title: string;
  updatedAt: string;
  current: {
    id: string;
    versionNo: number;
    filename: string;
    pageCount: number | null;
    summary: string | null;
    warnings: DocWarning[];
    readyAt: string;
  } | null;
  pending: {
    id: string;
    versionNo: number;
    filename: string;
    status: "pending" | "processing" | "failed";
    stage: string | null;
    error: string | null;
  } | null;
};

export type SearchResult = {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNo: number;
  kind: "text" | "table";
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string | null;
  content: string;
  fusedScore: number;
  rerankScore: number | null;
};
