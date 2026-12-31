/* =====================================================================
   BMP & Co. LLP — RBI FLA Return Dashboard
   kb.js — embedded knowledge base sourced from the official RBI documents:
     • FAQ 1 — General Instructions and Definitions
     • FAQ 2 — FLAIR Online Web-Based Reporting System
     • User Manual — Filling Online FLA Form
   All text is paraphrased/quoted from those documents so the preparer
   never has to open a PDF. Nothing here calls the network.

   Each entry: { title, what, instruction, faq, example, mistakes }
   Keyed by:  s1 field id · s2 row id · "<blockId>:<rowId>" (s3/s4) ·
              "topic:<name>" for general concepts.
   ===================================================================== */
window.FLA_KB = {

  /* ---------------- General topics ---------------- */
  "topic:eligibility": {
    title: "Who must file the FLA return",
    what: "The annual FLA return must be filed by every India-resident company, LLP, or 'Other' entity (SEBI-registered AIFs, partnership firms, PPPs) that has received inward FDI and/or made overseas investment (ODI) in any previous year including the current year — i.e. that holds foreign assets or liabilities on its balance sheet.",
    instruction: "It must be filed by 15 July each year, and every year thereafter for as long as any FDI or ODI remains outstanding — even if no fresh investment happened in the latest year.",
    faq: "FAQ 1 · Q12, Q15. If the entity has no outstanding inward or outward FDI as on end-March of the reporting year, it need not file (Q13). Shares issued to non-residents on a non-repatriable basis are not foreign investment, so such companies need not file (Q19).",
    mistakes: "Skipping a year because there was no new investment — the return is still due while any FDI/ODI is outstanding."
  },
  "topic:duedate": {
    title: "Due date & unaudited accounts",
    what: "The FLA return is due by 15 July for the previous accounting year (April–March).",
    instruction: "If audited accounts are not ready by the due date, file with provisional/unaudited figures by 15 July. Once audited numbers are available, seek RBI approval to revise and re-submit through FLAIR.",
    faq: "FAQ 1 · Q1, Q2. Non-filing by the due date is a FEMA violation and penalty clauses may be invoked.",
    mistakes: "Waiting for the audit and missing 15 July — file provisionally instead and revise later."
  },
  "topic:referenceperiod": {
    title: "Reference period is always end-March",
    what: "Figures are reported for two reference points: end-March of the previous financial year and end-March of the latest financial year.",
    instruction: "Even if the company's account-closing date is not 31 March, information must still be reported for previous-March and latest-March on the company's internal-assessment basis — never for the company's own closing date.",
    faq: "FAQ 1 · Q3; FAQ 2 · Q26.",
    mistakes: "Reporting figures as at the company's own (non-March) closing date."
  },
  "topic:inrlakh": {
    title: "Amounts are in INR lakh",
    what: "Sections 2, 3 and 4 capital/P&L/sales figures are entered in INR lakh, not rupees.",
    instruction: "To report ₹1,50,000 you enter 1.5 — not 150000. (1 lakh = ₹1,00,000.) This dashboard converts financial-statement figures to lakh automatically during import; verify the detected scale.",
    faq: "FAQ 2 · Q40.",
    mistakes: "Entering full rupee amounts, overstating every figure 100,000×."
  },
  "topic:networth": {
    title: "Net worth (how it is computed)",
    what: "Net worth = Total Equity & Participating Preference share capital + Reserves & Surplus (net of accumulated losses).",
    instruction: "In the FLA form this is auto-calculated at item 4.3 of Section 2 — companies need not compute it separately.",
    faq: "FAQ 1 · Q25.",
    mistakes: "Manually entering a net-worth figure that conflicts with 1.1 + 4.1."
  },
  "topic:ofbv": {
    title: "OFBV — valuing non-resident equity (unlisted companies)",
    what: "For unlisted companies, non-resident equity is valued using the Own Funds at Book Value (OFBV) method.",
    instruction: "Market value of non-resident equity = Net worth of the company × % of non-resident equity holding, for each reference year. For a listed company, use the closing share price as on end-March instead. In the portal this is auto-calculated at item 1.1 of Section 3.",
    faq: "FAQ 1 · Q28, Q29. For ODI (Section 4), item 1.1 = (3.3 ÷ 3.2) × (3.5 × 3.6) ÷ 1,00,000 — FAQ 2 · Q62.",
    example: "Net worth ₹1,61,885.67 lakh × 100% non-resident holding = ₹1,61,885.67 lakh reported at 1.1."
  },
  "topic:othercapital": {
    title: "'Other Capital' component of direct investment",
    what: "Other capital is the debt component between a direct investor and the reporting company (everything except equity and participating preference shares): trade credit, loans, debentures, non-participating preference shares, other receivables/payables, share application money.",
    instruction: "Reported at nominal value. In Section 3, non-resident direct investors holding ≥10% → 1.b FDI item 2.1/2.2; those holding <10% and indirect related parties (fellow enterprise, ultimate parent) → 2.b DI item 2.1/2.2.",
    faq: "FAQ 1 · Q10, Q30, Q32; FAQ 2 · Q48, Q49, Q50.",
    mistakes: "Reporting domestic liabilities/assets here — even foreign-currency domestic items must be excluded (FAQ 1 · Q33)."
  },
  "topic:flair": {
    title: "FLAIR portal — registration & the two letters",
    what: "FLAIR is RBI's online portal for filing the FLA return. A company first registers a Business user, then files the return. Registration needs two letters, each in a fixed format.",
    instruction: "Login e-mail: the FLAIR password and the OTP (sent EVERY time the company logs in) go to the registered e-mail ID — provide it accordingly. Authority Letter: on the company letter-head, in the prescribed format, signed by the appropriate authority; upload the scan copy (PDF/JPG). Verification Letter: a simple typed letter WITHOUT any signature, saved as PDF (do NOT scan); it carries only the name & designation of the signatory who authorised the user in the authority letter — not the signature.",
    faq: "RBI FLAIR user-registration form notes; FLA User Manual.",
    mistakes: "Scanning the verification letter (it must be a typed PDF, not a scan); using an e-mail that won't receive the login password/OTP."
  },
  "topic:ifsca": {
    title: "IFSCA-regulated entities do NOT file with RBI",
    what: "Entities regulated by the International Financial Services Centres Authority (IFSCA) — e.g. units in GIFT City IFSC — are not required to submit the FLA return to RBI.",
    instruction: "Such entities follow IFSCA's separate reporting instructions instead of filing on FLAIR.",
    faq: "RBI FLA FAQ (2024 update)."
  },
  "topic:indas": {
    title: "Ind-AS / accounting-standard changes",
    what: "When the accounting standard or policy changed between the two reporting years, the year-on-year movement can look distorted.",
    instruction: "Ignore changes that arise purely from a change in accounting standard/policy when RBI's variation report flags a large movement — report the figures as per the financial statements of each year.",
    faq: "RBI FLA FAQ (2024 update)."
  },
  "topic:disinvestment": {
    title: "Disinvestments during the year",
    what: "Any disinvestment made by the non-resident direct investor in the reporting company during the year (Section 3 item 3.0), or by the reporting company in its DIE abroad (Section 4 item 3.0).",
    faq: "FAQ 2 · Q47."
  },
  "topic:nonpartpref": {
    title: "Participating vs Non-participating preference shares",
    what: "Participating preference shares carry a right to surplus dividend (after equity) and/or surplus assets on winding up. Non-participating preference shares carry neither.",
    instruction: "Non-participating preference shares are treated as debt. They belong in paid-up capital item 1.2 (Section 2), and — if held by a non-resident direct investor who also holds equity — in 'other capital' 2.1 of Section 3.",
    faq: "FAQ 1 · Q24, Q10; FAQ 2 · Q48.",
    mistakes: "Lumping non-participating preference shares into equity (1.1)."
  },
  "topic:ccd": {
    title: "Convertible debentures / CCPS",
    what: "Compulsorily convertible debentures (CCDs) and compulsorily convertible preference shares are NOT included in paid-up capital (Section 2).",
    instruction: "If held by a non-resident who also holds equity, report in 'other capital' of 1.b FDI or 2.b DI (Section 3) by holding %. If the investor holds only the CCD/debenture (no equity), report under Portfolio Investment item 2.2 (Bonds) of Section 3, at nominal value.",
    faq: "FAQ 1 · Q26; FAQ 2 · Q49.",
    mistakes: "Adding CCDs to paid-up equity share capital."
  },
  "topic:relatedparty": {
    title: "Related vs unrelated foreign parties",
    what: "A related party is one that controls, jointly controls, or has significant influence over the reporting entity, or is key management personnel (or a parent's). Direct investors and DIEs are related parties.",
    instruction: "Investments with related foreign parties go in the FDI/DI/ODI blocks; outstanding balances with foreign UNrelated parties go in item 4 'Other Investment'.",
    faq: "FAQ 1 · Q31; FAQ 2 · Q54, Q66."
  },
  "topic:section3vs2": {
    title: "Section 3 must reconcile with Section 2",
    what: "The non-resident equity holding % is derived in Section 2 (item 2.3) and re-stated per investor in Section 3.",
    instruction: "The sum of non-resident equity & participating-preference holding % across 1.b FDI + 2.b DI + Portfolio (3) for the current year must equal Section 2 item 2.3 for the current year, or the portal raises a validation error.",
    faq: "FAQ 2 · Q51.",
    mistakes: "Investor percentages in Section 3 not summing to the Section 2 · 2.3 figure."
  },

  /* ---------------- Section 1 fields ---------------- */
  year: { title: "Year (latest FY)", what: "The latest financial year (April–March) for which the return is filed.", faq: "See topic: Reference period." },
  name: { title: "Name of the Indian Company", what: "Auto-filled in the portal from your registration details.", instruction: "If it changed during the year, you must deactivate the old FLAIR account and re-register with new details (FAQ 2 · Q24, Q32)." },
  pan: { title: "PAN of the entity", what: "The company's 10-character Permanent Account Number.", mistakes: "Entering a director's PAN instead of the company's." },
  cin: { title: "CIN", what: "21-character Corporate Identification Number (LLPIN/UIN for LLPs/others).", instruction: "If the CIN changed during the latest FY, re-registration on FLAIR is required (FAQ 2 · Q4, Q20)." },
  contact: { title: "Contact person", what: "An additional person RBI can contact if data inconsistencies are found in the filed return. May be the same as the authorized person.", faq: "FAQ 2 · Q25." },
  closing: { title: "Account closing date", what: "The company's balance-sheet closing date.", instruction: "If it differs from 31 March, figures are still reported for previous-March and latest-March on internal-assessment basis (FAQ 1 · Q3; FAQ 2 · Q26)." },
  nic: { title: "Nature of Business (NIC 2025)", what: "Industry code as per the National Industrial Classification (NIC) — 2025 (updated from NIC-2008; the FLA return now uses the NIC-2025 codes).", instruction: "If there are multiple activities during the year, report the code of the activity earning the majority of revenue (FAQ 2 · Q28). The full NIC-2025 code list is published by MoSPI (mospi.gov.in → NIC-2025). Look up your NIC-2008 code's 2025 equivalent — several codes were renumbered.", faq: "FAQ 2 · Q27, Q28." },
  listed: { title: "Whether listed", what: "Whether the company's shares are listed on a recognised stock exchange.", instruction: "Listed → non-resident equity valued at end-March closing share price. Unlisted → OFBV method (see topic: OFBV).", faq: "FAQ 1 · Q28, Q29.", mistakes: "Marking 'listed' when only debentures are listed." },
  identification: { title: "Identification in terms of inward FDI", what: "Classifies the reporting company by the size of a single foreign investor's holding.", instruction: "Associate of Foreign Entity → single foreign investor holds 10%–50%. Subsidiary of Foreign Entity → single foreign investor holds >50%. Only outward investment / no inward FDI → 'Others'. LLP → 'Limited Liability Partnership'.", faq: "FAQ 1 · Q11; FAQ 2 · Q30." },
  coType: { title: "Type of company", what: "Legal class of the entity (Public/Private/PSU/LLP/Others)." },
  techCollab: { title: "Foreign Technical Collaboration", what: "An agreement with a foreign entity for technology/know-how transfer, use of patent, brand name, etc.", instruction: "If such an agreement existed during the reporting period, select 'Yes'.", faq: "FAQ 2 · Q31." },
  anyBusiness: { title: "Any business activity during the year", what: "Whether the company had operating activity in the year.", instruction: "A dormant company with outstanding foreign investment must still file; select 'No' and activity blocks may remain nil." },

  /* ---------------- Section 2 rows ---------------- */
  "1.0": { title: "1.0 Total Paid-up Capital", what: "The company's total paid-up share capital.", calc: "1.0 = 1.1 + 1.2  (auto-calculated)", instruction: "You don't type this — it adds up on its own from 1.1 and 1.2.", faq: "FAQ 2 · Q35, Q36." },
  "1.1": { title: "1.1 Total Equity & Participating Preference Share Capital", what: "Ordinary/equity shares plus participating preference shares.", calc: "1.1 = 1.1(a) Ordinary/Equity + 1.1(b) Participating Preference  (auto-calculated)", instruction: "Do not include compulsorily convertible debentures (CCDs) here.", faq: "FAQ 2 · Q35." },
  "1.1a": { title: "1.1(a) Ordinary / Equity Share Capital", what: "Paid-up ORDINARY / equity share capital — the plain equity shares of the company (fully AND partly paid, at paid-up value).", instruction: "Take the paid-up equity from the share-capital note (issued, subscribed & paid-up equity shares). Include partly-paid shares at their paid-up amount. The number-of-shares column is the actual count of equity shares issued.", faq: "FAQ 2 · Q35.", mistakes: "Leaving out partly-paid equity; putting participating-preference / 'instruments entirely equity in nature' here instead of 1.1(b)." },
  "1.1b": { title: "1.1(b) Participating Preference Share Capital", what: "PARTICIPATING preference share capital — preference shares that share in surplus profit/assets, and 'instruments entirely equity in nature' (equity-classified CCPS). Counted as EQUITY for FLA (feeds Net Worth 4.3 and the 2.3 %).", instruction: "Take from the share-capital note. If preference shares are non-participating, they go in 1.2 instead. A compulsorily-convertible instrument the accounts classify as equity is reported here (firm judgment — RBI FAQ Q30 would otherwise treat pure CCPS like a CCD).", faq: "FAQ 1 · Q23, Q29.", mistakes: "Putting participating preference in 1.2 (non-participating) — that understates net worth." },
  "1.2": { title: "1.2 Non-Participating Preference Share", what: "Non-participating preference share capital — treated as debt but still part of total paid-up capital 1.0.", faq: "See topic: Participating vs Non-participating." },
  "2.1.1": { title: "2.1.1 Equity held by non-residents (items 1–12)", what: "The EQUITY share capital held by non-residents, split across the 12 investor types (1. Individuals, 2. Companies, 3. FIIs, 4. FVCIs, 5. Foreign Trusts, 6. Private Equity Funds, 7. Pension/Provident Funds, 8. Sovereign Wealth Funds, 9. Partnership/Proprietorship, 10. Financial Institutions, 11. NRIs/PIO, 12. Others).", calc: "2.1.1 = sum of the 12 investor-type equity holdings", instruction: "Enter each non-resident holder's equity against its type from the shareholding note / MGT-7. The types sum to 2.1.1.", faq: "FAQ 2 · Q37, Q49." },
  "2.1.2": { title: "2.1.2 Participating preference held by non-residents (items 1–12)", what: "The PARTICIPATING preference share capital held by non-residents, split across the same 12 investor types as 2.1.1.", calc: "2.1.2 = sum of the 12 investor-type participating-preference holdings", instruction: "Usually nil unless non-residents hold participating preference / equity-nature instruments. Enter per type from the shareholding note.", faq: "FAQ 2 · Q37." },
  "2.2": { title: "2.2 Non-Participating Preference (non-resident)", what: "Non-participating preference share capital held by non-residents. Like 1.2 it is treated as debt, so it is NOT part of the 2.3 non-resident equity %.", instruction: "Take the non-resident-held portion of non-participating preference capital from the shareholding note.", faq: "FAQ 2 · Q37." },
  "2.1": { title: "2.1 Non-resident Equity & Participating Preference capital", what: "The part of equity & participating preference capital held by non-residents.", calc: "2.1 = 2.1.1 (equity, sum of the 12 investor types) + 2.1.2 (participating preference, sum of the 12)", faq: "FAQ 2 · Q37." },
  "2.3": { title: "2.3 Non-Resident holding %", what: "What percentage of the company's equity is held by non-residents.", calc: "2.3 = 2.1 ÷ 1.1 × 100  (measured against 1.1 equity, NOT 1.0 — because non-participating preference in 1.2 is debt)", instruction: "This is auto-calculated. The percentages you enter for investors in Section 3 must add up to this figure.", faq: "FAQ 2 · Q37, Q38.", mistakes: "Expecting the % to be measured against total paid-up capital 1.0." },
  "3.1": { title: "3.1 Profit (+) / Loss (−) before tax", what: "The company's profit or loss BEFORE income tax, for the reporting year.", instruction: "Take ‘Profit/(loss) before tax’ from the Statement of Profit & Loss (a loss is entered as a negative). In an Ind-AS P&L it is often numbered (e.g. 'X. Profit/(loss) before tax').", faq: "FAQ 2 · Q40." },
  "3.2": { title: "3.2 Profit (+) / Loss (−) after tax", what: "The company's profit or loss AFTER income tax (profit for the year), for the reporting year.", instruction: "Take ‘Profit/(loss) for the year’ from the Statement of Profit & Loss (a loss is negative).", faq: "FAQ 2 · Q40." },
  "3.3": { title: "3.3 Dividend (Interim and Final)", what: "Dividend declared/paid during the year (interim + final). Nil for most companies.", instruction: "Take total equity dividend from the P&L / notes / statement of changes in equity. Leave 0 if none was declared.", faq: "FAQ 2 · Q40." },
  "3.4": { title: "3.4 Tax on Dividend (if any)", what: "Dividend distribution tax on the above dividend. Nil since FY 2020-21 (DDT was abolished).", instruction: "0 for years from FY 2020-21 onward.", faq: "FAQ 2 · Q40." },
  "3.5": { title: "3.5 Retained Profit", what: "Profit kept in the business after tax and dividends.", calc: "3.5 = 3.2 Profit after tax − 3.3 Dividend − 3.4 Tax on Dividend  (auto-calculated)" },
  "4.2": { title: "4.2 Of which, Profit (+)/Loss (−) account balance", what: "The part of Reserves & Surplus (4.1) that is the accumulated Profit & Loss balance. For the FLA the firm reports it as the year's RETAINED profit.", calc: "4.2 = 3.2 Profit after tax − 3.3 Dividend − 3.4 Tax on Dividend  (= 3.5 Retained Profit — firm practice)", instruction: "Auto-calculated from the P&L figures; it is NOT the accumulated closing P&L balance from the balance sheet.", faq: "FAQ 2 · Q41." },
  "4.1": { title: "4.1 Reserves and Surplus", what: "Reserves & surplus from the balance sheet (‘Other equity’ under Ind-AS).", instruction: "Include securities premium here. If the balance sheet splits reserves into several lines, add them together.", faq: "FAQ 2 · Q41." },
  "4.3": { title: "4.3 Net Worth of Company", what: "The company's net worth as defined by RBI for the FLA return.", calc: "4.3 = 1.1 (Total Equity & Participating Preference share capital) + 4.1 (Reserves & Surplus, net of accumulated losses)  — auto-calculated.", instruction: "You don't type this — it is worked out for you. Note it INCLUDES participating preference share capital (item 1.1(b)); it excludes non-participating preference (1.2, which is debt). If your figure looks low, check that participating-preference / 'instruments entirely equity in nature' were captured into 1.1(b).", faq: "FAQ 1 · Q29." },
  "5.1": { title: "5.1 Domestic Sales", what: "Sales made inside India (to Indian customers).",
    calc: "5.1 Domestic Sales = Total revenue from operations − 5.2 Exports", instruction: "Take total sales from the profit & loss account (both goods and services), then take out the export part. What is left is domestic.", faq: "FAQ 2 · Q42.", example: "Revenue 1,000 and Exports 300 → Domestic Sales = 700." },
  "5.2": { title: "5.2 Exports", what: "Sales made to foreign customers / non-residents — money earned from outside India. Revenue from a foreign holding (parent) company also counts as exports.",
    calc: "5.2 Exports = export sales + earnings in foreign exchange (from the P&L / notes)", instruction: "Look for ‘export of goods/services’, ‘earnings in foreign currency/exchange’, or revenue billed to the foreign parent. All foreign sales come from the P&L.", faq: "FAQ 2 · Q42.", mistakes: "Leaving Exports at 0 for a foreign-owned company that actually bills its overseas parent — that billing is an export." },
  "5.4": { title: "5.4 Domestic Purchase", what: "Purchases made inside India (from Indian suppliers).",
    calc: "Step 1 — Total Purchases = All expenses − Depreciation + Additions to fixed assets (from the Property, Plant & Equipment note).\nStep 2 — 5.4 Domestic Purchase = Total Purchases − 5.5 Imports.", instruction: "‘Purchases’ for FLA = everything the company spent as part of regular operations. Start with total expenses from the P&L, remove depreciation/amortisation (not a purchase). RBI's FAQ says purchases exclude depreciation/amortisation, income tax, and prepaid expenses; the firm's working also ADDS capital purchases of fixed assets (from the PPE note). Subtract imports to get the domestic part.", faq: "FAQ 2 · Q42; RBI FLA FAQ (2024 update — purchases exclude capex/amortisation/tax per RBI, though the firm includes fixed-asset additions).", mistakes: "Including depreciation, income tax, or prepaid expenses in purchases." },
  "5.5": { title: "5.5 Imports", what: "Purchases made from foreign suppliers — money spent outside India (CIF value of imports / expenditure in foreign currency).",
    calc: "5.5 Imports = CIF value of imports + foreign-currency expenditure (from the notes)", instruction: "Look for ‘CIF value of imports’ or ‘expenditure in foreign currency/exchange’ in the notes. These are your imports.", faq: "FAQ 2 · Q42." },
  "6.1": { title: "6.1 No. of employees on payroll", what: "How many people were on the company's payroll (a simple head-count, actual number) at year-end.", instruction: "Enter the actual number of employees, not an amount. This is usually in the notes or the directors' report." },

  /* ---------------- Section 3 / 4 concepts ---------------- */
  "fdi:first": { title: "Month & Year of first FDI", what: "The month and year FDI was first received, irrespective of the number of investors.", instruction: "Use the settlement/allotment date of the first FDI received.", faq: "FAQ 2 · Q43, Q46." },
  "fdi:cap": { title: "FDI capital blocks (Section 3)", what: "1.0 Equity & PPS Capital = 1.1 − 1.2. 1.1 (liabilities to direct investor) is the OFBV/market value of non-resident equity; 1.2 is reverse investment (claims on the direct investor).", instruction: "Other capital (2.0 = 2.1 − 2.2) is the debt component — see topic: Other Capital.", faq: "FAQ 1 · Q27, Q30." },
  "die:fin": { title: "DIE financial details (Section 4)", what: "Financials of the overseas Direct Investment Enterprise in which you hold ≥10%, in actual foreign currency.", instruction: "3.5 Net worth of DIE = 3.2 + 3.4. Sales/purchases (3.7–3.8.1): take all P&L expenses/sales of the DIE, goods and services, imports and exports. If the DIE's accounting year differs, use internal assessment for end-March.", faq: "FAQ 2 · Q58, Q61, Q62." },
  "portfolio": { title: "Portfolio Investment", what: "Secondary / stock-market equity and debt holdings by non-residents (Section 3) or by your company abroad (Section 4), OTHER than those reported under FDI/DI blocks.", instruction: "Debt securities = money-market instruments (≤1 yr) + bonds & other instruments (>1 yr). A non-resident holding only CCDs/debentures (no equity) is reported here at item 2.2.", faq: "FAQ 2 · Q52, Q53, Q64, Q65." },
  "otherinv": { title: "Other Investment (item 4)", what: "Outstanding balances (Trade Credit, Loans, Currency & Deposits, other receivable/payable accounts) with foreign UNRELATED parties.", instruction: "Domestic assets/liabilities — even in foreign currency — must NOT be reported. EEFC bank accounts are excluded (they create no external asset/liability). Each sub-item (Trade Credit / Loans / Currency & Deposits / Other) has its own card below and its own ⓘ on the Section 3 / Section 4 form.", faq: "FAQ 2 · Q54, Q55, Q66." },
  "oi:trade": { title: "1.1 Trade Credit", kicker: "Other Investment (item 4)", what: "Trade credit = amounts payable to / receivable from OVERSEAS suppliers & customers on trade account (creditors / debtors) that are UNRELATED foreign parties — not your direct investor or a group entity.", instruction: "Where to find it: the trade payables / trade receivables note. Section 3 (liabilities) = trade payables owed by you to non-resident, non-group suppliers; Section 4 (claims) = trade receivables owed to you by non-resident, non-group customers.", mistakes: "Do NOT include trade balances with your foreign parent / direct investor (those are Other Capital 2.1/2.2), and NOT domestic balances even if in foreign currency.", faq: "FAQ 2 · Q54, Q66." },
  "oi:loans": { title: "1.2 Loans", kicker: "Other Investment (item 4)", what: "Loans payable to / receivable from UNRELATED non-residents — borrowings from, or lending to, foreign parties that are NOT your direct investor or group.", instruction: "Where to find it: the borrowings / loans-and-advances notes — ECB / foreign-loan balances with unrelated non-residents. A loan from your foreign parent is NOT here — it is Other Capital 2.1.", mistakes: "A loan from/to the direct investor or a group entity belongs in FDI/ODI Other Capital (2.1/2.2), not item 4.", faq: "FAQ 2 · Q54, Q66." },
  "oi:currency": { title: "1.3 Currency & Deposits", kicker: "Other Investment (item 4)", what: "Foreign-currency holdings and deposits held ABROAD / with non-residents — e.g. a bank account or deposit held OUTSIDE India with a foreign bank.", instruction: "Where to find it: the cash & bank / deposits note — only the balances held outside India / with a non-resident bank.", mistakes: "An EEFC account with a bank IN India is a DOMESTIC balance and is EXCLUDED — it creates no external asset/liability (FAQ 2 · Q55).", faq: "FAQ 2 · Q55, Q66." },
  "oi:other": { title: "1.4 Other receivable / payable accounts", kicker: "Other Investment (item 4)", what: "Any other outstanding amounts receivable from / payable to UNRELATED non-residents not covered by Trade Credit, Loans or Currency & Deposits.", instruction: "Where to find it: the other-current-assets / other-payables / share-application-money notes. Share application money received from a foreign investor who does NOT hold your equity as on the reference date is reported here.", mistakes: "Balances with the direct investor / group go to Other Capital 2.1/2.2, not here; domestic balances are excluded.", faq: "FAQ 2 · Q54, Q55, Q66." },

  // ----- Section 3 · Foreign Liabilities — per-field guidance -----
  "s3:count": { title: "No. of foreign direct investors (≥10%)", what: "The count of non-resident direct investors that individually hold 10% or more of your company's equity at year-end.", instruction: "Then list each investor's name, country and % holding in the table below. Aggregate holdings below 10% are reported separately under item 2 (< 10%).", faq: "FAQ 1 · Q27." },
  "s3:investor": { title: "Non-resident investor (name · country · % holding)", what: "Each foreign direct investor: legal name, country of residence, and the % of your equity & participating-preference capital they hold (previous and current year).", instruction: "Country is the investor's country of RESIDENCE (not nationality). The sum of these %s should tie to Section 2 · 2.3.", faq: "FAQ 2 · Q49, Q51." },
  // (The 1.1/2.1 "Liabilities", 1.2/2.2 "Claims" and 3.0 "Disinvestments" rows
  //  are now shown as their own per-row cards, auto-surfaced from the capital
  //  block — see the "FDI · …" / "ODI · …" cards — so the old combined summaries
  //  were removed to avoid duplicate, differently-titled cards.)
  "s3:lt10": { title: "FDI in India — Less than 10% equity", what: "Where non-residents FROM A COUNTRY hold, in aggregate, LESS than 10% of your company's equity — a portfolio-type direct investment reported country-wise (not investor-wise).", instruction: "Count the number of COUNTRIES whose non-residents aggregate below 10%, then list each country and its aggregate % below. The capital block that follows works exactly like the ≥10% block (1.1/2.1 payable, 1.2/2.2 receivable). If every non-resident investor individually holds 10% or more, leave this 0.", faq: "FAQ 1 · Q27; FAQ 2 · Q49." },

  // ----- Section 4 · Foreign Assets — general overview -----
  "s4:overview": { title: "Section 4 · Foreign Assets — overview", what: "Everything your company holds ABROAD: direct investment in overseas enterprises you own ≥10% of (DIE), direct investment < 10%, portfolio investments abroad, and other investment (claims on foreign unrelated parties).", instruction: "Import the overseas entity's OWN financials using the button at the top-right of Section 4 — the DIE financial details (item 3) fill from it, kept in the foreign currency (no conversion). The capital blocks (Claims/Liabilities to the DIE, Portfolio, Other) are in INR lakh and mirror the Section 3 concepts, just from the asset side.", faq: "FAQ 2 · Q56–Q66." }
};

/* map a schema field to its KB key(s), most specific first */
window.FLA_KB_LINK = {
  // Section 2 row → topic cross-links surfaced as "Related"
  "2.3": ["topic:section3vs2"],
  "4.3": ["topic:networth"],
  "5.4": ["topic:inrlakh"],
  "1.2": ["topic:nonpartpref"]
};
