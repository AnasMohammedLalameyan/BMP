-- 020_private_placement.sql   (approved by the user 2026-12-30)
-- Private Placement in the Activities Dashboard: one record per issue, the people it is offered to, the firm's register
-- of required documents, versions of drafted documents (used from stage 2), and the firm's 13-step checklist as an
-- activity template run by the existing task engine. ops.task_instance gains "assigned to".
-- Additive only: four new tables, one new nullable column, one new activity template; nothing existing is changed.
-- Same rules as the rest of the schema: deletes / truncates blocked, every insert and update audited, updated_at
-- touched, row-level security on company_id, bmp_app gets SELECT / INSERT / UPDATE only.
-- People in core.placement_allottee are PROPOSED allottees. They never become core.shareholder / core.allotment rows here.

SELECT set_config('app.current_user_id', '0', true);

-- ============================================================
-- PRIVATE PLACEMENT: one row per issue
-- ============================================================
CREATE TABLE IF NOT EXISTS core.private_placement (
    id                        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id                bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    reference                 text   NOT NULL,
    activity_instance_id      bigint NOT NULL UNIQUE REFERENCES ops.activity_instance(id) ON DELETE RESTRICT,
    status                    text   NOT NULL DEFAULT 'Open'
                                  CHECK (status IN ('Open','In Progress','On Hold','Completed','Cancelled')),
    start_date                date   NOT NULL,
    due_date                  date,
    -- the issue
    security_type             text   NOT NULL CHECK (security_type IN (
                                  'Equity Shares','Preference Shares (CCPS)','Compulsorily Convertible Debentures (CCD)',
                                  'Optionally Convertible Debentures (OCD)','Non-Convertible Debentures (NCD)','Warrants','Other')),
    identified_persons        int    CHECK (identified_persons >= 0),
    number_of_securities      bigint CHECK (number_of_securities >= 0),
    face_value                numeric(18,4) CHECK (face_value >= 0),
    premium                   numeric(18,4) CHECK (premium >= 0),
    issue_price               numeric(18,4) CHECK (issue_price >= 0),
    total_amount              numeric(20,2) CHECK (total_amount >= 0),
    consideration_type        text   NOT NULL DEFAULT 'Cash' CHECK (consideration_type IN ('Cash','Other than cash')),
    consideration_details     text,
    offer_validity_days       int    NOT NULL DEFAULT 30 CHECK (offer_validity_days > 0),
    offer_serial_no           text,
    application_no            text,
    security_terms            text,
    -- share capital before the issue
    authorised_equity_shares      bigint        CHECK (authorised_equity_shares >= 0),
    authorised_equity_value       numeric(18,4) CHECK (authorised_equity_value >= 0),
    authorised_preference_shares  bigint        CHECK (authorised_preference_shares >= 0),
    authorised_preference_value   numeric(18,4) CHECK (authorised_preference_value >= 0),
    existing_equity_shares        bigint        CHECK (existing_equity_shares >= 0),
    existing_equity_value         numeric(18,4) CHECK (existing_equity_value >= 0),
    existing_preference_shares    bigint        CHECK (existing_preference_shares >= 0),
    existing_preference_value     numeric(18,4) CHECK (existing_preference_value >= 0),
    securities_premium_before     numeric(20,2),
    securities_premium_after      numeric(20,2),
    -- separate bank account for the application money (Sec 42(6))
    bank_account_no           text,
    bank_name                 text,
    bank_branch               text,
    bank_ifsc                 text,
    bank_micr                 text,
    bank_swift                text,
    -- registered valuer
    valuer_name               text,
    valuer_ibbi_no            text,
    valuer_member_body        text,
    valuer_membership_no      text,
    valuer_pan                text,
    valuer_email              text,
    valuer_mobile             text,
    valuer_udin               text,
    valuer_udin_issued_on     date,
    valuation_method          text,
    valuation_report_date     date,
    valuation_relevant_date   date,
    value_per_security        numeric(18,4) CHECK (value_per_security >= 0),
    -- officer named in the offer letter
    officer_name              text,
    officer_designation       text,
    officer_address           text,
    officer_phone             text,
    officer_email             text,
    -- meetings recorded under Board Meetings / General Meetings
    board_meeting_id          bigint REFERENCES core.meeting(id) ON DELETE RESTRICT,
    general_meeting_id        bigint REFERENCES core.meeting(id) ON DELETE RESTRICT,
    allotment_meeting_id      bigint REFERENCES core.meeting(id) ON DELETE RESTRICT,
    -- when each statutory event actually happened
    board_meeting_date        date,
    special_resolution_date   date,
    mgt14_filed_date          date,
    offer_letter_date         date,
    money_received_date       date,
    allotment_date            date,
    pas3_filed_date           date,
    certificates_issued_date  date,
    fcgpr_filed_date          date,
    notes                     text,
    created_by                bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    UNIQUE (company_id, reference)
);
COMMENT ON TABLE core.private_placement IS 'One private placement of securities (Companies Act 2013, Sec 42): the terms, valuation, capital position, bank account and the date of each statutory event. Its checklist is the linked ops.activity_instance.';
COMMENT ON COLUMN core.private_placement.reference IS 'PP-YYYY-NNN, numbered per company and year of the start date.';
COMMENT ON COLUMN core.private_placement.activity_instance_id IS 'The running checklist (template PRIVATE_PLACEMENT).';
COMMENT ON COLUMN core.private_placement.identified_persons IS 'Number of persons identified, until the allottees are listed (the list then counts).';
COMMENT ON COLUMN core.private_placement.authorised_equity_value IS 'Nominal value per share, rupees. The *_value columns of the capital position are all per share.';
COMMENT ON COLUMN core.private_placement.valuation_relevant_date IS 'The relevant date of the valuation, compared with the start date (90 days).';
COMMENT ON COLUMN core.private_placement.board_meeting_date IS 'Actual date of the Board Meeting approving the offer; when blank, the date of the linked meeting is used once it is held.';
COMMENT ON COLUMN core.private_placement.special_resolution_date IS 'Actual date of the special resolution (EGM); when blank, the date of the linked meeting is used once it is held.';
COMMENT ON COLUMN core.private_placement.allotment_date IS 'Actual date of allotment; when blank, the date of the linked meeting is used once it is held.';

