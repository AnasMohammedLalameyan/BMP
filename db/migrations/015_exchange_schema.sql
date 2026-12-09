-- 015_exchange_schema.sql   (approved by the user 2026-11-22)
-- BSE / NSE data collection, ported from the previous Secretarial Audit tool (its SQLite tables, redesigned here).
-- New schema `exchange`; nothing in core / activity / ops / audit is altered.
--
-- Same rules as the rest of the database:
--   * every table has an `id`, deletes and truncates are blocked by trigger (archive instead), updated_at is touched;
--   * every company-scoped table carries company_id and the same row-level-security policy as core/ops tables;
--   * bmp_app gets SELECT, INSERT, UPDATE only (no DELETE).
-- Decisions to review (also listed in docs/WORK_LOG.md):
--   D-E1 Audit capture (audit.log) is attached to company_listing and event only: the hand-made records. Filings,
--        obligations, collection runs, document extractions and the company directory are machine-produced every
--        day from public data and can be rebuilt; auditing them would add thousands of audit rows a day.
--   D-E2 listed_company (the exchanges' own company lists) and document_extraction (keyed by public document URL)
--        are public data, not company records: readable by every signed-in user, no RLS.
--   D-E3 The daily refresh runs on the privileged connection (bmp_owner, which bypasses RLS), as onboarding already
--        does, with app.current_user_id set to a system user so audit rows still name an actor.
--   D-E4 Obligation evidence is an array of filing ids on the obligation (the previous tool had a link table that it
--        rewrote on every run; with deletes blocked, an array updated in place is the honest equivalent).

CREATE SCHEMA IF NOT EXISTS exchange;
GRANT USAGE ON SCHEMA exchange TO bmp_app;
ALTER DEFAULT PRIVILEGES FOR ROLE bmp_owner IN SCHEMA exchange GRANT SELECT, INSERT, UPDATE ON TABLES TO bmp_app;
ALTER DEFAULT PRIVILEGES FOR ROLE bmp_owner IN SCHEMA exchange GRANT USAGE, SELECT ON SEQUENCES TO bmp_app;

-- ============================================================
-- Directory: every company listed on each exchange (public lists, refreshed daily). Used to find a company by name,
-- scrip code, symbol or ISIN when linking it to its listing. Rows are never deleted; a company that drops off the
-- exchange's list is marked is_active = false.
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange.listed_company (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    exchange     text NOT NULL CHECK (exchange IN ('BSE','NSE')),
    identifier   text NOT NULL,              -- BSE scrip code / NSE trading symbol
    isin         text NOT NULL,
    symbol       text NOT NULL,
    name         text NOT NULL,
    segment      text,                       -- NSE: equities / sme / debt
    is_active    boolean     NOT NULL DEFAULT true,
    refreshed_at timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (exchange, identifier)
);
COMMENT ON TABLE exchange.listed_company IS 'The exchanges'' own lists of listed companies (public data, refreshed daily).';
CREATE INDEX IF NOT EXISTS listed_company_isin_idx ON exchange.listed_company (isin);
CREATE INDEX IF NOT EXISTS listed_company_name_idx ON exchange.listed_company (lower(name));

-- ============================================================
-- A BMP client company's listing on one exchange. Staff create it (pick from the directory); it is what the
-- collection pipeline runs for.
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange.company_listing (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id  bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    exchange    text   NOT NULL CHECK (exchange IN ('BSE','NSE')),
    identifier  text   NOT NULL,             -- BSE scrip code / NSE trading symbol (what the feeds take)
    symbol      text   NOT NULL,
    name        text,                        -- the exchange's own spelling (NSE feeds take it as `issuer`)
    segment     text,                        -- NSE index: equities / sme / debt
    tracked_from date  NOT NULL,             -- start of the first financial year collected
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE exchange.company_listing IS 'A client company''s listing on BSE or NSE; the collection pipeline runs per listing.';
CREATE UNIQUE INDEX IF NOT EXISTS company_listing_uidx ON exchange.company_listing (company_id, exchange) WHERE NOT is_archived;

-- ============================================================
-- Per listing and source: where the next fetch starts (cursor_at) and the retry gate (next_attempt_at). A run that was
-- not verified (blocked / schema drift / error) does NOT move cursor_at, so the window it never saw is asked again.
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange.source_cursor (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id      bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    listing_id      bigint NOT NULL REFERENCES exchange.company_listing(id) ON DELETE RESTRICT,
    source_id       text   NOT NULL,         -- an id from app/exchange/sources.json
    cursor_at       timestamptz NOT NULL,
    next_attempt_at timestamptz NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (listing_id, source_id)
);

-- One row per collection attempt. Append-only. The latest row per (listing, source) is what decides whether an
-- obligation asserted from ABSENCE of a filing may stand, or must be shown as "could not verify".
CREATE TABLE IF NOT EXISTS exchange.collection_run (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id   bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    listing_id   bigint NOT NULL REFERENCES exchange.company_listing(id) ON DELETE RESTRICT,
    source_id    text   NOT NULL,
    started_at   timestamptz NOT NULL,
    status       text   NOT NULL CHECK (status IN ('ok','empty','blocked','schema_drift','error')),
    record_count int    NOT NULL DEFAULT 0 CHECK (record_count >= 0),
    error        text,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS collection_run_latest_idx ON exchange.collection_run (listing_id, source_id, started_at DESC);

-- Each public document is read once, ever: what came out of it, keyed by the source's prompt/probe fingerprint
-- (editing a prompt changes the fingerprint and re-reads by itself). A failed fetch or AI call writes nothing.
CREATE TABLE IF NOT EXISTS exchange.document_extraction (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id          text NOT NULL,
    document_url       text NOT NULL,
    prompt_fingerprint text NOT NULL,
    status             text NOT NULL CHECK (status IN ('extracted','no_data')),
    extracted_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    extracted_at       timestamptz NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source_id, document_url, prompt_fingerprint)
);

-- When calendar events (quarter / half-year / year ends) were last generated for a listing.
CREATE TABLE IF NOT EXISTS exchange.time_event_generation (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id        bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    listing_id        bigint NOT NULL UNIQUE REFERENCES exchange.company_listing(id) ON DELETE RESTRICT,
    last_generated_at timestamptz NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- Filings the exchanges published for a company.
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange.filing (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id       bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    listing_id       bigint NOT NULL REFERENCES exchange.company_listing(id) ON DELETE RESTRICT,
    exchange         text   NOT NULL CHECK (exchange IN ('BSE','NSE')),
    filing_type      text   NOT NULL,        -- the source id that produced it
    disseminated_at  timestamptz NOT NULL,
    submitted_at     timestamptz,
    headline         text,
    document_url     text,
    file_metadata    jsonb,
    raw_payload      jsonb,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE exchange.filing IS 'A filing published by BSE/NSE for a client company (public data, collected daily).';
-- The previous tool's uniqueness rule, with the JSON metadata compared by hash.
CREATE UNIQUE INDEX IF NOT EXISTS filing_uidx ON exchange.filing
    (company_id, exchange, filing_type, coalesce(submitted_at, 'epoch'::timestamptz), disseminated_at,
     md5(coalesce(file_metadata::text, '')));
CREATE INDEX IF NOT EXISTS filing_company_type_idx ON exchange.filing (company_id, filing_type, disseminated_at);

-- ============================================================
-- Events that trigger obligations. origin: feed (an exchange filing disclosed it; never edited by hand),
-- time (the calendar produced it), auditor (a person put on record an occurrence no filing disclosed).
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange.event (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id       bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    listing_id       bigint NOT NULL REFERENCES exchange.company_listing(id) ON DELETE RESTRICT,
    exchange         text   NOT NULL CHECK (exchange IN ('BSE','NSE')),
    event_type       text   NOT NULL,        -- an id from app/exchange/events.json
    event_at         timestamptz NOT NULL,
    source_filing_id bigint REFERENCES exchange.filing(id) ON DELETE RESTRICT,
    event_metadata   jsonb,
    origin           text   NOT NULL DEFAULT 'feed' CHECK (origin IN ('feed','time','auditor')),
    created_by       bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,   -- set for origin = auditor
    note             text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    is_archived      boolean     NOT NULL DEFAULT false,                       -- an auditor event withdrawn
    archived_at      timestamptz,
    archived_by      bigint,
    CHECK (origin <> 'auditor' OR created_by IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS event_uidx ON exchange.event (company_id, exchange, event_type, event_at) WHERE NOT is_archived;

-- An obligation an event triggered: due date from events.json, status from the checker.
CREATE TABLE IF NOT EXISTS exchange.obligation (
    id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id          bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    event_id            bigint NOT NULL REFERENCES exchange.event(id) ON DELETE RESTRICT,
    obligation_type     text   NOT NULL,
    regulation_id       text   NOT NULL,
    due_at              timestamptz NOT NULL,
    status              text   NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending','filed','not_filed','late','not_implemented','present','absent','unverified')),
    evidence_filing_ids bigint[] NOT NULL DEFAULT '{}',
    checked_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    is_archived         boolean     NOT NULL DEFAULT false,                    -- its event was withdrawn
    archived_at         timestamptz,
    archived_by         bigint,
    UNIQUE (event_id, obligation_type)
);
CREATE INDEX IF NOT EXISTS obligation_company_due_idx ON exchange.obligation (company_id, due_at);

-- ============================================================
-- Refresh requests. The dashboard's "Refresh" button queues a row; the scheduled worker
-- (python -m app.exchange.refresh) picks it up. Kept in the database, not in memory, because the web app runs with
-- several workers and the page that polls may not reach the worker that queued it.
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange.refresh_job (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id   bigint REFERENCES core.company(id) ON DELETE RESTRICT,   -- NULL only for the daily all-companies run
    requested_by bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    requested_at timestamptz NOT NULL DEFAULT now(),
    status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
    started_at   timestamptz,
    finished_at  timestamptz,
    progress     jsonb NOT NULL DEFAULT '{}'::jsonb,                       -- per source: status and record count
    error        text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_job_queue_idx ON exchange.refresh_job (status, requested_at);
CREATE UNIQUE INDEX IF NOT EXISTS refresh_job_one_open_uidx ON exchange.refresh_job (coalesce(company_id, 0))
    WHERE status IN ('queued','running');

-- ============================================================
-- Triggers, RLS and grants (same as 011 for core/ops).
-- ============================================================
DO $$
DECLARE
    t text;
    audited text[] := ARRAY['company_listing','event'];                                       -- D-E1
    scoped  text[] := ARRAY['company_listing','source_cursor','collection_run','time_event_generation',
                            'filing','event','obligation'];
BEGIN
    FOREACH t IN ARRAY ARRAY['listed_company','company_listing','source_cursor','collection_run','document_extraction',
                             'time_event_generation','filing','event','obligation','refresh_job']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS block_delete_trg ON exchange.%I;
                        CREATE TRIGGER block_delete_trg BEFORE DELETE ON exchange.%I
                            FOR EACH ROW EXECUTE FUNCTION audit.block_delete();', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS block_truncate_trg ON exchange.%I;
                        CREATE TRIGGER block_truncate_trg BEFORE TRUNCATE ON exchange.%I
                            FOR EACH STATEMENT EXECUTE FUNCTION audit.block_truncate();', t, t);
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'exchange' AND table_name = t AND column_name = 'updated_at') THEN
            EXECUTE format('DROP TRIGGER IF EXISTS touch_updated_at_trg ON exchange.%I;
                            CREATE TRIGGER touch_updated_at_trg BEFORE UPDATE ON exchange.%I
                                FOR EACH ROW EXECUTE FUNCTION audit.touch_updated_at();', t, t);
        END IF;
        IF t = ANY(audited) THEN
            EXECUTE format('DROP TRIGGER IF EXISTS audit_capture_trg ON exchange.%I;
                            CREATE TRIGGER audit_capture_trg AFTER INSERT OR UPDATE ON exchange.%I
                                FOR EACH ROW EXECUTE FUNCTION audit.capture();', t, t);
        END IF;
        IF t = ANY(scoped) THEN
            EXECUTE format('ALTER TABLE exchange.%I ENABLE ROW LEVEL SECURITY;', t);
            EXECUTE format('ALTER TABLE exchange.%I NO FORCE ROW LEVEL SECURITY;', t);
            EXECUTE format('DROP POLICY IF EXISTS bmp_app_company_isolation ON exchange.%I;', t);
            EXECUTE format($pol$
                CREATE POLICY bmp_app_company_isolation ON exchange.%I FOR ALL TO bmp_app
                USING (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
                        WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint))
                WITH CHECK (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
                        WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint));
            $pol$, t);
        END IF;
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON exchange.%I TO bmp_app;', t);
    END LOOP;
END $$;

-- refresh_job: a person sees and queues jobs for the companies they can read (the all-companies run is staff-only and
-- is created by the worker on the privileged connection, so bmp_app never needs to see company_id IS NULL rows).
ALTER TABLE exchange.refresh_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchange.refresh_job NO FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bmp_app_company_isolation ON exchange.refresh_job;
CREATE POLICY bmp_app_company_isolation ON exchange.refresh_job FOR ALL TO bmp_app
    USING (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
            WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint))
    WITH CHECK (company_id IN (SELECT uca.company_id FROM core.user_company_access uca
            WHERE uca.user_id = nullif(current_setting('app.current_user_id', true), '')::bigint));

-- Public reference data: the app may read it; only the worker (privileged connection) writes it.
REVOKE INSERT, UPDATE ON exchange.listed_company, exchange.document_extraction FROM bmp_app;
