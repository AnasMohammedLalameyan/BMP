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
