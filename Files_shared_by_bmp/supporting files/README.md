# Board Meeting Management & Drafting System — BMP & Co, LLP

A fully offline, standalone web app (vanilla HTML/CSS/JS) that helps the firm run
the **Board Meeting** lifecycle for every client — a master repository, an
auto-calculating compliance engine, and a document drafting studio.

It is a **sibling** of the firm's two existing apps in this Dashboard folder
(Private Placement Compliance, Secretarial Audit) and shares their conventions:
login shell, `localStorage` persistence, append-only audit trail, vendored
in-browser libraries, and letterhead/typography controls.

> **No external dependencies at runtime.** No Claude/AI, no CDN, no server calls.
> Bundled libraries live in `../vendor` (shared with the sibling apps) and run
> entirely in the browser. Data is stored locally in `localStorage`
> (key `bmp_bmms_v1`).

## Running it

Open `index.html` directly, or via the firm's existing PowerShell static server
(`.claude/serve.ps1`, port 8123) at:

```
http://localhost:8123/Board%20Meetings/index.html
```

Sign in with any demo account (click a chip to autofill), e.g.
`varsha@bmpandco.com` / `admin123`. **Remember me** keeps you signed in on the
device; unticking it signs you out when the page is reloaded.

## What it does today (Phase 1 — Drafting & Generators)

- **Clients repository** — companies with CIN, type, registered office, directors
  (name/DIN/designation), company secretary. Quorum is derived per Section 174.
  - **Import from MCA Master Data** — on Add Client, drop the MCA "View Company
    Master Data" PDF/Word and it auto-fills CIN, name, registered office, email,
    company type and capital, and adds all directors/signatories (name, DIN,
    designation). Always review before saving.
  - **Per-company letterhead** — each client page has a Letterhead card; the
    header/footer images are applied automatically to the Notice, Agenda and
    Attendance Sheet — and deliberately **not** to Minutes or Shorter-Notice
    Consents. (Typography is still set once firm-wide under Settings.)
- **New Board Meeting** is either *Draft a new meeting* (essentials only) or
  *Record a past meeting* — for which you simply **upload the Notice or Minutes** and
  the app reads the meeting number, date, time, mode, venue and **all agenda items**
  from it. Times are entered with a **standardized time picker** (hour : minute : AM/PM)
  so formatting is always consistent.
- **Board Meetings** — per client: number, date/time, mode (physical / VC / hybrid),
  venue, chairman, notice date, shorter-notice flag, attendance, and an agenda editor.
- **Auto-calculated dates & compliance engine** (Companies Act 2013 + SS-1):
  - Notice due ≥ 7 days before the meeting — Sec 173(3)
  - Draft minutes circulated within 15 days — SS-1 7.3.1
  - Minutes entered & signed within 30 days — Sec 118 / SS-1 7.4
  - Next meeting due within 120 days of the last — Sec 173(1)
  - Quorum (one-third or two, whichever higher) — Sec 174
  - Each shown Pass / Warning / Fail / Note with the statutory reference.
- **Document generators** — built to the **firm's own house format** (Notice with
  "DETAILED NOTES TO AGENDA", Minutes with Directors-Present / In-Attendance tables
  and the AVECF roll-call, the Attendance sheet, and per-director Shorter-Notice
  Consents). **Regenerate** rebuilds any document in that format with the meeting's
  current details. Each is editable then exportable to **PDF** or real **.docx**:
  - **Notice & Agenda** (SS-1 notice of board meeting)
  - **Detailed Agenda** (with preamble notes and draft resolutions)
  - **Attendance Sheet**
  - **Minutes** (SS-1 format, built from attendance + agenda)
  - **Shorter-Notice Consent**
- **Resolution Master** — a searchable library of standard board resolutions.
  Search by keyword; copy, pull into agenda items, or insert into a draft.
  - **Import your own** model-resolution textbook / compendium (Word or PDF,
    scanned files via OCR). The app extracts each resolution into your **local**
    library on this device — nothing is bundled with the app or uploaded anywhere.
  - **While drafting**, a **🔍 Insert resolution** box gives a keyword drop-down
    of suggestions; pick one and its text drops in at the cursor.
  - Every resolution carries a **preamble** (the explanatory note to agenda, in the
    firm's style — "…The Directors are requested to consider and, if thought fit,
    pass the following resolution:"). Imported resolutions get a firm-style preamble
    generated automatically; you can edit it. Pulling a resolution into an agenda
    item or inserting it while drafting brings the preamble across with it.
  - **Add / edit** resolutions: write your own (title, preamble, text), or edit any
    imported one in place (editing a built-in saves an editable copy).
  - **Re-importing** the model-resolutions book skips anything already in your
    library and only adds what's missing.
- **Use as template** (the 📎 button on every document) — upload a sample of that
  document; the app keeps its format/wording and replaces its details with this
  meeting's. The old values are detected **from the document you upload** and shown
  in a review table before anything is applied (so nothing changes silently).
  Word (.docx) templates keep their formatting (bold, tables) via in-browser
  conversion.
- **Letterhead & formatting** — upload a header/footer image and set font, size,
  line spacing and signing place; applied to every generated document (PDF header/
  footer repeat on each page).
- **Document register** — track each document's Draft / Signed status and whether a
  physical copy is held.
- **Compliance calendar, audit trail, users & roles** (maker/checker hierarchy).

## Roadmap (later phases, per the firm's brief)

- **Repository depth** — richer document/physical tracking, search across all packs.
- **Upload & extract** — import existing notice/agenda packs (Word/PDF, with OCR for
  scanned files via the vendored Tesseract), extract agenda headings into the repo,
  modify packs without altering formatting, and generate minutes from an uploaded
  notice. (The extraction stack is already vendored and proven in the sibling apps.)
- **Reviewer / checker** — automated review of a finalised document for clerical and
  SS-1/Companies Act discrepancies, with tracked maker→checker changes.

## Files

| File | Purpose |
|------|---------|
| `index.html` | Login screen + app shell |
| `styles.css` | Firm theme + drafting-specific styles |
| `app.js` | Data model, auth/audit, date+compliance engine, generators, views |
| `README.md` | This file |

Shared vendored libraries (in `../vendor`): `html-docx.js` (real .docx export),
`xlsx.full.min.js`, `mammoth.browser.min.js`, `pdf.min.js` (used now / in later
phases) — all run in-browser with no network access.
