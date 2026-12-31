-- 027_fla_papers.sql
-- FLA Return, stage 3: the details for RBI's FLAIR letters, RBI's acknowledgement, and the client's e-mails confirming that no return is due.
-- One new table, one new column and one document type. The only existing rule changed: a return's status may also be 'Not due'.
-- No existing row is changed.
-- Same rules as the rest of the schema: deletes / truncates blocked, every insert and update audited, updated_at
-- touched, row-level security on company_id, bmp_app gets SELECT / INSERT / UPDATE only.

SELECT set_config('app.current_user_id', '0', true);

ALTER TABLE core.fla_return ADD COLUMN IF NOT EXISTS letters jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(letters) = 'object');
COMMENT ON COLUMN core.fla_return.letters IS 'Details for the FLAIR letters that are not in Section 1 (app/fla/letters.py): authorised person, signatory, addresses, date, details to change.';
ALTER TABLE core.fla_return DROP CONSTRAINT IF EXISTS fla_return_status_check;
ALTER TABLE core.fla_return ADD CONSTRAINT fla_return_status_check CHECK (status IN ('Draft','Ready','Filed','Not due'));

CREATE TABLE IF NOT EXISTS core.fla_paper (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    return_id   bigint NOT NULL REFERENCES core.fla_return(id) ON DELETE RESTRICT,
    company_id  bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    kind        text   NOT NULL CHECK (kind IN ('acknowledgement','nil_email')),
    document_id bigint REFERENCES core.document(id) ON DELETE RESTRICT,
    filename    text,
    year_end    int,
    dated       date,
    subject     text,
    body        text,
    created_by  bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    CONSTRAINT fla_paper_has_content CHECK (CASE kind WHEN 'acknowledgement' THEN document_id IS NOT NULL ELSE body IS NOT NULL AND dated IS NOT NULL END)
);
COMMENT ON TABLE core.fla_paper IS 'Kept with an FLA return: RBI''s acknowledgement, or a client''s e-mail confirming that no return is due.';
COMMENT ON COLUMN core.fla_paper.year_end IS 'The year named in the acknowledgement, as read from the file.';
COMMENT ON COLUMN core.fla_paper.dated IS 'Printing date of the acknowledgement, or date of the e-mail.';
CREATE UNIQUE INDEX IF NOT EXISTS fla_paper_one_ack_uidx ON core.fla_paper (return_id) WHERE kind = 'acknowledgement' AND NOT is_archived;
CREATE INDEX IF NOT EXISTS fla_paper_return_idx   ON core.fla_paper (return_id);
CREATE INDEX IF NOT EXISTS fla_paper_company_idx  ON core.fla_paper (company_id);
CREATE INDEX IF NOT EXISTS fla_paper_document_idx ON core.fla_paper (document_id);

INSERT INTO core.document_type (code, name, applies_to_entity, is_mandatory, description) VALUES
    ('FLA_ACK', 'FLA acknowledgement', 'fla_return', false, 'RBI''s acknowledgement of a filed FLA return')
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['fla_paper'] LOOP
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
