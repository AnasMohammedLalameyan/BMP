-- 029_confirm_alone.sql
-- Activities Dashboard: an administrator may confirm a change that the same administrator asked for. Everyone else still needs a second person.
-- Additive: one column, and the rule of 028 loosened by exactly that case. A change posted by one person alone says so on its row.

SELECT set_config('app.current_user_id', '0', true);

ALTER TABLE core.record_update ADD COLUMN IF NOT EXISTS confirmed_alone boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN core.record_update.confirmed_alone IS 'True when an administrator asked for and confirmed the change without a second person.';

ALTER TABLE core.record_update DROP CONSTRAINT IF EXISTS record_update_posted;
ALTER TABLE core.record_update ADD CONSTRAINT record_update_posted CHECK (status <> 'posted' OR (asked_by IS NOT NULL AND posted_by IS NOT NULL AND posted_at IS NOT NULL
                                                                          AND result IS NOT NULL AND (posted_by = asked_by) = confirmed_alone));
COMMENT ON TABLE core.record_update IS 'A change to the company''s records proposed by an activity: asked for, confirmed by a second person or by an administrator alone, then written.';
