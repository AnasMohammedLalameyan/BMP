-- 016_resolution_library.sql   (approved by the user 2026-11-25)
-- Board Meeting drafting, part 1: the firm's model-resolution library, and the drafting text an agenda item keeps.
-- Additive only: one new table and nullable / defaulted columns on core.meeting_agenda_item. Nothing existing is
-- altered or dropped. Same rules as the rest of the schema: deletes and truncates are blocked (archive instead), every
-- insert and update is written to audit.log, updated_at is touched, bmp_app gets SELECT / INSERT / UPDATE only.
--
-- Decisions to review (also in docs/WORK_LOG.md):
--   D-D1 The library belongs to the firm, not to a client: core.model_resolution has no company_id and no row-level
--        security. Access is decided by the API (staff read; administrators add, edit and archive; editing a built-in
--        saves an editable copy, copied_from_id). A circular resolution imported for a client is also added to the
--        library (as the client's app does), linked by circular_resolution_id.
--   D-D2 Built-in items are the 98 docket resolutions (resolutions-master.js, source 'docket') plus the firm's own
--        built-ins that live in app.js: 3 Routine items and 5 CSR Committee items (source 'builtin'). One built-in per
--        normalised title, so re-running scripts/import_resolution_docket.py adds nothing.
--   D-D3 An agenda item keeps the text it was given (notice / minutes preamble, resolution, tables), so a later change
--        to the library never alters a meeting already drafted. resolution_tables (jsonb array of table HTML) is an
--        addition to the plan's column list: the docket and the CSR pack carry tables (e.g. the CSR budget table).

-- ============================================================
-- MODEL RESOLUTION LIBRARY (firm-wide)
-- ============================================================
CREATE TABLE IF NOT EXISTS core.model_resolution (
    id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title                   text   NOT NULL CHECK (length(btrim(title)) > 0),
    category                text   NOT NULL DEFAULT 'General',
    kind                    text   NOT NULL DEFAULT 'Resolution' CHECK (kind IN ('Resolution','Noting','Special')),
    notice_preamble         text,
    minutes_preamble        text,
    body                    text,
    resolution_tables       jsonb  NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(resolution_tables) = 'array'),
    source                  text   NOT NULL DEFAULT 'firm' CHECK (source IN ('docket','builtin','firm','import','circular')),
    is_builtin              boolean NOT NULL DEFAULT false,
    copied_from_id          bigint REFERENCES core.model_resolution(id) ON DELETE RESTRICT,
    circular_resolution_id  bigint REFERENCES core.circular_resolution(id) ON DELETE RESTRICT,
    title_key               text GENERATED ALWAYS AS
                                (btrim(regexp_replace(lower(title), '[^a-z0-9]+', ' ', 'g'))) STORED,
    search                  tsvector GENERATED ALWAYS AS (
                                setweight(to_tsvector('english'::regconfig, coalesce(title, '')), 'A') ||
                                setweight(to_tsvector('english'::regconfig, coalesce(category, '')), 'B') ||
                                setweight(to_tsvector('english'::regconfig,
                                    coalesce(notice_preamble, '') || ' ' || coalesce(minutes_preamble, '') || ' ' ||
                                    coalesce(body, '')), 'C')) STORED,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.model_resolution IS 'Firm-wide library of model resolutions (Resolution Master): the 98 docket items, the firm''s built-ins, items added or imported by staff, and circular resolutions synced from clients.';
COMMENT ON COLUMN core.model_resolution.kind             IS 'Resolution (carries RESOLVED THAT text), Noting (preamble only) or Special.';
COMMENT ON COLUMN core.model_resolution.notice_preamble  IS 'Text placed in the Notes to Agenda (notice) before the resolution.';
COMMENT ON COLUMN core.model_resolution.minutes_preamble IS 'Text recorded in the Minutes before the resolution.';
COMMENT ON COLUMN core.model_resolution.body             IS 'The resolution itself (RESOLVED THAT ...).';
COMMENT ON COLUMN core.model_resolution.resolution_tables IS 'Tables that belong to the resolution, as a JSON array of table HTML (kept in the original format).';
COMMENT ON COLUMN core.model_resolution.source           IS 'docket (resolutions-master.js), builtin (app.js), firm (added by staff), import (read from a document), circular (synced from a circular resolution).';
COMMENT ON COLUMN core.model_resolution.copied_from_id   IS 'Editing a built-in saves an editable copy that points back to it.';
COMMENT ON COLUMN core.model_resolution.title_key        IS 'Normalised title (lower case, punctuation removed): the duplicate check on import.';
COMMENT ON COLUMN core.model_resolution.search           IS 'Full-text search vector (title weighted highest).';

CREATE INDEX IF NOT EXISTS model_resolution_search_idx   ON core.model_resolution USING gin (search);
CREATE INDEX IF NOT EXISTS model_resolution_category_idx ON core.model_resolution (category);
CREATE INDEX IF NOT EXISTS model_resolution_title_key_idx ON core.model_resolution (title_key);
CREATE INDEX IF NOT EXISTS model_resolution_copied_idx   ON core.model_resolution (copied_from_id);
CREATE INDEX IF NOT EXISTS model_resolution_circular_idx ON core.model_resolution (circular_resolution_id);
CREATE UNIQUE INDEX IF NOT EXISTS model_resolution_builtin_uidx
    ON core.model_resolution (title_key) WHERE is_builtin AND NOT is_archived;

-- ============================================================
-- AGENDA ITEM: the drafting text it was given
-- ============================================================
ALTER TABLE core.meeting_agenda_item
    ADD COLUMN IF NOT EXISTS item_type         text NOT NULL DEFAULT 'Routine',
    ADD COLUMN IF NOT EXISTS routine_kind      text,
    ADD COLUMN IF NOT EXISTS section_ref       text,
    ADD COLUMN IF NOT EXISTS resolution_id     bigint REFERENCES core.model_resolution(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS notice_preamble   text,
    ADD COLUMN IF NOT EXISTS minutes_preamble  text,
    ADD COLUMN IF NOT EXISTS resolution_text   text,
    ADD COLUMN IF NOT EXISTS resolution_tables jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE core.meeting_agenda_item DROP CONSTRAINT IF EXISTS meeting_agenda_item_item_type_check;
ALTER TABLE core.meeting_agenda_item ADD CONSTRAINT meeting_agenda_item_item_type_check
    CHECK (item_type IN ('Routine','Special','Pre-AGM'));
ALTER TABLE core.meeting_agenda_item DROP CONSTRAINT IF EXISTS meeting_agenda_item_routine_kind_check;
ALTER TABLE core.meeting_agenda_item ADD CONSTRAINT meeting_agenda_item_routine_kind_check
    CHECK (routine_kind IN ('chair','quorum','leave','minutes','cmtminutes','acknotice','circular','disclosure','anyother'));
ALTER TABLE core.meeting_agenda_item DROP CONSTRAINT IF EXISTS meeting_agenda_item_resolution_tables_check;
ALTER TABLE core.meeting_agenda_item ADD CONSTRAINT meeting_agenda_item_resolution_tables_check
    CHECK (jsonb_typeof(resolution_tables) = 'array');

COMMENT ON COLUMN core.meeting_agenda_item.item_type        IS 'Routine (standard item, preamble only), Special (business with a resolution) or Pre-AGM (annual-accounts business).';
COMMENT ON COLUMN core.meeting_agenda_item.routine_kind     IS 'Which standard item this is (chair, quorum, leave, minutes, cmtminutes, acknotice, circular, disclosure, anyother); worked out from the title, NULL for business items.';
COMMENT ON COLUMN core.meeting_agenda_item.section_ref      IS 'Statutory reference shown with the item, e.g. Sec. 174, SS-1 4.1.';
COMMENT ON COLUMN core.meeting_agenda_item.resolution_id    IS 'The library resolution the text was inserted from (the text itself is copied, see D-D3).';
COMMENT ON COLUMN core.meeting_agenda_item.notice_preamble  IS 'Preamble placed in the Notes to Agenda.';
COMMENT ON COLUMN core.meeting_agenda_item.minutes_preamble IS 'Preamble recorded in the Minutes.';
COMMENT ON COLUMN core.meeting_agenda_item.resolution_text  IS 'The resolution (RESOLVED THAT ...) as it will appear in the Notice, Minutes and CTC.';
COMMENT ON COLUMN core.meeting_agenda_item.resolution_tables IS 'Tables that belong to the resolution (JSON array of table HTML).';
CREATE INDEX IF NOT EXISTS agenda_resolution_idx ON core.meeting_agenda_item (resolution_id);

-- ============================================================
-- Triggers and grants (as 011 gives core tables). model_resolution has no company_id, so no row-level security.
-- ============================================================
DROP TRIGGER IF EXISTS block_delete_trg ON core.model_resolution;
CREATE TRIGGER block_delete_trg BEFORE DELETE ON core.model_resolution FOR EACH ROW EXECUTE FUNCTION audit.block_delete();
DROP TRIGGER IF EXISTS block_truncate_trg ON core.model_resolution;
CREATE TRIGGER block_truncate_trg BEFORE TRUNCATE ON core.model_resolution FOR EACH STATEMENT EXECUTE FUNCTION audit.block_truncate();
DROP TRIGGER IF EXISTS audit_capture_trg ON core.model_resolution;
CREATE TRIGGER audit_capture_trg AFTER INSERT OR UPDATE ON core.model_resolution FOR EACH ROW EXECUTE FUNCTION audit.capture();
DROP TRIGGER IF EXISTS touch_updated_at_trg ON core.model_resolution;
CREATE TRIGGER touch_updated_at_trg BEFORE UPDATE ON core.model_resolution FOR EACH ROW EXECUTE FUNCTION audit.touch_updated_at();
GRANT SELECT, INSERT, UPDATE ON core.model_resolution TO bmp_app;
