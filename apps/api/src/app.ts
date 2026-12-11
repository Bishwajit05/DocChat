import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import multer from "multer";
import { ZodError } from "zod";
import { authRouter } from "./routes/auth.js";
import { documentsRouter } from "./routes/documents.js";
import { chatRouter } from "./routes/chat.js";
import { searchRouter } from "./routes/search.js";
import { passagesRouter } from "./routes/passages.js";
import { pool } from "./db/pool.js";
import { HttpError } from "./lib/http.js";
import { logger } from "./lib/logger.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/api/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  });
  app.use("/api/auth", authRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/chat", chatRouter);
  app.use("/api/search", searchRouter);
  app.use("/api/passages", passagesRouter);

  app.use((_req, res) => res.status(404).json({ error: "Not found" }));

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof ZodError) return res.status(400).json({ error: "Invalid request" });
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      return res.status(tooBig ? 413 : 400).json({ error: tooBig ? "File is too large" : "Invalid upload" });
    }
    logger.error({ err, path: req.path }, "unhandled error");
    res.status(500).json({ error: "Something went wrong" });
  };
  app.use(onError);
  return app;
}
