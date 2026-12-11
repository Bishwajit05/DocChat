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
    suggestions: string[];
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

export type Citation = {
  marker: number;
  chunkId: string | null;
  documentId: string | null;
  documentTitle: string | null;
  versionNo: number | null;
  pageStart: number | null;
  pageEnd: number | null;
  /** Cited span (live) or the source passage (history). Null once the document is deleted or replaced. */
  quote: string | null;
  removed: boolean;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  abstained: boolean;
  reason?: "no_evidence" | "not_found" | "unsupported";
  createdAt: string;
  citations: Citation[];
};

export type ConversationSummary = { id: string; title: string | null; pinned: boolean; createdAt: string; lastMessageAt: string | null };
export type Conversation = { id: string; title: string | null; pinned?: boolean; messages: ChatMessage[] };

export type DocumentDetail = {
  id: string;
  title: string;
  currentVersionId: string | null;
  versions: {
    id: string;
    versionNo: number;
    filename: string;
    status: "pending" | "processing" | "ready" | "failed";
    stage: string | null;
    error: string | null;
    pageCount: number | null;
    sizeBytes: number;
    summary: string | null;
    warnings: DocWarning[];
    createdAt: string;
    readyAt: string | null;
  }[];
};

/** One cited passage, read live (GET /passages/:id). */
export type Passage = {
  id: string;
  documentId: string;
  documentTitle: string;
  versionNo: number;
  current: boolean;
  kind: "text" | "table";
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string | null;
  content: string;
};

export type Intent = "lookup" | "overview" | "library" | "chat";
