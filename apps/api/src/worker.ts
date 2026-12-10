import { boss } from "./lib/queue.js";
import { INGEST_QUEUE, ingestQueueOptions, type IngestJob } from "./lib/queue-config.js";
import { logger } from "./lib/logger.js";
import { ingestVersion } from "./services/ingest.js";

/** Ingestion runs in-process with the API. One at a time: Docling is the bottleneck. */
export async function startWorker() {
  await boss.start();
  await boss.work<IngestJob>(INGEST_QUEUE, { batchSize: 1, localConcurrency: 1 }, async ([job]) => {
    if (!job) return;
    const isFinal = job.retryCount >= ingestQueueOptions.retryLimit;
    logger.info({ versionId: job.data.versionId, attempt: job.retryCount + 1 }, "ingesting");
    await ingestVersion(job.data.userId, job.data.versionId, isFinal, job.signal);
  });
  logger.info("ingestion worker started");
}
