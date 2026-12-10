/**
 * Applies SQL files in /migrations in order, once each, then makes sure the
 * restricted app role exists. Runs as the database owner (MIGRATION_DATABASE_URL).
 */
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";
import pg from "pg";
import { PgBoss } from "pg-boss";
import { INGEST_QUEUE, ingestQueueOptions } from "../lib/queue-config.js";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../../.env"), quiet: true });

const url = process.env.MIGRATION_DATABASE_URL;
const appRole = process.env.APP_DB_USER ?? "rag_app";
const appPassword = process.env.APP_DB_PASSWORD;
if (!url) throw new Error("MIGRATION_DATABASE_URL is required");
if (!appPassword) throw new Error("APP_DB_PASSWORD is required");
if (!/^[a-z_][a-z0-9_]*$/.test(appRole)) throw new Error("APP_DB_USER must be a simple identifier");

const migrationsDir = path.resolve(here, "../../migrations");
const client = new pg.Client({ connectionString: url });
await client.connect();

try {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Set(
    (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
  );
  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await fs.readFile(path.join(migrationsDir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`migration ${file} failed: ${(err as Error).message}`);
    }
  }

  // Restricted role for the API: no superuser, no BYPASSRLS, DML only.
  const exists = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [appRole]);
  const pw = client.escapeLiteral(appPassword);
  if (exists.rowCount === 0) {
    await client.query(`CREATE ROLE ${appRole} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD ${pw}`);
  } else {
    await client.query(`ALTER ROLE ${appRole} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD ${pw}`);
  }
  await client.query(`GRANT USAGE ON SCHEMA public TO ${appRole}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appRole}`);
  await client.query(`REVOKE ALL ON schema_migrations FROM ${appRole}`);

  // pg-boss installs its own schema. Do it here, as the owner, so the API's
  // restricted role never needs CREATE. Queues are created up front too.
  const boss = new PgBoss({ connectionString: url, schema: "pgboss", supervise: false, schedule: false });
  boss.on("error", (err) => console.error("pg-boss:", err.message));
  await boss.start();
  await boss.createQueue(INGEST_QUEUE, ingestQueueOptions).catch((err: Error) => {
    if (!/already exists/i.test(err.message)) throw err;
  });
  await boss.stop();
  await client.query(`GRANT USAGE ON SCHEMA pgboss TO ${appRole}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO ${appRole}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO ${appRole}`);
  await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO ${appRole}`);
  console.log(`role ${appRole} ready; migrations up to date`);
} finally {
  await client.end();
}
