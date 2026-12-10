import { Router } from "express";
import { z } from "zod";
import { requireAuth, uid } from "../middleware/requireAuth.js";
import { retrieve } from "../services/retrieve.js";

// Retrieval without generation: lets you see exactly what evidence a question would get.
export const searchRouter = Router();
searchRouter.use(requireAuth);

const body = z.object({ query: z.string().trim().min(1).max(2000) });

searchRouter.post("/", async (req, res) => {
  const parsed = body.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a question" });
  const results = await retrieve(uid(req), parsed.data.query);
  res.json({ results });
});
