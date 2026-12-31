# Data Dictionary

Generated from the live PostgreSQL catalog: table and column comments come from `COMMENT ON` statements in the migrations (which quote the xlsx sheet and row).


## Schema `core`


### `core.allotment`

One record per share allotment transaction. Xlsx: "Share Allotments".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `round_reference` | text | yes |  |
| `shareholder_id` | bigint | NO |  |
| `share_class_id` | bigint | NO |  |
| `number_of_shares` | bigint | NO |  |
| `allotment_date` | date | NO |  |
| `face_value` | numeric | NO |  |
| `premium_per_share` | numeric | NO |  |
| `issue_price` | numeric | NO |  |
| `face_value_amount` | numeric | NO |  |
| `premium_amount` | numeric | NO |  |
| `total_amount` | numeric | NO |  |
| `distinctive_from` | text | yes |  |
| `distinctive_to` | text | yes |  |
| `client_id` | text | yes |  |
| `dp_id` | text | yes |  |
| `certificate_no` | text | yes |  |
| `stamp_duty_payable` | numeric | yes |  |
| `stamp_duty_paid` | numeric | yes |  |
| `stamp_duty_paid_on` | date | yes |  |
| `board_meeting_id` | bigint | yes |  |
| `government_filing_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.app_user`

Platform users. No passwords stored — authentication is handled by the FastAPI layer (later phase).

Primary key: `id`  |  Unique: `email`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `email` | text | NO |  |
| `name` | text | NO |  |
| `role_id` | bigint | yes |  |
| `is_active` | boolean | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.auditor`

Auditor engagement records per company. Xlsx: "Auditors".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `auditor_type_id` | bigint | yes |  |
| `name` | text | NO |  |
| `pan` | text | yes |  |
| `frn` | text | yes | Firm Registration Number (ICAI). Xlsx row 4. |
| `address` | text | yes |  |
| `email` | text | yes |  |
| `board_recommendation_date` | date | yes | Date the Board recommended the auditor. Xlsx row 3. |
| `gm_appointment_date` | date | yes | Date the General Meeting appointed the auditor. Xlsx row 4. |
| `account_period_from` | date | yes |  |
| `account_period_to` | date | yes |  |
| `term_years` | integer | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.capital_event`

Events that change the capital structure (split, consolidation, increase, decrease). Xlsx: "Share Capital Summary".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `event_type` | text | NO |  |
| `reason_id` | bigint | yes |  |
| `event_date` | date | NO |  |
| `details` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.capital_snapshot`

Authorised, issued, subscribed and paid-up capital per class per financial year (opening and closing). Xlsx: "Share Capital Summary" rows 2-5.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `share_class_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `snapshot_type` | text | NO |  |
| `as_of_date` | date | NO |  |
| `authorised_shares` | bigint | yes |  |
| `authorised_amount` | numeric | yes |  |
| `issued_shares` | bigint | yes |  |
| `issued_amount` | numeric | yes |  |
| `subscribed_shares` | bigint | yes |  |
| `subscribed_amount` | numeric | yes |  |
| `paid_up_shares` | bigint | yes |  |
| `paid_up_amount` | numeric | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.circular_resolution`

Resolutions passed by circulation under Sec 175. Xlsx: "Circular Resolutions".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `reference` | text | yes |  |
| `circulated_on` | date | NO |  |
| `subject` | text | NO |  |
| `text` | text | yes |  |
| `passed_on` | date | yes |  |
| `noted_in_meeting_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.circular_resolution_response`

Each director's response to a circular resolution. Xlsx: "Circular Resolutions" rows 4-5.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `resolution_id` | bigint | NO |  |
| `directorship_id` | bigint | NO |  |
| `response` | text | yes |  |
| `responded_on` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.committee`

Board committees (Audit, NRC, SRC, CSR, Risk, etc.) per company. Xlsx: "Committees".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `name` | text | NO |  |
| `constituted_on` | date | yes |  |
| `dissolved_on` | date | yes |  |
| `meeting_frequency` | text | yes |  |
| `description` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.committee_member`

Members of each committee with period and chairperson flag. Xlsx: "Committees" rows 4-6.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `committee_id` | bigint | NO |  |
| `directorship_id` | bigint | NO |  |
| `is_chairperson` | boolean | NO |  |
| `start_date` | date | NO |  |
| `end_date` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.company`

One row per client company. Central entity of the platform. Xlsx: "Company Details".

Primary key: `id`  |  Unique: `cin`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `cin` | text | NO | Corporate Identification Number. 21 chars. Xlsx row 2. |
| `name` | text | NO |  |
| `pan` | text | yes |  |
| `date_of_incorporation` | date | NO |  |
| `roc` | text | yes |  |
| `category_id` | bigint | yes | Public/Private. References lookup_list code COMPANY_CATEGORY. Xlsx row 5. |
| `subcategory_id` | bigint | yes | Government/Small/OPC etc. References lookup_list code COMPANY_SUBCATEGORY. Xlsx row 6. |
| `registered_address` | text | yes |  |
| `correspondence_address` | text | yes |  |
| `phone` | text | yes |  |
| `fax` | text | yes |  |
| `email` | text | yes |  |
| `website` | text | yes |  |
| `is_listed` | boolean | NO |  |
| `market_value_rank` | integer | yes | Rank by market capitalisation among listed companies; used for SEBI top-1000 rules. |
| `ind_as_applicable` | boolean | NO | Whether Indian Accounting Standards (Ind AS) apply. Xlsx row 9 (implied). |
| `status` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |
| `isin` | text | yes | ISIN of the company's equity (INE...); links it to its BSE/NSE listings (migration 014, unique among active companies). |

### `core.company_business_activity`

Business activities of the company. Xlsx: "Company Details" row 19.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `description` | text | NO |  |
| `nic_code` | text | yes |  |
| `turnover_percent` | numeric | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.company_financials`

Annual financial figures per company per year. Used by rule evaluation views. Xlsx: "Company Details" rows 13-18, 26-30.

Primary key: `id`  |  Unique: `company_id, financial_year`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `turnover` | numeric | yes |  |
| `net_worth` | numeric | yes |  |
| `net_profit` | numeric | yes |  |
| `free_reserves` | numeric | yes |  |
| `securities_premium` | numeric | yes |  |
| `borrowings_banks_fi` | numeric | yes |  |
| `public_deposits` | numeric | yes |  |
| `debentures_outstanding` | numeric | yes |  |
| `csr_spend` | numeric | yes |  |
| `s185_limit` | numeric | yes |  |
| `s186_limit` | numeric | yes |  |
| `total_security_holders` | integer | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.company_relationship`

Holding/subsidiary/associate relationships. Xlsx: "Company Details" rows 21-24.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `relationship_type_id` | bigint | yes |  |
| `related_name` | text | NO |  |
| `related_cin` | text | yes |  |
| `related_company_id` | bigint | yes |  |
| `stake_percent` | numeric | yes |  |
| `valid_from` | date | yes |  |
| `valid_to` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.company_rta`

Registrar and Transfer Agent details, with period of engagement.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `name` | text | NO |  |
| `address` | text | yes |  |
| `phone` | text | yes |  |
| `email` | text | yes |  |
| `sebi_reg_no` | text | yes |  |
| `valid_from` | date | NO |  |
| `valid_to` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.director`

Individual master record for directors and KMPs. One row per person, not per company. Xlsx: "Directors & Key Managers".

