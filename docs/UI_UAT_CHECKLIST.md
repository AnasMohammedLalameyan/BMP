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

## Update company records (popup after a save)

| # | What | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| R1 | Opens by itself | Save a new meeting, then edit one; do the same for a placement, an IPO engagement and an FLA return | The popup opens each time, after any other dialog is closed | | |
| R2 | Filled in | Upload the minutes of a Board meeting that appoints a director (demo file 1.2) and save | Every change ticked, with name, DIN, date and amounts, and the sentence each came from; nothing to type | | |
| R3 | Not now | Close it | The meeting shows "Not yet posted"; the badge opens it again | | |
| R4 | Administrator | Clear one tick; **Confirm and update records** | The ticked ones are posted at once and are in the Database Dashboard; the other stays ★ | | |
| R4a | Anyone else | **Ask for confirmation**; try to confirm it yourself; confirm as another person from Document Reviewer | Own request refused; posted when the other person confirms ★ | | |
| R4b | Missing details | A meeting typed in without the text of its minutes | "Not known: …" under Left out for now; the others can be confirmed without it | | |
| R4c | FLA and IPO | **Company records** on a return with figures, and on an engagement with a share history workbook | Figures, overseas companies and the filing; allotments and transfers. An entry that contradicts the records is held back ★ | | |
| R5 | Return | Return with a note | A note is required; the first person sees who returned it and why | | |
| R6 | Changed meanwhile | Ask; then edit the meeting or the record; try to confirm | Refused until it is asked for again | | |
| R7 | Not held | A meeting with a future date | Changes can be prepared but not asked for | | |
| R8 | Edited afterwards | Change the date or agenda item of a posted meeting | "Edited since posting"; the popup says what is different | | |
| R9 | Nothing to record | Mark a suggestion | It no longer counts; it can be brought back | | |

## Private Placement (stage 1)

| # | What | Steps | Expected | Result | Notes |
|---|---|---|---|---|---|
| P1 | Start | Activities Dashboard > **Private Placement** > **+ New private placement** | Reference PP-<year>-001; 13 steps with due dates counted from the start date; 10 required documents; share capital filled in from the company's record | | |
| P2 | Details | Enter issue price, face value and number; **Work out premium and total**; save; then try a future filing date | Premium and total worked out; the future date is refused under its field | | |
| P3 | Leave unsaved | Change a detail, then click another tab or company | Asked before the change is lost | | |
| P4 | Allottees | Add two allottees, search, edit, remove one | Totals and percentage follow; the company's Shareholders list is unchanged ★ | | |
| P5 | Order and approval | Complete step 2 before step 1; ask for approval of step 1 as a manager, approve as another person | Step 2 is held back; step 1 completes only after approval; the manager cannot approve their own request ★ | | |
| P6 | Dates | Complete a filing step | The actual date is asked for and appears under Details | | |
| P7 | Step edit | Set a person, due date and remarks; then change the issue's start date | Saved; other open steps move, the hand-set date stays | | |
| P8 | Compliance check | Open the tab before and after recording dates | Fail / Check / Pass agree with the client's own dashboard for the same figures | | |
| P9 | Cancel, archive | Set status Cancelled; archive; Show archived; Restore | Its steps leave the bell while cancelled or archived and return on restore | | |
| P10 | Read-only client | Open as the client | Everything readable, no buttons; another company's issue is Not found ★ | | |
| P11 | Statements | Documents > **Answer**; leave one unanswered; then answer all | PAS-4 and the EGM notice cannot be sent for review until all are answered; who answered is shown | | |
| P12 | Draft | Generate each document; Preview, Word, PDF | Figures match Details; missing details print as a line and are listed under the name | | |
| P13 | Letters | Generate PAS-4 and covering letters for all; Download all (ZIP) | One letter per allottee, each naming only that person | | |
| P14 | Changed details | Change the premium, return to Documents | Drafted versions say the details changed; they must be generated again before review | | |
| P15 | Edit in Word | Download, edit, **Upload edited version**; open Versions | A new version; the comparison shows the edit | | |
| P16 | Maker and checker | Send for review; try to approve it yourself; return and approve as another person; Mark signed | Own document refused; a return needs a note; listed in Document Reviewer meanwhile | | |
| P17 | Import a list | Allottees > **Import a list**: Excel, CSV or Word | Columns matched and correctable; unreadable values listed by row, never guessed; nothing saved before **Import** | | |
| P18 | Import again | The same file; then with a changed amount, **Update**; then **Make the list match** | Nobody added twice; blank cells change nothing; removals counted and asked about | | |
| P19 | MCA data | Details > **Check the company against MCA data** | Record and page side by side; only ticked values are saved; another company's page refused | | |
| P20 | Ask to post | **Company records** after step 9 | Problems listed first; shows new and present shareholders, held before and after; the capital summary, MGT-14 and PAS-3 too; an administrator confirms alone, anyone else cannot confirm their own | | |
| P21 | Confirm | Another person: return with a note; then **Confirm and post** | Shareholders, allotments and holdings appear in the Database Dashboard; terms and allottees are locked | | |
| P22 | Describe it | New private placement, or Details: **Describe it instead** | Only what was said is filled in; nothing saved until Create / Save details | | |
| P23 | Suggest from a document | Details > **Suggest from a document**: a valuation report, then a scan | Each value with its words and page; differences and uncertain values not ticked; pages not read are named | | |
| P24 | Ask | **Assistant** > Ask: what is open or late; which checks fail; something not recorded | Answers agree with Checklist and Compliance check; says so when it does not know | | |
| P25 | Covering message | **Assistant** > Covering message, each kind | Polite text without invented facts; dates and amounts are those recorded; nothing is sent | | |
| P26 | AI off | `AI_ENABLED=false`, restart | No AI buttons and no Assistant tab; everything else works | | |

