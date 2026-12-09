-- 017_document_drafting.sql   (approved by the user 2026-11-25)
-- Board Meeting drafting, part 2: Word templates, typography and standard wording, per-client letterhead and venues,
-- the register of generated meeting documents (with version history and maker-checker status), and the
-- shorter-notice flag on a meeting. Additive only; nothing existing is altered or dropped.
--
-- Decisions to review (also in docs/WORK_LOG.md):
--   D-D4 doc_template stores its own file (filename, storage_path, sha256) instead of a core.document id: core.document
--        rows belong to one company (company_id NOT NULL, row-level security) and a firm template belongs to none.
--   D-D5 meeting_document holds one row per version. The current version of a document is the highest version for
--        (meeting, doc_kind, directorship, agenda item). agenda_item_id is an addition to the plan: a Certified True
--        Copy is produced one per resolution (as in the client's app), so its row names the agenda item.
--   D-D6 The three committee acknowledgements are generated as the client generates them: one document per meeting
--        with every member in the table (directorship_id stays available for a per-member copy). Shorter-notice
--        consents are one document per director / member (directorship_id set).
--   D-D7 company_letterhead.docx_document_id (an addition): a letterhead taken from an uploaded .docx keeps that file,
--        so its header and footer are copied into generated documents exactly (text and images), as the client does.

SELECT set_config('app.current_user_id', '0', true);      -- the seed actor, for the rows this migration inserts

-- ============================================================
-- WORD TEMPLATES (firm-wide)
-- ============================================================
CREATE TABLE IF NOT EXISTS core.doc_template (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    doc_kind     text   NOT NULL CHECK (doc_kind IN ('notice','agenda','attendance','minutes','shorter_consent','ctc',
                                                     'ack_notice','ack_draft_minutes','ack_signed_minutes','pack')),
    applies_to   text   NOT NULL DEFAULT 'board' CHECK (applies_to IN ('board','committee')),
    version      int    NOT NULL CHECK (version > 0),
    is_active    boolean NOT NULL DEFAULT true,
    filename     text   NOT NULL,
    storage_path text   NOT NULL,
    sha256       text   NOT NULL,
    note         text,
    uploaded_by  bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    UNIQUE (doc_kind, applies_to, version)
);
COMMENT ON TABLE core.doc_template IS 'Firm Word templates uploaded to replace the built-in default for a document kind (board or committee). The active one is used on the next Generate.';
COMMENT ON COLUMN core.doc_template.storage_path IS 'Path under STORAGE_DIR/_firm/templates (see D-D4).';
CREATE UNIQUE INDEX IF NOT EXISTS doc_template_active_uidx ON core.doc_template (doc_kind, applies_to)
    WHERE is_active AND NOT is_archived;

-- ============================================================
-- TYPOGRAPHY AND STANDARD WORDING (one firm row)
-- ============================================================
CREATE TABLE IF NOT EXISTS core.doc_settings (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    singleton     boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
    font          text    NOT NULL DEFAULT 'Times New Roman',
    font_size     numeric(4,1) NOT NULL DEFAULT 11 CHECK (font_size BETWEEN 8 AND 16),
    line_spacing  numeric(3,2) NOT NULL DEFAULT 1.5 CHECK (line_spacing BETWEEN 1 AND 3),
    margin_mm     numeric(4,1) NOT NULL DEFAULT 18 CHECK (margin_mm BETWEEN 5 AND 40),
    signing_place text    NOT NULL DEFAULT 'Bengaluru',
    wording       jsonb   NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(wording) = 'object'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.doc_settings IS 'Firm-wide typography of generated documents and overrides of the standard wording (keys as DEFAULT_WORDING in the client app).';
COMMENT ON COLUMN core.doc_settings.wording IS 'Only the clauses that differ from the built-in wording, e.g. {"minutes.voteOfThanks": "..."}.';
INSERT INTO core.doc_settings (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;

-- ============================================================
-- PER-CLIENT LETTERHEAD AND SAVED VENUES
-- ============================================================
CREATE TABLE IF NOT EXISTS core.company_letterhead (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id         bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    header_document_id bigint REFERENCES core.document(id) ON DELETE RESTRICT,
    footer_document_id bigint REFERENCES core.document(id) ON DELETE RESTRICT,
    docx_document_id   bigint REFERENCES core.document(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.company_letterhead IS 'A client''s letterhead: header / footer images, or a Word file whose header and footer are copied (D-D7). Applied to the Notice, Agenda and Attendance Sheet only.';
CREATE UNIQUE INDEX IF NOT EXISTS company_letterhead_uidx ON core.company_letterhead (company_id) WHERE NOT is_archived;

CREATE TABLE IF NOT EXISTS core.company_venue (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id  bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    venue       text   NOT NULL CHECK (length(btrim(venue)) > 0),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.company_venue IS 'Meeting venues used before for a client (the venue picker). The registered office is offered separately.';
CREATE UNIQUE INDEX IF NOT EXISTS company_venue_uidx ON core.company_venue (company_id, lower(btrim(venue))) WHERE NOT is_archived;

-- ============================================================
-- MEETING DOCUMENTS: register and version history
-- ============================================================
CREATE TABLE IF NOT EXISTS core.meeting_document (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    meeting_id         bigint NOT NULL REFERENCES core.meeting(id) ON DELETE RESTRICT,
    company_id         bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    doc_kind           text   NOT NULL CHECK (doc_kind IN ('notice','agenda','attendance','minutes','shorter_consent','ctc',
                                                           'ack_notice','ack_draft_minutes','ack_signed_minutes','pack')),
    directorship_id    bigint REFERENCES core.directorship(id) ON DELETE RESTRICT,
    agenda_item_id     bigint REFERENCES core.meeting_agenda_item(id) ON DELETE RESTRICT,
    version            int    NOT NULL CHECK (version > 0),
    origin             text   NOT NULL DEFAULT 'generated' CHECK (origin IN ('generated','uploaded','template')),
    document_id        bigint NOT NULL REFERENCES core.document(id) ON DELETE RESTRICT,
    status             text   NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Under review','Approved','Signed')),
    physical_copy_held boolean NOT NULL DEFAULT false,
    physical_location  text,
    template_id        bigint REFERENCES core.doc_template(id) ON DELETE RESTRICT,
    review_findings    jsonb,
    review_note        text,
    created_by         bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.meeting_document IS 'Every version of every document drafted for a meeting (one row per version, D-D5): the stored file, status (maker-checker) and the physical copy.';
COMMENT ON COLUMN core.meeting_document.directorship_id IS 'The director / member a shorter-notice consent (or a per-member acknowledgement) is for.';
COMMENT ON COLUMN core.meeting_document.agenda_item_id  IS 'The resolution a Certified True Copy certifies (one CTC per resolution).';
COMMENT ON COLUMN core.meeting_document.origin          IS 'generated (from the meeting), uploaded (edited in Word and uploaded back), template (made from a sample with Use as template).';
COMMENT ON COLUMN core.meeting_document.status          IS 'Draft -> Under review (sent to a checker) -> Approved -> Signed; a returned document goes back to Draft.';
COMMENT ON COLUMN core.meeting_document.review_findings IS 'The last Document Reviewer findings for this version.';
CREATE INDEX IF NOT EXISTS meeting_document_meeting_idx  ON core.meeting_document (meeting_id, doc_kind);
CREATE INDEX IF NOT EXISTS meeting_document_company_idx  ON core.meeting_document (company_id);
CREATE INDEX IF NOT EXISTS meeting_document_document_idx ON core.meeting_document (document_id);
CREATE UNIQUE INDEX IF NOT EXISTS meeting_document_version_uidx ON core.meeting_document
    (meeting_id, doc_kind, coalesce(directorship_id, 0), coalesce(agenda_item_id, 0), version);

-- ============================================================
-- MEETING: shorter notice
-- ============================================================
ALTER TABLE core.meeting ADD COLUMN IF NOT EXISTS shorter_notice boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN core.meeting.shorter_notice IS 'Convened at shorter notice (Sec 173(3) proviso): the Notice reads SHORTER NOTICE and a consent is drafted for each director.';

-- ============================================================
-- Document types for drafted documents and letterheads (idempotent)
-- ============================================================
INSERT INTO core.document_type (code, name, applies_to_entity, is_mandatory, description) VALUES
    ('DRAFT_NOTICE',          'Notice & Agenda (drafted)',            'meeting', false, 'Notice with detailed notes to agenda, generated in the firm''s format'),
    ('DRAFT_AGENDA',          'Notes to Agenda (drafted)',            'meeting', false, 'Detailed notes to agenda, generated'),
    ('DRAFT_ATTENDANCE',      'Attendance Sheet (drafted)',           'meeting', false, 'Directors'' / members'' attendance sheet for signature'),
    ('DRAFT_MINUTES',         'Minutes (drafted)',                    'meeting', false, 'Minutes generated in the firm''s format (SS-1)'),
    ('DRAFT_SHORTER_CONSENT', 'Shorter-Notice Consent (drafted)',     'meeting', false, 'A director''s consent to a meeting at shorter notice, Sec 173(3)'),
    ('DRAFT_CTC',             'Certified True Copy (drafted)',        'meeting', false, 'Certified true copy of one resolution'),
    ('DRAFT_ACK_NOTICE',      'Acknowledgement - Notice & Agenda',    'meeting', false, 'Committee members'' acknowledgement of receipt of the notice and agenda'),
    ('DRAFT_ACK_DRAFT',       'Acknowledgement - Draft Minutes',      'meeting', false, 'Committee members'' acknowledgement of receipt of the draft minutes'),
    ('DRAFT_ACK_SIGNED',      'Acknowledgement - Signed Minutes',     'meeting', false, 'Committee members'' acknowledgement of receipt of the signed minutes'),
    ('DRAFT_PACK',            'Board Meeting pack',                   'meeting', false, 'All of a meeting''s documents in one Word file'),
    ('LETTERHEAD_HEADER',     'Letterhead - header',                  'company', false, 'Header image of a client''s letterhead'),
    ('LETTERHEAD_FOOTER',     'Letterhead - footer',                  'company', false, 'Footer image of a client''s letterhead'),
    ('LETTERHEAD_DOCX',       'Letterhead - Word file',               'company', false, 'A Word file whose header and footer are the client''s letterhead')
ON CONFLICT (code) DO NOTHING;

-- ============================================================
-- Triggers, row-level security and grants (as 011)
-- ============================================================
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['doc_template','doc_settings','company_letterhead','company_venue','meeting_document'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS block_delete_trg ON core.%I;
                        CREATE TRIGGER block_delete_trg BEFORE DELETE ON core.%I FOR EACH ROW EXECUTE FUNCTION audit.block_delete();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS block_truncate_trg ON core.%I;
                        CREATE TRIGGER block_truncate_trg BEFORE TRUNCATE ON core.%I FOR EACH STATEMENT EXECUTE FUNCTION audit.block_truncate();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS audit_capture_trg ON core.%I;
                        CREATE TRIGGER audit_capture_trg AFTER INSERT OR UPDATE ON core.%I FOR EACH ROW EXECUTE FUNCTION audit.capture();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS touch_updated_at_trg ON core.%I;
                        CREATE TRIGGER touch_updated_at_trg BEFORE UPDATE ON core.%I FOR EACH ROW EXECUTE FUNCTION audit.touch_updated_at();', t, t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON core.%I TO bmp_app;', t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['company_letterhead','company_venue','meeting_document'] LOOP
        EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY;', t);
        EXECUTE format('ALTER TABLE core.%I NO FORCE ROW LEVEL SECURITY;', t);
        EXECUTE format('DROP POLICY IF EXISTS bmp_app_company_isolation ON core.%I;', t);
        EXECUTE format($pol$
            CREATE POLICY bmp_app_company_isolation ON core.%I FOR ALL TO bmp_app
            USING (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
                    WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint))
            WITH CHECK (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
                    WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint));
        $pol$, t);
    END LOOP;
END $$;
