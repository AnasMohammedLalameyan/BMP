-- 025_fla_return.sql
-- FLA Return in the Activities Dashboard, stage 1: the yearly RBI return on Foreign Liabilities and Assets, one per company
-- and year, and the foreign investors / overseas companies reported in it.
-- Additive only: two new tables; nothing existing is changed.
-- Same rules as the rest of the schema: deletes / truncates blocked, every insert and update audited, updated_at
-- touched, row-level security on company_id, bmp_app gets SELECT / INSERT / UPDATE only.

SELECT set_config('app.current_user_id', '0', true);

CREATE TABLE IF NOT EXISTS core.fla_return (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id      bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    year_end        int    NOT NULL CHECK (year_end BETWEEN 2000 AND 2100),
    status          text   NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Ready','Filed')),
    is_provisional  boolean NOT NULL DEFAULT false,
    filed_on        date,
    particulars     jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(particulars) = 'object'),
    figures         jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(figures) = 'object'),
    notes           text,
    carried_from_id bigint REFERENCES core.fla_return(id) ON DELETE RESTRICT,
    created_by      bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    CONSTRAINT fla_return_filed_has_date CHECK ((status = 'Filed') = (filed_on IS NOT NULL))
);
COMMENT ON TABLE core.fla_return IS 'RBI annual return on Foreign Liabilities and Assets (FLA): one per company and year, due by 15 July.';
COMMENT ON COLUMN core.fla_return.year_end IS 'Year of the 31 March the return is for: 2026 means April 2025 to March 2026.';
COMMENT ON COLUMN core.fla_return.is_provisional IS 'Prepared from unaudited figures; RBI lets it be revised once the accounts are audited.';
COMMENT ON COLUMN core.fla_return.particulars IS 'Section 1, by field name (app/fla/form.py).';
COMMENT ON COLUMN core.fla_return.figures IS 'Amounts entered in Sections 2 to 4, by "item.column", as text. Totals are worked out, never stored.';
COMMENT ON COLUMN core.fla_return.carried_from_id IS 'The earlier return whose closing figures became this one''s previous-year column.';
CREATE UNIQUE INDEX IF NOT EXISTS fla_return_company_year_uidx ON core.fla_return (company_id, year_end) WHERE NOT is_archived;

CREATE TABLE IF NOT EXISTS core.fla_party (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    return_id   bigint NOT NULL REFERENCES core.fla_return(id) ON DELETE RESTRICT,
    company_id  bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    kind        text   NOT NULL CHECK (kind IN ('fdi_10','fdi_lt10','odi_10','odi_lt10')),
    name        text,
    country     text,
    pct_prev    numeric(9,6) CHECK (pct_prev BETWEEN 0 AND 100),
    pct_cur     numeric(9,6) CHECK (pct_cur BETWEEN 0 AND 100),
    figures     jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(figures) = 'object'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    CONSTRAINT fla_party_is_named CHECK (coalesce(name, country) IS NOT NULL)
);
COMMENT ON TABLE core.fla_party IS 'A foreign investor (Section 3) or an overseas company (Section 4) in an FLA return, each with its own amounts. Below 10% it is a country, not a person.';
COMMENT ON COLUMN core.fla_party.kind IS 'fdi_10 / fdi_lt10: invested in the company, 10% or more / less. odi_10 / odi_lt10: the company invested in it, likewise.';
COMMENT ON COLUMN core.fla_party.pct_prev IS 'Equity and participating preference holding % at the previous 31 March.';
COMMENT ON COLUMN core.fla_party.pct_cur IS 'The same at the 31 March of the return.';
CREATE INDEX IF NOT EXISTS fla_party_return_idx  ON core.fla_party (return_id);
CREATE INDEX IF NOT EXISTS fla_party_company_idx ON core.fla_party (company_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['fla_return','fla_party'] LOOP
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
