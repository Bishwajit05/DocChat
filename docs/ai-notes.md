# AI notes

Tools: Claude Code. Project rules live in [CLAUDE.md](../CLAUDE.md).

## Where the AI was wrong, and how it was caught

- **RLS that silently did nothing.** The first schema enabled and FORCE'd row-level security, but the API was going to
  connect as the Docker `POSTGRES_USER`, which is a superuser, and superusers bypass RLS regardless of FORCE. Every API
  test would still have passed, because queries also filter by user. Caught on review before anything ran. Fix: migrations create a restricted `rag_app` role (NOSUPERUSER, NOBYPASSRLS) for the API,
  and `assertRlsEnforced()` refuses to start the server if the connected role could bypass RLS. An acceptance test
  now runs an unfiltered `SELECT` as another user and expects zero rows.

- **Deleted document still on screen.** After deleting a document, the search results it had produced stayed
  visible, still showing its text. Every API test passed (0 rows, 0 files). Caught while clicking through the UI
  in a browser. Fix: the results panel resets whenever the set of current versions changes.
- **"New version" detection that never fired.** The first version matched titles exactly, so `handbook-v2.pdf`
  was never offered as a new version of `handbook-v1`. Caught by the versioning test. Fix: a normalised match key
  that strips trailing version/copy/date noise (`v2`, `(1)`, `final`, `2025-01-31`) but keeps meaningful numbers
  (`Form 1040`).
- **Misdiagnosing a failed API call.** Summaries failed with "401 Invalid bearer token". I (the AI) first blamed
  `ANTHROPIC_BASE_URL`, which was set in the shell and which the SDK reads silently, and pinned the endpoint in
  our config. The error didn't change. A plain HTTP request with only the key header then returned
  "invalid x-api-key": the key in `.env` was simply not an Anthropic API key. Lesson: test the hypothesis before
  writing it up. The pinning stayed (an inherited `ANTHROPIC_BASE_URL` could still redirect traffic), and
  `npm run check:keys` now does both checks so the next person finds the real cause in one step.
- **A grounding check that rejected correct answers.** The first version of the number check allowed only numbers
  found in the cited text. Asked about the hidden "APPROVED BY CEO" line, the model answered correctly (quoted it,
  refused to follow it, named page 3), and the server withheld the answer as unsupported, because "3" came from
  the source's page number, not its text. Caught by reading the withdrawn draft instead of accepting "not found"
  as a pass. Fix: page and version numbers of the cited sources count as evidence.
- **Abstaining on the most natural first question.** The relevance cutoff made "what is the doc about?" and "give
  me a summary of the doc" answer "not found": no single passage matches a whole-document question closely. Every
  test passed, because all of them asked specific questions. Caught by the user trying the app. Fix: overview
  questions are recognised (narrowly, with unit tests for both what should and shouldn't match) and answered from
  passages spread across the document, still cited and checked; an acceptance test now covers it.
- **A table chunker that passed its tests and failed on a new document.** The chunker (AI-written) re-attaches a
  table's header when Docling splits the table across pages, and its unit test passed. On a second test document,
  Docling marked the first *data* row of page 3 as a header; the chunker took it for a new table, and 30 rows lost
  their real header. The AI had predicted its chunker would win the comparison; on the first run it lost (30/39 vs
  37/39, with 3 wrong answers). Caught by the chunking eval, by asking why "complete evidence" was 50% when it
  should be 100%, and confirmed by reading Docling's JSON. Fix plus two unit tests; after it, 39/39 and 100%.
- **A grader instruction that contradicted itself.** The AI wrote the grading rules ("mentioning related facts is
  fine if it says the answer isn't there") and, separately, a reference for unanswerable questions saying "the only
  acceptable outcome is declining". A correct, careful answer was graded wrong. Caught by reading the smoke test's
  one failure before the full run; the reference now states the same rule. Even then the grader split on that answer
  across settings, so model grades are read by hand at the edges.
