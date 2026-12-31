# Private Placement Compliance Management System
### BMP & Co, LLP — Internal Compliance Platform

A production-quality, self-contained web application for managing and tracking
**Private Placement** transactions and their statutory compliance under the
**Companies Act, 2013 — Section 42 read with Rule 14 of the Companies
(Prospectus and Allotment of Securities) Rules, 2014** (and allied provisions).

Built with **HTML5, CSS3 and vanilla JavaScript** — no build step, no
dependencies, no server required for the demo. Open and run.

### Fully self-contained & independent

The application is **completely standalone** — it does **not** use Claude, any AI
service, any API, any CDN, or any external font. There are **zero outbound network
requests at runtime**: the app runs entirely inside your browser, even with no
internet connection. The third-party libraries it uses (xlsx, mammoth, pdf.js) are
**bundled locally in `vendor/`** and loaded from disk — they are part of the app,
not a runtime dependency on anyone else's servers.

All the "automation" is ordinary, deterministic JavaScript that runs on your
device:

- **Drafting** = `{{token}}` text substitution from your master data (`mergeTemplate` in `app.js`).
- **Compliance Check** = a hard-coded rules engine (`runCompliance` in `app.js`) — arithmetic, date math and regex, with each rule's legal reference written into the code.
- **Data** = your browser's `localStorage`.

Nothing you type, upload, draft or check ever leaves the machine. You can host the
folder on your own intranet/file-share and it keeps working identically.

> The `.claude/` folder (if present) contains only the local preview helper used
> during development (`launch.json`, `serve.ps1`). It is **not** part of the app
> and can be deleted — the app runs by opening `index.html` directly.

---

## 1. Quick start

1. Keep these files/folders together in one folder:
   - `index.html`
   - `styles.css`
   - `app.js`
   - `README.md`
   - `vendor/` — bundled local libraries used for reading/writing Office files and
     OCR: **xlsx** (SheetJS), **mammoth** (.docx read), **pdf.js** (+ worker),
     **html-docx** (.docx write), and **tesseract** (OCR for scanned PDFs, with its
     core wasm + English data). These run **entirely in the browser**; they are
     *not* fetched at runtime. The app still works without this folder — it falls
     back to built-in parsers — but keep it for robust import/export and OCR.
2. Double-click `index.html` (or serve the folder — see below).
3. Sign in with a demo account (click a chip on the login screen to autofill):

   | Role | Email | Password |
   |------|-------|----------|
   | **Admin** | `varsha@bmpandco.com` | `admin123` |
   | **Partner** | `partner@bmpandco.com` | `partner123` |
   | **Manager** | `manager@bmpandco.com` | `manager123` |
   | **Associate** | `associate@bmpandco.com` | `assoc123` |
   | **Viewer** | `viewer@bmpandco.com` | `viewer123` |

> For full document-preview features, run via a local server rather than the
> `file://` protocol:
> ```bash
> # Python
> python -m http.server 8080
> # or Node
> npx serve .
> ```
> Then open `http://localhost:8080`.

---

## 2. What's inside (feature map)

| Module | Highlights |
|--------|-----------|
| **Dashboard** | Total / open / completed transactions, pending & overdue actions, firm-wide completion %, status donut, per-transaction & per-area progress bars, recent activity feed |
| **Transactions** | Create / edit / delete matters; sortable, filterable, searchable table; CSV/PDF export |
| **Transaction detail** | Overview, dynamic checklist, document repository, approvals, activity timeline |
| **Dynamic checklist** | Auto-generated from the firm's 12-step workbook (rendered in step order with the firm's timeline notation); per-item status, remarks, internal notes, risk observations, responsible person, due date, law reference |
| **Master Data** | Per-matter foundational record (company, issue, investor, valuer, share-capital tables). Post-placement capital is auto-derived (prior + proposed issue). Drives drafting and compliance. |
| **Import & Extract** | Upload PDF / Word / Excel / text and auto-populate fields — offline, no AI (browser `DecompressionStream`); overall or per-section, with an editable review table |
| **Drafting (auto-draft)** | One-click generation of complete, editable documents (PAS-4, board resolutions, EGM notice + explanatory statement, PAS-5, list of allottees, capital statement) written in full from master data — no tokens; export to PDF / Word |
| **Compliance Check** | Rules engine cross-checking pricing vs. valuation, premium/total reconciliation, allottee cap, authorized-capital sufficiency, valuation recency, PAN formats, and statutory timelines — each result tagged Pass / Warn / Fail with the legal reference |
| **Documents** | Firm's 10-row **Documents Required** register (prepared-by / executed-by / status) **plus** file upload (multiple), versioning, comments, view, delete — all logged |
| **Multi-user / RBAC** | Admin, Partner, Manager, Associate, Viewer with a granular capability matrix |
| **Approval workflow** | Draft → Submitted → Reviewed → Approved, capturing approver, date and remarks |
| **Audit trail** | Immutable, append-only log of every action with old/new values, user, role, session id and transaction reference; searchable, filterable; CSV/Excel/PDF export |
| **Compliance calendar** | Month view of all statutory due dates + 14-day upcoming list |
| **Notifications** | Due-in-7 / due-in-3 / due-today / overdue alerts + system events |
| **Search & filters** | Global search bar; per-screen filters by status, partner, user, transaction, category |
| **Reports** | Compliance status, transaction, audit trail and user-activity reports |
| **Exports** | CSV, Excel (`.xls`) and PDF (print) across checklist, reports and logs |
| **Theme** | Light / dark mode; fully responsive (desktop, tablet, mobile) |

