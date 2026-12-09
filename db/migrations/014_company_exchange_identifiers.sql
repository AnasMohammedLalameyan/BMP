-- 014_company_exchange_identifiers.sql   (approved by the user 2026-11-22)
-- Additive only. Gives a company the identifier the stock exchanges key on (ISIN). The per-exchange codes (BSE scrip
-- code, NSE symbol) live in exchange.company_listing (migration 015), because one company can be listed on both
-- exchanges under different codes. No existing column, constraint, trigger, view or policy is altered; the existing
-- audit and RLS triggers on core.company cover the new column automatically.

ALTER TABLE core.company
    ADD COLUMN IF NOT EXISTS isin text
        CHECK (isin IS NULL OR isin ~ '^IN[A-Z0-9]{9}[0-9]$');

COMMENT ON COLUMN core.company.isin IS
    'ISIN of the company''s equity (INE...). Needed only for listed companies; links the company to its BSE/NSE listings.';

-- One company per ISIN (archived companies excluded, so a re-onboarded company is not blocked by its archived copy).
CREATE UNIQUE INDEX IF NOT EXISTS company_isin_uidx ON core.company (isin) WHERE isin IS NOT NULL AND NOT is_archived;
