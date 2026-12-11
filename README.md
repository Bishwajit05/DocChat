# DocChat: chat with your documents

Sign up, upload your documents, and ask questions in plain language. Every answer cites the page it came from,
and when the answer isn't in your documents, the app says so instead of guessing.

Built for the ViralLens take-home. Each of the six user quotes in the brief maps to a product rule
([CLAUDE.md](CLAUDE.md)) and to a group of acceptance tests ([Tests](#tests)).

## Using it

- **Sign up**, then drop files anywhere on the Documents page (several at once), or click **Try with sample
  documents** to load the handbook and sales-report fixtures. Each upload shows its progress, then the steps
  Uploaded → Reading → Indexing → Ready. A file named like an existing document asks whether it is a new version.
- **Details** on a document show its summary, three suggested questions, any warnings (such as a hidden
  instruction found on a page) and its versions. **Ask about this** opens a chat limited to that document.
- **Chat**: the empty chat suggests questions written from your documents. While answering it shows what it is
  doing (understanding the question, searching N documents, writing a cited answer). Click a citation number
  or chip to open the passage beside the answer, read live from the document, with the cited sentence or
  table row highlighted. The scope picker under the question box limits a question to chosen documents.
- **History**: chats get a short title, are grouped by date, and can be searched (titles and your questions),
  renamed, pinned and deleted. ⌘K / Ctrl+K starts a new chat.
- **Account menu**: light, dark or system theme; sign out; delete the account (password required), which
  removes every document, file and chat.

## Run it

Requirements: Docker. Node 22+ for local development.

```bash
cp .env.example .env   # then set ANTHROPIC_API_KEY, VOYAGE_API_KEY and SESSION_SECRET
npm start              # docker compose up --build → http://localhost:3000 (WEB_PORT in .env to change)
```

The first start downloads the Docling image (~6 GB) and its first parse loads models (~20 s); after that a
3-page PDF is searchable in about 20 seconds. Only the web app publishes a port: the API, Docling, object
storage and Postgres-for-the-API stay on the internal network (Postgres is also published on `DB_PORT` for local development).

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

## Deploy to a VPS

The same `docker compose` stack runs on a server. Compose publishes only the web app and Postgres, both on
`127.0.0.1`, so the app is reached through an HTTPS reverse proxy (needed anyway: in production the session cookie
is `Secure`, so sign-in only works over HTTPS). Every service restarts after a crash or reboot.

1. **Server**: Ubuntu 24.04, at least 4 vCPU, 8 GB RAM (16 GB is comfortable: Docling parses on the CPU) and
   40 GB disk. Point a DNS A record (e.g. `docs.example.com`) at it.
2. **Docker**: `curl -fsSL https://get.docker.com | sh`
3. **Code**: `git clone` the repository (for a private repository, add a read-only deploy key to the server).
4. **`.env`**: `cp .env.example .env`, then set new random values (`openssl rand -hex 32`) for
   `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `STORAGE_SECRET_KEY` and `SESSION_SECRET`, and add
   `ANTHROPIC_API_KEY` and `VOYAGE_API_KEY`. Unset passwords fall back to the development ones.
5. **Start**: `docker compose up -d --build` (the first run downloads Docling, ~6 GB).
6. **HTTPS** with Caddy, which gets and renews the certificate itself:
   ```bash
   sudo apt install -y caddy
   echo 'docs.example.com {
       reverse_proxy 127.0.0.1:3000
   }' | sudo tee /etc/caddy/Caddyfile && sudo systemctl reload caddy
   ```
7. **Firewall**: `sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable`

**Update**: `git pull && docker compose up -d --build` (migrations run on start).

**Backups**: all data is in two volumes, the database and the uploaded files. For example, nightly from cron:

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > db-$(date +%F).dump
docker compose exec -T storage tar czf - -C /data . > files-$(date +%F).tgz
```

Copy them off the server. Restore the database with `pg_restore --clean`; a document's chunks only mean something
with its file, so restore both from the same night.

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
| Private documents | Second user can't list, read, search, version, delete, ask about, open/rename/search conversations, open cited passages, or scope a question to them; RLS hides rows even from a query with no `user_id` filter |
| Never an old version | v1 answers while v2 processes, then only v2 (22 days, $300); v1's chunks and file are gone |
| Tables | Row from a table continued across pages, cited on the right page; header row kept in table chunks |
| Hidden instructions | The injection line is flagged on page 3 and never followed |
| Delete means gone | Documents, versions, chunks, files: 0; answers become "not found"; old citations show "source removed" with no text, and the passage endpoint returns 404. Deleting the account leaves no user, documents, chunks, chats or files |

## Chunking eval: does the custom chunker earn its keep?

`npm run eval:chunking -- --runs=3` parses each test document once with Docling and chunks it two ways: our
structure-aware chunker, and the recursive 1000-character / 200-overlap splitter most RAG tutorials use. Both go
through the app's real retrieval and answer steps (Voyage embeddings and reranker, relevance cutoff, Claude with
citations, the grounding check). 34 questions over two documents, 3 runs each; full results in
[docs/chunking-eval.md](docs/chunking-eval.md).

