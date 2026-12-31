-- 024_ipo_share_capital.sql
-- IPO Due Diligence, stage 2: the share capital certificate (annexures B, C and D).
-- Additive only: two new tables and one document type; nothing existing is changed.
-- What a workbook says is kept with the file it came from; what the firm decides (roles, names to print, allottees typed in) is kept
-- apart, so reading a corrected workbook does not lose it. The annexures themselves are worked out each time, not stored.

SELECT set_config('app.current_user_id', '0', true);

CREATE TABLE IF NOT EXISTS core.ipo_capital (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    engagement_id    bigint NOT NULL UNIQUE REFERENCES core.ipo_engagement(id) ON DELETE RESTRICT,
    company_id       bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    holders          jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(holders) = 'object'),
    allottees        jsonb  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(allottees) = 'object'),
    pre_offer_shares bigint CHECK (pre_offer_shares > 0),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.ipo_capital IS 'What the firm has decided about an engagement''s share capital history: who the promoters are, how names are printed, and allottees the workbook does not list.';
COMMENT ON COLUMN core.ipo_capital.holders IS 'By simplified name: {"role": "promoter" | "promoter_group" | "selling" | "other", "print_as": "..."}.';
COMMENT ON COLUMN core.ipo_capital.allottees IS 'By event (class, date, kind, nature): the list of {"name", "shares"} typed in where the workbook has only a sentence.';
COMMENT ON COLUMN core.ipo_capital.pre_offer_shares IS 'Shares before the Offer, fully diluted; blank: worked out from the workbooks as equity plus preference.';
CREATE INDEX IF NOT EXISTS ipo_capital_company_idx ON core.ipo_capital (company_id);

CREATE TABLE IF NOT EXISTS core.ipo_capital_file (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    engagement_id bigint NOT NULL REFERENCES core.ipo_engagement(id) ON DELETE RESTRICT,
    company_id    bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    kind          text   NOT NULL CHECK (kind IN ('workbook','matrix','template','certificate')),
    document_id   bigint NOT NULL REFERENCES core.document(id) ON DELETE RESTRICT,
    filename      text   NOT NULL,
    content       jsonb  NOT NULL DEFAULT '{}'::jsonb,
    in_use        boolean NOT NULL DEFAULT true,
    created_by    bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.ipo_capital_file IS 'A file of the share capital certificate: a share history workbook, the promoter-group matrix, the firm''s certificate, or a certificate filled from them.';
COMMENT ON COLUMN core.ipo_capital_file.content IS 'What was read from it (entries of a workbook, names in a matrix), or for a filled certificate what was put where.';
COMMENT ON COLUMN core.ipo_capital_file.in_use IS 'False once a newer file has replaced it or it was set aside; it is kept and can be used again.';
CREATE INDEX IF NOT EXISTS ipo_capital_file_engagement_idx ON core.ipo_capital_file (engagement_id, kind);
CREATE INDEX IF NOT EXISTS ipo_capital_file_company_idx    ON core.ipo_capital_file (company_id);
CREATE INDEX IF NOT EXISTS ipo_capital_file_document_idx   ON core.ipo_capital_file (document_id);

INSERT INTO core.document_type (code, name, applies_to_entity, is_mandatory, description) VALUES
    ('IPO_CAPITAL', 'IPO share capital paper', 'ipo_engagement', false, 'Share history workbooks, promoter-group matrix and share capital certificates of an IPO engagement')
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ipo_capital','ipo_capital_file'] LOOP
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