---

## 3. The compliance checklist

The checklist is **digitised directly from the firm's workbook**
*"Checklist of Private Placement with Timelines.xlsx"*, which has two sheets —
both fully reproduced in the app:

**Sheet 1 — "Issue of Shares" → the 12-step checklist** (rendered in step order
as a sequential timeline). Each new transaction is seeded with these steps,
preserving the firm's **exact step wording, comments and timeline notation**
(`x-7`, `X+3`, `X+4` … `X+15`):

1. Pass a circular resolution for **appointment of the Registered Valuer**
2. *(Notice)* Circulate Notice & Agenda for the Board Meeting ≥ 7 days prior — *Sec 173(3)*
3. **Board Meeting** — recommend MOA/AOA alteration, note valuation, approve the offer & draft **PAS-4**, convene the EGM
4. Issue **EGM notice** (21 clear days) for issue of shares & MOA/AOA alteration
5. Hold the **EGM** and pass the **Special Resolution**
6. File **MGT-14, SH-7** and other e-forms for MOA/AOA alteration
7. Issue the offer letter in **PAS-4** and maintain the record in **PAS-5**
8. Receive **acceptance letters and application money** from shareholders
9. Issue notice convening the **Board Meeting for allotment**
10. Convene the **Board Meeting for allotment** of shares
11. File **PAS-3** (return of allotment) within fifteen days
12. Issue **Share Certificates** + pay stamp duty (Karnataka 0.1% + 0.005%)
13. File the statutory registers in **MGT-1**

