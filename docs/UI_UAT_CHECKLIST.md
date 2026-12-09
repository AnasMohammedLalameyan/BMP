# UI changes — user-acceptance checklist

Sign in as an administrator, then repeat the starred (★) lines as the read-only client user. Record Pass / Fail and a note.

| # | Change | What to do | Expected | Pass / Fail | Notes |
|---|---|---|---|---|---|
| 1 | Conditional sidebar | Sign in (no company open) | Left menu shows only **All Companies · All Directors · Notifications**; opening a company shows the company menus and the three links are hidden ★ | | |
| 1 | All Directors | Open **All Directors**; search a name, a DIN and a PAN; click a role chip; export CSV | One row per person with companies and roles; search works; CSV downloads ★ | | |
| 1 | Notifications | Click the bell in the top bar | Count badge matches the cards on the Notifications screen; each card opens the matching list ★ | | |
| 2 | Filings column | Open **All Companies** | No "Filings" column; other columns unchanged; Overview still shows "Overdue filings" ★ | | |
| 3 | Top bar | Look at the top bar with a company open; then with none | Right side reads: status, Refresh, Print, bell, **FY selector**, Data, **user name**; FY hidden when no company is open ★ | | |
| 4 | Master Data tabs | Open **Master Data**; click all four tabs; refresh the page; press Back | Tabs: General Info & Registration · Capital Structure & Financials · Charges & Borrowings · Statutory Registers; the tab survives a refresh; edit a profile field and leave it → "✓ saved" (admin only) | | |
| 4 | Registers / charges | Open Statutory Registers and Charges & Borrowings | Composed registers with CSV export; clear "No charge register in the approved data model" message ★ | | |
| 5 | Calculated Values | Look through the whole menu | No "Calculated Values" entry; Overview and cap table still show figures ★ | | |
| 6 | Directors panel | Open **Directors**; use the six tabs and the segment buttons (All, Active in FY, Ceased, Independent, KMP, On a committee); try the keyboard arrows on the tabs | Counts on segments; committees inside Board Committees; tabs reachable by keyboard ★ | | |
| 7 | Shareholders panel | Open **Shareholders**; open the four tabs; click "Capital structure" | Cap table percentages equal the database figures; allotments / transfers can be added and edited (no Add buttons for the client) ★ | | |
| 8 | ODI / ECB / DI | Open **ODI / ECB / DI / Foreign Investments** (Financial & Legal) | Summary strip and four lists (ODI, step-down subsidiaries, ECB, DI); no Add buttons for the client ★ | | |
| 9 | Address / Phone | Open the Directors register and the Master Data Directors card | Address and Phone columns present; existing values show; blank ones leave the cell empty ★ | | |
| 10 | FY filtering | Pick a FY in the top bar; open the Directors register; tick **Show Historical / Ceased Directors** | Directors who left before the FY are hidden; the switch shows them with a "Ceased on dd-mm-yyyy" badge, no page reload ★ | | |
| — | Navigation | Paste a company/tab link into a new browser tab; use Back / Forward | The same screen and tab open; Back works | | |
| — | Security | As the client, try to add or edit anything | No Add / Save buttons; nothing can be changed ★ | | |


## Board Meeting drafting (Activities Dashboard)

Sign in as an administrator; repeat the starred (★) lines as the manager (write access, not an administrator) and the read-only client. The Database Dashboard must show none of this.

