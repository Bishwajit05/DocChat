-- "Employee Handbook v2 (final).pdf" should be recognised as a new version of "Employee Handbook".
-- match_key is the title with version/copy/date suffixes removed (computed in the API).
ALTER TABLE documents ADD COLUMN match_key text;
UPDATE documents SET match_key = lower(title);
ALTER TABLE documents ALTER COLUMN match_key SET NOT NULL;
DROP INDEX IF EXISTS documents_user_title_idx;
CREATE INDEX documents_user_match_key_idx ON documents (user_id, match_key);