Primary key: `id`  |  Unique: `din`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `din` | text | yes | Director Identification Number. 8 digits. NULL for non-director KMPs (CS, CFO). Xlsx row 2. |
| `full_name` | text | NO |  |
| `pan` | text | yes |  |
| `relative_name` | text | yes |  |
| `aadhaar_encrypted` | bytea | yes | Aadhaar encrypted with pgp_sym_encrypt. Key supplied at runtime. Never stored in plaintext. Xlsx row 5. |
| `date_of_birth` | date | yes |  |
| `gender` | text | yes |  |
| `nationality` | text | yes |  |
| `address` | text | yes |  |
| `email` | text | yes |  |
| `phone` | text | yes |  |
| `occupation` | text | yes |  |
| `dsc_valid_until` | date | yes | Digital Signature Certificate expiry date. Xlsx row 20. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.director_declaration`

Annual interest, non-disqualification and independence declarations. Xlsx rows 34-36.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `directorship_id` | bigint | NO |  |
| `declaration_type` | text | NO |  |
| `financial_year` | text | NO |  |
| `on_file` | boolean | NO |  |
| `document_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.director_kyc`

DIR-3 KYC filing status per director per year. Xlsx row 21.

Primary key: `id`  |  Unique: `director_id, financial_year`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `director_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `dir3_kyc_filed` | boolean | NO |  |
| `filed_on` | date | yes |  |
| `srn` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.director_other_directorship`

Other directorships held by a person (outside this system). Used for Sec 165 directorship-limit check. Xlsx row 30-32.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `director_id` | bigint | NO |  |
| `other_company_name` | text | NO |  |
| `cin` | text | yes |  |
| `company_type_id` | bigint | yes |  |
| `designation` | text | yes |  |
| `start_date` | date | yes |  |
| `end_date` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.director_residency`

Whether a director was resident in India for >182 days in a financial year. Used by v_rule_resident_director. Xlsx row 26.

Primary key: `id`  |  Unique: `director_id, financial_year`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `director_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `resident_over_182` | boolean | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.directorship`

One row per stint of a director/KMP at a company. A resigned-and-reappointed person has two rows. Xlsx: "Directors & Key Managers" cols date-related.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `director_id` | bigint | NO |  |
| `start_date` | date | NO |  |
| `end_date` | date | yes | NULL if still serving. Xlsx row 18. |
| `cessation_reason` | text | yes | Why the stint ended (resignation, removal, expiry of term, death, etc.). Xlsx row 19. |
| `is_whole_time` | boolean | NO |  |
| `is_independent` | boolean | NO |  |
| `is_nominee` | boolean | NO |  |
| `is_additional` | boolean | NO |  |
| `is_alternate` | boolean | NO |  |
| `retires_by_rotation` | boolean | NO |  |
| `is_signatory` | boolean | NO |  |
| `is_board_member` | boolean | NO | False for non-director KMPs (CS, CFO without director designation). Xlsx row 33. |
| `director_category_id` | bigint | yes |  |
| `shares_held` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.directorship_role`

Designation history within a stint (e.g. Director -> Managing Director). Xlsx row 9.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `directorship_id` | bigint | NO |  |
| `designation_id` | bigint | NO |  |
| `start_date` | date | NO |  |
| `end_date` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.document`

Document records with type, storage path, hash and version. Phase 1: metadata only; no file upload.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `document_type_id` | bigint | yes |  |
| `filename` | text | NO |  |
| `storage_path` | text | yes |  |
| `mime_type` | text | yes |  |
| `sha256` | text | yes | SHA-256 of the file for integrity checking. |
| `version` | integer | NO |  |
| `uploaded_by` | bigint | yes |  |
| `extracted_data` | jsonb | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.document_chunk`

Document chunks for RAG/vector search. Stays empty in Phase 1. Embedding dimension 1536 is a placeholder — must be confirmed before real embeddings are loaded. IMPLEMENTATION LOG: 1536-dim placeholder.

Primary key: `id`  |  Unique: `document_id, chunk_no`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `document_id` | bigint | NO |  |
| `chunk_no` | integer | NO |  |
| `content` | text | yes |  |
| `embedding` | vector | yes |  |
| `metadata` | jsonb | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.document_type`

Registry of document types required or used across the platform. Seeded from xlsx sheets (Board Meetings, General Meetings, Auditors, ODI, ECB, etc.).

Primary key: `id`  |  Unique: `code`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `code` | text | NO |  |
| `name` | text | NO |  |
| `applies_to_entity` | text | yes |  |
| `is_mandatory` | boolean | NO |  |
| `description` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.ecb`

External Commercial Borrowing records. Xlsx: "ECB".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `lender_name` | text | NO |  |
| `lender_country` | text | NO |  |
| `lrn` | text | yes |  |
| `loan_amount` | numeric | NO |  |
| `currency` | text | NO |  |
| `interest_rate` | numeric | yes |  |
| `draw_down_date` | date | yes |  |
| `maturity_date` | date | yes |  |
| `amount_inr` | numeric | yes |  |
| `conversion_rate` | numeric | yes |  |
| `status_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.evidence_link`

Links a document to any core entity or ops task instance. entity_type validated against a registry list.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `document_id` | bigint | NO |  |
| `entity_type` | text | NO |  |
| `entity_id` | bigint | NO |  |
| `task_instance_id` | bigint | yes |  |
| `note` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.foreign_investment`

FC-GPR (new shares to foreign investor) and FC-TRS (transfer involving non-resident). Xlsx: Foreign Investment sheets.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `type_id` | bigint | NO | FC-GPR or FC-TRS from FOREIGN_INVESTMENT_TYPE lookup. |
| `allotment_id` | bigint | yes | Set for FC-GPR; NULL for FC-TRS. |
| `share_transfer_id` | bigint | yes | Set for FC-TRS; NULL for FC-GPR. |
| `foreign_currency` | text | NO |  |
| `foreign_amount` | numeric | NO |  |
| `conversion_rate` | numeric | NO |  |
| `amount_inr` | numeric | NO |  |
| `firc_number` | text | yes |  |
| `ad_bank` | text | yes |  |
| `board_approval_date` | date | yes |  |
| `funds_received_date` | date | yes |  |
| `filing_due_date` | date | yes |  |
| `filing_date` | date | yes |  |
| `approval_date` | date | yes |  |
| `status_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.government_filing`

Government e-form filings tracker. Xlsx: "Government Filings Tracker".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `form_name` | text | NO |  |
| `description` | text | yes |  |
| `financial_year` | text | yes |  |
| `due_date` | date | yes |  |
| `filing_date` | date | yes |  |
| `srn` | text | yes |  |
| `fee_paid` | numeric | yes |  |
| `status_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.independent_director_term`

First and second 5-year terms for independent directors. Total years served computed in v_independent_director_years. Xlsx row 22-24.

Primary key: `id`  |  Unique: `directorship_id, term_no`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `directorship_id` | bigint | NO |  |
| `term_no` | integer | NO |  |
| `start_date` | date | NO |  |
| `end_date` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.loan_deposit`

Outstanding borrowings in MGT-7 format: opening balance, movement, closing. Xlsx: "Loans & Deposits".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `borrowing_type` | text | NO |  |
| `opening_principal` | numeric | yes |  |
| `opening_interest_due` | numeric | yes |  |
| `opening_interest_accrued` | numeric | yes |  |
| `added_during_year` | numeric | yes |  |
| `reduced_during_year` | numeric | yes |  |
| `closing_principal` | numeric | yes |  |
| `closing_interest_due` | numeric | yes |  |
| `closing_interest_accrued` | numeric | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.lookup_list`

