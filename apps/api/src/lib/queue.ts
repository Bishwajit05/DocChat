import { PgBoss } from "pg-boss";
import type pg from "pg";
import { env } from "../env.js";
import { logger } from "./logger.js";
import { INGEST_QUEUE, type IngestJob } from "./queue-config.js";

// Runs as the restricted app role: no schema creation or migration here.
export const boss = new PgBoss({
  connectionString: env.DATABASE_URL,
  schema: "pgboss",
  migrate: false,
  createSchema: false,
  schedule: false,
});
boss.on("error", (err) => logger.error({ err }, "pg-boss error"));

/** Enqueue inside the caller's transaction, so a version row never exists without its job (or vice versa). */
export async function enqueueIngest(client: pg.PoolClient, job: IngestJob): Promise<string | null> {
  return boss.send(INGEST_QUEUE, job, {
    singletonKey: job.versionId,
    db: { executeSql: (text, values) => client.query(text, values as unknown[]) },
  });
}

export async function cancelIngest(jobIds: string[]): Promise<void> {
  if (jobIds.length === 0) return;
  await boss.cancel(INGEST_QUEUE, jobIds).catch((err) => logger.warn({ err }, "could not cancel ingest jobs"));
}
