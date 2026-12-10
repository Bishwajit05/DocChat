-- Ingestion bookkeeping + retrieval indexes.

-- Finer-grained progress for the UI while status = 'processing'.
ALTER TABLE document_versions ADD COLUMN stage text;
-- pg-boss job id, so a delete can cancel queued work.
ALTER TABLE document_versions ADD COLUMN job_id text;
-- Things the user should know about the file (e.g. text that looks like instructions aimed at an AI).
ALTER TABLE document_versions ADD COLUMN warnings jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE document_versions ADD COLUMN ready_at timestamptz;

-- Detect "is this a new version of something I already uploaded?" by title.
CREATE INDEX documents_user_title_idx ON documents (user_id, lower(title));

-- Retrieval filters by user and the user's current versions before ranking.
-- With few rows per user the planner can use this exact path instead of the
-- global HNSW index (100% recall); iterative HNSW scans cover larger users.
CREATE INDEX chunks_user_version_idx ON chunks (user_id, version_id);
