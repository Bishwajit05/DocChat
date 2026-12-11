import { Router } from "express";
import { z } from "zod";
import { withUser } from "../db/pool.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { requireAuth, uid } from "../middleware/requireAuth.js";
import { answerQuestion, type Turn } from "../services/answer.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

const uuid = z.uuid();
const AskBody = z.object({
  conversationId: z.uuid().optional(),
  question: z.string().trim().min(1).max(2000),
});

// ---------- conversations ----------
chatRouter.get("/conversations", async (req, res) => {
  const rows = await withUser(uid(req), async (db) =>
    (
      await db.query(
        `SELECT c.id, c.title, c.created_at AS "createdAt",
                (SELECT max(created_at) FROM messages m WHERE m.conversation_id = c.id) AS "lastMessageAt"
           FROM conversations c WHERE c.user_id = $1
          ORDER BY coalesce((SELECT max(created_at) FROM messages m WHERE m.conversation_id = c.id), c.created_at) DESC
          LIMIT 100`,
        [uid(req)],
      )
    ).rows,
  );
  res.json(rows);
});

chatRouter.get("/conversations/:id", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const result = await withUser(uid(req), async (db) => {
    const conv = await db.query(`SELECT id, title FROM conversations WHERE id = $1 AND user_id = $2`, [id, uid(req)]);
    if (!conv.rows[0]) return null;
    const { rows: messages } = await db.query(
      `SELECT id, role, content, abstained, created_at AS "createdAt"
         FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at, role`,
      [id, uid(req)],
    );
    // Sources are read live from the chunk. If the document was deleted or replaced, chunk_id is NULL and the
    // source shows as removed: no copy of document text is kept with the conversation.
    const { rows: cites } = await db.query(
      `SELECT mc.message_id AS "messageId", mc.marker, mc.chunk_id AS "chunkId",
              c.document_id AS "documentId", d.title AS "documentTitle", v.version_no AS "versionNo",
              c.page_start AS "pageStart", c.page_end AS "pageEnd", c.content AS quote
         FROM message_citations mc
         JOIN messages m ON m.id = mc.message_id
         LEFT JOIN chunks c ON c.id = mc.chunk_id
         LEFT JOIN documents d ON d.id = c.document_id
         LEFT JOIN document_versions v ON v.id = c.version_id
        WHERE m.conversation_id = $1 AND mc.user_id = $2
        ORDER BY mc.marker`,
      [id, uid(req)],
    );
    return {
      ...conv.rows[0],
      messages: messages.map((m) => ({
        ...m,
        citations: cites
          .filter((c) => c.messageId === m.id)
          .map(({ messageId: _m, ...c }) => ({ ...c, removed: c.chunkId == null })),
      })),
    };
  });
  if (!result) throw new HttpError(404, "Conversation not found");
  res.json(result);
});

chatRouter.delete("/conversations/:id", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const n = await withUser(uid(req), async (db) =>
    (await db.query(`DELETE FROM conversations WHERE id = $1 AND user_id = $2`, [id, uid(req)])).rowCount,
  );
  if (!n) throw new HttpError(404, "Conversation not found");
  res.status(204).end();
});

// ---------- ask (server-sent events) ----------
// Events: meta {conversationId}, sources {count}, delta {text}, final {message}, error {error}
chatRouter.post("/ask", async (req, res) => {
  const userId = uid(req);
  const { conversationId, question } = AskBody.parse(req.body);

  // Load or create the conversation before streaming, so errors here are plain JSON responses.
  const { convId, history } = await withUser(userId, async (db) => {
    if (conversationId) {
      const c = await db.query(`SELECT id FROM conversations WHERE id = $1 AND user_id = $2`, [conversationId, userId]);
      if (!c.rows[0]) throw new HttpError(404, "Conversation not found");
      const { rows } = await db.query<Turn>(
        `SELECT role, content FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at, role`,
        [conversationId, userId],
      );
      return { convId: conversationId, history: rows };
    }
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id`,
      [userId, question.slice(0, 80)],
    );
    return { convId: rows[0]!.id, history: [] as Turn[] };
  });

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = new AbortController();
  res.on("close", () => abort.abort());

  send("meta", { conversationId: convId });
  try {
    const result = await answerQuestion(userId, question, history, {
      signal: abort.signal,
      onSources: (count) => send("sources", { count }),
      onDelta: (text) => send("delta", { text }),
    });
    logger.info({ route: result.route, abstained: result.abstained, reason: result.reason }, "answered"); // no text
    const saved = await withUser(userId, async (db) => {
      await db.query(`INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3)`, [
        convId,
        userId,
        question,
      ]);
      // Insert slightly later so ordering by created_at is stable within the transaction.
      const { rows } = await db.query<{ id: string; createdAt: string }>(
        `INSERT INTO messages (conversation_id, user_id, role, content, abstained, created_at)
         VALUES ($1, $2, 'assistant', $3, $4, clock_timestamp()) RETURNING id, created_at AS "createdAt"`,
        [convId, userId, result.text, result.abstained],
      );
      const messageId = rows[0]!.id;
      for (const c of result.citations) {
        await db.query(`INSERT INTO message_citations (message_id, user_id, marker, chunk_id) VALUES ($1, $2, $3, $4)`, [
          messageId,
          userId,
          c.marker,
          c.chunkId,
        ]);
      }
      return rows[0]!;
    });
    send("final", {
      message: {
        id: saved.id,
        role: "assistant",
        content: result.text,
        abstained: result.abstained,
        reason: result.reason,
        createdAt: saved.createdAt,
        citations: result.citations.map((c) => ({ ...c, removed: false })),
      },
    });
  } catch (err) {
    if (abort.signal.aborted) return;
    // Never log the question or answer text.
    logger.error({ err: (err as Error).message }, "chat answer failed");
    send("error", { error: "Something went wrong answering this question. Please try again." });
  } finally {
    res.end();
  }
});
