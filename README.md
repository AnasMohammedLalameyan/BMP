# BMP Compliance Platform

The system of record (PostgreSQL, Phase 1) with its web application (FastAPI + the approved dashboard UI).

| What | Where |
|---|---|
| Database structure, seed data, tests | `db/`, `tests/` (unchanged Phase 1 database) |
| Web application (API + UI) | `app/` |
| Set-up, run and demo, step by step | **`BMP_UI_Backend_Implementation_Guide.md`** |
| What was built, tested, fixed, and not done | `BMP_UI_Backend_Implementation_Log.md` |
| Technical guide: commands, structure, back end, front end, pipelines, core logic, Postman | **`BMP_Project_Technical_Guide.pdf`** |
| Postman collection + environment (tests every API) | `docs/postman/` |
| Database explanation | `BMP_Phase1_Database_Guide.md`, `docs/ERD.md`, `docs/DATA_DICTIONARY.md` |

## Quick start (Windows PowerShell)

```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env          # then edit the passwords in .env
python scripts/setup_db.py --seed                 # creates and fills the database
python scripts/manage_users.py init-demo          # sets a password for the three demo users
python scripts/run_server.py                      # open http://127.0.0.1:8000
python -m pytest                                  # run all tests
BMP_UI_TESTS=1 python -m pytest tests/ui           # optional browser tests (needs: pip install playwright, and Chrome installed)
```

Demo users: `admin@bmpco.in` (all five companies), `manager@bmpco.in` (three companies, can edit),
`client@nexatech.co.in` (Nexatech only, read-only).

## AI assistant in the Activities Dashboard (optional, off by default)

The Activities Dashboard (meeting registers) can use a Groq-hosted model to **suggest and draft**. It never writes company data:
anything it proposes lands in the open form for a person to review, and saving or sending stays with the normal Save and an
explicit approval click.

| Where | What it does |
|---|---|
| Add / edit meeting | **Describe it instead**: a sentence fills the form. **Suggest from document**: reads a stored minutes or notice and suggests the details, each with the exact words and page it came from |
| Meeting card | **Draft notice**: notice text from the meeting's recorded details, recipients from the database, a short covering paragraph from the model; sent only after "Approve and send" |
| Register | **Ask**: an answer with citations from the company's documents and the statute library |

Settings (all in `.env`, see `.env.example`; the app runs normally with `AI_ENABLED=false`):

| Key | Meaning |
|---|---|
| `AI_ENABLED` | `true` switches the assistant on (needs `GROQ_API_KEY`) |
| `GROQ_API_KEY` | your Groq key. Never commit it |
| `AI_MODEL_EXTRACT` / `AI_MODEL_CHAT` / `AI_MODEL_FAST` | model ids. Check Groq's current model list and limits |
| `AI_DATA_MODE` | `dummy` (default) or `real`. `real` stays blocked until `AI_ZDR_CONFIRMED` and `AI_OUTSIDE_INDIA_APPROVED` are both `true` |
| `AI_SMTP_*`, `AI_SMTP_SANDBOX` | mail for notices. With `AI_SMTP_SANDBOX=true` (default, and always in dummy mode) mail goes only to a local test server: `python -m aiosmtpd -n -l localhost:1025` |
| `AI_EMBEDDING_MODEL`, `AI_INDEX_DIR`, `AI_LIBRARY_DIR` | local search index for **Ask**; put statute text as `.txt` files in the library folder |

PAN, DIN, phone numbers and email addresses are masked before any text goes to the model; Aadhaar numbers are removed and never
sent or stored. Calls are logged without any document text. Use dummy data only until the Zero Data Retention, outside-India and
email-system questions are answered. Tests: `pytest tests/ai tests/api/test_ai_api.py` (a fake model, no network).

## BSE / NSE filings (listed companies)

**Stock Exchange (BSE / NSE) -> BSE / NSE Filings** in the Database Dashboard shows what BSE and NSE published for a
listed client company and whether each SEBI (LODR) filing was made on time: per event (quarter, half-year and year
ends, board meetings, AGMs) the due date, the date filed, days late and a verdict. Ported from the previous Secretarial
Audit tool (`app/exchange/`: 27 feeds declared in `sources.json`, obligations in `events.json`).

