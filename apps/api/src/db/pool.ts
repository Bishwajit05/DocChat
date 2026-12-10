import pg from "pg";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });

/**
 * Run `fn` in a transaction scoped to one user. Sets `app.user_id` for the
 * transaction so row-level security only exposes that user's rows.
 * All access to user data must go through here.
 */
export async function withUser<T>(userId: string, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Refuse to start if the DB role would silently bypass row-level security. */
export async function assertRlsEnforced(): Promise<void> {
  const { rows } = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean; current_user: string }>(
    "SELECT rolsuper, rolbypassrls, current_user FROM pg_roles WHERE rolname = current_user",
  );
  const role = rows[0];
  if (!role) throw new Error("Could not read current database role");
  if (role.rolsuper || role.rolbypassrls) {
    const msg = `DB role "${role.current_user}" bypasses row-level security. Connect the API as the restricted app role (see README).`;
    if (process.env.ALLOW_RLS_BYPASS === "1") logger.warn(msg);
    else throw new Error(msg);
  }
}
