import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

// TODO: GET  /conversations
// TODO: POST /conversations/:id/messages  retrieve (hybrid) -> answer with citations or abstain