Master list of dropdown categories. Each row defines a named set of fixed options.

Primary key: `id`  |  Unique: `code`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `code` | text | NO |  |
| `name` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.lookup_value`

Individual options within a lookup list. FK columns reference lookup_value.id and are validated by audit.validate_lookup().

Primary key: `id`  |  Unique: `list_id, code`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `list_id` | bigint | NO |  |
| `code` | text | NO |  |
| `label` | text | NO |  |
| `sort_order` | integer | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.meeting`

One record per meeting (board, committee, AGM, EGM, postal ballot meeting). Xlsx: "Board Meetings", "General Meetings", "Committee Meetings".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `meeting_type_id` | bigint | NO | FK -> `core.lookup_value` |
| `committee_id` | bigint | yes | FK -> `core.committee` |
| `financial_year` | text | NO |  |
| `meeting_number` | text | yes | E.g. BM-1, AGM 1. Xlsx row 2. |
| `meeting_date` | date | NO |  |
| `start_time` | time without time zone | yes |  |
| `end_time` | time without time zone | yes |  |
| `venue` | text | yes |  |
| `venue_mode_id` | bigint | yes | FK -> `core.lookup_value` |
| `chairperson_directorship_id` | bigint | yes | FK -> `core.directorship` |
| `status` | text | NO |  |
| `remarks` | text | yes |  |
| `members_entitled` | integer | yes |  |
| `members_attended` | integer | yes |  |
| `due_date` | date | yes | Statutory due date — e.g. AGM must be held within 6 months of FY end. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |
| `notice_date` | date | yes | Date the notice of the meeting was issued (not the AGM statutory due_date). |
| `chairperson_name` | text | yes | Chairman as written in the minutes; chairperson_directorship_id is set only when the name matches a director. |
| `invitees_present` | text | yes | Names of invitees present (comma separated). |
| `leave_of_absence` | text | yes | Leave of absence as recorded in the minutes. |
| `attendance_present` | integer | yes | Present count as typed; the tick count in meeting_attendance is preferred for checks. |
| `attendance_total` | integer | yes | Board size / total members on the day, as typed. |
| `attendance_sheet` | text | yes |  |
| `minutes_status` | text | yes | Lifecycle of the minutes document. meeting.status (planned/held/cancelled) is a different concept. |
| `draft_circulated_on` | date | yes | SS-1: draft minutes circulated within 15 days. |
| `signed_circulated_on` | date | yes |  |
| `entry_date` | date | yes |  |
| `signing_date` | date | yes | SS-1: minutes signed within 30 days of the meeting. |
| `signing_place` | text | yes |  |
| `signed_documents` | text | yes |  |
| `shorter_notice` | boolean | NO | Convened at shorter notice (Sec 173(3) proviso): the Notice reads SHORTER NOTICE and a consent is drafted for each director. |

### `core.meeting_agenda_item`

Agenda items for a meeting. Xlsx: "Board Meetings" row 6.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `meeting_id` | bigint | NO | FK -> `core.meeting` |
| `item_no` | integer | NO |  |
| `text` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |
| `reg30` | text | NO | SEBI LODR Reg 30 material-event flag (NA/Yes/No). |
| `forms` | text | yes | ROC forms to be filed for this item, comma separated (e.g. MGT-14, DIR-12). |
| `docs` | text | yes | Supporting documents to be checked, comma separated (not ROC filings). |
| `bmp_comments` | text | yes | Reviewer comment on this item. |
| `item_type` | text | NO | Routine (standard item, preamble only), Special (business with a resolution) or Pre-AGM (annual-accounts business). |
| `routine_kind` | text | yes | Which standard item this is (chair, quorum, leave, minutes, cmtminutes, acknotice, circular, disclosure, anyother); worked out from the title, NULL for business items. |
| `section_ref` | text | yes | Statutory reference shown with the item, e.g. Sec. 174, SS-1 4.1. |
| `resolution_id` | bigint | yes | The library resolution the text was inserted from (the text itself is copied, see D-D3). FK -> `core.model_resolution` |
| `notice_preamble` | text | yes | Preamble placed in the Notes to Agenda. |
| `minutes_preamble` | text | yes | Preamble recorded in the Minutes. |
| `resolution_text` | text | yes | The resolution (RESOLVED THAT ...) as it will appear in the Notice, Minutes and CTC. |
| `resolution_tables` | jsonb | NO | Tables that belong to the resolution (JSON array of table HTML). |

### `core.meeting_attendance`

Attendance record per meeting per person. Xlsx: "Board Meetings" rows 9-11, "Committee Meetings & Attendance".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `meeting_id` | bigint | NO |  |
| `attendee_type` | text | NO |  |
| `directorship_id` | bigint | yes |  |
| `shareholder_id` | bigint | yes |  |
| `attended` | boolean | NO |  |
| `mode` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.odi`

ODI compliance records for companies with foreign subsidiaries. Xlsx: "ODI Compliances".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `foreign_subsidiary_name` | text | NO |  |
| `uin` | text | yes |  |
| `shares_purchased` | bigint | yes |  |
| `country` | text | yes |  |
| `total_investment_inr` | numeric | yes |  |
| `board_approval_date` | date | yes |  |
| `filing_date` | date | yes |  |
| `status_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.odi_step_down_subsidiary`

Step-down subsidiaries of the foreign subsidiary. Xlsx: "ODI Compliances" rows 4-5.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `odi_id` | bigint | NO |  |
| `name` | text | NO |  |
| `level` | integer | yes |  |
| `country` | text | yes |  |
| `parent_name` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.penalty_action`

Penalties, prosecutions and compounding records. Xlsx: "Penalties & Legal Actions".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `relates_to` | text | NO |  |
| `directorship_id` | bigint | yes |  |
| `action_type_id` | bigint | yes |  |
| `section` | text | yes |  |
| `description` | text | yes |  |
| `details` | text | yes |  |
| `amount` | numeric | yes |  |
| `authority_id` | bigint | yes |  |
| `appealed` | boolean | NO |  |
| `appeal_details` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.permission`

Primary key: `id`  |  Unique: `code`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `code` | text | NO |  |
| `description` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.portal_access`

Government/bank portal access records. Passwords stored encrypted with pgp_sym_encrypt; key supplied at runtime. Xlsx: "Portal Access".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | yes |  |
| `portal_name` | text | NO |  |
| `username` | text | yes |  |
| `held_by` | text | yes |  |
| `notes` | text | yes |  |
| `secret_encrypted` | bytea | yes | pgp_sym_encrypt(password, session_key). Key is supplied at runtime and never stored. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.postal_ballot`

Postal ballot records. Xlsx: "Postal Ballot".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `particulars` | text | NO |  |
| `reason` | text | yes |  |
| `notice_date` | date | yes |  |
| `voting_opens` | date | yes |  |
| `voting_closes` | date | yes |  |
| `scrutinizer` | text | yes |  |
| `votes_for` | bigint | yes |  |
| `votes_against` | bigint | yes |  |
| `votes_invalid` | bigint | yes |  |
| `passed` | boolean | yes |  |
| `result_declared_date` | date | yes |  |
| `result_filed_date` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.remuneration`

