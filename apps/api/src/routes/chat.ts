import { Router } from "express";
import { z } from "zod";
import { withUser } from "../db/pool.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { requireAuth, uid } from "../middleware/requireAuth.js";
import { answerQuestion, type Turn } from "../services/answer.js";
import { conversationTitle, fallbackTitle } from "../services/conversationTitle.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

const uuid = z.uuid();
const AskBody = z.object({
  conversationId: z.uuid().optional(),
  question: z.string().trim().min(1).max(2000),
  /** Answer only from these documents ("ask about this document"). Omitted or empty: all documents. */
  documentIds: z.array(z.uuid()).max(100).optional(),
});
const ListQuery = z.object({ q: z.string().trim().max(200).optional() });
const PatchBody = z
  .object({ title: z.string().trim().min(1).max(120).optional(), pinned: z.boolean().optional() })
  .refine((b) => b.title !== undefined || b.pinned !== undefined, "Nothing to change");

// ---------- conversations ----------
// Newest activity first, pinned ones on top. `q` searches titles and the user's own messages in them.
chatRouter.get("/conversations", async (req, res) => {
  const { q } = ListQuery.parse(req.query);
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await withUser(uid(req), async (db) =>
    (
      await db.query(
        `SELECT c.id, c.title, c.pinned, c.created_at AS "createdAt", c.updated_at AS "lastMessageAt"
           FROM conversations c
          WHERE c.user_id = $1
            AND ($2::text IS NULL OR c.title ILIKE $2
                 OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user' AND m.content ILIKE $2))
          ORDER BY c.pinned DESC, c.updated_at DESC
          LIMIT 200`,
        [uid(req), like],
      )
    ).rows,
  );
  res.json(rows);
});

// Rename or pin.
chatRouter.patch("/conversations/:id", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const body = PatchBody.parse(req.body);
  const row = await withUser(uid(req), async (db) =>
    (
      await db.query(
        `UPDATE conversations SET title = coalesce($3, title), pinned = coalesce($4, pinned)
          WHERE id = $1 AND user_id = $2
          RETURNING id, title, pinned, created_at AS "createdAt", updated_at AS "lastMessageAt"`,
        [id, uid(req), body.title ?? null, body.pinned ?? null],
      )
    ).rows[0],
  );
  if (!row) throw new HttpError(404, "Conversation not found");
  res.json(row);
});

chatRouter.get("/conversations/:id", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const result = await withUser(uid(req), async (db) => {
    const conv = await db.query(`SELECT id, title, pinned FROM conversations WHERE id = $1 AND user_id = $2`, [id, uid(req)]);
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
// Events: meta {conversationId}, route {intent, documents}, sources {count}, delta {text}, final {message}, error {error}
chatRouter.post("/ask", async (req, res) => {
  const userId = uid(req);
  const { conversationId, question, documentIds } = AskBody.parse(req.body);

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
      [userId, fallbackTitle(question)],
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
  // A new conversation gets a short title, written while the answer is being prepared.
  const title = conversationId ? null : conversationTitle(question);
  try {
    const result = await answerQuestion(userId, question, history, {
      signal: abort.signal,
      documentIds,
      onRoute: (intent, documents) => send("route", { intent, documents }),
      onSources: (count) => send("sources", { count }),
      onDelta: (text) => send("delta", { text }),
    });
    logger.info({ route: result.route, abstained: result.abstained, reason: result.reason }, "answered"); // no text
    const newTitle = title ? await title : null; // usually done by now; never awaited inside the transaction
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
      await db.query(
        `UPDATE conversations SET updated_at = now(), title = coalesce($3, title) WHERE id = $1 AND user_id = $2`,
        [convId, userId, newTitle],
      );
      return { ...rows[0]!, title: newTitle };
    });
    send("final", {
      conversationTitle: saved.title,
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
