-- 021_placement_documents.sql
-- Private Placement, stage 2 (documents). Additive only. Approved by the user 2026-12-30.
--
-- The client's Form PAS-4 states as fact, on every issue, that there are no defaults, no litigation, no change in control
-- and so on. Here each of those statements is answered for the issue by a named person before the form can be approved.

SELECT set_config('app.current_user_id', '0', true);      -- the seed actor, for the row this migration inserts

ALTER TABLE core.private_placement ADD COLUMN IF NOT EXISTS disclosures jsonb;
ALTER TABLE core.private_placement ADD COLUMN IF NOT EXISTS disclosures_confirmed_by bigint REFERENCES core.app_user(id) ON DELETE RESTRICT;
ALTER TABLE core.private_placement ADD COLUMN IF NOT EXISTS disclosures_confirmed_at timestamptz;
COMMENT ON COLUMN core.private_placement.disclosures IS 'Answers to the statements made in the offer documents, by statement key: {"standard": true} when the usual wording is true for this issue, else {"text": "..."}.';
COMMENT ON COLUMN core.private_placement.disclosures_confirmed_by IS 'Who last answered the statements.';
COMMENT ON COLUMN core.private_placement.disclosures_confirmed_at IS 'When the statements were last answered.';

ALTER TABLE core.placement_document ADD COLUMN IF NOT EXISTS source_hash text;
COMMENT ON COLUMN core.placement_document.source_hash IS 'Fingerprint of the wording and details a generated version was made from; differs once the details have changed since.';

INSERT INTO core.document_type (code, name, applies_to_entity, is_mandatory, description) VALUES
    ('DRAFT_PLACEMENT', 'Private placement document (drafted)', 'private_placement', false,
     'Offer letters, resolutions, notices, lists and registers drafted for a private placement')
ON CONFLICT (code) DO NOTHING;
