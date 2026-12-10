// Shared by the migration (creates the queue) and the API (uses it).
export const INGEST_QUEUE = "ingest-version";

export const ingestQueueOptions = {
  retryLimit: 2,
  retryDelay: 30,
  retryBackoff: true,
  // Long PDFs through Docling on CPU can take minutes.
  expireInSeconds: 60 * 30,
};

export type IngestJob = { versionId: string; userId: string };
