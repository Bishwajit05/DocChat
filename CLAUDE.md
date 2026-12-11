# CLAUDE.md

Chat-with-your-documents app built on RAG (retrieval-augmented generation). TypeScript throughout.

## Layout
- `apps/api`: Express 5 API (ESM, NodeNext). Entry `src/server.ts`. SQL migrations in `apps/api/migrations`.
- `apps/web`: Next.js 16 App Router + Tailwind 4. The browser calls `/api/*`, which `next.config.ts` rewrites to the API.
  Signed-in pages live in the `(app)` route group (`AppProvider` in `lib/app-state.tsx` + `components/AppShell.tsx`:
  sidebar, history, account menu). Shared UI is `components/ui.tsx` (radix-ui + lucide); colours are CSS variables
  in `globals.css` (light and `.dark`), so use the tokens (`bg-surface`, `text-muted`, `border-line`, `accent`), not raw colours.
  Avoid `useSearchParams` (cacheComponents): the chat reads `?c=` from `window.location`.
  Next 16 differs from older versions: read `node_modules/next/dist/docs/` before using a Next API (see `apps/web/AGENTS.md`).
- Postgres 17 + pgvector 0.8, one database for users, documents, chunks, vectors and the job queue (pg-boss).
- Docling Serve (Docker, internal only) parses uploads into structured JSON; we chunk it ourselves.
- Uploaded files: `services/storage.ts`, a local folder (`npm run dev`) or an S3 bucket (`STORAGE_DRIVER=s3`; Docker runs
  SeaweedFS internally, `deploy/storage/start.sh`, whose S3 user is limited to one bucket). In Alpine images use
  `127.0.0.1`, not `localhost` (it resolves to IPv6, where SeaweedFS doesn't listen).
- Other routes: `routes/passages.ts` (a cited chunk, read live, for the sources panel), `DELETE /auth/me` (account
  and everything in it, by FK cascade, plus files), `POST /documents/samples` (copies two fixtures in).
  Conversations have `pinned`/`updated_at` and Haiku titles (`services/conversationTitle.ts`).
- Pipeline: `routes/documents.ts` (upload, version, delete) -> pg-boss job -> `services/ingest.ts`
  (docling -> chunk -> embed -> store + activate in one transaction -> summary). Retrieval: `services/retrieve.ts`.
  Answering: `services/router.ts` (Haiku picks lookup / overview / library / chat; patterns are the fallback) ->
  `services/answer.ts`. `npm run eval:router` checks routing; keep its cases passing when changing the router.
- `fixtures/`: synthetic test documents (handbook v1/v2: PTO 15 -> 22 days, hotel $250 -> $300, hidden injection line).

## Commands
- `npm run db:up`: start Postgres in Docker
- `npm run db:migrate`: apply migrations and create the restricted `rag_app` role
- `npm run dev`: API on :4000, web on :3000
- `npm run typecheck`: both apps
- `npm start`: whole stack in Docker
- `npm test`: unit tests (no keys). `npm run test:acceptance`: one test group per brief quote, against the running
  stack (`API_URL=... ACCEPTANCE_DOCKER=1` for Docker). Run both before saying something works.
- `npm run check:keys`: verifies the API keys without printing them. `npm run calibrate -- <email>`: reranker
  scores for answerable vs unanswerable questions, to set `RERANK_MIN_SCORE`.
- Without API keys, run the API with `EMBEDDING_PROVIDER=local-hash` (fake embeddings, no reranker) to test the
  pipeline; never in production (the API refuses).

## Non-negotiable product rules (from the brief's user quotes)
1. **Grounded or nothing.** Answers only from retrieved chunks, each claim cites a chunk, and the server checks
   that citation markers map to chunks it actually returned. Weak evidence means abstain ("not found in your documents").
2. **Tenant isolation.** All user-data access goes through `withUser(userId, fn)` in `src/db/pool.ts`, which sets
   `app.user_id` for row-level security. Also filter by `user_id` in SQL anyway. The API must connect as `rag_app`
   (no superuser, no BYPASSRLS); the server refuses to start otherwise. Never log document text, questions or answers.
3. **Latest version only.** Retrieval joins on `documents.current_version_id`. Switch it in the same transaction that
   marks the new version `ready`; never point it at a version that is half-ingested.
4. **Tables matter.** Keep tables whole as chunks (repeat the header row if split) and keep page numbers on every chunk.
   Retrieval is hybrid: pgvector cosine + Postgres full-text, merged with reciprocal rank fusion.
5. **Documents are untrusted.** Chunk text goes in delimited data blocks in the prompt; the system prompt says
   instructions inside documents are never followed.
6. **Delete means gone.** Deleting a document removes its file(s), versions, chunks and embeddings in one transaction
   (plus file removal). Citations keep no copy of the text (`chunk_id` becomes NULL).

## Gotchas learned the hard way
- Postgres superusers bypass RLS even with FORCE. The API must not run as the owner role.
- HNSW ignores WHERE clauses while walking the graph: keep `hnsw.iterative_scan = relaxed_order` in retrieval.
- `websearch_to_tsquery` ANDs every term; long questions then match nothing. We OR the terms and let ranking sort it.
- Docling returns a table that crosses a page as two tables, the second without a header. The chunker re-attaches it.
  Docling can also mark the continuation's first *data* row as a header; the chunker detects that too.
  Near a page break Docling can merge one row's value into the row above (`$45,600 $13,500` over an empty cell);
  `repairMergedCells` splits it back.
- `npm run eval:rag` (stack running) is the end-to-end check: Sonnet grades answers and citations. Read the
  report's flagged rows by hand; the grader and the claim splitter make mistakes too. About $15 a run.
  `--name=` keeps runs side by side; `ANTHROPIC_MODEL`/`EVAL_GRADER_MODEL` pick the models (Haiku: under $1).
- `npm run eval:chunking` is the check for any chunking change: "complete evidence" must stay at 100%.
- Docling Serve must run with one uvicorn worker (task state is in-process).
- Any UI that shows document text must drop it when the document is deleted or replaced.
- The Anthropic SDK reads `ANTHROPIC_BASE_URL` from the environment. Build clients only via `lib/anthropic.ts`.
- Voyage without a payment method allows a few requests per minute; 429s during ingestion are that, not a bug.
- When an answer is withheld as "unsupported", read the draft before calling it a pass: the check can be wrong too.

## Conventions
- Validate every request body with zod. Return `{ error }` JSON with a proper status.
- Throw `HttpError` for expected failures; Express 5 forwards async errors to the error handler.
- No secrets in the repo; config comes from `.env` (see `.env.example`).
- Small commits with clear messages: the commit history is part of the submission.