Remuneration paid to directors and KMPs per financial year. Total is a generated column. Xlsx: "Remuneration".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `directorship_id` | bigint | yes |  |
| `person_name` | text | yes |  |
| `salary` | numeric | yes |  |
| `perquisites` | numeric | yes |  |
| `profits_in_lieu` | numeric | yes |  |
| `stock_options` | numeric | yes |  |
| `sweat_equity` | numeric | yes |  |
| `commission` | numeric | yes |  |
| `sitting_fees` | numeric | yes |  |
| `other_payments` | numeric | yes |  |
| `total` | numeric | yes | **Calculated (generated column).** Sum of all pay components. GENERATED ALWAYS — not manually writable. |
| `ceiling` | numeric | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.role`

Primary key: `id`  |  Unique: `name`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `name` | text | NO |  |
| `description` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.role_permission`

Primary key: `role_id, permission_id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `role_id` | bigint | NO |  |
| `permission_id` | bigint | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.rule_definition`

Applicability rules sourced from xlsx "When Something Becomes Required". Each row is one rule/limit; evaluation is done in rule_evaluation or computed views.

Primary key: `id`  |  Unique: `code`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `code` | text | NO | Short snake-case code; used by application and views. |
| `name` | text | NO |  |
| `law_reference` | text | yes |  |
| `applies_to_description` | text | yes |  |
| `trigger_description` | text | yes | Plain-English description of when the rule kicks in. Xlsx col: "When it kicks in". |
| `inputs_needed` | text | yes | What data fields are checked. Xlsx col: "What we need to know to check this". |
| `decides` | text | yes | What the rule determines. Xlsx col: "What it decides". |
| `responsible_party` | text | yes |  |
| `frequency` | text | yes |  |
| `is_active` | boolean | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.rule_evaluation`

Recorded results of rule evaluations per company per financial year. Manual entries in Phase 1; automated in later phases.

Primary key: `id`  |  Unique: `company_id, rule_id, financial_year, evaluated_on`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `rule_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `evaluated_on` | timestamp with time zone | NO |  |
| `applies` | boolean | yes |  |
| `status` | text | yes |  |
| `inputs` | jsonb | yes |  |
| `notes` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.s185_loan`

Loans, guarantees and securities for directors/connected persons under Section 185. Xlsx: "Loans to Directors (Sec 185)".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `beneficiary_description` | text | NO |  |
| `directorship_id` | bigint | yes |  |
| `loan_type` | text | NO |  |
| `amount` | numeric | NO |  |
| `exception_relied_on` | text | yes |  |
| `shareholder_approval` | boolean | yes |  |
| `approval_date` | date | yes |  |
| `approval_special_res_date` | date | yes |  |
| `board_meeting_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.s186_transaction`

Loans, guarantees, investments by the company under Section 186. Running total computed by v_s186_running_total. Xlsx: "Loans & Investments (Sec 186)".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `recipient_name` | text | NO |  |
| `transaction_type` | text | NO |  |
| `amount` | numeric | NO |  |
| `shareholder_approval` | boolean | NO |  |
| `approval_date` | date | yes |  |
| `board_meeting_id` | bigint | yes |  |
| `relationship_type_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.s188_related_party_txn`

Related party transactions under Section 188. Xlsx: "Related Party Txns (Sec 188)".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `related_party_name` | text | NO |  |
| `relationship_type_id` | bigint | yes |  |
| `related_directorship_id` | bigint | yes |  |
| `nature_of_txn` | text | NO |  |
| `transaction_value` | numeric | yes |  |
| `is_ordinary_course` | boolean | yes |  |
| `is_arms_length` | boolean | yes |  |
| `audit_committee_approval_date` | date | yes |  |
| `audit_committee_omnibus` | boolean | NO |  |
| `board_meeting_id` | bigint | yes |  |
| `shareholder_approval` | boolean | NO |  |
| `shareholder_approval_date` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.share_class`

A class of shares or debentures for a company. Xlsx: "Share Capital Summary" row 1.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `class_id` | bigint | NO |  |
| `nominal_value` | numeric | NO |  |
| `debenture_type_id` | bigint | yes |  |
| `description` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.share_transfer`

One record per share transfer. Xlsx: "Share Transfers".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `transferor_id` | bigint | NO |  |
| `transferee_id` | bigint | NO |  |
| `share_class_id` | bigint | NO |  |
| `number_of_shares` | bigint | NO |  |
| `transfer_date` | date | NO |  |
| `board_meeting_id` | bigint | yes |  |
| `face_value` | numeric | yes |  |
| `consideration` | numeric | yes |  |
| `stamp_duty_paid` | numeric | yes |  |
| `distinctive_from` | text | yes |  |
| `distinctive_to` | text | yes |  |
| `client_id` | text | yes |  |
| `dp_id` | text | yes |  |
| `transferee_folio` | text | yes |  |
| `sh4_available` | boolean | NO |  |
| `involves_non_resident` | boolean | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.shareholder`

Master record for each shareholder. One row per person/entity. Xlsx: "Shareholders".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `name` | text | NO |  |
| `father_spouse` | text | yes |  |
| `pan` | text | yes |  |
| `email` | text | yes |  |
| `address` | text | yes |  |
| `category_id` | bigint | yes | Promoter-Indian, Promoter-Foreign, Public etc. Xlsx row 9. |
| `is_fii` | boolean | NO |  |
| `is_foreign` | boolean | NO |  |
| `country` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.shareholding`

One row per holding period. Change in holding = new row + close old one. Current = valid_to IS NULL. Xlsx: "Shareholders".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `shareholder_id` | bigint | NO |  |
| `share_class_id` | bigint | NO |  |
| `folio_number` | text | yes |  |
| `is_demat` | boolean | NO |  |
| `client_id` | text | yes |  |
| `dp_id` | text | yes |  |
| `number_of_shares` | bigint | NO |  |
| `face_value` | numeric | NO |  |
| `distinctive_from` | text | yes |  |
| `distinctive_to` | text | yes |  |
| `pledged_percent` | numeric | yes |  |
| `valid_from` | date | NO |  |
| `valid_to` | date | yes | NULL when this is the current holding. Set to the date of the next change when superseded. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.user_company_access`

Primary key: `id`  |  Unique: `user_id, company_id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `user_id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `access_level` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.yearly_disclosure`

Other yearly disclosures required by MGT-7. Xlsx: "Other Yearly Disclosures".

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `financial_year` | text | NO |  |
| `disclosure_type` | text | NO |  |
| `details` | jsonb | yes |  |
| `key_date` | date | yes |  |
| `dividend_type_id` | bigint | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

## Schema `activity`


### `activity.activity_template`

Definition of a compliance activity (e.g. BOARD_MEETING). Versioned. Seeded with BOARD_MEETING v1.

Primary key: `id`  |  Unique: `code, version`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `code` | text | NO |  |
| `version` | integer | NO |  |
| `name` | text | NO |  |
| `obligation_ref` | text | yes |  |
| `description` | text | yes |  |
| `input_schema` | jsonb | yes |  |
| `status` | text | NO |  |
| `effective_from` | date | yes |  |
| `reviewed_by` | bigint | yes |  |
| `reviewed_on` | date | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `activity.entity_field_registry`

Registry of all core table columns. Populated from information_schema. Steps may only bind to registered fields.

Primary key: `id`  |  Unique: `table_name, column_name`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `table_name` | text | NO |  |
| `column_name` | text | NO |  |
| `description` | text | yes |  |
| `is_calculated` | boolean | NO | True for generated columns and view-derived values. step_data_binding rejects write on these. |

### `activity.step_data_binding`

Declares which core fields a step reads or writes. write on is_calculated=true is rejected by trigger.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `step_id` | bigint | NO |  |
| `field_id` | bigint | NO |  |
| `mode` | text | NO |  |
| `alias` | text | yes |  |
| `row_filter` | jsonb | yes |  |
| `note` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `activity.step_dependency`

DAG edges for step ordering. Same-template and no-cycle enforced by trigger.

Primary key: `step_id, depends_on_step_id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `step_id` | bigint | NO |  |
| `depends_on_step_id` | bigint | NO |  |