- Link a company once (Listing tab: pick it from the exchange's own list). Collection is done by a separate worker:
  `python -m app.exchange.refresh --watch` (daily run + the screen's Refresh requests). See the last section of `deploy.md`.
- **"Could not verify" is never a finding**: it means the exchange could not be read (blocked, changed format, error).
  The Data sources tab names the feed and the error. Only a feed that answered can produce "Not filed".
- A meeting no filing disclosed can be put on record by hand; its obligations are checked at once.
- The data is read from the exchanges' public websites, not an official data service: the exchanges can change or block
  it, and NSE often blocks cloud servers (`EXCHANGE_SOURCES=BSE` collects BSE only).
- Tests: `pytest tests/exchange tests/api/test_exchange_api.py` (fixtures and a scripted exchange; no network).
  **All 29 fixtures that came with the previous tool are synthetic** (`"provenance": "synthetic"`): the parsers have not
  yet been checked against today's real BSE/NSE answers. Record real ones once, from a machine the exchanges answer,
  with `python -m app.exchange.tools.record_fixtures` (it overwrites `tests/exchange/fixtures/<source>.json`), review the
  diff and rerun the tests. After that, `pytest tests/exchange --live` compares the live feeds with them before a release.

## IPO Due Diligence (Activities Dashboard)

The documents a company must give for the five PCS certificates of an IPO: 35 standard requests per engagement, what has come in, how long the rest
has been awaited, and which certificates have everything. The list for the client covers only what is outstanding. The firm's Excel tracker can be downloaded and read back.

* Code: `app/ipo/` (`requirements.py` the firm's list, `service.py` the rules, `workbook.py` Excel), router `ipo.py`, screens `act-ipo*.js`. Database: migration `023`.
* Share capital certificate (**Share capital** tab): the client's share capital and transfers workbook is read into annexures B, C and D, which replace the "[●]" under
  their headings in the firm's own .docx. Code: `capital.py` (reading, rules, checks), `certificate.py` (Word), `capital_store.py`, router `ipo_capital.py`, screen
  `act-ipo-capital.js`. Database: migration `024`. Compared with the client's app: `node tests/ipo/tools/client_capital.js <client app.js>` writes
  `tests/ipo/fixtures/client_capital.json`; the places where it deliberately differs are listed at the top of `capital.py` and `certificate.py`.
* A filled certificate has no review step in the app: it is finished in Word.
* AI: `app/ai/ipo.py`, router `ipo_ai.py`, screen `act-ipo-ai.js` (**Match a file** on the Tracker, and the **Assistant** tab). It saves and sends nothing by itself.
  A match must name an item on the list and quote words that are in the file; only the beginning of each page is sent. Answers come from the tracker, the share capital
  totals and the files attached to that engagement (a search index of its own, `ipo_<id>`). Holders' names from the share capital workbook and the client's contact are not
  sent; names inside attached files and remarks can be. Long numbers (demat, folio) are hidden as well as PAN, Aadhaar, e-mail and phone.

## FLA Return (Activities Dashboard)

RBI's yearly return on foreign liabilities and assets, due by 15 July: one per company and year, Sections 1 to 4, totals and checks worked out on the server as you type,
last year's closing figures carried forward, blanks filled from the company's records, Excel in the firm's layout for copying into FLAIR. Nothing is sent to RBI.

* Code: `app/fla/` (`form.py` fields and formulas, `checks.py`, `records.py` pre-fill, `service.py` the rules, `workbook.py` Excel, `guidance.json` RBI's guidance), router `fla.py`,
  screens `act-fla*.js`. Database: migrations `025`, `026`, `027`. Totals are never stored.
* Reading figures from Excel: the company's financial statements, an overseas company's accounts, an earlier FLA return (`app/fla/statements.py`,
  `returnfile.py`, `imports.py`, `act-fla-import.js`). Everything found is shown with its cell; only ticked figures are saved. The file is kept with
  the return and left out of the meeting assistant. The lines chosen are looked for again in the company's next file. No .xls, no PDF.
* Letters and papers (`letters.py`, `papers.py`, `act-fla-papers.js`): RBI's authority and verification letters filled in on RBI's own Word files (`app/fla/letters`), a change
  request, RBI's acknowledgement (its year and date are read from the PDF), and the client's e-mails confirming that nothing is due, which allow the status "Not due".
  Nothing is e-mailed. Letters are made when asked for and not stored.
* AI (`app/ai/fla.py`, `app/routers/fla_ai.py`, `act-fla-ai.js`; hidden when AI is off): questions about one return, answered from what is recorded and the built-in guidance;
  lines of the financial statements the fixed rules did not find (only the wording of lines is sent, no amounts, and nothing is ticked); a drafted e-mail to the client.
  Names of investors and overseas companies are replaced before a question is sent. Nothing is saved or sent.
* Compared with the client's app: `node tests/fla/tools/client_fla.js <client app.js>` writes `tests/fla/fixtures/client_fla.json`. It differs on purpose: each foreign investor and
  overseas company has its own amounts; a listed company's equity is not valued at book value; an overseas company's equity is worked out from its accounts; holdings that do not
  agree with Section 2 for the current year stop the return from being marked ready; FLAIR passwords are not kept.

## Updating the company's records from an activity (Activities Dashboard)

After an activity is created or edited, the popup **Update company records** opens as a review list: every change read from the activity is filled in and
ticked, with the present value, the new value and the sentence it was read from. One button writes the ticked changes, all together or not at all. An
administrator confirms alone; for anyone else the button asks, and a second person confirms (**Document Reviewer** lists the requests). What the activity does
not say is named under "Left out for now" and never guessed; entering it is optional. "Not now" leaves a badge that opens the popup again.

* **Meetings** (eight registers): directors and KMPs appointed or leaving, designations, auditors, the registered office, committees and their members,
  authorised capital, dividends, borrowings and forms to be filed. The details are read from the text under each agenda item (`minutes_preamble`, `resolution_text`), which an
  upload of the minutes now keeps. A meeting saved without it needs its minutes uploaded again. With AI on, details the rules miss are looked for by the
  model (`app/ai/details.py`), masked, and kept only if the quoted words are in the text and say the same.
* **Private Placement** (`app/placement/official.py`): shareholders, allotments, holdings, the capital increase, the year's capital summary, MGT-14 and PAS-3. A filing date entered later is offered again. Terms left blank on the issue and
  the allotment date are read from the saved minutes (`app/placement/minutes.py`), which can be uploaded in the popup itself: each file
  becomes a meeting in its own register.
* **FLA Return**: turnover, net worth and net profit of the year, overseas companies, and the FLA filing. **IPO Due Diligence**: the allotments, transfers and capital changes of the
  share history. Holders are matched by name only, present holdings are not touched, and an entry that contradicts the records is held back. The document checklist changes no records.
* A change is worked out again when it is confirmed. If the activity or the records changed in between, it is refused and shown again. A meeting not yet held posts nothing.
* An administrator may also approve their own checklist steps and documents.
* Code: `app/updates/` (`reader.py` reads the text, `kinds.py` what can change, `activities.py` FLA and IPO, `service.py` propose, ask, return, confirm, commit), router `record_updates.py`, screens
  `act-record-updates.js` and `act-after-save.js` (every saving call of an activity is wrapped in `saved(...)`; a new one must be too). Database: migrations `028` and `029` (without `029` an
  administrator needs a second person for meetings, FLA and IPO). Tests: `tests/api/test_record_updates_api.py`, `tests/test_minutes_recorded_text.py`.

## Private Placement (Activities Dashboard)

An issue of securities under Section 42: details, proposed allottees, the firm's 13-step checklist, required documents, a compliance check
documents (PAS-4, covering letters, resolutions, EGM notice, PAS-5, List of Allottees, MGT-1, capital statement) with versions and maker-checker,
and a history. A list of allottees is imported from Excel, CSV or Word; the company is checked against its MCA master data page; and after
the allotment one person asks and another confirms, which writes the shareholders, allotments and holdings. With AI on it also suggests details from
a valuation report or resolution, fills the form from a description, answers questions about the issue and words covering messages.

* Code: `app/placement/` (`steps.py`, `compliance.py`, `service.py`, `documents.py` the wording, `document_store.py` versions and review,
  `importer.py` the allottee list, `mca.py`, `official.py` posting), routers `placements.py`, `placement_documents.py` and `placement_records.py`, screens `act-placement*.js`.
* Database: migrations `020`, `021` and `022`. The checklist runs on the task engine (template `PRIVATE_PLACEMENT`, status draft until the firm reviews it).
* The compliance check is tested against the client's own app: `node tests/placement/tools/client_compliance.js <client app.js>` writes
  `tests/placement/fixtures/client_compliance.json`. The places where it deliberately differs are listed in `compliance.py`.
* The wording is tested the same way: `client_documents.js` writes `client_documents.json`; differences are listed in `documents.py`.
* AI: `app/ai/placement.py`, router `placement_ai.py`, screen `act-placement-ai.js`. It saves and sends nothing. Values must stand in a real quote from
  the document; answers may not contain a figure that is not in what they cite; allottees' names, PAN and bank account numbers are not sent with a question.

## Board Meeting drafting (Activities Dashboard)

The firm's meeting documents are drafted from the meeting record in the firm's own wording (ported from the client's
working dashboard in `Files_shared_by_bmp/`): Notice & Agenda, Notes to Agenda, Attendance Sheet, Minutes, a
Shorter-Notice Consent per director, a Certified True Copy per resolution, and for committee meetings three
acknowledgements, as Word and PDF, plus a one-file Board Meeting pack. Editing happens in Word: download, edit, upload
back as a new version. Also: the 98-resolution library with search and import, standard and pre-AGM agenda items,
conflict warnings, circular-resolution import, letterheads, typography and standard wording, Word templates, "use as
template", the Document Reviewer with maker-checker, versions with a word-level diff, Import from MCA, a compliance
calendar and search. Everything is in the Activities Dashboard only and works with `AI_ENABLED=false`.

* Code: `app/drafting/` (generators, tokens, Word building, rendering, library, rules), routers `drafting.py`,
  `resolutions.py`, `doc_admin.py`; screens `app/static/scripts/act-*.js`.
* Database: migrations `016`-`018`; load the library with `python scripts/import_resolution_docket.py`.
* PDF needs LibreOffice (`LIBREOFFICE_CMD`, see `.env.example` and `deploy.md`).
* What each document contains: `docs/notes/client_document_spec.md`. The port is checked against the client's own
  generators: `node tests/drafting/tools/client_golden.js` writes `tests/drafting/fixtures/client_golden.json`, and
  `tests/drafting/test_golden.py` compares the two.

## OCR for scanned PDFs (optional)

PDFs with no text layer (scans) are read by Tesseract, which runs on the server; page images never leave the machine.
Install the program once (it is not a pip package):

- Windows: install from https://github.com/UB-Mannheim/tesseract/wiki (default path is detected; otherwise set `OCR_TESSERACT_CMD`).
- Ubuntu: `sudo apt-get install tesseract-ocr` (add `tesseract-ocr-hin` etc. for other languages and set `OCR_LANG=eng+hin`).

Check `GET /api/ai/status` -> `ocr.available`. Without Tesseract, scanned PDFs are refused as before. Text read by OCR is
matched loosely against the model's quotes, is never shown as "High" confidence, and is flagged for the reviewer.
Handwriting, stamps and poor scans read badly: always check the values.

Word files: normally only the typed text is read. If a `.docx` has very little text (under `OCR_DOCX_MIN_CHARS`, default 100),
its large pictures (a scan pasted into Word) are also read by OCR and flagged like any scan. Small pictures such as logos and
signatures are ignored; set `OCR_DOCX_IMAGES=off` to disable. EMF/WMF drawings cannot be read.

## File types the AI features can read

"Upload minutes to auto-fill", "Suggest from document" and Q&A read: Word (.docx), PDF, text (.txt), CSV, Excel (.xlsx) and
pictures (JPG, PNG, GIF, TIFF). Spreadsheets are turned into text rows (first 2,000 rows, visible sheets, the cached values of
formulas); pictures are read by OCR, so Tesseract must be installed, and are flagged for checking like a scan. Not read:
old .xls, .doc, .rtf, .odt, .ods. Q&A rebuilds its index once after an upgrade so already-stored files are picked up.