| # | Feature | What to do | Expected | Pass / Fail | Notes |
|---|---|---|---|---|---|
| D1 | Sidebar | Open the Activities Dashboard, then click Board Meetings and another register | Under **Board Meetings** (and only while it or one of these screens is open): Resolution Master, Document Reviewer, Compliance Calendar, Document Templates (administrators only); a **⚙ Document settings** button at the foot of the sidebar; **Letterhead** as a button on the register, as in the client's app ★ | | |
| D2 | Meeting form | + Add meeting on Board Meetings | Meeting number, start / end time pickers (hour : minute : AM/PM), venue with saved venues, **Shorter notice** tick box | | |
| D3 | Standard items | Click **Add standard items** twice; then **Add pre-AGM items** | Items added once; "Any other matter" stays last; disclosure item only at the year's first Board meeting; pre-AGM removes it | | |
| D4 | Insert resolution | Type "auditor" in 🔍 on an agenda row and pick a hit | Row becomes Special with Notice preamble, Minutes preamble and resolution filled ("Drafting text") | | |
| D5 | Conflicts | Add "To appoint X Y" and "To note the resignation of X Y" | Warning strip names the conflict | | |
| D6 | Documents panel | Save; click **Documents** on the card; Generate each row | Notice & Agenda, Notes to Agenda, Attendance, Minutes, a CTC per resolution (+ a consent per director at shorter notice); status Draft v1 | | |
| D7 | Wording | Open the Notice and Minutes (.docx) | Wording matches the client's app line for line for the same meeting (client UAT) | | |
| D8 | PDF | Download PDF | Same text and page breaks as the Word file | | |
| D9 | Letterhead | Click **Letterhead** on the register; set header / footer images for the company in the picker; regenerate | Letterhead on Notice, Notes to Agenda, Attendance only; not on Minutes, consents, CTCs | | |
| D10 | Edit in Word | Download Minutes, edit in Word, **Upload edited version**; **Versions** > Show changes | Version 2 (uploaded); diff shows added words green, removed red | | |
| D11 | Use as template | **Use as template** with another meeting's Notice | Every replacement listed for review; after applying, bold / tables kept, no old company / date / number left | | |
| D12 | Maker-checker | **Send for review** as admin; as admin try **Approve**; as manager approve or return | Admin refused (own document); manager can approve / return with a note; Approved > **Mark signed** ★ | | |
| D13 | Pack | **Board Meeting pack** | One Word file with every document, each with its own letterhead (or none) | | |
| D14 | Committee | CSR Committee meeting: Add standard items + Add CSR items; generate notice, minutes, three acknowledgements | CSR wording (a placeholder in the client's app) and one table of members per acknowledgement | | |
| D15 | Circular resolutions | Board register > **Import circular resolutions**; save | Rows reviewed before saving; they appear under "noting circular resolutions" in the next notice and in the Resolution Master | | |
| D16 | Resolution Master | Search, filter, open, copy; as admin edit a built-in; import a Word compendium | Built-in edits saved as a copy; duplicates unticked on import ★ | | |
| D17 | Reviewer | Upload a minutes file on Document Reviewer | Findings grouped Fail / Warning / Note with references ★ | | |
| D18 | Calendar | Compliance Calendar; Prev / Next; click an entry | Meetings, notice / draft / signing / next-meeting dates; click opens the register ★ | | |
| D19 | Next meeting due | Board register strip | "Next meeting due by ..." chip (110-day firm target; statutory 120 in the tooltip) ★ | | |
| D20 | Templates / settings | As admin: Document Templates - download a default template, change wording, upload; **⚙ Document settings** - change the font, then **Edit master document wording** and change a box | Next Generate uses them; an unknown {{ TAG }} is refused | | |
| D21 | MCA import | **Import from MCA** with a master-data PDF | Fields and directors shown for review; unread fields blank; company selected after saving | | |
| D22 | Search | Top-bar Search: a meeting number or agenda words | Matching meetings across your companies; click opens the register ★ | | |
| D23 | Isolation | As the client, open another company's meeting documents by link | Not found ★ | | |
| D24 | Send the notice | On a Board meeting card click **Draft notice** with the Notice still a Draft; then approve it (maker-checker) and open it again | First time: sending is blocked ("send it for review and have it approved"); after approval: the approved Notice & Agenda is attached (PDF / Word), recipients and missing e-mails listed, covering message editable | | |
| D25 | Notice period | Draft notice for a meeting less than 7 days away, Shorter notice not ticked | Red warning (Sec 173(3) / SS-1 1.3.7); sending needs the extra tick | | |
| D26 | Shorter notice | Tick Shorter notice on the meeting; Draft notice | Each director's own Shorter-Notice Consent is attached to their e-mail (generated if missing) | | |
| D27 | Committee | Draft notice on a committee meeting | Goes to the committee's members; the Acknowledgement of notice form is attached | | |
| D28 | Proof of dispatch | Send; open **Documents** | Notice row shows "Sent <date>: v<n>, x of y" (and who was not reached); Date of notice filled in if it was empty | | |
| D29 | AI off | Switch AI off; Draft notice | Still available, with the standard covering message; with AI on the covering paragraph is written by AI (editable) | | |

