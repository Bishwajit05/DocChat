-- Suggested questions per document version, written with the summary at ingest. Stored on the version, so they
-- are deleted with it (like the summary).
ALTER TABLE document_versions ADD COLUMN suggestions jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Chat history: pin conversations to the top, and sort by last activity without a subquery per row.
ALTER TABLE conversations ADD COLUMN pinned boolean NOT NULL DEFAULT false;
ALTER TABLE conversations ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
UPDATE conversations c
   SET updated_at = coalesce((SELECT max(created_at) FROM messages m WHERE m.conversation_id = c.id), c.created_at);
CREATE INDEX conversations_user_updated_idx ON conversations (user_id, pinned DESC, updated_at DESC);