## IPO Due Diligence (stage 1)

| # | Check | Steps | Expected | Pass? | Notes |
|---|---|---|---|---|---|
| I1 | New engagement | **IPO Due Diligence** > New engagement | 35 items under certificates A to E, worded as in the firm's tracker | | |
| I2 | Tracker | Change status, date received, remarks; star an item | Saved at once; Received fills today's date; a date on a pending item marks it received; a future date is refused | | |
| I3 | Files | **Attach file**: upload one, choose a stored one | Opens from the item; status unchanged; also listed under the company's documents | | |
| I4 | Items | Add, reword, remove, put back | Numbers already used are not given to another item | | |
| I5 | Overview | Mark every item of one certificate received or not applicable | That certificate shows "Ready to issue" | | |
| I6 | Follow-ups | **Asked again**; **Received today**; copy the list | Waiting days restart, the first date is kept; the list has only what is outstanding | | |
| I7 | Excel | Download, change it, **Update from Excel**; also the firm's own tracker | Differences are shown first; steps backwards are not ticked; blank cells change nothing | | |
| I8 | Access | Read-only client; another company's user | Client can read, not change; the other user sees nothing | | |
| I9 | Share capital: read | **Share capital** tab, read a real cap table; then a separate transfers workbook | "All … entries are accounted for"; rows to check and figures that do not agree are listed with their rows | | |
| I10 | Allottees in a sentence | **Set allottees** for a bonus issue | Running total against the event; names appear in annexure B | | |
| I11 | Promoters | Mark by hand; read the promoter-group matrix; print a different name | Annexure C lists only promoters; a role set by hand stands | | |
| I12 | Corrected workbook | Read it again under the same name | Replaces the earlier one; roles, names and allottees are kept | | |
| I13 | Certificate | Fill the firm's own certificate and open it in Word | Tables under the right headings; everything else unchanged; [●] left are counted | | |
| I14 | Check the figures | Compare the annexures with a certificate the firm has already issued | Same rows, totals and percentages, or a difference listed in the README's references | | |
| I15 | Match a file | Tracker > **Match a file** with a real paper; tick the right items | Sensible items with words from the file; nothing changes before "Attach to ticked items"; the status changes only where chosen | | |
| I16 | A file that answers nothing | **Match a file** with an unrelated file | "No item could be matched"; nothing is stored | | |
| I17 | Ask | **Assistant** tab: what is outstanding; what an attached file says; something unrelated | Answers name their source and agree with the tracker; the unrelated question is declined | | |
| I18 | Reminder | **Assistant** > Covering message, each kind | Polite wording, the right contact and only outstanding items; nothing is sent | | |
| I19 | AI off | AI_ENABLED=false, restart | No Assistant tab and no "Match a file"; everything else works | | |