### `activity.step_evidence_requirement`

Documents required by a step.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `step_id` | bigint | NO |  |
| `document_type_id` | bigint | NO |  |
| `is_mandatory` | boolean | NO |  |
| `condition_note` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `activity.step_template`

Steps within an activity template. Each step has a type, deadline config and bindings.

Primary key: `id`  |  Unique: `template_id, step_key`; `template_id, seq`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `template_id` | bigint | NO |  |
| `step_key` | text | NO |  |
| `seq` | integer | NO |  |
| `title` | text | NO |  |
| `step_type` | text | NO |  |
| `instructions` | text | yes |  |
| `responsible_role` | text | yes |  |
| `is_mandatory` | boolean | NO |  |
| `deadline_anchor` | text | yes |  |
| `deadline_offset_days` | integer | yes |  |
| `deadline_direction` | text | yes |  |
| `ai_assisted` | boolean | NO |  |
| `requires_confirmation` | boolean | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

## Schema `ops`


### `ops.activity_instance`

One row per triggered compliance activity for a company.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `template_id` | bigint | NO |  |
| `params` | jsonb | yes |  |
| `created_by` | bigint | NO |  |
| `status` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `ops.confirmation`

Confirmation gate — no outbound communication happens without a named person confirming. Phase 1: table only.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `subject_type` | text | NO |  |
| `subject_id` | bigint | NO |  |
| `requested_by` | bigint | NO |  |
| `confirmed_by` | bigint | yes |  |
| `confirmed_at` | timestamp with time zone | yes |  |
| `status` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `ops.task_instance`

One task per step per activity instance.

Primary key: `id`  |  Unique: `instance_id, step_id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `instance_id` | bigint | NO |  |
| `step_id` | bigint | NO |  |
| `status` | text | NO |  |
| `due_date` | date | yes |  |
| `completed_by` | bigint | yes |  |
| `completed_at` | timestamp with time zone | yes |  |
| `notes` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `ops.task_record_link`

Records which specific core rows each task involved.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `task_instance_id` | bigint | NO |  |
| `entity_type` | text | NO |  |
| `entity_id` | bigint | NO |  |
| `mode` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |


## Board Meeting drafting (migrations 016-018)

Tables, columns and the view added for the Activities Dashboard's drafting features. `model_resolution`, `doc_template` and `doc_settings` are firm-wide (no company_id, no row-level security; the API lets staff read and administrators change them); the other three are company tables with the standard row-level-security policy. All six block DELETE / TRUNCATE and write every insert and update to `audit.log`.

### `core.model_resolution`

Firm-wide library of model resolutions (Resolution Master): the 98 docket items, the firm's built-ins, items added or imported by staff, and circular resolutions synced from clients.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `title` | text | NO |  |
| `category` | text | NO |  |
| `kind` | text | NO | Resolution (carries RESOLVED THAT text), Noting (preamble only) or Special. |
| `notice_preamble` | text | yes | Text placed in the Notes to Agenda (notice) before the resolution. |
| `minutes_preamble` | text | yes | Text recorded in the Minutes before the resolution. |
| `body` | text | yes | The resolution itself (RESOLVED THAT ...). |
| `resolution_tables` | jsonb | NO | Tables that belong to the resolution, as a JSON array of table HTML (kept in the original format). |
| `source` | text | NO | docket (resolutions-master.js), builtin (app.js), firm (added by staff), import (read from a document), circular (synced from a circular resolution). |
| `is_builtin` | boolean | NO |  |
| `copied_from_id` | bigint | yes | Editing a built-in saves an editable copy that points back to it. FK -> `core.model_resolution` |
| `circular_resolution_id` | bigint | yes | FK -> `core.circular_resolution` |
| `title_key` | text | yes | Normalised title (lower case, punctuation removed): the duplicate check on import. |
| `search` | tsvector | yes | Full-text search vector (title weighted highest). |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.doc_template`

Firm Word templates uploaded to replace the built-in default for a document kind (board or committee). The active one is used on the next Generate.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `doc_kind` | text | NO |  |
| `applies_to` | text | NO |  |
| `version` | integer | NO |  |
| `is_active` | boolean | NO |  |
| `filename` | text | NO |  |
| `storage_path` | text | NO | Path under STORAGE_DIR/_firm/templates (see D-D4). |
| `sha256` | text | NO |  |
| `note` | text | yes |  |
| `uploaded_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.doc_settings`

Firm-wide typography of generated documents and overrides of the standard wording (keys as DEFAULT_WORDING in the client app).

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `singleton` | boolean | NO |  |
| `font` | text | NO |  |
| `font_size` | numeric | NO |  |
| `line_spacing` | numeric | NO |  |
| `margin_mm` | numeric | NO |  |
| `signing_place` | text | NO |  |
| `wording` | jsonb | NO | Only the clauses that differ from the built-in wording, e.g. {"minutes.voteOfThanks": "..."}. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.company_letterhead`

A client's letterhead: header / footer images, or a Word file whose header and footer are copied (D-D7). Applied to the Notice, Agenda and Attendance Sheet only.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `header_document_id` | bigint | yes | FK -> `core.document` |
| `footer_document_id` | bigint | yes | FK -> `core.document` |
| `docx_document_id` | bigint | yes | FK -> `core.document` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.company_venue`

Meeting venues used before for a client (the venue picker). The registered office is offered separately.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `venue` | text | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.meeting_document`

Every version of every document drafted for a meeting (one row per version, D-D5): the stored file, status (maker-checker) and the physical copy.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `meeting_id` | bigint | NO | FK -> `core.meeting` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `doc_kind` | text | NO |  |
| `directorship_id` | bigint | yes | The director / member a shorter-notice consent (or a per-member acknowledgement) is for. FK -> `core.directorship` |
| `agenda_item_id` | bigint | yes | The resolution a Certified True Copy certifies (one CTC per resolution). FK -> `core.meeting_agenda_item` |
| `version` | integer | NO |  |
| `origin` | text | NO | generated (from the meeting), uploaded (edited in Word and uploaded back), template (made from a sample with Use as template). |
| `document_id` | bigint | NO | FK -> `core.document` |
| `status` | text | NO | Draft -> Under review (sent to a checker) -> Approved -> Signed; a returned document goes back to Draft. |
| `physical_copy_held` | boolean | NO |  |
| `physical_location` | text | yes |  |
| `template_id` | bigint | yes | FK -> `core.doc_template` |
| `review_findings` | jsonb | yes | The last Document Reviewer findings for this version. |
| `review_note` | text | yes |  |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.notice_dispatch` (migration 019)

