import crypto from "node:crypto";
import type { Response } from "express";
import { pool } from "../db/pool.js";
import { isProd } from "../env.js";

export const SESSION_COOKIE = "sid";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function createSession(res: Response, userId: string): Promise<void> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  await pool.query("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
    hashToken(token),
    userId,
    expires,
  ]);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    expires,
    path: "/",
  });
}

export async function userIdForToken(token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const { rows } = await pool.query<{ user_id: string }>(
    "SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > now()",
    [hashToken(token)],
  );
  return rows[0]?.user_id ?? null;
}

export async function destroySession(res: Response, token: string | undefined): Promise<void> {
  if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}