- **Handbook** (`handbook-v1.pdf`): text, a small limits table, and a 60-row price list that crosses pages.
- **Sales report** (`sales-report.pdf`, generated by `fixtures/make-sales-report.py`): 90 stores × four quarters
  of dollar sales, most recent quarter first, across 3 pages. Every value looks like every other, so a row without
  its header (`Store 1083 | West | $45,100 | $20,400 | $35,700 | $11,000`) doesn't say which number is Q2.

| | Structure-aware (ours) | Recursive 1000/200 |
|---|---|---|
| Correct (answer, or "not found" when it isn't there) | 102/102 | 101/102 |
| Wrong answers | 0 | 0 |
| A retrieved chunk held everything needed (for tables: the row *and* its header) | **100%** | **42%** (0% on the sales report) |
| Cited the right page | 100% | 100% |

**What this shows, honestly:**

1. **The eval found a real bug in our chunker first.** On its first run, ours *lost*: 30/39 on the sales report,
   with 3 wrong answers, against the baseline's 37/39. Docling had marked the first data row on page 3
   (`Store 1061 | South | $30,900 …`) as a column header, so the chunker treated page 3 as a new table and never
   re-attached the real header. The fix: a "header" row that looks like data (amounts where the previous header
   had labels), in a table that continues the previous one, is put back in the body and the real header is
   re-attached. Unit tests cover the mislabelled row and a genuinely repeated header. The numbers above are after
   the fix.
2. **On final answers it's close to a tie,** because Claude is good at recovering structure. With the baseline it
   often retrieved the page-1 header chunk alongside the row and lined up the columns itself ("assuming the column
   order on page 1 applies…"). That works here, but it depends on the header chunk ranking high enough for every
   question, which gets less likely as a user's library grows.
3. **The difference that holds is complete evidence:** 100% vs 42%. With our chunks the model reads the answer
   off a labelled row; with the baseline it infers what each number means. That is the gap between a safe answer
   and a lucky one, and it's the property "tables matter" asks for.

Limits: two synthetic documents, small enough that retrieval rarely has to choose between many candidates, and
keyword search left out for both chunkers (it needs the chunks in Postgres). Real documents would make a stronger
test.

## RAG eval: end to end, graded by a model

`npm run eval:rag` (stack running; `API_URL=http://localhost:3003` for Docker) follows the
[Hugging Face RAG-evaluation cookbook](https://huggingface.co/learn/cookbook/en/rag_evaluation), changed where the
brief needs it. Report: [docs/eval/rag-eval.md](docs/eval/rag-eval.md), the same as one standalone page to share
([rag-eval.html](docs/eval/rag-eval.html)), and every answer and grade in
[rag-eval-results.json](docs/eval/rag-eval-results.json).

- **Questions:** 34 hand-written with known answers, plus 93 generated: Sonnet wrote 108 from whole *pages* (not
  chunks, so no chunker gets questions shaped to its own boundaries), each evidence quote was checked word for
  word, and Haiku dropped 15 that weren't grounded, standalone and realistic. Unlike the cookbook, a quarter are
  **near misses** the documents can't answer (sick days, 2024 figures, store managers): abstaining is half the brief.
- **Grading:** three outcomes instead of a 1–5 scale (correct / partial / wrong / declined), because a wrong answer is
  worse than "not found" and a vague scale hides that. Sonnet grades; Haiku filters; no Opus.
- **The grader is checked before it's trusted:** on hand-written questions its verdict is compared with the known
  answer. It agreed 157/157.
- **Citations are checked one by one:** each cited sentence against the passage it cites.
- **Settings compared:** relevance cutoff 0.3 / 0.5 / 0.7, no reranker, vector-only, keyword-only.

**Results (127 questions × 6 settings):** with the app's defaults, **0 wrong answers out of 127**: 95/95 answerable
questions correct, 32/32 near misses declined, 98% of cited claims fully supported. One run costs about $15.

**What reading the results showed:**

1. **The eval found a parsing bug no test covered.** At the page-2 break, Docling merges Store 1060's Q2 value into
   Store 1059's row (`$45,600 $13,500`) and leaves 1060's cell empty. The PDF is right; the parsed table isn't. The
   app answered safely (it called the value unclear rather than guess). **Fixed:** the chunker now splits a cell
   holding exactly two values back across the rows when the neighbouring cell in that column is empty. After the
   fix, all 90 chunked rows match the source exactly (checked against the generator's formula), and the chunking
   eval is unchanged (102/102, 100% complete evidence). The RAG eval report above predates the fix.
2. **The settings are too close to rank.** Every setting scored 99–100% on answerable questions. On two short
   documents, retrieval almost never has to choose between many candidates, so this eval can't yet justify the
   cutoff of 0.5 over 0.3 or 0.7. The honest conclusion is that the test set needs to be harder (more documents,
   similar documents) before it can tune anything.
3. **The flags were mostly the checker, not the app.** Of the "partly supported" citations, most come from the
   checker: it splits answers into sentences, so "It is listed with a stock of 18" loses its subject, and a sentence
   citing [2] and [3] is checked against each passage alone. Others flag "net sales" because that phrase is in the
   report's introduction, not in the cited table chunk. One grader explanation contradicts itself. None was a claim
   the documents don't support.
4. **The grader is inconsistent on borderline answers.** "Equipment stipend for new hires in their first year" got
   the same answer under two settings ("nothing specific to new hires; the general stipend is $500 a year"), graded
   declined once and wrong once. Model grades need a human reading the edge cases.

### Sonnet vs Haiku as the answer model

`ANTHROPIC_MODEL=claude-haiku-5-5 EVAL_GRADER_MODEL=claude-haiku-5-5 npm run eval:rag -- --name=rag-eval-haiku`
runs the same 127 questions with Haiku answering and grading
([report](docs/eval/rag-eval-haiku.md), [page to share](docs/eval/rag-eval-haiku.html)). A run costs under $1.

| Default settings | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|
| Wrong answers | 0 / 127 | 0 / 127 |
| Answerable questions answered correctly | 95 / 95 | 91 / 95 |
| Answered "not found" when the answer was there | 0 | 4 (all withheld by the grounding check) |
| Unanswerable questions declined | 32 / 32 | 32 / 32 |

**Haiku is just as safe but cites less precisely, so the safety check costs it answers.** All four "not found"
answers were correct drafts ($18,200, $35,700, …) that the server withheld because no citation covered the number:
Haiku's cited span left the value out, it pasted the table row into its own sentence, or it cited nothing. With a
lower cutoff (0.3, more passages) this rose to 9%. That is the check working as designed: it never lets an
uncited number through, whichever model writes. Sonnet stays the answer model; Haiku would need a looser check,
which this brief argues against. Haiku also once emitted a stray non-English word mid-sentence.

Two eval fixes came out of this run, used for both models from now on: the citation checker sees each passage's
source title (document, version, page), as the answering model does. Before that, 25% of Haiku's citations were
flagged only because it mentioned the page. And withheld drafts are recorded in the results, so "not found" can be
read rather than guessed at (through an eval-only callback; users never see a withheld draft). The Sonnet report
predates both fixes.

## How it works

**Ingestion** (background job, pg-boss on Postgres):

Upload returns at once; processing runs in the background, so you can keep using the app. When a document is ready
(or fails), a notice appears on whatever page you're on, and a browser notification too if the tab is in the
background and you allowed it (opt-in, from a button; the browser is never asked unprompted).

1. Upload: file type checked by its bytes, stored per user in an S3-compatible bucket (a local folder under
   `npm run dev`), `document_versions` row + job created in one transaction.
2. Parse: Docling Serve converts PDF/Office/HTML/Markdown to structured JSON with reading order, headings,
   page numbers and table cells (OCR for scanned pages).
3. Chunk: text packed along paragraphs under its heading; each table becomes Markdown with its header row, split
   by rows (header repeated) when large; a table continued on the next page gets its header back.
4. Embed: Voyage `voyage-4` (1024 dims), document title + heading path prepended for context.
5. Activate: one transaction inserts chunks, marks the version ready, points the document at it, and deletes the
   chunks of older versions. Until then the previous version keeps answering.
6. Summarize: Claude Haiku 5.5 writes a 2-3 sentence description and three questions the document answers
   (structured output; questions suggested by text inside the document are refused, and the result is cleaned
   before it is stored). Lines that look like instructions to an AI are flagged on the card.

**Retrieval**: vector search (pgvector, cosine) and keyword search (Postgres full-text) over the user's current
versions only, fused with reciprocal rank fusion, then reranked by Voyage `rerank-3`. Chunks below a relevance
threshold are dropped; if nothing is left, the answer is "not in your documents".

**Answering** (`services/answer.ts`, streamed to the browser as server-sent events):

1. **Routing** (`services/router.ts`). One Haiku call, with structured output, reads the question, the last few
   turns and the document titles (never document text) and returns an intent, the documents it names, and 1–3
   standalone search queries (follow-ups like "and for meals?" resolved, two-part questions split):
   - *lookup*: hybrid search, one per query, merged. For a new single-search question, the search with the
     user's own words starts while the router decides, so routing adds no wait in that common case.
   - *overview* ("what is this pdf about?"): no search and no cutoff. A document that fits a 30K-token budget
     is sent whole, in reading order; a longer one sends the first passage of every section, then evenly spaced
     passages to fill the budget. Still cited and checked like any answer.
   - *library* ("what documents do I have?"): answered from the document list (titles, versions, pages,
     processing), with no document text, since replies are stored in the conversation.
   - *chat* ("hi", "what can you do?"): a fixed reply.
   If the router fails or takes over 4 s, a pattern matcher decides between lookup and overview, as before.
   This follows the router pattern of LlamaIndex's `RouterQueryEngine` (summary engine vs vector engine), and
   Anthropic's advice to skip retrieval when a document fits in the prompt.
2. `npm run eval:router` checks routing on 38 labelled questions ([results](docs/eval/router-eval.md)): the
   router gets the intent right for 38/38, the old patterns 22/38; follow-ups and two-part questions 12/12 vs
   9/12. It costs a few cents and takes about 1.3 s per question (median), which the early search hides for
   most lookups.
3. No evidence above the cutoff: answer "not found" without calling the model.
4. Otherwise each chunk goes to Claude (`claude-sonnet-5-5`) as a `search_result` block with citations enabled,
   so document text is delimited data, never part of the instructions. The system prompt says to answer only
   from those results, copy numbers exactly, answer tables from the exact row, never follow instructions found
   in documents, and reply `NOT_FOUND` when the results don't answer the question.
5. The server checks the answer before it counts: every citation must point at a chunk it sent and quote that
   chunk, there must be at least one citation, and every number in the answer must appear in the cited text,
   the question, or the cited page/version. Anything else is replaced by "not found". The draft streams while
   it is written; the checked final message replaces it.
6. Citations are stored as chunk ids only. The sources panel reads the passage live from
   `GET /api/passages/:chunkId` (owner only, `no-store`), so deleting or replacing a document leaves "source
   removed" in old conversations, with no copy of its text.
7. A question can carry `documentIds` (the scope picker): retrieval and overviews are limited to those of the
   user's documents, inside the same RLS-scoped query.
8. A new conversation is titled from the question at once, and Haiku writes a short title in parallel with the
   answer; it is sent with the final event. Search (`GET /api/chat/conversations?q=`) matches titles and the
   user's own questions, never answers or document text.

## Decisions and trade-offs

- **Uploads in an S3-compatible bucket.** `services/storage.ts` has two drivers behind the same functions: a local
  folder for `npm run dev`, and S3 for Docker and anything with more than one server (AWS S3, R2, MinIO, …:
  `STORAGE_DRIVER=s3` plus `S3_*`). Docker Compose runs SeaweedFS internally, because MinIO stopped publishing
  community images in 2025. Its start script creates the bucket and an S3 user that can read, write and list in
  that one bucket and nothing else (tested: other buckets, bucket creation and a wrong secret are refused), the
  storage counterpart of the database's `rag_app` role. Keys are `<user>/<version>`, so a user's files are one
  prefix. Bucket versioning must stay off for "delete means gone" (see risks).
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
   plus file deletion, and tests prove the counts are zero. But Postgres backups or WAL archives, and S3 bucket
   versioning if someone turns it on, keep copies until they rotate. Answers in old conversations also still contain what they said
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
