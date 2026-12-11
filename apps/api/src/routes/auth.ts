import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool, withUser } from "../db/pool.js";
import { logger } from "../lib/logger.js";
import { cancelIngest } from "../lib/queue.js";
import { deleteFile, listUserFiles } from "../services/storage.js";
import { createSession, destroySession, SESSION_COOKIE } from "../lib/auth.js";
import { requireAuth, uid } from "../middleware/requireAuth.js";

export const authRouter = Router();

// Real hash of a throwaway value, so login takes the same time whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

const credentials = z.object({
  email: z.email().transform((e) => e.trim().toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

authRouter.post("/signup", async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { email, password } = parsed.data;
  const hash = await bcrypt.hash(password, 12);
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users(email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id",
    [email, hash],
  );
  const user = rows[0];
  if (!user) return res.status(409).json({ error: "An account with that email already exists" });
  await createSession(res, user.id);
  res.status(201).json({ id: user.id, email });
});

authRouter.post("/login", async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid email or password" });
  const { email, password } = parsed.data;
  const { rows } = await pool.query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE email = $1",
    [email],
  );
  const user = rows[0];
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) return res.status(401).json({ error: "Invalid email or password" });
  await createSession(res, user.id);
  res.json({ id: user.id, email });
});

authRouter.post("/logout", async (req, res) => {
  await destroySession(res, req.cookies?.[SESSION_COOKIE]);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const { rows } = await pool.query<{ id: string; email: string }>("SELECT id, email FROM users WHERE id = $1", [
    uid(req),
  ]);
  res.json(rows[0]);
});

// Delete the account and everything in it: documents, versions, chunks, embeddings, conversations, sessions and
// stored files. The password is asked again so a left-open session can't do it by accident.
const DeleteBody = z.object({ password: z.string().min(1).max(200) });

authRouter.delete("/me", requireAuth, async (req, res) => {
  const userId = uid(req);
  const parsed = DeleteBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter your password to delete your account" });
  const { rows } = await pool.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId]);
  if (!rows[0] || !(await bcrypt.compare(parsed.data.password, rows[0].password_hash))) {
    return res.status(401).json({ error: "That password isn't right" });
  }
  const jobs = await withUser(userId, async (db) =>
    (await db.query<{ job_id: string | null }>("SELECT job_id FROM document_versions WHERE user_id = $1", [userId])).rows,
  );
  // Every user table references users(id) ON DELETE CASCADE, so this one statement removes all their rows.
  await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  await cancelIngest(jobs.map((j) => j.job_id).filter((j): j is string => !!j));
  const keys = await listUserFiles(userId).catch(() => [] as string[]);
  let failed = 0;
  for (const k of keys) await deleteFile(k).catch(() => failed++);
  if (failed) logger.error({ count: failed }, "stored files could not be deleted after account deletion");
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.status(204).end();
});
