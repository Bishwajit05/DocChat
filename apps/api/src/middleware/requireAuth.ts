import type { NextFunction, Request, Response } from "express";
import { SESSION_COOKIE, userIdForToken } from "../lib/auth.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const userId = await userIdForToken(req.cookies?.[SESSION_COOKIE]);
  if (!userId) return res.status(401).json({ error: "Not signed in" });
  req.userId = userId;
  next();
}

/** For handlers behind requireAuth. */
export function uid(req: Request): string {
  if (!req.userId) throw new Error("uid() called on an unauthenticated route");
  return req.userId;
}
