-- 022_placement_official_records.sql
-- Private Placement, stage 3 (posting the allotment to the official records). Additive only.
-- STATUS: approved by the user 2026-12-30 ("Apply it").
--
-- One person asks, another confirms; only then are core.shareholder, core.allotment and core.shareholding written.
-- After that the terms and the list of allottees are locked here, whichever screen is used.

ALTER TABLE core.private_placement ADD COLUMN IF NOT EXISTS official_request jsonb;
ALTER TABLE core.private_placement ADD COLUMN IF NOT EXISTS official_by bigint REFERENCES core.app_user(id) ON DELETE RESTRICT;
ALTER TABLE core.private_placement ADD COLUMN IF NOT EXISTS official_at timestamptz;
COMMENT ON COLUMN core.private_placement.official_request IS 'The last request to post the allotment: the share class chosen, a fingerprint of what was asked for, and the note when it was returned.';
COMMENT ON COLUMN core.private_placement.official_by IS 'Who confirmed the posting of the allotment to the official records.';
COMMENT ON COLUMN core.private_placement.official_at IS 'When the allotment was posted. From then on the terms and the allottees cannot be changed here.';

ALTER TABLE core.placement_allottee ADD COLUMN IF NOT EXISTS allotment_id bigint REFERENCES core.allotment(id) ON DELETE RESTRICT;
COMMENT ON COLUMN core.placement_allottee.allotment_id IS 'The official allotment record made from this row.';
CREATE UNIQUE INDEX IF NOT EXISTS placement_allottee_allotment_key ON core.placement_allottee (allotment_id);

CREATE OR REPLACE FUNCTION core.placement_lock_posted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.official_at IS NOT NULL AND (
        (NEW.security_type, NEW.number_of_securities, NEW.face_value, NEW.premium, NEW.issue_price, NEW.allotment_date,
         NEW.allotment_meeting_id, NEW.official_by, NEW.official_at)
        IS DISTINCT FROM
        (OLD.security_type, OLD.number_of_securities, OLD.face_value, OLD.premium, OLD.issue_price, OLD.allotment_date,
         OLD.allotment_meeting_id, OLD.official_by, OLD.official_at)
        OR (NEW.status = 'Cancelled' AND OLD.status <> 'Cancelled')) THEN
        RAISE EXCEPTION 'This allotment is in the official records, so the security, number, price and allotment date can no longer be changed here.';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS placement_lock_posted ON core.private_placement;
CREATE TRIGGER placement_lock_posted BEFORE UPDATE ON core.private_placement FOR EACH ROW EXECUTE FUNCTION core.placement_lock_posted();

CREATE OR REPLACE FUNCTION core.placement_allottee_lock_posted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM core.private_placement p WHERE p.id = NEW.placement_id AND p.official_at IS NOT NULL) AND (
        TG_OP = 'INSERT' OR
        (NEW.placement_id, NEW.name, NEW.pan, NEW.folio_no, NEW.number_of_securities, NEW.amount_payable, NEW.distinctive_from,
         NEW.distinctive_to, NEW.allotment_id, NEW.is_archived)
        IS DISTINCT FROM
        (OLD.placement_id, OLD.name, OLD.pan, OLD.folio_no, OLD.number_of_securities, OLD.amount_payable, OLD.distinctive_from,
         OLD.distinctive_to, OLD.allotment_id, OLD.is_archived)) THEN
        RAISE EXCEPTION 'This allotment is in the official records, so its list of allottees can no longer be changed here.';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS placement_allottee_lock_posted ON core.placement_allottee;
CREATE TRIGGER placement_allottee_lock_posted BEFORE INSERT OR UPDATE ON core.placement_allottee
    FOR EACH ROW EXECUTE FUNCTION core.placement_allottee_lock_posted();