Proof of dispatch of a meeting notice (SS-1 1.3): one row per recipient per send, with the Notice & Agenda version and the forms attached.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `meeting_id` | bigint | NO | FK -> `core.meeting` |
| `meeting_document_id` | bigint | NO | The Notice & Agenda version that was sent (it must have been Approved or Signed). FK -> `core.meeting_document` |
| `batch` | text | NO | All rows of one send share a batch id. |
| `directorship_id` | bigint | yes | The director / member, when the recipient is one (their own shorter-notice consent is attached). FK -> `core.directorship` |
| `recipient_name` | text | NO |  |
| `recipient_email` | text | yes |  |
| `recipient_role` | text | yes |  |
| `status` | text | NO | sent; no_email (no address on record, nothing sent); failed (the mail server refused or was unreachable). |
| `attachments` | jsonb | NO | What was attached: [{"doc_kind", "version", "format", "filename"}]. |
| `sandbox` | boolean | NO | True when the message went to the local test mail server only (test mode). |
| `sent_by` | bigint | NO | FK -> `core.app_user` |
| `sent_at` | timestamp with time zone | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.ipo_engagement` (migration 023)

One IPO due diligence engagement of a company: the firm collects documents for five PCS certificates.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `reference` | text | NO | IPO-YYYY-NNN, numbered per company and year in which it was recorded. |
| `status` | text | NO |  |
| `requested_on` | date | yes | Date the requisition list was issued to the company; ageing is counted from it. |
| `target_date` | date | yes | Target date for filing the DRHP. |
| `merchant_banker` | text | yes | Book running lead manager (BRLM). |
| `contact_name` | text | yes |  |
| `contact_email` | text | yes |  |
| `notes` | text | yes |  |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.ipo_requirement` (migration 023)

A document or information asked of the company for one of the PCS certificates: what was asked, when, and whether it has come in.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `engagement_id` | bigint | NO | FK -> `core.ipo_engagement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `certificate` | text | NO | A Articles of Association, B Companies Act compliance, C Corporate governance, D ESOP, E Share capital build-up. |
| `item_no` | integer | NO | Number within the certificate. Not reused when an item is removed, so a number already sent to the client keeps its meaning. |
| `description` | text | NO |  |
| `status` | text | NO |  |
| `date_received` | date | yes |  |
| `requested_on` | date | yes | When this item was asked for (again); blank: the date of the engagement. |
| `first_requested_on` | date | yes | When it was first asked for, once it has been asked for again. |
| `remarks` | text | yes |  |
| `is_flagged` | boolean | NO | Marked for follow-up: listed first. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.ipo_requirement_document` (migration 023)

A stored file received in answer to a requisition item. Several files can answer one item, and one file several items.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `requirement_id` | bigint | NO | FK -> `core.ipo_requirement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `document_id` | bigint | NO | FK -> `core.document` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.ipo_capital` (migration 024)

What the firm has decided about an engagement's share capital history: who the promoters are, how names are printed, and allottees the workbook does not list.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `engagement_id` | bigint | NO | FK -> `core.ipo_engagement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `holders` | jsonb | NO | By simplified name: {"role": "promoter" \| "promoter_group" \| "selling" \| "other", "print_as": "..."}. |
| `allottees` | jsonb | NO | By event (class, date, kind, nature): the list of {"name", "shares"} typed in where the workbook has only a sentence. |
| `pre_offer_shares` | bigint | yes | Shares before the Offer, fully diluted; blank: worked out from the workbooks as equity plus preference. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.ipo_capital_file` (migration 024)

A file of the share capital certificate: a share history workbook, the promoter-group matrix, the firm's certificate, or a certificate filled from them.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `engagement_id` | bigint | NO | FK -> `core.ipo_engagement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `kind` | text | NO |  |
| `document_id` | bigint | NO | FK -> `core.document` |
| `filename` | text | NO |  |
| `content` | jsonb | NO | What was read from it (entries of a workbook, names in a matrix), or for a filled certificate what was put where. |
| `in_use` | boolean | NO | False once a newer file has replaced it or it was set aside; it is kept and can be used again. |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.private_placement` (migration 020)

One private placement of securities (Companies Act 2013, Sec 42): the terms, valuation, capital position, bank account and the date of each statutory event. Its checklist is the linked ops.activity_instance.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `reference` | text | NO | PP-YYYY-NNN, numbered per company and year of the start date. |
| `activity_instance_id` | bigint | NO | The running checklist (template PRIVATE_PLACEMENT). FK -> `ops.activity_instance` |
| `status` | text | NO |  |
| `start_date` | date | NO |  |
| `due_date` | date | yes |  |
| `security_type` | text | NO |  |
| `identified_persons` | integer | yes | Number of persons identified, until the allottees are listed (the list then counts). |
| `number_of_securities` | bigint | yes |  |
| `face_value` | numeric(18,4) | yes |  |
| `premium` | numeric(18,4) | yes |  |
| `issue_price` | numeric(18,4) | yes |  |
| `total_amount` | numeric(20,2) | yes |  |
| `consideration_type` | text | NO |  |
| `consideration_details` | text | yes |  |
| `offer_validity_days` | integer | NO |  |
| `offer_serial_no` | text | yes |  |
| `application_no` | text | yes |  |
| `security_terms` | text | yes |  |
| `authorised_equity_shares` | bigint | yes |  |
| `authorised_equity_value` | numeric(18,4) | yes | Nominal value per share, rupees. The *_value columns of the capital position are all per share. |
| `authorised_preference_shares` | bigint | yes |  |
| `authorised_preference_value` | numeric(18,4) | yes |  |
| `existing_equity_shares` | bigint | yes |  |
| `existing_equity_value` | numeric(18,4) | yes |  |
| `existing_preference_shares` | bigint | yes |  |
| `existing_preference_value` | numeric(18,4) | yes |  |
| `securities_premium_before` | numeric(20,2) | yes |  |
| `securities_premium_after` | numeric(20,2) | yes |  |
| `bank_account_no` | text | yes |  |
| `bank_name` | text | yes |  |
| `bank_branch` | text | yes |  |
| `bank_ifsc` | text | yes |  |
| `bank_micr` | text | yes |  |
| `bank_swift` | text | yes |  |
| `valuer_name` | text | yes |  |
| `valuer_ibbi_no` | text | yes |  |
| `valuer_member_body` | text | yes |  |
| `valuer_membership_no` | text | yes |  |
| `valuer_pan` | text | yes |  |
| `valuer_email` | text | yes |  |
| `valuer_mobile` | text | yes |  |
| `valuer_udin` | text | yes |  |
| `valuer_udin_issued_on` | date | yes |  |
| `valuation_method` | text | yes |  |
| `valuation_report_date` | date | yes |  |
| `valuation_relevant_date` | date | yes | The relevant date of the valuation, compared with the start date (90 days). |
| `value_per_security` | numeric(18,4) | yes |  |
| `officer_name` | text | yes |  |
| `officer_designation` | text | yes |  |
| `officer_address` | text | yes |  |
| `officer_phone` | text | yes |  |
| `officer_email` | text | yes |  |
| `board_meeting_id` | bigint | yes | FK -> `core.meeting` |
| `general_meeting_id` | bigint | yes | FK -> `core.meeting` |
| `allotment_meeting_id` | bigint | yes | FK -> `core.meeting` |
| `board_meeting_date` | date | yes | Actual date of the Board Meeting approving the offer; when blank, the date of the linked meeting is used once it is held. |
| `special_resolution_date` | date | yes | Actual date of the special resolution (EGM); when blank, the date of the linked meeting is used once it is held. |
| `mgt14_filed_date` | date | yes |  |
| `offer_letter_date` | date | yes |  |
| `money_received_date` | date | yes |  |
| `allotment_date` | date | yes | Actual date of allotment; when blank, the date of the linked meeting is used once it is held. |
| `pas3_filed_date` | date | yes |  |
| `certificates_issued_date` | date | yes |  |
| `fcgpr_filed_date` | date | yes |  |
| `notes` | text | yes |  |
| `disclosures` | jsonb | yes | (021) Answers to the statements made in the offer documents, by key: {"standard": true} or {"text": "..."}. |
| `disclosures_confirmed_by` | bigint | yes | (021) Who last answered them. FK -> `core.app_user` |
| `disclosures_confirmed_at` | timestamp with time zone | yes | (021) |
| `official_request` | jsonb | yes | (022) The last request to post the allotment: share class chosen, fingerprint, confirmation, and the note when it was returned. |
| `official_by` | bigint | yes | (022) Who confirmed the posting to the official records. FK -> `core.app_user` |
| `official_at` | timestamp with time zone | yes | (022) When it was posted. From then on a trigger locks the terms and the allottees. |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.placement_allottee` (migration 020)

