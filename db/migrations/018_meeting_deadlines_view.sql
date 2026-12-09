-- 018_meeting_deadlines_view.sql   (approved by the user 2026-11-25)
-- Board Meeting drafting, part 3: the dates that hang off each meeting, for the Compliance Calendar and the
-- "Next meeting due by" chip. The rules are the client's bmDates():
--   notice due        = meeting date - 7 days   (Sec 173(3) / SS-1 1.3.7)
--   draft minutes due = meeting date + 15 days  (SS-1 7.3.1)
--   signing due       = meeting date + 30 days  (Sec 118 / SS-1 7.4)
--   next meeting due  = meeting date + 110 days, Board meetings only (Sec 173(1) allows 120; the firm keeps 110)
-- The view runs with the caller's rights (security_invoker), so row-level security on core.meeting scopes it to the
-- companies the signed-in user may see, like the tables. Additive only.

CREATE OR REPLACE VIEW core.v_meeting_deadlines WITH (security_invoker = true) AS
SELECT
    m.id                                   AS meeting_id,
    m.company_id,
    c.name                                 AS company_name,
    m.meeting_number,
    m.meeting_date,
    m.notice_date,
    m.status,
    lt.code                                AS meeting_type_code,
    m.committee_id,
    k.name                                 AS committee_name,
    m.shorter_notice,
    (m.meeting_date - 7)                   AS notice_due,
    (m.meeting_date + 15)                  AS draft_minutes_due,
    (m.meeting_date + 30)                  AS signing_due,
    CASE WHEN lt.code = 'BOARD' THEN m.meeting_date + 110 END AS next_meeting_due,
    CASE WHEN lt.code = 'BOARD' THEN m.meeting_date + 120 END AS next_meeting_statutory_limit,
    m.draft_circulated_on,
    m.signing_date
FROM core.meeting m
JOIN core.company c       ON c.id = m.company_id
JOIN core.lookup_value lt ON lt.id = m.meeting_type_id
LEFT JOIN core.committee k ON k.id = m.committee_id
WHERE NOT m.is_archived;

COMMENT ON VIEW core.v_meeting_deadlines IS 'Notice, draft-minutes, signing and next-meeting due dates for every live meeting (client rule bmDates). security_invoker: scoped by row-level security.';
GRANT SELECT ON core.v_meeting_deadlines TO bmp_app;