Items are tagged to logical areas for filtering and reporting:
**VAL** (Valuation) · **BM1** (Board Meeting) · **EGM** (Shareholders' Approval) ·
**FILE** (ROC Filings) · **OFFER** (Offer & Subscription) · **ALLOT** (Allotment) ·
**POST** (Post-Allotment & Registers). Statutory references attached include
**Sec 42, 56, 64, 88, 101/102, 117, 173, 179, 247**, **Rule 14**, **SH-7** and the
**Indian Stamp Act**.

**Sheet 2 — "Documents Required" → the documents register.** Each transaction
also carries the firm's 10-row documents matrix (Documents tab), preserving each
document set verbatim along with **who prepares it** (BMP & Co. / Company) and
**who executes it**. Each row is trackable: *Pending → Drafted → Executed →
Filed → Not Applicable*.

> **Editing the template.** Every checklist item is fully editable in-app
> (requirement, description, law reference, responsible person, due date,
> timeline, status, remarks, internal notes, risk). The master arrays
> `CHECKLIST_TEMPLATE` and `DOCS_REQUIRED` in `app.js` are the single edit points
> for *future* matters — change them and new transactions pick up the change.
> Existing matters are edited in-app without any code change.

---

## 3b. Master Data → Drafting → Compliance

Each matter now carries a **Master Data** record — digitised from BMP & Co's
"Private Placement Master Sheet" (the **Sprinto Technology Pvt Ltd** matter is
pre-loaded with the sheet's dummy values). It captures the company, issue,
investor, bank and valuer particulars, plus the authorized / prior share-capital
tables. The **post-placement** capital (the "new"/red figures in the sheet) is
**auto-derived** as *prior + proposed issue*, so a single edit flows everywhere.

It also captures the wider particulars a full **PAS-4** needs:

- **Company particulars** — email, website, contact, date of incorporation, business description, registrar, statutory auditors, compliance/nodal officer, consideration type (cash / other-than-cash), securities-premium before/after.
- **Directors & KMPs** — name, designation, address, DIN, occupation (own editor, add/remove rows).
- **Shareholding pattern (pre-issue & post-issue — the "old & new" values)** — per category, for equity and preference, edited in its own dialog and used in PAS-4 Annexure I.

There is a separate **Allottees** tab for the persons receiving securities in
*this* placement (supports multiple allottees), capturing the full **MCA
"Table B — List of Allottees"** column set: type of shareholding, name,
father's/nominee name, occupation, nationality, PAN/Passport/CIN, address,
mobile, email, cash/consideration-other-than-cash, date of allotment, number of
securities, nominal value, premium value, total amount paid, total amount to be
paid, plus folio/DP-ID, % post-placement and distinctive numbers. It shows running totals and
**feeds the List of Allottees (PAS-3 enclosure)** generator (which falls back to
the single proposed investor if no allottees are listed). Exportable to CSV.

There is also a separate **Shareholders** tab — a detailed **Register of Members
(Form MGT-1, Sec 88)** capturing each member individually: folio, name, joint
holders, address, email, CIN/registration, PAN, nationality, status, occupation,
date of becoming member, shares held, nominal value, certificate number,
distinctive numbers, amount paid, beneficial owner, nominee, cessation date and
remarks. Members are grouped by class (Equity / Preference), added/edited via a
dialog, exportable to CSV, and a **Form MGT-1** document can be generated from
them on the Drafting tab.

**Import & Extract (Master Data → "Import from document").** Upload a **PDF,
Word (.docx), Excel (.xlsx), or text / CSV / HTML** file and the app extracts the
details and auto-populates the master data — **entirely in your browser, with no
AI and no upload to any server.** It reads Excel with **SheetJS**, Word with
**mammoth**, and PDF with **pdf.js** — all bundled locally in `vendor/` (with the
browser's native `DecompressionStream` as a built-in fallback). It then matches
the firm's standard field labels (company, CIN, registered office, email,
website, incorporation date, capital, issue size, price, premium, investor,
valuer, key dates, etc.). You can populate **on an overall basis** or scope to a
single **section** (Company / Issue / Investor / Valuer / Key Dates). Every
extracted value is shown in an **editable review table with apply checkboxes** —
nothing is written until you confirm.

> Reliability: clean tabular sources (e.g. the master-data spreadsheet) extract
> near-perfectly; free-form narrative documents extract the clearly-labelled
> fields and may surface some noise you can uncheck. **Scanned/image PDFs cannot
> be read** without OCR (which would need a library/AI) — use a text-based PDF or
> the .docx/.xlsx instead. Strict-format fields (CIN, PAN, email, URL) are only
> accepted when they actually match the expected pattern.

**Bulk row import for long lists (Allottees & Shareholders).** The Allottees and
Shareholders tabs each have their own **"Import from document"** that reads a
*table* (e.g. a list of 150+ allottees) from **Excel (.xlsx — most accurate)**,
Word (.docx), CSV or PDF. It detects the header row, **auto-maps each column to a
field** (Name, PAN, No. of securities, Amount, Address, Email, etc.), shows the
mapping (editable) plus a preview and row count, and bulk-imports every row in one
click — with an **Append / Replace** choice. Numbers and dates are parsed; missing
face value / premium default from the master data. All offline.

It handles **real-world registers** robustly: it skips title rows above the header,
recognises common column names (Folio/DP-ID, Share Holder Name, **Shares**, PANCARD,
multi-line Address + City + Pincode, Father/Husband, Occupation, Phone, Email,
Status/Category), **merges multi-column addresses** into one, and **excludes
bank-address/bank-pincode** columns so they don't pollute the address. Large lists
(e.g. **17,000+ allottees**) import in a few seconds; the on-screen table shows the
first 300 for speed while **all** rows are saved, totalled, exported and used in the
List of Allottees.

**Ready PAS-4 + Part B (Drafting → "Ready PAS-4 + Part B").** When you already have
a PAS-4 drafted in the company's format and only need to append the applicant
details: upload/paste that PAS-4 body once, and the app appends a personalised
**Part B — Applicant Details** for **each applicant**, fetching name, father's
name, address, phone, email, PAN, nationality and the number of securities/amount
from the **Allottees** tab. Preview Part B for any applicant, then **"Generate all
N PAS-4s with Part B (ZIP)"** downloads one Word file per applicant — same body,
each with its own Part B. (`.docx` uploads keep their formatting via mammoth.)

**Drafting (Drafting tab).** A document generator writes complete, finished
documents from the master data — **no placeholders or token syntax**. Pick a
document and it is drafted in full:

- **Form PAS-4** — generated **one per allottee** (each letter addressed to that identified person with their securities/amount); a "PAS-4 addressed to" selector previews each, and **"Generate all N PAS-4s (ZIP)"** downloads one Word file per allottee. Defaults to **Calibri 11pt / 1.15 spacing** with **page breaks** before the major sections (matching the firm's template); the firm's **latest full template** (Sec 42 r/w Sec 62 & Rule 14(3)): cover page with bank-transfer table + application number, disclaimer + subscribers table, definitions & abbreviations, the formal "ISSUE OF …" heading, general information + directors table + defaults + nodal officer, particulars of the offer, mode of payment, disclosures + directors' remuneration table, financial position / capital structure (authorised, pre-offer, size of offer, post-offer, securities premium), declaration, **Part B application form**, and **Annexure A pre/post shareholding pattern**
- **Board Resolution** — approval of the private placement offer
- **EGM Notice + Explanatory Statement** (Sec 102)
- **Board Resolution** — allotment of securities
- **Form PAS-5** — record of the offer (Rule 14(3))
- **List of Allottees** — enclosure to PAS-3, in the firm's drafting template: **Table A** (company, date of allotment, type of share, nominal & premium/discount per share, total allottees, brief terms/voting rights) and **Table-B** (allotment payable in cash) with the firm's 5 columns — Sl. No · combined *Name, address, occupation, PAN & email ID* · Nationality · Number of shares allotted · Total amount paid (incl. premium) — plus the "For [Company] / Director" sign-off. (The **Allottees tab** captures the fuller MCA column set; this document presents it in the firm's drafting layout.)
- **Form MGT-1** — Register of Members (per class, from the Shareholders register)
- **Share Capital Statement** — pre / post placement

**One PAS-4 per allottee.** Since a PAS-4 is addressed to each identified
allottee individually, the PAS-4 generator has an **"addressed to"** selector
(preview any allottee's personalised letter) and a **"Generate all N PAS-4s
(ZIP)"** button — after you import the allottees it produces one personalised
`.docx` per allottee (name, address, PAN, their number of securities and amount)
bundled in a single ZIP, generated entirely offline.

The generated document is **fully editable in place** (click in and type). Any
detail not yet in the master data appears as a natural “__________” blank rather
than a code token. An **Insert a detail** panel drops the actual value (company,
amount in words, valuer, dates, etc.) at your cursor. Export to **PDF** or a real
**Word `.docx`** (via the bundled html-docx-js; falls back to `.doc`), or copy to
clipboard. Registers (Shareholders, Allottees) export to **CSV or real `.xlsx`**
(SheetJS). Everything runs offline; no AI.

**Letterhead + universal styling (Drafting → "Settings & letterhead").** Upload the
firm's **letterhead** as a **header and/or footer image** — it prints as the page
header/footer (repeated on every page in PDF), **not** inside the document body.
Set a **universal font, font size and line spacing** that apply to **all** generated
documents (with a live preview). Stored once, used everywhere; exports to PDF/Word
carry the letterhead and styling.

You can also **upload your firm's exact `.docx`/`.pdf`/`.xlsx` template** in the
"From a reference document" mode — it's read in-browser (mammoth / pdf.js /
SheetJS), then re-pointed onto the current matter via the editable find→replace
map and exported as a real `.docx`. **Scanned / image-only PDFs are handled too:**
if a PDF has no selectable text, the app automatically **OCRs it** (bundled
Tesseract.js + pdf.js page rendering, fully offline) to turn it into readable
text. OCR is slower (a few seconds per page) and capped at the first 25 pages.

> Want a document type that isn't listed, or your firm's exact house style? The
> generators are plain functions in `app.js` (`genPAS4`, `genEGMNotice`, …) and
> the `DOC_TYPES` registry — add or adjust a generator and it appears in the list.

**From a reference document (Drafting → "From a reference document").** Re-point a
previous document (e.g. a past PAS-4 drafted for another client) onto the current
matter:

1. Paste the reference text, or upload a `.txt` / `.html` / `.md` file.
2. Choose which existing matter the **old values came from** — the app reads that
   matter's master data and the current matter's master data and **auto-builds an
   editable find → replace table** (old company → new company, old CIN → new CIN,
   old investor, amounts, dates, valuer, etc.).
3. Edit, add or remove any replacement row (so nothing is changed silently), then
   **Apply & Generate** — the re-pointed document appears in the editable pane,
   ready to export to PDF / Word.

This is a transparent, deterministic find-and-replace driven by your own master
data — no AI and no guessing. (Because it relies on knowing the old values, the
"old values from" matter should have its master data filled; for a one-off
reference whose source isn't in the system, just add the find → replace rows
manually.) Binary `.docx` isn't parsed offline — paste the text or save the
reference as `.txt`/`.html` first.

**Compliance Check (Compliance Check tab).** A rules engine cross-checks the
master data and dates against the Act & Rules, returning **Pass / Warn / Fail**
with the reference. Exportable to PDF.

*Data-consistency checks:* issue price ≥ registered valuer's value (Sec 247 /
Rule 14); premium = price − face value; total = price × number; allottee cap ≤ 200
(Sec 42(2)); authorized-capital sufficiency (Sec 61); proposed issue ↔ capital
increase; valuation recency (90-day window); investor & valuer PAN format;
separate bank account (Sec 42(6)).

*Statutory date-window checks (the key feature).* Enter the **actual event dates**
in the Master Data → *Key Dates / Actual Events* block, and the engine computes
each statutory clock automatically and reports the result:

- **MGT-14 within 30 days** of the special resolution — Sec 117(3)(a)
- **Offer letter (PAS-4) within 30 days** of recording names / board approval — Rule 14
- **Allotment within 60 days** of receipt of application money — Sec 42(6)
- **PAS-3 within 15 days** of allotment — Sec 42(8) / Rule 14(6)
- **Share certificates within 2 months** of allotment — Sec 56(4)
- **FC-GPR within 30 days** of allotment (if a non-resident allottee) — FEMA NDI Rules
- PAS-4 issued only **after** MGT-14; valuation report **precedes** the board meeting

Each window resolves to one of:

| Situation | Result |
|---|---|
| Anchor date + completion date both entered | **Fulfilled** (done in *N* days, within limit) or **Breached** (exceeded by *N* days) |
| Anchor entered, action not yet done | **Pending** (due by *date*, *N* days remaining) or **Overdue** (deadline passed *N* days ago) |
| Only planned checklist dates available | **Scheduled** (on-track / will exceed) — enter actuals to confirm |

> *Example:* enter the special-resolution date and the engine immediately checks the
> 30-day MGT-14 window — if MGT-14 isn't filed in time it flags **Overdue — the
> 30-day deadline of … passed N days ago**; if filed late it flags **Breached —
> done … N days after, exceeds the 30-day limit by …**.

## 4. Roles & access control (RBAC)

| Capability | Admin | Partner | Manager | Associate | Viewer |
|-----------|:-----:|:-------:|:-------:|:---------:|:------:|
| Manage users / configure system | ✓ | | | | |
| Create / edit transactions | ✓ | ✓ | ✓ | | |
| Delete transactions | ✓ | | | | |
| Assign tasks | ✓ | ✓ | ✓ | | |
| Update checklist items | ✓ | ✓ | ✓ | ✓ | |
| Upload documents | ✓ | ✓ | ✓ | ✓ | |
| Delete documents | ✓ | ✓ | ✓ | | |
| Add comments | ✓ | ✓ | ✓ | ✓ | |
| Submit for review | ✓ | ✓ | ✓ | ✓ | |
| **Approve items** | ✓ | ✓ | | | |
| View reports / export | ✓ | ✓ | ✓ | ✓ | ✓ |

The matrix is rendered live in **Users & Roles** and defined in the `PERMS`
object in `app.js`.

---

## 5. Data model

All data is persisted to **`localStorage`** under the key `bmp_ppcms_v3` for the
demo. Schemas (see seed/factory functions in `app.js`):

```
User         { id, name, email, role, password, active }
Transaction  { id, txnRef, client, company, cin, securityType, investors,
               amount, partnerId, memberId, start, due, status, master,
               createdAt, createdBy }
Master       { regdOffice, authCapital, paidUpCapital, proposedIssue,
               numSecurities, capType, pricePerShare, faceValue, premium,
               totalInvestment, investorName, investorAddress, investorEmail,
               investorPAN, bankAccount, email, website, contact,
               incorporationDate, business, registrar, auditors,
               considerationType, considerationDesc, serialNo,
               premiumPre, premiumPost, officer:{...},
               directors:[{ name, designation, address, din, occupation }],
               shareholders:[{ cls, category, preShares, prePct,
                               postShares, postPct }],
               allottees:[{ name, address, email, pan, status, cls,
                            numSecurities, faceValue, premium, amount,
                            pctPost, distFrom, distTo }],
               members:[{ folio, cls, name, jointHolders, address, email,
                          cinReg, fatherSpouse, status, occupation, pan,
                          nationality, dateBecomingMember, sharesHeld,
                          nominalValue, certificateNo, distFrom, distTo,
                          amountPaid, beneficialOwner, nominee,
                          dateCessation, remarks }],
               capAuthorized[], capPrior[], dates:{...},
               valuer:{ name, ibbi, pan, method, perShare, reportDate,
                        relevantDate, memberBody, udin, ... } }
ChecklistItem{ id, txnId, clId, sno, cat, req, desc, comment, timeline, law,
               responsibleId, due, status, remarks, notes, risk,
               approvalStage, updatedAt }
DocReq       { id, txnId, sno, doc, preparedBy, executedBy, status, updatedAt }
Document     { id, itemId, name, size, type, data(base64), version,
               comment, uploadedBy, uploadedAt }
Comment      { id, itemId, userId, text, ts }
Approval     { id, itemId, stage, actorId, remarks, ts }
AuditLog     { id, ts, userId, userName, userRole, action, entity, ref,
               oldValue, newValue, sid }
Notification { id, ts, text, level, ref, read }
```

**Reset demo data** any time from the sidebar (Admin only).

---

## 6. Recommended production architecture

The demo is intentionally browser-only. For a multi-user production deployment:

| Layer | Recommendation |
|-------|----------------|
| **Frontend** | This HTML/CSS/JS SPA (or migrate to React/Vue); served via CDN |
| **Backend** | **Node.js + Express** REST API (or NestJS); business rules & RBAC enforced server-side |
| **Database** | **PostgreSQL** — relational tables mirroring the schemas above |
| **Authentication** | **JWT** access/refresh tokens; passwords hashed with bcrypt/argon2; SSO/SAML optional |
| **Document storage** | **AWS S3** or **Azure Blob** with pre-signed URLs; never store binaries in the DB |
| **Audit log** | Dedicated **append-only / immutable** table — `INSERT`-only, no `UPDATE`/`DELETE` grants; consider WORM storage, hash-chaining or a ledger DB (e.g. QLDB) for tamper evidence |
| **Notifications** | Scheduled job (cron) computing due-date alerts; email/Teams/Slack delivery |
| **Hosting** | Containerised (Docker) behind HTTPS; environment-based secrets |

### Suggested API surface
```
POST   /auth/login                     GET    /transactions
GET    /transactions/:id               POST   /transactions
PATCH  /transactions/:id               DELETE /transactions/:id
GET    /transactions/:id/checklist     PATCH  /checklist/:itemId
POST   /checklist/:itemId/documents    DELETE /documents/:id
POST   /checklist/:itemId/comments     POST   /checklist/:itemId/approve
GET    /audit?user=&ref=&q=            GET    /reports/:type
```

### Production hardening checklist
- Enforce RBAC on **every** endpoint server-side (never trust the client).
- Validate & virus-scan all uploads; restrict MIME types and size.
- Write an audit record inside the same DB transaction as the mutation.
- Make audit records immutable at the DB-permission level.
- Add rate limiting, CSRF protection, security headers and field-level encryption for PII.
- Back up the database and document store; test restores.

---

## 7. Security & disclaimer

- The demo stores plain-text passwords and base64 documents in `localStorage`
  **for demonstration only** — this is **not** secure and must not be used with
  real client data. Use the production architecture above for live use.
- This tool assists with tracking compliance; it is **not** a substitute for
  professional legal/secretarial judgment. Verify every requirement, form and
  timeline against the current bare Act, Rules and notifications, as amended.

---

## 8. File overview

| File | Purpose |
|------|---------|
| `index.html` | App shell, login screen, modal/toast hosts |
| `styles.css` | Enterprise compliance theme, light/dark, responsive layout, print/PDF styles |
| `app.js` | All logic: DB layer, RBAC, audit engine, router, views, modals, exports, charts |
| `README.md` | This document |

---

*BMP & Co, LLP — Private Placement Compliance Management System. Internal use.*
