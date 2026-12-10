import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../db/pool.js";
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