Persons identified for a private placement. PROPOSED allottees only: separate from core.shareholder and core.allotment, which hold the official records.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `placement_id` | bigint | NO | FK -> `core.private_placement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `name` | text | NO |  |
| `folio_no` | text | yes | Folio number, or DP ID and client ID. |
| `father_or_spouse_name` | text | yes |  |
| `occupation` | text | yes |  |
| `nationality` | text | yes |  |
| `pan` | text | yes | PAN; passport or CIN / registration number for persons without one. |
| `address` | text | yes |  |
| `phone` | text | yes |  |
| `email` | text | yes |  |
| `category` | text | yes |  |
| `is_existing_member` | boolean | NO |  |
| `is_non_resident` | boolean | NO | A non-resident allottee brings in Form FC-GPR. |
| `is_excluded_from_limit` | boolean | NO | Qualified institutional buyer or employee stock option: not counted in the 200-person limit. |
| `number_of_securities` | bigint | yes |  |
| `amount_payable` | numeric(20,2) | yes | Blank: number of securities x issue price. |
| `amount_received` | numeric(20,2) | yes |  |
| `received_on` | date | yes |  |
| `distinctive_from` | bigint | yes |  |
| `distinctive_to` | bigint | yes |  |
| `allotment_id` | bigint | yes | (022) The official allotment made from this row. Unique. FK -> `core.allotment` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.placement_required_document` (migration 020)