## FLA Return (stage 1)

| # | Check | Steps | Expected | Pass? | Notes |
|---|---|---|---|---|---|
| F1 | New return | FLA Return > **+ New return** for a company with foreign shareholders | A draft with the company's details, capital, foreign shareholders and first FDI month where they are recorded; a list of what was filled | | |
| F2 | Financials | Section 2: type a real return's figures | Totals follow as you type; 2.3 and 4.3 agree with the filed return | | |
| F3 | Investors | Section 3: open an investor | 1.1 is worked out from net worth and holding % while blank; a typed amount replaces it; a listed company is asked for the market value | | |
| F4 | Several investors | Add a second investor | Each has its own amounts and the total is shown. **Compare with RBI's form: one block for each, or one for all?** | | |
| F5 | Overseas company | Section 4: add one with its accounts in its currency | 1.1 in rupees agrees with (3.3 ÷ 3.2) × (3.5 × 3.6) ÷ 1,00,000 | | |
| F6 | Checks | Open **Checks**, then **Open** on a line | It goes to the field; sensible messages | | |
| F7 | Ready and filed | Mark ready with errors, then without; mark filed; reopen | Refused while something is to be put right; locked once ready; the filing date is asked for | | |
| F8 | Next year | **Start next year's return** | This year's closing figures are in the previous-year column; current year blank; yearly questions blank | | |
| F9 | Excel | **Excel** on a real return | The firm's layout; can be copied into FLAIR | | |
| F10 | 4.2 | Section 2, 4.2: **Use 3.5** | **Confirm with the firm**: it reports the year's retained profit here, while RBI's wording asks for the balance of the profit and loss account | | |
| F11 | Phone | Open each section on a phone | Tables scroll sideways inside their card | | |
| F12 | Read financial statements | Overview or Section 2: **Read the financial statements**, with a real .xlsx | Each figure shows its line and cell; units and years are right; nothing is saved until **Put ticked figures in the return** | | |
| F13 | Correct a pick | Choose another line, add a second line, change a unit | The figure changes at once | | |
| F14 | Figures already entered | Read a file into a return with figures | They are not ticked, and the present figure is shown | | |
| F15 | Source | Click the blue dot beside a figure, then type over the figure | The dot shows the cell and file; it goes once the figure is changed | | |
| F16 | Overseas company | Section 4, open the company, **Read its accounts** | Amounts in its own currency, in full | | |
| F17 | Last year's Excel | **Upload a file**, with the firm's own file | Closing figures go to the previous-year column; another company's file is pointed out | | |
| F18 | Next file | Read the company's next statements | The lines chosen by hand last time are found again | | |
| F19 | FLAIR letters | **Letters and papers**: fill in the details, save, open each letter as Word and PDF | RBI's wording and layout; the company's letterhead is on when it is stored; what is missing is listed | | |
| F20 | Change request | Add a detail to change, open the letter | Each change is listed, old and new | | |
| F21 | Acknowledgement | Add a real acknowledgement PDF from FLAIR | Year and date are read; another year or company is pointed out; the date is offered in **Mark filed** | | |
| F22 | Nothing due | Add the client's e-mail, **Mark not due** | Refused while the return shows foreign investment at 31 March; otherwise no longer shown as late | | |
| F23 | Ask about a return | **Assistant**: ask what is still to be put right, the net worth, what goes in 4.2, and something unrelated | Short answers with the section they come from; the unrelated question is not answered; no verdict on whether the return is right | | |
| F24 | Lines not found | Read a file with unusual wording, **Look for the lines not found** | Suggestions are marked "AI: check" and none is ticked; figures and cells are right | | |
| F25 | E-mail to the client | **Assistant**: draft each kind of message | The list matches what is missing; it can be edited and copied; nothing is sent | | |
