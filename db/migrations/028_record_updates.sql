-- 028_record_updates.sql
-- Activities Dashboard: posting what an activity decided to the company's records (master data). Additive only: one new table.
--
-- Each row is one proposed change (a director appointed, an office moved, a form to be filed). One person asks, another confirms;
-- only then are the company's records written, and the row keeps what was written. A posted row can no longer be changed.

SELECT set_config('app.current_user_id', '0', true);

CREATE TABLE IF NOT EXISTS core.record_update (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id      bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    source_type     text   NOT NULL CHECK (source_type IN ('meeting','placement','ipo','fla')),
    source_id       bigint NOT NULL,
    agenda_item_id  bigint REFERENCES core.meeting_agenda_item(id) ON DELETE RESTRICT,
    kind            text   NOT NULL,
    content         jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(content) = 'object'),
    status          text   NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','asked','posted','set_aside')),
    basis           jsonb,
    fingerprint     text,
    result          jsonb,
    review_note     text,
    confirmation_id bigint REFERENCES ops.confirmation(id) ON DELETE RESTRICT,
    created_by      bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    asked_by        bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    returned_by     bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    posted_by       bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    posted_at       timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    CONSTRAINT record_update_asked  CHECK (status <> 'asked' OR (asked_by IS NOT NULL AND confirmation_id IS NOT NULL AND fingerprint IS NOT NULL)),
    CONSTRAINT record_update_posted CHECK (status <> 'posted' OR (asked_by IS NOT NULL AND posted_by IS NOT NULL AND posted_at IS NOT NULL
                                           AND result IS NOT NULL AND posted_by <> asked_by))
);
COMMENT ON TABLE core.record_update IS 'A change to the company''s records proposed by an activity: asked for by one person, confirmed by another, then written.';
COMMENT ON COLUMN core.record_update.source_id IS 'The meeting, private placement, IPO engagement or FLA return it comes from (see source_type).';
COMMENT ON COLUMN core.record_update.kind IS 'What changes: director_appointed, auditor_appointed, filing and so on (app/updates/kinds.py).';
COMMENT ON COLUMN core.record_update.content IS 'What was entered for this kind of change.';
COMMENT ON COLUMN core.record_update.status IS 'draft; asked (waiting for a second person); posted (written to the records); set_aside (nothing to record).';
COMMENT ON COLUMN core.record_update.basis IS 'What the activity said when this was asked for, to point out later edits.';
COMMENT ON COLUMN core.record_update.fingerprint IS 'Of exactly what was asked for; if it no longer matches when confirming, it has to be asked for again.';
COMMENT ON COLUMN core.record_update.result IS 'The records written: table, id, created or updated, and the values before and after.';
COMMENT ON COLUMN core.record_update.review_note IS 'What the second person wrote when returning it.';
CREATE INDEX IF NOT EXISTS record_update_source_idx  ON core.record_update (source_type, source_id) WHERE NOT is_archived;
CREATE INDEX IF NOT EXISTS record_update_company_idx ON core.record_update (company_id);
CREATE INDEX IF NOT EXISTS record_update_agenda_idx  ON core.record_update (agenda_item_id);
CREATE INDEX IF NOT EXISTS record_update_confirmation_idx ON core.record_update (confirmation_id);

CREATE OR REPLACE FUNCTION core.record_update_lock_posted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'posted' THEN
        RAISE EXCEPTION 'This change is already in the company''s records and can no longer be altered here.';
    END IF;
    IF OLD.status = 'asked' AND NEW.is_archived THEN
        RAISE EXCEPTION 'This change is waiting to be confirmed. Withdraw the request first.';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS record_update_lock_posted ON core.record_update;
CREATE TRIGGER record_update_lock_posted BEFORE UPDATE ON core.record_update FOR EACH ROW EXECUTE FUNCTION core.record_update_lock_posted();

DROP TRIGGER IF EXISTS block_delete_trg ON core.record_update;
CREATE TRIGGER block_delete_trg BEFORE DELETE ON core.record_update FOR EACH ROW EXECUTE FUNCTION audit.block_delete();
DROP TRIGGER IF EXISTS block_truncate_trg ON core.record_update;
CREATE TRIGGER block_truncate_trg BEFORE TRUNCATE ON core.record_update FOR EACH STATEMENT EXECUTE FUNCTION audit.block_truncate();
DROP TRIGGER IF EXISTS audit_capture_trg ON core.record_update;
CREATE TRIGGER audit_capture_trg AFTER INSERT OR UPDATE ON core.record_update FOR EACH ROW EXECUTE FUNCTION audit.capture();
DROP TRIGGER IF EXISTS touch_updated_at_trg ON core.record_update;
CREATE TRIGGER touch_updated_at_trg BEFORE UPDATE ON core.record_update FOR EACH ROW EXECUTE FUNCTION audit.touch_updated_at();

ALTER TABLE core.record_update ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.record_update NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bmp_app_company_isolation ON core.record_update;
CREATE POLICY bmp_app_company_isolation ON core.record_update FOR ALL TO bmp_app
    USING (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
            WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint))
    WITH CHECK (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
            WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint));
GRANT SELECT, INSERT, UPDATE ON core.record_update TO bmp_app;