-- ============================================================
-- ALLOTTEES: the people the offer is made to (proposed, not official holders)
-- ============================================================
CREATE TABLE IF NOT EXISTS core.placement_allottee (
    id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    placement_id           bigint NOT NULL REFERENCES core.private_placement(id) ON DELETE RESTRICT,
    company_id             bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    name                   text   NOT NULL,
    folio_no               text,
    father_or_spouse_name  text,
    occupation             text,
    nationality            text,
    pan                    text,
    address                text,
    phone                  text,
    email                  text,
    category               text,
    is_existing_member     boolean NOT NULL DEFAULT false,
    is_non_resident        boolean NOT NULL DEFAULT false,
    is_excluded_from_limit boolean NOT NULL DEFAULT false,
    number_of_securities   bigint CHECK (number_of_securities >= 0),
    amount_payable         numeric(20,2) CHECK (amount_payable >= 0),
    amount_received        numeric(20,2) CHECK (amount_received >= 0),
    received_on            date,
    distinctive_from       bigint,
    distinctive_to         bigint,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.placement_allottee IS 'Persons identified for a private placement. PROPOSED allottees only: separate from core.shareholder and core.allotment, which hold the official records.';
COMMENT ON COLUMN core.placement_allottee.folio_no IS 'Folio number, or DP ID and client ID.';
COMMENT ON COLUMN core.placement_allottee.pan IS 'PAN; passport or CIN / registration number for persons without one.';
COMMENT ON COLUMN core.placement_allottee.is_non_resident IS 'A non-resident allottee brings in Form FC-GPR.';
COMMENT ON COLUMN core.placement_allottee.is_excluded_from_limit IS 'Qualified institutional buyer or employee stock option: not counted in the 200-person limit.';
COMMENT ON COLUMN core.placement_allottee.amount_payable IS 'Blank: number of securities x issue price.';
CREATE INDEX IF NOT EXISTS placement_allottee_placement_idx ON core.placement_allottee (placement_id, id);
CREATE INDEX IF NOT EXISTS placement_allottee_company_idx   ON core.placement_allottee (company_id);

-- ============================================================
-- REQUIRED DOCUMENTS: the firm's "Documents Required" sheet, per issue
-- ============================================================
CREATE TABLE IF NOT EXISTS core.placement_required_document (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    placement_id  bigint NOT NULL REFERENCES core.private_placement(id) ON DELETE RESTRICT,
    company_id    bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    sr_no         int    NOT NULL CHECK (sr_no > 0),
    description   text   NOT NULL,
    prepared_by   text,
    executed_by   text,
    status        text   NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Drafted','Executed','Filed','Not Applicable')),
    document_id   bigint REFERENCES core.document(id) ON DELETE RESTRICT,
    remarks       text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint,
    UNIQUE (placement_id, sr_no)
);
COMMENT ON TABLE core.placement_required_document IS 'Register of the documents a private placement needs (the firm''s "Documents Required" sheet): who prepares, who executes, and where each one stands.';
COMMENT ON COLUMN core.placement_required_document.document_id IS 'The stored file, once there is one.';
CREATE INDEX IF NOT EXISTS placement_required_document_company_idx ON core.placement_required_document (company_id);

-- ============================================================
-- PLACEMENT DOCUMENTS: versions of drafted documents (filled from stage 2)
-- ============================================================
CREATE TABLE IF NOT EXISTS core.placement_document (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    placement_id  bigint NOT NULL REFERENCES core.private_placement(id) ON DELETE RESTRICT,
    company_id    bigint NOT NULL REFERENCES core.company(id) ON DELETE RESTRICT,
    doc_kind      text   NOT NULL CHECK (doc_kind IN ('pas4','board_offer','egm_notice','board_allotment','pas5',
                                                      'allottee_list','mgt1','capital_statement','covering_letter')),
    allottee_id   bigint REFERENCES core.placement_allottee(id) ON DELETE RESTRICT,
    version       int    NOT NULL CHECK (version > 0),
    origin        text   NOT NULL DEFAULT 'generated' CHECK (origin IN ('generated','uploaded')),
    document_id   bigint NOT NULL REFERENCES core.document(id) ON DELETE RESTRICT,
    status        text   NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Under review','Approved','Signed')),
    review_note   text,
    created_by    bigint REFERENCES core.app_user(id) ON DELETE RESTRICT,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    is_archived boolean     NOT NULL DEFAULT false,
    archived_at timestamptz,
    archived_by bigint
);
COMMENT ON TABLE core.placement_document IS 'Every version of every document drafted for a private placement (one row per version), as core.meeting_document is for meetings.';
COMMENT ON COLUMN core.placement_document.allottee_id IS 'The allottee an individual offer letter or covering letter is addressed to.';
COMMENT ON COLUMN core.placement_document.status IS 'Draft -> Under review -> Approved -> Signed; a returned document goes back to Draft.';
CREATE UNIQUE INDEX IF NOT EXISTS placement_document_version_uidx ON core.placement_document
    (placement_id, doc_kind, coalesce(allottee_id, 0), version);
CREATE INDEX IF NOT EXISTS placement_document_company_idx ON core.placement_document (company_id);

-- ============================================================
-- TASKS: the person a step is assigned to
-- ============================================================
ALTER TABLE ops.task_instance ADD COLUMN IF NOT EXISTS assigned_to bigint REFERENCES core.app_user(id) ON DELETE RESTRICT;
COMMENT ON COLUMN ops.task_instance.assigned_to IS 'The person responsible for this task. Blank: the step''s responsible_role.';
CREATE INDEX IF NOT EXISTS task_instance_assigned_idx ON ops.task_instance (assigned_to);

-- ============================================================
-- Triggers, row-level security and grants (as 011)
-- ============================================================
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['private_placement','placement_allottee','placement_required_document','placement_document'] LOOP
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

-- ============================================================
-- CHECKLIST: activity template PRIVATE_PLACEMENT v1
-- The firm's "Checklist of Private Placement with Timelines" (sheet "Issue of Shares"). Titles, descriptions and comments
-- are the firm's own; the dates of one past matter that were left in four of them have been taken out.
-- The section, law reference and relative-day notation of each step are in app/placement/steps.py, by step_key.
-- ============================================================
INSERT INTO activity.activity_template (code, version, name, obligation_ref, description, input_schema, status, effective_from)
VALUES ('PRIVATE_PLACEMENT', 1, 'Private Placement of Securities',
        'Companies Act 2013, Sec 42 & 62; Rule 14, Companies (Prospectus and Allotment of Securities) Rules 2014',
        'The firm''s 13-step private placement checklist, from the appointment of the registered valuer to Form MGT-1. Wording and timelines to be verified by a BMP professional.',
        '{"type": "object", "required": ["start_date"], "properties": {"start_date": {"type": "string", "format": "date", "description": "Start date of the private placement; every due date is counted from it"}}}'::jsonb,
        'draft', '2026-12-30')
ON CONFLICT (code, version) DO NOTHING;

INSERT INTO activity.step_template (template_id, seq, step_key, step_type, responsible_role, deadline_anchor, deadline_offset_days,
                                    deadline_direction, requires_confirmation, title, instructions)
SELECT t.id, s.seq, s.step_key, s.step_type, s.role, 'start_date', s.days, 'after', s.role = 'Partner', s.title, s.instructions
FROM activity.activity_template t
CROSS JOIN (VALUES
 (1, 'APPOINT_VALUER', 'approval', 'Partner', 0,
  'Pass a circular resolution for appointment of Registered Valuer for issuing the Valuation Report',
  'Appoint the Registered Valuer by circular resolution so the valuation report is in hand before the board considers the offer.'),
 (2, 'OFFER_BOARD_NOTICE', 'notification', 'Associate', 1,
  'Circulate Notice & Agenda for the Board Meeting at least 7 days prior to the Meeting',
  'Circulate notice and agenda for the Board Meeting at least 7 days before it is held (shorter notice permissible with the prescribed safeguards).'),
 (3, 'OFFER_BOARD_MEETING', 'approval', 'Partner', 4,
  'Convene a Board Meeting (shorter notice) to recommend MOA/AOA alteration, take note of the valuation, approve the offer & draft PAS-4, and convene the EGM',
  E'Convene a Board Meeting on shorter notice:\na) To consider and recommend the alteration of the Articles of Association to authorize the company to undertake the private placement of securities to members.\nb) To consider and recommend the alteration of the Memorandum of Association for increasing the authorized share capital of the company to members.\nc) To take note of the valuation report.\nd) To consider and recommend the offer and issuance of security to the investor through Private Placement to the members.\ne) To approve the draft Letter of Offer [PAS-4] in relation to the issuance of security.\nf) To fix day, date, time and venue for the Extraordinary General Meeting and to approve the notice convening the said meeting.\n\nThe valuation report should be dated on or before the date of this Board Meeting, and the relevant date of valuation should also be fixed and fall before it. Based on the valuation report we will be able to determine the value of securities and the number of securities to be allotted.'),
 (4, 'EGM_NOTICE', 'notification', 'Associate', 5,
  'Issue notice of EGM for issue of shares and alteration of MOA & AOA, giving 21 clear days'' notice',
  E'Issue the EGM notice for the issue of shares and alteration of the MOA & AOA with 21 clear days'' notice.\n\nMeeting can be convened at a shorter notice with the consent of a majority of members entitled to vote, representing not less than 95% of the shareholding.'),
 (5, 'EGM', 'approval', 'Partner', 7,
  'Hold the 1st Extraordinary General Meeting and pass the Special Resolution',
  E'Hold the 1st Extraordinary General Meeting:\na) To consider and approve the alteration of the Articles of Association to authorize the company to undertake the private placement of securities to members.\nb) To consider and approve the alteration of the Memorandum of Association for increasing the authorized share capital of the company.\nc) Approval for the offer of security on a Private Placement basis by passing a special resolution.'),
 (6, 'FILE_MGT14', 'filing', 'Associate', 7,
  'File Form MGT-14, SH-7 and other e-forms for alteration of MOA & AOA',
  E'File Form MGT-14, SH-7 and the other e-forms required for the alteration of the MOA & AOA.\n\nOffer letter will not be issued unless Form MGT-14 has been filed with the ROC.'),
 (7, 'ISSUE_PAS4', 'document', 'Associate', 8,
  'Issue the offer letter in Form PAS-4 and maintain the record of the private placement offer in Form PAS-5',
  E'Issue the offer letter in Form PAS-4 and maintain the record of the private placement offer letter in Form PAS-5. To be done immediately after filing of MGT-14.\n\nPAS-4 will not be required if the private placement is being done for one or more existing shareholders only.'),
 (8, 'RECEIVE_MONEY', 'manual', 'Manager', 9,
  'Receive acceptance letters and application money from the shareholders',
  'Receive the acceptance letters and the application money from the shareholders through banking channels.'),
 (9, 'ALLOTMENT_NOTICE', 'notification', 'Associate', 9,
  'Issue notice convening the Board Meeting for allotment of shares',
  'Issue the notice convening the Board Meeting for allotment of shares.'),
 (10, 'ALLOTMENT_MEETING', 'approval', 'Partner', 10,
  'Convene the Board Meeting for allotment of shares',
  E'Convene the Board Meeting for allotment of shares.\n\nInstead of a Board Meeting, allotment can also be done by way of a circular resolution.'),
 (11, 'FILE_PAS3', 'filing', 'Associate', 11,
  'File Form PAS-3 (return of allotment) within fifteen days',
  'File Form PAS-3, the return of allotment, within fifteen days of allotment (subject to functioning of the MCA portal).'),
 (12, 'SHARE_CERTIFICATES', 'document', 'Associate', 15,
  'Issue Share Certificates and pay stamp duty at the rate prevailing in the relevant state',
  'Issue the Share Certificates and pay stamp duty as per the rate prevailing in the relevant state. In Karnataka the stamp duty is 0.1% of the consideration + 0.005% under the Indian Stamp Act.'),
 (13, 'REGISTER_MGT1', 'document', 'Associate', 15,
  'File the statutory registers in Form MGT-1',
  'File / update the statutory registers in Form MGT-1.')
) AS s(seq, step_key, step_type, role, days, title, instructions)
WHERE t.code = 'PRIVATE_PLACEMENT' AND t.version = 1
ON CONFLICT (template_id, step_key) DO NOTHING;

-- which steps must be finished (or marked not applicable) before a step can be completed
INSERT INTO activity.step_dependency (step_id, depends_on_step_id)
SELECT a.id, b.id
FROM activity.activity_template t
CROSS JOIN (VALUES
    ('OFFER_BOARD_MEETING','APPOINT_VALUER'), ('OFFER_BOARD_MEETING','OFFER_BOARD_NOTICE'),
    ('EGM_NOTICE','OFFER_BOARD_MEETING'),     ('EGM','EGM_NOTICE'),
    ('FILE_MGT14','EGM'),                     ('ISSUE_PAS4','FILE_MGT14'),
    ('RECEIVE_MONEY','ISSUE_PAS4'),           ('ALLOTMENT_MEETING','RECEIVE_MONEY'),
    ('ALLOTMENT_MEETING','ALLOTMENT_NOTICE'), ('FILE_PAS3','ALLOTMENT_MEETING'),
    ('SHARE_CERTIFICATES','ALLOTMENT_MEETING'), ('REGISTER_MGT1','ALLOTMENT_MEETING')
) AS d(step_key, depends_on)
JOIN activity.step_template a ON a.template_id = t.id AND a.step_key = d.step_key
JOIN activity.step_template b ON b.template_id = t.id AND b.step_key = d.depends_on
WHERE t.code = 'PRIVATE_PLACEMENT' AND t.version = 1
ON CONFLICT DO NOTHING;
