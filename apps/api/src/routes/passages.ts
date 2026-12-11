// One cited passage, read live for the sources panel. Nothing is cached: once the document is deleted or
// replaced the chunk is gone and this returns 404, which the UI shows as "source removed".
import { Router } from "express";
import { z } from "zod";
import { withUser } from "../db/pool.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, uid } from "../middleware/requireAuth.js";

export const passagesRouter = Router();
passagesRouter.use(requireAuth);

passagesRouter.get("/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const row = await withUser(uid(req), async (db) =>
    (
      await db.query(
        `SELECT c.id, c.document_id AS "documentId", d.title AS "documentTitle", v.version_no AS "versionNo",
                (d.current_version_id = c.version_id) AS current, c.kind, c.page_start AS "pageStart",
                c.page_end AS "pageEnd", c.heading_path AS "headingPath", c.content
           FROM chunks c
           JOIN documents d ON d.id = c.document_id
           JOIN document_versions v ON v.id = c.version_id
          WHERE c.id = $1 AND c.user_id = $2`,
        [id, uid(req)],
      )
    ).rows[0],
  );
  if (!row) throw new HttpError(404, "This source was removed (its document was deleted or replaced).");
  res.set("Cache-Control", "no-store").json(row);
});
