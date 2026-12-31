-- 023_ipo_due_diligence.sql
-- IPO Due Diligence in the Activities Dashboard, stage 1: one record per engagement, the documents requisitioned for the
-- five PCS certificates, and the stored files that answer each request.
-- Additive only: three new tables; nothing existing is changed.
-- Same rules as the rest of the schema: deletes / truncates blocked, every insert and update audited, updated_at
-- touched, row-level security on company_id, bmp_app gets SELECT / INSERT / UPDATE only.

SELECT set_config('app.current_user_id', '0', true);

CREATE TABLE IF NOT EXISTS core.ipo_engagement (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id       bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    reference        text   NOT NULL,
    status           text   NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','On Hold','Completed','Withdrawn')),
    requested_on     date,
    target_date      date,
    merchant_banker  text,
    contact_name     text,
    contact_email    text,
    notes            text,
    created_by       bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    UNIQUE (company_id, reference),
    CONSTRAINT ipo_engagement_target_after_request CHECK (target_date >= requested_on)
);
COMMENT ON TABLE core.ipo_engagement IS 'One IPO due diligence engagement of a company: the firm collects documents for five PCS certificates.';
COMMENT ON COLUMN core.ipo_engagement.reference IS 'IPO-YYYY-NNN, numbered per company and year in which it was recorded.';
COMMENT ON COLUMN core.ipo_engagement.requested_on IS 'Date the requisition list was issued to the company; ageing is counted from it.';
COMMENT ON COLUMN core.ipo_engagement.target_date IS 'Target date for filing the DRHP.';
COMMENT ON COLUMN core.ipo_engagement.merchant_banker IS 'Book running lead manager (BRLM).';

CREATE TABLE IF NOT EXISTS core.ipo_requirement (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    engagement_id      bigint NOT NULL REFERENCES core.ipo_engagement(id) ON DELETE RESTRICT,
    company_id         bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    certificate        text   NOT NULL CHECK (certificate IN ('A','B','C','D','E')),
    item_no            int    NOT NULL CHECK (item_no > 0),
    description        text   NOT NULL CHECK (btrim(description) <> ''),
    status             text   NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Partially Received','Received','Not Applicable')),
    date_received      date,
    requested_on       date,
    first_requested_on date,
    remarks            text,
    is_flagged         boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    UNIQUE (engagement_id, certificate, item_no),
    CONSTRAINT ipo_requirement_date_needs_receipt CHECK (date_received IS NULL OR status IN ('Partially Received','Received'))
);
COMMENT ON TABLE core.ipo_requirement IS 'A document or information asked of the company for one of the PCS certificates: what was asked, when, and whether it has come in.';
COMMENT ON COLUMN core.ipo_requirement.certificate IS 'A Articles of Association, B Companies Act compliance, C Corporate governance, D ESOP, E Share capital build-up.';
COMMENT ON COLUMN core.ipo_requirement.item_no IS 'Number within the certificate. Not reused when an item is removed, so a number already sent to the client keeps its meaning.';
COMMENT ON COLUMN core.ipo_requirement.requested_on IS 'When this item was asked for (again); blank: the date of the engagement.';
COMMENT ON COLUMN core.ipo_requirement.first_requested_on IS 'When it was first asked for, once it has been asked for again.';
COMMENT ON COLUMN core.ipo_requirement.is_flagged IS 'Marked for follow-up: listed first.';
CREATE INDEX IF NOT EXISTS ipo_requirement_company_idx ON core.ipo_requirement (company_id);

CREATE TABLE IF NOT EXISTS core.ipo_requirement_document (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requirement_id bigint NOT NULL REFERENCES core.ipo_requirement(id) ON DELETE RESTRICT,
    company_id     bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    document_id    bigint NOT NULL REFERENCES core.document(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.ipo_requirement_document IS 'A stored file received in answer to a requisition item. Several files can answer one item, and one file several items.';
CREATE UNIQUE INDEX IF NOT EXISTS ipo_requirement_document_uidx ON core.ipo_requirement_document (requirement_id, document_id) WHERE NOT is_archived;
CREATE INDEX IF NOT EXISTS ipo_requirement_document_company_idx  ON core.ipo_requirement_document (company_id);
CREATE INDEX IF NOT EXISTS ipo_requirement_document_document_idx ON core.ipo_requirement_document (document_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ipo_engagement','ipo_requirement','ipo_requirement_document'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS block_delete_trg ON core.%I;
                        CREATE TRIGGER block_delete_trg BEFORE DELETE ON core.%I FOR EACH ROW EXECUTE FUNCTION audit.block_delete();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS block_truncate_trg ON core.%I;
                        CREATE TRIGGER block_truncate_trg BEFORE TRUNCATE ON core.%I FOR EACH STATEMENT EXECUTE FUNCTION audit.block_truncate();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS audit_capture_trg ON core.%I;
                        CREATE TRIGGER audit_capture_trg AFTER INSERT OR UPDATE ON core.%I FOR EACH ROW EXECUTE FUNCTION audit.capture();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS touch_updated_at_trg ON core.%I;
                        CREATE TRIGGER touch_updated_at_trg BEFORE UPDATE ON core.%I FOR EACH ROW EXECUTE FUNCTION audit.touch_updated_at();', t, t);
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
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON core.%I TO bmp_app;', t);
    END LOOP;
END $$;
