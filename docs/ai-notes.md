# AI notes

Tools: Claude Code. Project rules live in [CLAUDE.md](../CLAUDE.md).

## Where the AI was wrong, and how it was caught

_Log these as they happen. Candidate from the scaffold:_

- **RLS that silently did nothing.** The first schema enabled and FORCE'd row-level security, but the API was going to
  connect as the Docker `POSTGRES_USER`, which is a superuser, and superusers bypass RLS regardless of FORCE. Caught on
  review before anything ran. Fix: migrations create a restricted `rag_app` role (NOSUPERUSER, NOBYPASSRLS) for the API,
  and `assertRlsEnforced()` refuses to start the server if the connected role could bypass RLS.

- **Deleted document still on screen.** After deleting a document, the search results it had produced stayed
  visible, still showing its text. Every API test passed (0 rows, 0 files). Caught while clicking through the UI
  in a browser. Fix: the results panel resets whenever the set of current versions changes.
- **"New version" detection that never fired.** The first version matched titles exactly, so `handbook-v2.pdf`
  was never offered as a new version of `handbook-v1`. Caught by the versioning test. Fix: a normalised match key
  that strips trailing version/copy/date noise (`v2`, `(1)`, `final`, `2025-01-31`) but keeps meaningful numbers
  (`Form 1040`).