Register of the documents a private placement needs (the firm's "Documents Required" sheet): who prepares, who executes, and where each one stands.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `placement_id` | bigint | NO | FK -> `core.private_placement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `sr_no` | integer | NO |  |
| `description` | text | NO |  |
| `prepared_by` | text | yes |  |
| `executed_by` | text | yes |  |
| `status` | text | NO |  |
| `document_id` | bigint | yes | The stored file, once there is one. FK -> `core.document` |
| `remarks` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.placement_document` (migration 020)

Every version of every document drafted for a private placement (one row per version), as core.meeting_document is for meetings.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `placement_id` | bigint | NO | FK -> `core.private_placement` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `doc_kind` | text | NO |  |
| `allottee_id` | bigint | yes | The allottee an individual offer letter or covering letter is addressed to. FK -> `core.placement_allottee` |
| `version` | integer | NO |  |
| `origin` | text | NO |  |
| `document_id` | bigint | NO | FK -> `core.document` |
| `status` | text | NO | Draft -> Under review -> Approved -> Signed; a returned document goes back to Draft. |
| `review_note` | text | yes |  |
| `source_hash` | text | yes | (021) Fingerprint of the wording and details a generated version was made from. |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

Migration 020 also adds `ops.task_instance.assigned_to` (FK -> `core.app_user`): the person responsible for one step.

### `core.v_meeting_deadlines` (view)

Notice, draft-minutes, signing and next-meeting due dates for every live meeting (client rule bmDates). security_invoker: scoped by row-level security.

| Column | Type |
|---|---|
| `meeting_id` | bigint |
| `company_id` | bigint |
| `company_name` | text |
| `meeting_number` | text |
| `meeting_date` | date |
| `notice_date` | date |
| `status` | text |
| `meeting_type_code` | text |
| `committee_id` | bigint |
| `committee_name` | text |
| `shorter_notice` | boolean |
| `notice_due` | date |
| `draft_minutes_due` | date |
| `signing_due` | date |
| `next_meeting_due` | date |
| `next_meeting_statutory_limit` | date |
| `draft_circulated_on` | date |
| `signing_date` | date |

## Schema `exchange`

BSE / NSE data collection (migration 015). Company-scoped tables carry `company_id` and the same row-level-security policy as `core`; `listed_company` and `document_extraction` are public data. Deletes and truncates are blocked on every table; `company_listing` and `event` are also recorded in `audit.log`.


### `exchange.collection_run`

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `listing_id` | bigint | NO |  |
| `source_id` | text | NO |  |
| `started_at` | timestamp with time zone | NO |  |
| `status` | text | NO |  |
| `record_count` | integer | NO |  |
| `error` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |

### `exchange.company_listing`

A client company's listing on BSE or NSE; the collection pipeline runs per listing.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `exchange` | text | NO |  |
| `identifier` | text | NO |  |
| `symbol` | text | NO |  |
| `name` | text | yes |  |
| `segment` | text | yes |  |
| `tracked_from` | date | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `exchange.document_extraction`

Primary key: `id`  |  Unique: `source_id, document_url, prompt_fingerprint`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `source_id` | text | NO |  |
| `document_url` | text | NO |  |
| `prompt_fingerprint` | text | NO |  |
| `status` | text | NO |  |
| `extracted_metadata` | jsonb | NO |  |
| `extracted_at` | timestamp with time zone | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |

### `exchange.event`

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `listing_id` | bigint | NO |  |
| `exchange` | text | NO |  |
| `event_type` | text | NO |  |
| `event_at` | timestamp with time zone | NO |  |
| `source_filing_id` | bigint | yes |  |
| `event_metadata` | jsonb | yes |  |
| `origin` | text | NO |  |
| `created_by` | bigint | yes |  |
| `note` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `exchange.filing`

A filing published by BSE/NSE for a client company (public data, collected daily).

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `listing_id` | bigint | NO |  |
| `exchange` | text | NO |  |
| `filing_type` | text | NO |  |
| `disseminated_at` | timestamp with time zone | NO |  |
| `submitted_at` | timestamp with time zone | yes |  |
| `headline` | text | yes |  |
| `document_url` | text | yes |  |
| `file_metadata` | jsonb | yes |  |
| `raw_payload` | jsonb | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |

### `exchange.listed_company`

The exchanges' own lists of listed companies (public data, refreshed daily).

Primary key: `id`  |  Unique: `exchange, identifier`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `exchange` | text | NO |  |
| `identifier` | text | NO |  |
| `isin` | text | NO |  |
| `symbol` | text | NO |  |
| `name` | text | NO |  |
| `segment` | text | yes |  |
| `is_active` | boolean | NO |  |
| `refreshed_at` | timestamp with time zone | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |

### `exchange.obligation`

Primary key: `id`  |  Unique: `event_id, obligation_type`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `event_id` | bigint | NO |  |
| `obligation_type` | text | NO |  |
| `regulation_id` | text | NO |  |
| `due_at` | timestamp with time zone | NO |  |
| `status` | text | NO |  |
| `evidence_filing_ids` | ARRAY | NO |  |
| `checked_at` | timestamp with time zone | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `exchange.refresh_job`

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | yes |  |
| `requested_by` | bigint | yes |  |
| `requested_at` | timestamp with time zone | NO |  |
| `status` | text | NO |  |
| `started_at` | timestamp with time zone | yes |  |
| `finished_at` | timestamp with time zone | yes |  |
| `progress` | jsonb | NO |  |
| `error` | text | yes |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |

### `exchange.source_cursor`

Primary key: `id`  |  Unique: `listing_id, source_id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `listing_id` | bigint | NO |  |
| `source_id` | text | NO |  |
| `cursor_at` | timestamp with time zone | NO |  |
| `next_attempt_at` | timestamp with time zone | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |

### `exchange.time_event_generation`

Primary key: `id`  |  Unique: `listing_id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO |  |
| `listing_id` | bigint | NO |  |
| `last_generated_at` | timestamp with time zone | NO |  |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |


## Schema `audit`


### `audit.log`

Immutable change log. Every INSERT/UPDATE on business tables is recorded here via trigger.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `table_schema` | text | NO |  |
| `table_name` | text | NO |  |
| `record_id` | bigint | yes |  |
| `operation` | text | NO |  |
| `actor` | bigint | NO | References core.app_user.id — not a FK to allow cross-schema flexibility. |
| `old_row` | jsonb | yes |  |
| `new_row` | jsonb | yes |  |
| `changed_at` | timestamp with time zone | NO |  |

### `core.fla_return` (migration 025)

RBI annual return on Foreign Liabilities and Assets (FLA): one per company and year, due by 15 July.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `company_id` | bigint | NO | FK -> `core.company` |
| `year_end` | integer | NO | Year of the 31 March the return is for: 2026 means April 2025 to March 2026. |
| `status` | text | NO | Draft, Ready or Filed. Only a draft can be changed. |
| `is_provisional` | boolean | NO | Prepared from unaudited figures. |
| `filed_on` | date | yes | Set only while Filed. |
| `particulars` | jsonb | NO | Section 1, by field name (`app/fla/form.py`). |
| `figures` | jsonb | NO | Amounts entered in Sections 2 to 4, by "item.column", as text. |
| `notes` | text | yes | Internal; not part of the return. |
| `carried_from_id` | bigint | yes | FK -> `core.fla_return` |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.fla_party` (migration 025)

A foreign investor (Section 3) or an overseas company (Section 4) in an FLA return, each with its own amounts. Below 10% it is a country, not a person.

Primary key: `id`

| Column | Type | Null? | Notes |
|---|---|---|---|
| `id` | bigint | NO |  |
| `return_id` | bigint | NO | FK -> `core.fla_return` |
| `company_id` | bigint | NO | FK -> `core.company` |
| `kind` | text | NO | `fdi_10` / `fdi_lt10` invested in the company, 10% or more / less; `odi_10` / `odi_lt10` the company invested in it. |
| `name` | text | yes | Name or country is required. |
| `country` | text | yes |  |
| `pct_prev` | numeric | yes | Holding % at the previous 31 March. |
| `pct_cur` | numeric | yes | Holding % at the 31 March of the return. |
| `figures` | jsonb | NO | Its amounts, by "item.column", as text; the currency of an overseas company's accounts. |
| `created_at` | timestamp with time zone | NO |  |
| `updated_at` | timestamp with time zone | NO |  |
| `is_archived` | boolean | NO |  |
| `archived_at` | timestamp with time zone | yes |  |
| `archived_by` | bigint | yes |  |

### `core.fla_import` (migration 026)

A file that figures of an FLA return were read from. Written only by the import in the FLA return.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | bigint | NO | PK |
| `return_id` | bigint | NO | FK -> `core.fla_return` |
| `company_id` | bigint | NO | FK -> `core.company`; row-level security |
| `party_id` | bigint | yes | FK -> `core.fla_party`; the overseas company, only for `overseas` |
| `kind` | text | NO | `financials`, `overseas` or `fla_file` |
| `document_id` | bigint | NO | FK -> `core.document` (type `FLA_SOURCE`) |
| `filename` | text | NO | |
| `picks` | jsonb | NO | lines chosen for each item (sheet, wording) and the unit of each sheet; used for the company's next file |
| `applied` | jsonb | NO | what was put in the return: `{cell: {value, from}}`; `p<id>:<cell>` for an investor or overseas company |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at`, `updated_at`, `is_archived`, `archived_at`, `archived_by` | | | as in the other tables |

### `core.fla_return`: added by migration 027

| Column | Type | Null | Notes |
|---|---|---|---|
| `letters` | jsonb | NO | details for the FLAIR letters that are not in Section 1: address, office, name, designation, pan, signer, signer_designation, date, changes |

`status` may also be `Not due`: the client has confirmed by e-mail that nothing is outstanding.

### `core.fla_paper` (migration 027)

Kept with an FLA return: RBI's acknowledgement, or a client's e-mail confirming that no return is due.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | bigint | NO | PK |
| `return_id` | bigint | NO | FK -> `core.fla_return` |
| `company_id` | bigint | NO | FK -> `core.company`; row-level security |
| `kind` | text | NO | `acknowledgement` (one live per return) or `nil_email` |
| `document_id` | bigint | yes | FK -> `core.document` (type `FLA_ACK`); required for an acknowledgement |
| `filename` | text | yes | |
| `year_end` | integer | yes | year named in the acknowledgement |
| `dated` | date | yes | printing date of the acknowledgement, or date of the e-mail |
| `subject`, `body` | text | yes | the e-mail; `body` and `dated` required for one |
| `created_by` | bigint | yes | FK -> `core.app_user` |
| `created_at`, `updated_at`, `is_archived`, `archived_at`, `archived_by` | | | as in the other tables |

### `core.record_update` (migrations 028, 029)

A change to the company's records proposed by an activity: asked for by one person and confirmed by another, or by an administrator alone, then written. A posted row cannot be changed.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | bigint | NO | PK |
| `company_id` | bigint | NO | FK -> `core.company`; row-level security |
| `source_type`, `source_id` | text, bigint | NO | the activity: `meeting` `ipo` or `fla` (`placement` is allowed but keeps its own posting) |
| `agenda_item_id` | bigint | yes | FK -> `core.meeting_agenda_item` |
| `kind` | text | NO | what changes; the list is in `app/updates/kinds.py` |
| `content` | jsonb | NO | what was entered |
| `status` | text | NO | `draft`, `asked`, `posted`, `set_aside` (nothing to record) |
| `basis` | jsonb | yes | the meeting date and agenda text when it was asked for |
| `fingerprint` | text | yes | of exactly what was asked for |
| `result` | jsonb | yes | `{changes: [{label, before, after}], records: [{table, id, done}]}` |
| `review_note` | text | yes | the note when it was returned |
| `confirmation_id` | bigint | yes | FK -> `ops.confirmation` |
| `created_by`, `asked_by`, `returned_by`, `posted_by` | bigint | yes | FK -> `core.app_user`; `posted_by` may equal `asked_by` only when `confirmed_alone` |
| `confirmed_alone` | boolean | NO | an administrator confirmed their own request (migration 029) |
| `posted_at` | timestamptz | yes | |
| `created_at`, `updated_at`, `is_archived`, `archived_at`, `archived_by` | | | as in the other tables |
