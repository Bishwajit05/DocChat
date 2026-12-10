import pino from "pino";

// Never log document content, chunk text, questions or answers: they are user data.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: ["req.headers.cookie", "req.headers.authorization", "password"],
});
