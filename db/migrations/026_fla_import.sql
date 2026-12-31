-- 026_fla_import.sql
-- FLA Return, stage 2: the files its figures were read from.
-- Additive only: one new table and one document type; nothing existing is changed.
-- Same rules as the rest of the schema: deletes / truncates blocked, every insert and update audited, updated_at
-- touched, row-level security on company_id, bmp_app gets SELECT / INSERT / UPDATE only.

SELECT set_config('app.current_user_id', '0', true);

CREATE TABLE IF NOT EXISTS core.fla_import (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    return_id   bigint NOT NULL REFERENCES core.fla_return(id) ON DELETE RESTRICT,
    company_id  bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    party_id    bigint REFERENCES core.fla_party(id) ON DELETE RESTRICT,
    kind        text   NOT NULL CHECK (kind IN ('financials','overseas','fla_file')),
    document_id bigint NOT NULL REFERENCES core.document(id) ON DELETE RESTRICT,
    filename    text   NOT NULL,
    picks       jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(picks) = 'object'),
    applied     jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(applied) = 'object'),
    created_by  bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    CONSTRAINT fla_import_overseas_has_party CHECK ((kind = 'overseas') = (party_id IS NOT NULL))
);
COMMENT ON TABLE core.fla_import IS 'A file that figures of an FLA return were read from: the company''s financial statements, an overseas company''s accounts, or an FLA return in Excel.';
COMMENT ON COLUMN core.fla_import.party_id IS 'The overseas company whose accounts these are.';
COMMENT ON COLUMN core.fla_import.picks IS 'The lines chosen for each item, by sheet and wording, and the unit of each sheet. Used to find the same lines in this company''s next file.';
COMMENT ON COLUMN core.fla_import.applied IS 'What was put in the return: {cell: {"value", "from"}}; a cell of an investor or overseas company is "p<id>:<cell>".';
CREATE INDEX IF NOT EXISTS fla_import_return_idx   ON core.fla_import (return_id);
CREATE INDEX IF NOT EXISTS fla_import_company_idx  ON core.fla_import (company_id, kind);
CREATE INDEX IF NOT EXISTS fla_import_party_idx    ON core.fla_import (party_id);
CREATE INDEX IF NOT EXISTS fla_import_document_idx ON core.fla_import (document_id);

INSERT INTO core.document_type (code, name, applies_to_entity, is_mandatory, description) VALUES
    ('FLA_SOURCE', 'FLA return source file', 'fla_return', false, 'Financial statements and earlier returns that the figures of an FLA return were read from')
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['fla_import'] LOOP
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
