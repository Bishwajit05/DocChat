-- Core schema. Tenant isolation is enforced twice:
--   1. every query in app code filters by user_id
--   2. row-level security (FORCE'd, so it applies to the table owner too)
-- The API sets `app.user_id` per transaction via withUser(); unset => no rows visible.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- auth (no RLS: looked up before we know the user) ----------
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  -- sha256 of the cookie token; the raw token is never stored
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- ---------- documents & versions ----------
-- A document is the logical thing ("Employee Handbook").
-- Each upload is a version. Retrieval only ever reads current_version_id,
-- which is switched atomically once the new version is fully indexed.
CREATE TABLE documents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title              text NOT NULL,
  current_version_id uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_user_idx ON documents(user_id);

CREATE TYPE version_status AS ENUM ('pending', 'processing', 'ready', 'failed');

CREATE TABLE document_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_no    int  NOT NULL,
  filename      text NOT NULL,
  mime_type     text NOT NULL,
  size_bytes    bigint NOT NULL,
  sha256        text NOT NULL,
  storage_key   text NOT NULL,
  page_count    int,
  status        version_status NOT NULL DEFAULT 'pending',
  error         text,
  summary       text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_no)
);
CREATE INDEX document_versions_doc_idx ON document_versions(document_id);

ALTER TABLE documents
  ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES document_versions(id) ON DELETE SET NULL;

-- ---------- chunks ----------
CREATE TYPE chunk_kind AS ENUM ('text', 'table');

CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id   uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ordinal      int  NOT NULL,
  kind         chunk_kind NOT NULL DEFAULT 'text',
  page_start   int,
  page_end     int,
  heading_path text,
  content      text NOT NULL,
  token_count  int,
  embedding    vector(1024),
  tsv          tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(heading_path, '') || ' ' || content)) STORED,
  UNIQUE (version_id, ordinal)
);
CREATE INDEX chunks_version_idx ON chunks(version_id);
CREATE INDEX chunks_user_idx ON chunks(user_id);
CREATE INDEX chunks_tsv_idx ON chunks USING gin(tsv);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

-- ---------- chat ----------
CREATE TABLE conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations(user_id);

CREATE TYPE message_role AS ENUM ('user', 'assistant');

CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             message_role NOT NULL,
  content          text NOT NULL,
  -- true when the assistant declined because the evidence was too weak
  abstained        boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages(conversation_id, created_at);

-- Citations point at chunks. When a document is deleted the chunk goes,
-- chunk_id becomes NULL and the UI shows "source deleted". No document text
-- is copied here, so deletion really removes the content.
CREATE TABLE message_citations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id  uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  marker      int  NOT NULL,
  chunk_id    uuid REFERENCES chunks(id) ON DELETE SET NULL
);
CREATE INDEX message_citations_message_idx ON message_citations(message_id);

-- ---------- row-level security ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['documents','document_versions','chunks','conversations','messages','message_citations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)
                                WITH CHECK (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)',
      t || '_owner', t);
  END LOOP;
END $$;
