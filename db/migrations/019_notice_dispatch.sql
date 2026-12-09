-- 019_notice_dispatch.sql   (approved by the user 2026-11-25)
-- Proof of dispatch for meeting notices sent from the Activities Dashboard ("Draft notice" on a meeting card): one row
-- per recipient per send, naming the exact Notice & Agenda version (and any consent / acknowledgement form) attached.
-- SS-1 1.3 asks for proof of sending the notice; this is that record. Additive only: one new table; nothing existing is
-- altered. Same rules as the rest of the schema: deletes / truncates blocked, every insert and update audited,
-- updated_at touched, row-level security on company_id, bmp_app gets SELECT / INSERT / UPDATE only.
-- Until this is applied the notice can still be sent; the send is then recorded in the server log only.

SELECT set_config('app.current_user_id', '0', true);

CREATE TABLE IF NOT EXISTS core.notice_dispatch (
    id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id           bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    meeting_id           bigint NOT NULL REFERENCES core.meeting(id) ON DELETE RESTRICT,
    meeting_document_id  bigint NOT NULL REFERENCES core.meeting_document(id) ON DELETE RESTRICT,
    batch                text   NOT NULL,
    directorship_id      bigint REFERENCES core.directorship(id) ON DELETE RESTRICT,
    recipient_name       text   NOT NULL,
    recipient_email      text,
    recipient_role       text,
    status               text   NOT NULL CHECK (status IN ('sent','no_email','failed')),
    attachments          jsonb  NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attachments) = 'array'),
    sandbox              boolean NOT NULL DEFAULT true,
    sent_by              bigint NOT NULL REFERENCES core.app_user(id) ON DELETE RESTRICT,
    sent_at              timestamptz NOT NULL DEFAULT now(),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.notice_dispatch IS 'Proof of dispatch of a meeting notice (SS-1 1.3): one row per recipient per send, with the Notice & Agenda version and the forms attached.';
COMMENT ON COLUMN core.notice_dispatch.meeting_document_id IS 'The Notice & Agenda version that was sent (it must have been Approved or Signed).';
COMMENT ON COLUMN core.notice_dispatch.batch          IS 'All rows of one send share a batch id.';
COMMENT ON COLUMN core.notice_dispatch.directorship_id IS 'The director / member, when the recipient is one (their own shorter-notice consent is attached).';
COMMENT ON COLUMN core.notice_dispatch.status         IS 'sent; no_email (no address on record, nothing sent); failed (the mail server refused or was unreachable).';
COMMENT ON COLUMN core.notice_dispatch.attachments    IS 'What was attached: [{"doc_kind", "version", "format", "filename"}].';
COMMENT ON COLUMN core.notice_dispatch.sandbox        IS 'True when the message went to the local test mail server only (test mode).';
CREATE INDEX IF NOT EXISTS notice_dispatch_meeting_idx ON core.notice_dispatch (meeting_id, sent_at);
CREATE INDEX IF NOT EXISTS notice_dispatch_company_idx ON core.notice_dispatch (company_id);
CREATE INDEX IF NOT EXISTS notice_dispatch_document_idx ON core.notice_dispatch (meeting_document_id);

DROP TRIGGER IF EXISTS block_delete_trg ON core.notice_dispatch;
CREATE TRIGGER block_delete_trg BEFORE DELETE ON core.notice_dispatch FOR EACH ROW EXECUTE FUNCTION audit.block_delete();
DROP TRIGGER IF EXISTS block_truncate_trg ON core.notice_dispatch;
CREATE TRIGGER block_truncate_trg BEFORE TRUNCATE ON core.notice_dispatch FOR EACH STATEMENT EXECUTE FUNCTION audit.block_truncate();
DROP TRIGGER IF EXISTS audit_capture_trg ON core.notice_dispatch;
CREATE TRIGGER audit_capture_trg AFTER INSERT OR UPDATE ON core.notice_dispatch FOR EACH ROW EXECUTE FUNCTION audit.capture();
DROP TRIGGER IF EXISTS touch_updated_at_trg ON core.notice_dispatch;
CREATE TRIGGER touch_updated_at_trg BEFORE UPDATE ON core.notice_dispatch FOR EACH ROW EXECUTE FUNCTION audit.touch_updated_at();

ALTER TABLE core.notice_dispatch ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.notice_dispatch NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bmp_app_company_isolation ON core.notice_dispatch;
CREATE POLICY bmp_app_company_isolation ON core.notice_dispatch FOR ALL TO bmp_app
    USING (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
            WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint))
    WITH CHECK (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
            WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint));
GRANT SELECT, INSERT, UPDATE ON core.notice_dispatch TO bmp_app;
