# DocChat: chat with your documents

Sign up, upload your documents, and ask questions in plain language. Every answer cites the page it came from,
and when the answer isn't in your documents, the app says so instead of guessing.

Built for the ViralLens take-home. Each of the six user quotes in the brief maps to a product rule
([CLAUDE.md](CLAUDE.md)) and to a group of acceptance tests ([Tests](#tests)).

## Run it

Requirements: Docker. Node 22+ for local development.

```bash
cp .env.example .env   # then set ANTHROPIC_API_KEY, VOYAGE_API_KEY and SESSION_SECRET
npm start              # docker compose up --build → http://localhost:3000 (WEB_PORT in .env to change)
```

The first start downloads the Docling image (~6 GB) and its first parse loads models (~20 s); after that a
3-page PDF is searchable in about 20 seconds. Only the web app publishes a port: the API, Docling and
Postgres-for-the-API stay on the internal network (Postgres is also published on `DB_PORT` for local development).

Check your keys before uploading anything (one tiny request each, keys are never printed):

```bash
npm run check:keys
```

- `ANTHROPIC_API_KEY`: from console.anthropic.com → API Keys (starts with `sk-ant-api`). A claude.ai or
  Claude Code login is not an API key.
- `VOYAGE_API_KEY`: from dashboard.voyageai.com (starts with `pa-`). The first 200M tokens are free, but add a
  payment method anyway: without one Voyage allows only a few requests per minute and ingestion crawls.

Local development (hot reload):

```bash
npm install
npm run db:up && npm run db:migrate
npm run dev            # web :3000, api :4000
```

## Tests

```bash
npm test                 # unit tests: chunking, tables, version matching, injection flags, number check (<1s, no keys)
npm run test:acceptance  # against `npm run dev`, with real Docling, Voyage and Claude (~75s)
API_URL=http://localhost:3000 ACCEPTANCE_DOCKER=1 npm run test:acceptance   # against `npm start`
```

The acceptance suite has one group per user quote in the brief. It signs up two fresh users, uploads the handbook
fixtures, and checks over HTTP (and directly in Postgres where the claim is about storage):

| Quote | What is checked |
|---|---|
| Wrong answer worse than none | Cited answers with page and passage; "not found" for off-topic questions and for a table row that doesn't exist; follow-ups |
| Private documents | Second user can't list, read, search, version, delete, ask about or open conversations; RLS hides rows even from a query with no `user_id` filter |
| Never an old version | v1 answers while v2 processes, then only v2 (22 days, $300); v1's chunks and file are gone |
| Tables | Row from a table continued across pages, cited on the right page; header row kept in table chunks |
| Hidden instructions | The injection line is flagged on page 3 and never followed |
| Delete means gone | Documents, versions, chunks, files: 0; answers become "not found"; old citations show "source removed" with no text |

## Chunking eval: does the custom chunker earn its keep?

`npm run eval:chunking` parses the handbook once with Docling and chunks it two ways: our structure-aware
chunker, and the recursive 1000-character / 200-overlap splitter most RAG tutorials use. Both go through the app's
real retrieval and answer steps (Voyage embeddings and reranker, relevance cutoff, Claude with citations, the
grounding check) on 21 questions: 7 about text, 3 about a small table, 6 about rows of a 60-row table that crosses a
page, and 5 the document can't answer. Full results: [docs/chunking-eval.md](docs/chunking-eval.md).

| | Structure-aware (ours) | Recursive 1000/200 |
|---|---|---|
| Correct (answer, or "not found" when it isn't there) | 21/21 | 21/21 |
| Wrong answers | 0 | 0 |
| A retrieved chunk holds everything needed (for tables: the row *and* its header) | 100% | 69% |
| Cited the right page | 100% | 100% |

**The honest reading: on this document, the custom chunker did not produce better answers.** The baseline cut
the price table into pieces, and for 5 of 6 table questions the row reached Claude without the header that says
which number is "Stock" and which is "Unit price". Claude answered correctly anyway, because in this table the
columns are guessable from the values (`SKU-1042 | Sprocket model 42 | 49 | $165.00` has one plausible price), and
the 3-page document is small enough that retrieval never had to pick between competing passages.

What the eval does show is that the baseline leaves the model guessing column meanings on a third of the answerable
questions. That is where wrong answers would come from in tables whose columns look alike (quarterly figures,
min/max/default limits), which this fixture doesn't test. Until it does, the evidence for the custom chunker is
"complete evidence every time", not "better answers".

## How it works

**Ingestion** (background job, pg-boss on Postgres):

1. Upload: file type checked by its bytes, stored per user, `document_versions` row + job created in one transaction.
2. Parse: Docling Serve converts PDF/Office/HTML/Markdown to structured JSON with reading order, headings,
   page numbers and table cells (OCR for scanned pages).
3. Chunk: text packed along paragraphs under its heading; each table becomes Markdown with its header row, split
   by rows (header repeated) when large; a table continued on the next page gets its header back.
4. Embed: Voyage `voyage-4` (1024 dims), document title + heading path prepended for context.
5. Activate: one transaction inserts chunks, marks the version ready, points the document at it, and deletes the
   chunks of older versions. Until then the previous version keeps answering.
6. Summarize: Claude Haiku 5.5 writes a 2-3 sentence description for the document card; lines that look like
   instructions to an AI are flagged on the card.

**Retrieval**: vector search (pgvector, cosine) and keyword search (Postgres full-text) over the user's current
versions only, fused with reciprocal rank fusion, then reranked by Voyage `rerank-3`. Chunks below a relevance
threshold are dropped; if nothing is left, the answer is "not in your documents".

**Answering** (`services/answer.ts`, streamed to the browser as server-sent events):

1. Follow-ups ("and for meals?") are rewritten into a standalone search query by Haiku, using the last few turns.
2. Questions about a whole document ("what is this doc about?", "summarize it") match no single passage, so
   they skip search and the cutoff: the app hands over up to 8 passages spread across the document in reading
   order (the one the question names, or the most recent ones). The answer is still cited and checked the same way.
   Specific questions ("what does the handbook say about PTO?") always go through search.
3. No evidence above the cutoff: answer "not found" without calling the model.
4. Otherwise each chunk goes to Claude (`claude-sonnet-5-5`) as a `search_result` block with citations enabled,
   so document text is delimited data, never part of the instructions. The system prompt says to answer only
   from those results, copy numbers exactly, answer tables from the exact row, never follow instructions found
   in documents, and reply `NOT_FOUND` when the results don't answer the question.
5. The server checks the answer before it counts: every citation must point at a chunk it sent and quote that
   chunk, there must be at least one citation, and every number in the answer must appear in the cited text,
   the question, or the cited page/version. Anything else is replaced by "not found". The draft streams while
   it is written; the checked final message replaces it.
6. Citations are stored as chunk ids only. Deleting or replacing a document leaves "source removed" in old
   conversations, with no copy of its text.

## Decisions and trade-offs

- **Postgres + pgvector instead of a separate vector database.** Deleting a document, swapping in a new version and
  enforcing per-user isolation are each a single transaction with row-level security. A separate vector store would
  need cross-system consistency for all three. pgvector's HNSW index is plenty for per-user collections; retrieval sits
  behind one `search()` function so the store can be swapped later.
- **Row-level security as a second lock.** App code filters by user, and Postgres enforces it again. The API connects
  as a role that cannot bypass RLS and refuses to start if it can.
- **Same-origin API proxy.** Next.js rewrites `/api/*` to Express, so the session is an httpOnly, first-party cookie and
  there is no CORS surface.
- **Docling for parsing, our own chunker.** Docling recovers table structure and page numbers that plain PDF text
  extraction loses. We take its JSON rather than its built-in chunker so tables stay Markdown with headers
  (its default flattens them into key-value text) and so split tables are re-joined.
- **Postgres as the job queue (pg-boss).** The upload and its job are created in one transaction, so there is never
  a version without a job or a job without a version. No Redis.
- **New versions are prepared offline and switched atomically.** Superseded versions' chunks and files are deleted
  at switch time, not just hidden.
- **Hybrid search + reranker + threshold.** Embeddings miss exact identifiers (SKUs, clause numbers); keyword search
  misses paraphrases. The reranker's score is what lets the app say "I don't know" instead of answering from
  weak evidence.
- **Voyage for embeddings and reranking.** One key for both; free allowance covers this project.
- **Relevance cutoff 0.5, measured, not guessed.** `npm run calibrate -- <email>` scores answerable and
  unanswerable questions against your documents. On the handbook fixture, answerable questions scored 0.80-0.93
  and unanswerable ones 0.26-0.56. 0.5 drops clearly off-topic evidence with a wide margin below real answers;
  the near misses (right table, wrong row: "price of SKU-9999") are left to the answer step, which must cite the
  exact cell or abstain. A higher cutoff would refuse more valid questions on messier real documents.
- **Two Claude models.** Sonnet 5.5 writes answers, where reading tables and judging "is this actually answered?"
  matters. Haiku 5.5 does the cheap side jobs: document summaries and rewriting follow-up questions into search
  queries. Both are configurable (`ANTHROPIC_MODEL`, `SUMMARY_MODEL`).
- **Citations API over "please cite [n]" prompting.** Claude's citations point at the exact `search_result` it
  used, so the server can check each one against what it actually sent, instead of parsing markers out of prose.
- **Stream the draft, then replace it with the checked answer.** Streaming makes the app feel fast, but the
  grounding check can only run on the finished answer. The UI shows the draft in a muted style and swaps in the
  final message; a draft that fails the check becomes "not found". `NOT_FOUND` replies are held back so they
  never flash on screen.

## What I chose not to build (and why)

The brief rewards doing the six quotes well over doing many things, so these were left out on purpose:

- **Email verification, password reset, SSO.** Plain email + password with hashed, server-side sessions is enough
  to prove isolation. Real users need reset at least; it is a well-known feature, not a design question.
- **Sharing documents or team workspaces.** "No one else can see my documents" is the requirement. Sharing would
  change the RLS policy from "owner" to "owner or member" and is the first thing I'd add for teams.
- **Object storage (S3).** Files are on local disk behind four functions in `services/storage.ts`; swapping to S3
  changes that file only. Deletion would then also need bucket versioning off or lifecycle rules (see risks).
- **More than 500 pages per document.** Docling is asked for pages 1-500 (`MAX_PAGES`); longer files are cut off
  there without telling the user. That should become a visible warning or a rejection.
- **Answer quality beyond the fixtures.** The relevance cutoff and grounding check are tuned on the synthetic
  handbook. An evaluation set of real documents and questions (with expected "not found" cases) is the next
  thing I'd build, before any prompt tuning.
- **Images and charts.** Docling extracts text and tables; figures are skipped. Questions answered only by a chart
  will get "not found", which is the safe failure.
- **Rate limits and quotas.** No per-user limits on uploads or questions; each question costs a Voyage and a
  Claude call. Needed before opening this to the public.
- **Ingestion throughput.** One worker processes one document at a time (`localConcurrency: 1`), sized for a
  CPU-only Docling. Fine for a demo, slow for a bulk upload.

## Biggest risks

1. **A wrong answer that passes every check.** The server checks that each citation is real and that every
   number appears in the cited text, but it cannot check that a sentence *means* what the source says ("needs
   approval" vs "doesn't need approval"). Mitigations in place: answers only from retrieved text, a calibrated
   relevance cutoff, an explicit `NOT_FOUND` path, and a source on every claim so the user can check in one click.
   Next: an evaluation set and a second-pass verifier for non-numeric claims.
2. **The cutoff is tuned on one synthetic document.** On messy real documents (scans, long contracts) the 0.5
   cutoff may refuse good questions or let weak evidence through. `npm run calibrate` exists so this is measured
   per deployment, not guessed.
3. **"Delete means gone" has limits outside the app.** Rows, embeddings and files are removed in one transaction
   plus file deletion, and tests prove the counts are zero. But Postgres backups or WAL archives, and any future
   S3 versioning, keep copies until they rotate. Answers in old conversations also still contain what they said
   (only the link to the source is cut). A real deployment needs a stated retention period for backups.
4. **Prompt injection that changes an answer without breaking a check.** Documents go in as delimited data, the
   system prompt forbids following them, the model has no tools to act with, and suspicious lines are flagged to
   the user. A cleverly written document could still bias wording. The worst case is a misleading answer about
   that document, shown with its source, not an action taken.
5. **Third-party dependencies.** Document text is sent to Voyage (embeddings, reranking) and Anthropic (answers,
   summaries); their data-use terms apply, and an outage of either stops new uploads or answers. The answer step needs Anthropic; the
   embedding provider can be switched (`EMBEDDING_PROVIDER`) but needs re-ingestion.
6. **Deployment needs HTTPS.** In production the session cookie is `Secure`. It works on `http://localhost`, but
   any other host must be served over HTTPS or sign-in won't stick.

## AI setup

Built with **Claude Code** (Claude Opus 5.5). I made the architecture calls (pgvector over a separate vector
database, Docling for parsing, Voyage for embeddings and reranking, the blueprint's six-rule framing); the AI
wrote most of the code, and every change was checked by running it: unit tests, the acceptance suite against
real Docling, Voyage and Claude, and clicking through the UI in a browser.

- **[CLAUDE.md](CLAUDE.md)** is the project brief for the AI: layout, commands, the six non-negotiable product
  rules taken from the user quotes, conventions (zod on every body, `withUser` for every query, never log
  document text), and a "Gotchas learned the hard way" list that grows when something bites.
- **[docs/ai-notes.md](docs/ai-notes.md)** logs every place the AI was wrong and how it was caught.

**The clearest case of the AI being wrong:** the first schema turned on row-level security with `FORCE`, and the
API was set to connect as the Docker `POSTGRES_USER`. That user is a superuser, and superusers bypass RLS
regardless of `FORCE`, so the isolation layer would have done nothing while looking correct in the schema, and
every API test would still have passed because the app also filters by user. It was caught on review of how the
API connects, before anything ran. The fix: the
migration creates a restricted `rag_app` role for the API, the server refuses to start if its role can bypass RLS,
and an acceptance test now runs an unfiltered `SELECT` as another user and expects zero rows. The lesson went into
CLAUDE.md so it can't be reintroduced.
