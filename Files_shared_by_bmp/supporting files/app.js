/* =====================================================================
   BMP & Co, LLP — Board Meeting Management & Drafting System
   app.js  — vanilla JS, fully offline. Sibling of the Private Placement
            and Secretarial Audit apps. Data persists in localStorage.

   Phase 1 focus: document drafting & generators (Notice & Agenda,
   Attendance Sheet, Minutes, Shorter-Notice Consent), a Resolution
   Master library, letterhead / formatting controls, and the supporting
   client + board-meeting repository with an SS-1 / Companies Act 2013
   date & compliance engine.
   ===================================================================== */
(function () {
  "use strict";

  /* =================================================================
     1. UTILITIES
     ================================================================= */
  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let SEQ = Date.parse("2026-01-01");
  const uid = (p) => `${p}_${(SEQ++).toString(36)}${Math.floor(performance.now() % 1000)}`;
  const nowISO = () => new Date().toISOString();

  function fmtDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso); if (isNaN(d)) return "—";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }
  // ISO (YYYY-MM-DD) → DD/MM/YYYY for the date-input display.
  function fmtDMY(iso) { if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return ""; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; }
  function fmtDateLong(iso) {
    if (!iso) return "____________";
    const d = new Date(iso); if (isNaN(d)) return "____________";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" });
  }
  // "8th July 2026" — the firm's minutes/notice date style (ordinal day).
  function fmtDateOrdinal(iso) {
    if (!iso) return "____________";
    const d = new Date(iso); if (isNaN(d)) return "____________";
    return `${ordinal(d.getDate())} ${d.toLocaleDateString("en-IN", { month: "long" })} ${d.getFullYear()}`;
  }
  function fmtDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso); if (isNaN(d)) return "—";
    return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function addDays(iso, days) {
    if (!iso) return "";
    const d = new Date(iso); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10);
  }
  function daysUntil(iso) {
    if (!iso) return null;
    const d = new Date(iso); d.setHours(0,0,0,0);
    const t = new Date(); t.setHours(0,0,0,0);
    return Math.round((d - t) / 86400000);
  }
  function daysBetween(a, b) {
    if (!a || !b) return null;
    const da = new Date(a), db = new Date(b);
    if (isNaN(da) || isNaN(db)) return null;
    return Math.round((db - da) / 86400000);
  }
  function dayName(iso) {
    if (!iso) return "____________";
    const d = new Date(iso); if (isNaN(d)) return "____________";
    return d.toLocaleDateString("en-IN", { weekday: "long" });
  }
  function ordinal(n) {
    n = Number(n) || 0;
    const s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function fmtTime(t) { return t || "____"; }
  function fmtMoney(n) {
    if (n == null || n === "") return "—";
    const v = Number(String(n).replace(/[^0-9.\-]/g, ""));
    if (isNaN(v)) return esc(String(n));
    return "₹ " + v.toLocaleString("en-IN");
  }
  function initials(name) {
    return String(name || "?").split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  }
  function num(v) { const n = Number(v); return isNaN(n) ? 0 : n; }
  function toast(msg, type = "info") {
    const host = $("#toastHost");
    const el = document.createElement("div");
    el.className = `toast ${type}`; el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = "0"; el.style.transform = "translateY(8px)"; }, 2600);
    setTimeout(() => el.remove(), 3000);
  }
  function debounce(fn, ms) { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; }
  function fyOf(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d)) return "________";
    const y = d.getFullYear();
    return (d.getMonth() >= 3 ? y + "-" + String(y + 1).slice(2) : (y - 1) + "-" + String(y).slice(2));
  }
  // The financial year a meeting belongs to, for grouping/labelling. Prefers the FY embedded
  // in the meeting NUMBER (e.g. "01/2026-27" → "2026-27") since that is how the firm identifies
  // a meeting's year; then the stored m.fy; finally the FY derived from its date.
  function meetingFY(m) {
    const fromNo = String((m && m.number) || "").match(/(\d{4}\s*-\s*\d{2})/);
    if (fromNo) return fromNo[1].replace(/\s+/g, "");
    return (m && m.fy) || fyOf(m && m.date);
  }

  /* ---- Standardised time picker (avoids inconsistent manual entry) ---- */
  function parseTime(s) {
    s = String(s || "").trim();
    let m = s.match(/(\d{1,2})[:.](\d{2})\s*([AaPp])\.?\s*[Mm]/);
    if (m) return { h: +m[1], min: m[2], ap: m[3].toUpperCase() + ".M." };
    m = s.match(/(\d{1,2})[:.](\d{2})/);
    if (m) { let h = +m[1]; const ap = h >= 12 ? "P.M." : "A.M."; if (h > 12) h -= 12; if (h === 0) h = 12; return { h, min: m[2], ap }; }
    return null;
  }
  function fmtStdTime(h, min, ap) { return String(h).padStart(2, "0") + ":" + min + " " + ap; }
  const TIME_MINS = ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"];
  function timePickerHTML(id, value, allowBlank) {
    const t = parseTime(value);
    const mins = TIME_MINS.slice(); if (t && !mins.includes(t.min)) { mins.push(t.min); mins.sort(); }
    const hrs = Array.from({ length: 12 }, (_, i) => i + 1);
    const blank = allowBlank && !t;
    return `<span class="flex" style="gap:5px">
      <select id="${id}_h" style="width:auto">${(allowBlank ? `<option value="" ${blank ? "selected" : ""}>--</option>` : "") + hrs.map(h => `<option ${t && t.h === h ? "selected" : ""}>${String(h).padStart(2, "0")}</option>`).join("")}</select>
      <span style="align-self:center">:</span>
      <select id="${id}_m" style="width:auto">${mins.map(mm => `<option ${t && t.min === mm ? "selected" : ""}>${mm}</option>`).join("")}</select>
      <select id="${id}_ap" style="width:auto"><option ${!t || t.ap !== "P.M." ? "selected" : ""}>A.M.</option><option ${t && t.ap === "P.M." ? "selected" : ""}>P.M.</option></select>
    </span>`;
  }
  function readTimePicker(id) { const h = $("#" + id + "_h"); if (!h || h.value === "") return ""; return fmtStdTime(+h.value, $("#" + id + "_m").value, $("#" + id + "_ap").value); }
  function setTimePicker(id, value) { const t = parseTime(value); if (!t) return; const h = $("#" + id + "_h"), mm = $("#" + id + "_m"), ap = $("#" + id + "_ap"); if (h) h.value = String(t.h).padStart(2, "0"); if (mm) { if (![...mm.options].some(o => o.value === t.min)) mm.add(new Option(t.min, t.min)); mm.value = t.min; } if (ap) ap.value = t.ap; }

  // Native <input type="date"> — gives the browser's own segmented dd/mm/yyyy entry (click a
  // segment and type; unfilled segments stay as "dd"/"mm") PLUS the built-in calendar button.
  // Value is ISO (YYYY-MM-DD). The datePicker* helper names are kept so call sites don't change.
  function datePickerHTML(id, value, allowBlank) {
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : "";
    return `<input type="date" id="${id}" class="dpick-native" value="${iso}">`;
  }
  function readDatePicker(id) { const el = $("#" + id); return el ? el.value : ""; }
  function setDatePicker(id, value) { const el = $("#" + id); if (el) el.value = /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : ""; }
  function wireDatePicker() { /* native input needs no wiring */ }

  // Loose date → ISO (handles "5th April 2026", "05/12/2025", "2026-04-05").
  function parseLooseDate(s) {
    s = String(s || "").trim();
    const MON = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    let m = s.match(/(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)[,\s]+(\d{4})/i);   // /i so "8TH JULY 2026" (uppercase ordinal) parses
    if (m) { const mo = m[2].toLowerCase().slice(0, 3); const mi = MON.findIndex(x => x.slice(0, 3) === mo); if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`; }   // full or abbreviated month ("July"/"Jul")
    m = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/); if (m) return `${m[3]}-${String(+m[2]).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`;
    return "";
  }

  // Extract a meeting's particulars from an uploaded Notice / Minutes (for "record past meeting").
  function parseMeetingFromDoc(text) {
    const t = String(text || "").replace(/ /g, " ").replace(/[ \t]+/g, " ");
    const out = {};
    const MON = "January|February|March|April|May|June|July|August|September|October|November|December";
    const DATE = `(\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MON})[a-z]*\\.?\\s+\\d{4}|\\d{1,2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{2,4})`;
    const TIME = `(\\d{1,2}[:.]\\d{2}\\s*[AaPp]\\.?\\s*[Mm])`;
    const CH = `([A-Z][A-Za-z.]*(?:\\s+[A-Z][A-Za-z.]*){0,4})`;   // a Title/CAPS name of up to 5 tokens
    // Strip a leading time-meridian ("A.M./P.M.") and any honorifics that a greedy match caught.
    const stripTitle = (s) => String(s || "").replace(/^\s*[AP]\.?\s?M\.?\s+/i, "").replace(/^(?:(?:Mr|Mrs|Ms|Dr|Shri|Smt|Sri|CA|CS)\.?\s+)+/i, "").replace(/\s+/g, " ").trim();
    let m = t.match(/\b(\d{1,2}\/\d{4}-\d{2})\b/); if (m) out.number = m[1];
    // Meeting date — first "held on / convened on … <date>" that is NOT a "previous BM held on …" reference.
    let mtgDate = "";
    const heldRe = new RegExp(`(held on|convened on|scheduled to be held on|to be held on)([^.]{0,45}?)${DATE}`, "gi");
    let dm;
    while ((dm = heldRe.exec(t))) {
      const before = t.slice(Math.max(0, dm.index - 32), dm.index);
      if (/\b(previous|last|preceding|earlier)\b/i.test(before)) continue;
      const d = parseLooseDate(dm[3]); if (d) { mtgDate = d; break; }
    }
    if (!mtgDate) { const g = t.match(new RegExp(DATE, "i")); if (g) mtgDate = parseLooseDate(g[1]); }
    if (mtgDate) out.date = mtgDate;
    // Start time — the meeting COMMENCED time is authoritative. Minutes typically list
    // "CALLED AT hh:mm" (scheduled/called-to-order) AND "COMMENCED AT hh:mm" (actual start);
    // match "commenced" FIRST so we never pick up the earlier "called at" time. Then fall back
    // to called/convened/etc., then a bare "at <time>", then any time in the document.
    const sM = t.match(new RegExp(`commenced[^0-9\\n]{0,25}?${TIME}`, "i"))
      || t.match(new RegExp(`(?:called to order|convened|begun|opened|called)[^0-9\\n]{0,25}?${TIME}`, "i"))
      || t.match(new RegExp(`\\bat\\s*[:\\-]?\\s*${TIME}`, "i"))
      || t.match(new RegExp(`\\b${TIME}`, "i"));
    const pt = sM ? parseTime(sM[1]) : null; if (pt) out.startTime = fmtStdTime(pt.h, pt.min, pt.ap);
    // End time — "CONCLUDED / CLOSED / ENDED AT <time>".
    const eM = t.match(new RegExp(`(?:concluded|closed|ended|terminated)[^0-9\\n]{0,25}?${TIME}`, "i")); const pe = eM ? parseTime(eM[1]) : null;
    if (pe) out.endTime = fmtStdTime(pe.h, pe.min, pe.ap);
    if (/video conferenc|vc\/oavm|audio.?visual|other audio|\bvc\b|\bavecf\b/i.test(t)) out.mode = "Video Conferencing";
    else if (/physical|in person|took the chair/i.test(t)) out.mode = "Physical";
    // Venue — a specific "situated at / held at <address>", else the registered office (any mention).
    const vm = t.match(/situated at\s+([^.]{6,200}?)(?:,?\s*to transact|\.|\bthrough\b|\bat a shorter\b)/i)
      || t.match(/(?:held|convened|deemed to be held)\s+at\s+((?!a shorter)[^.]{6,200}?)(?:,?\s*to transact|\.|\bthrough\b)/i);
    if (vm && !/registered office/i.test(vm[1])) out.venue = vm[1].replace(/\s+/g, " ").trim();
    else if (/registered office/i.test(t)) out.venue = "Registered Office of the Company";
    // Chairperson — appointed/elected as Chair, took the Chair, chaired by, the Chair was taken by …
    // NM is a name-ish run bounded by clause separators (,;.·newlines) so it can't swallow a
    // neighbouring director's name; cleanName then drops designation words and honorifics.
    const NM = `([A-Z][^.;,·\\n]{1,60}?)`;
    const cleanName = (s) => stripTitle(String(s || "")
      .replace(/\b(?:Managing|Whole-?time|Independent|Nominee|Additional|Executive|Chief|Financial|Company|Secretary|Officer|Director|Chairperson|Chairman|DIN|Promoter)\b/gi, " ")
      .replace(/[^A-Za-z.\s]/g, " ").replace(/\s+/g, " ").trim());
    const cm = t.match(new RegExp(`${NM}\\s*,?\\s+(?:was|were|be|is|being)?\\s*(?:\\w+\\s+){0,2}?(?:appointed|elected|nominated|chosen)\\s+(?:as\\s+)?(?:the\\s+)?Chair(?:person|man)?`, "i"))
      || t.match(new RegExp(`the Chair(?:person|man)?\\s+(?:of the meeting\\s+)?was taken by\\s+${NM}`, "i"))
      || t.match(new RegExp(`chaired by\\s+${NM}`, "i"))
      || t.match(new RegExp(`${NM}\\s+(?:took the Chair|occupied the Chair|chaired the meeting|was in the Chair)`, "i"));
    if (cm) out.chairName = cleanName(cm[1]);
    // Notice signatory — the person who signs. Handles: "<Name> <Designation> (DIN…", a name
    // just before "(DIN" / "(CS Membership Number", and a name on the line above a designation.
    const DESIG = "Managing Director|Whole-?time Director|Independent Director|Nominee Director|Additional Director|Executive Director|Designated Partner|Company Secretary|Chief Executive Officer|Chief Financial Officer|Director";
    const SIGNM = "([A-Z][A-Za-z.]*(?:\\s+[A-Z][A-Za-z.]*){1,4})";   // allows single-letter initials (e.g. "Sandeep K V")
    const cleanSig = (s) => stripTitle(String(s || "").replace(/^.*\b(?:PRIVATE|PUBLIC|LIMITED|LLP)\b\.?\s*/i, "").replace(/\b(?:Director|Managing|Whole-?time|Independent|Nominee|Additional|Executive|Company|Secretary|Chief|Officer|Financial|Designated|Partner)\b/gi, " ").replace(/\s{2,}/g, " ").trim());
    const sigM = t.match(new RegExp(`${SIGNM}\\s*[\\r\\n(]+\\s*\\(?\\s*(?:CS\\s+Membership|Membership\\s+Number)`, "i"))   // "<Name> (CS Membership Number…"
      || t.match(new RegExp(`${SIGNM}\\s+(?:${DESIG})\\s*\\(?\\s*DIN`, "i"))                                              // "<Name> Director (DIN…"
      || t.match(new RegExp(`${SIGNM}\\s*[\\r\\n]+\\s*(?:${DESIG})\\b`, "i"))                                             // "<Name>\nDirector"
      || t.match(new RegExp(`(?:for and on behalf of|by order of the board)[\\s\\S]{0,260}?${SIGNM}\\s*\\(?\\s*DIN`, "i"));
    if (sigM) out.signatoryName = cleanSig(sigM[1]);
    // Notice issued date — "Date:/Dated: <date>".
    const nd = t.match(new RegExp(`\\b(?:Dated|Date)\\s*[:\\-]?\\s*${DATE}`, "i"));
    if (nd) out.noticeDate = parseLooseDate(nd[1]);
    if (/shorter notice/i.test(t)) out.shorterNotice = true;
    // Attendance regions — matched against the director list at import (handles tables + abbreviations).
    // NOTE: do NOT terminate on "chairman/chairperson" — those words appear as a designation
    // INSIDE the present table and would truncate it, dropping every director listed after.
    // Stop at the next section heading ("IN ATTENDANCE", "LEAVE OF ABSENCE") or the first
    // numbered agenda item (e.g. "1. APPOINTMENT OF …").
    const PRES_END = "(?:in attendance|by invitation|leave of absence|\\bappointment of\\b|\\bnoting of\\b|\\bquorum\\b|\\n\\s*\\d+[.\\)]\\s|$)";
    const presM = t.match(new RegExp(`(?:board of\\s+)?(?:directors?|members)\\s+(?:physically\\s+|virtually\\s+|present\\s+|who were\\s+|were\\s+)?present\\s*:?\\s*([\\s\\S]{0,900}?)${PRES_END}`, "i"))
      || t.match(new RegExp(`\\bpresent\\s*:\\s*([\\s\\S]{0,900}?)${PRES_END}`, "i"));
    if (presM) out.presentRegion = presM[1].replace(/\s+/g, " ").trim();
    const attM = t.match(/(?:in attendance|by invitation)\s*:?\s*([\s\S]{0,500}?)(?:leave of absence|\bappointment of\b|\bnoting of\b|\bquorum\b|\n\s*\d+[.\)]\s|$)/i);
    if (attM) out.attendanceRegion = attM[1].replace(/\s+/g, " ").trim();   // KMPs / invitees (CS etc.)
    const lvM = t.match(/leave of absence[\s\S]{0,180}?(?:granted to|to)\s+([\s\S]{2,140}?)\s+(?:for\b|,?\s*with the permission)/i);
    if (lvM) out.leaveRegion = lvM[1].replace(/\s+/g, " ").trim();
    // Doc-type hint so several uploads can be merged with the right precedence.
    if (/minutes of the/i.test(t)) out.docType = "minutes";
    else if (/notice is hereby|to transact the following business/i.test(t)) out.docType = "notice";
    // Agenda — prefer resolution-aware blocks (title + preamble + RESOLVED text) so uploaded
    // Notices/Minutes bring their resolutions across; fall back to heading-only extraction.
    const resItems = parseResolutionBlocks(text);
    out.agenda = resItems.length
      ? resItems.map(r => ({ title: r.title, type: classifyAgenda(r.title), preamble: r.preamble || "", resolution: r.resolution || "", apply: true }))
      : extractAgendaItems(text);
    return out;
  }

  /* =================================================================
     2. DB LAYER — localStorage persistence
     ================================================================= */
  const KEY = "bmp_bmms_v1";
  let DB = null;

  function defaultDocSettings() {
    // 11 pt Times New Roman is the firm's standard body size (changeable under ⚙ Document settings).
    return { headerImg: "", footerImg: "", font: "Times New Roman", fontSize: 11, lineHeight: 1.5, margin: 18,
             place: "Bengaluru" };
  }
  function load() {                       // localStorage path (single-user / fallback)
    try { DB = JSON.parse(localStorage.getItem(KEY)); } catch (e) { DB = null; }
    if (!DB) DB = seed();
    normalizeDB();
  }
  // Strip MCA metadata noise (dates, DIN, designation keywords, appointment type) that sometimes
  // lands in the name field when the PDF column order differs from the expected Sr/DIN/Name/Desig layout.
  function cleanMcaDirectorName(raw) {
    let n = String(raw || "")
      .replace(/\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/g, " ")     // 01/04/2020
      .replace(/\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}\b/gi, " ")  // 01 April 2020
      .replace(/\b\d{8}\w*/g, " ")                               // DIN (8 digits) possibly fused with text
      .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, " ")                  // PAN
      .replace(/\b(?:Promoter|Professional|Non-?professional|Executive|Non-?executive|Active|Compliance|Yes|No)\b/gi, " ")
      // MCA column-header labels that can leak into the first row
      .replace(/\b(?:Date of Appointment|Date of Cessation|Date of appointment|Beneficial Interest|Designation|DIN\s*\/?\s*PAN|Sr\.?\s*No\.?|Name)\b/gi, " ")
      .replace(/\b(?:Chairperson\s*(?:&|and)\s*Managing\s+Director|Managing\s+Director|Whole-?time\s+Director|Independent\s+Director|Nominee\s+Director|Additional\s+Director|Executive\s+Director|Designated\s+Partner|Company\s+Secretary|Chief\s+Executive\s+Officer|Chief\s+Financial\s+Officer|Manager|Director|CEO|CFO|CS)\b/gi, " ")
      .replace(/[^A-Za-z.\s'&-]/g, " ")                          // drop stray digits / punctuation
      .replace(/(^|\s)[-–—]+(?=\s|$)/g, " ")                     // drop standalone dashes (empty cessation/category cells)
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s.-]+|[\s.-]+$/g, "")
      .trim();
    return n.length >= 3 ? n : String(raw || "").replace(/[^A-Za-z.\s'&-]/g, " ").replace(/\s{2,}/g, " ").trim();
  }
  // Normalise an MCA designation string to the firm's wording (covers directors AND KMPs).
  function normaliseDesig(s) {
    const t = String(s || "").trim();
    if (/chairperson|chairman/i.test(t) && /managing/i.test(t)) return "Chairperson & Managing Director";
    if (/managing\s+director/i.test(t)) return "Managing Director";
    if (/whole\s*-?\s*time/i.test(t)) return "Whole-time Director";
    if (/independent/i.test(t)) return "Independent Director";
    if (/nominee/i.test(t)) return "Nominee Director";
    if (/additional/i.test(t)) return "Additional Director";
    if (/designated\s+partner/i.test(t)) return "Designated Partner";
    if (/chief\s+executive|(^|\b)ceo\b/i.test(t)) return "Chief Executive Officer";
    if (/chief\s+financial|(^|\b)cfo\b/i.test(t)) return "Chief Financial Officer";
    if (/company\s+secretary|(^|\b)cs\b/i.test(t)) return "Company Secretary";
    if (/\bmanager\b/i.test(t)) return "Manager";
    if (/director/i.test(t)) return "Director";
    return t || "Director";
  }

  function normalizeDB() {
    if (!DB.docSettings) DB.docSettings = defaultDocSettings();
    if (!DB.resolutions) DB.resolutions = [];
    if (!DB.audit) DB.audit = [];
    if (!DB.notifications) DB.notifications = [];
    DB.migrations = DB.migrations || {};
    // The firm's standard body size is 11 pt — move the old 12 pt default across once. A size the
    // firm has deliberately chosen (anything other than the old default) is left alone, and the
    // size stays editable under ⚙ Document settings afterwards.
    // The firm's Admin is Varsha Chopra. This runs in the app (not just in the shared data file)
    // so a browser in "Local only" mode — which never pulls the server copy — is corrected too.
    if (!DB.migrations.adminNameChopra) {
      DB.migrations.adminNameChopra = true;
      (DB.users || []).forEach(u => { if (u && u.name === "Varsha Bharadwaj") u.name = "Varsha Chopra"; });
      (DB.audit || []).forEach(e => { if (e && e.userName === "Varsha Bharadwaj") e.userName = "Varsha Chopra"; });
    }
    if (!DB.migrations.docSize11) {
      DB.migrations.docSize11 = true;
      if (DB.docSettings && (+DB.docSettings.fontSize === 12 || !DB.docSettings.fontSize)) DB.docSettings.fontSize = 11;
    }
    // dirCleanV3 — runs once, then the flag prevents it from re-running on every load.
    if (!DB.migrations.dirCleanV3) {
      DB.migrations.dirCleanV3 = true;
      (DB.companies || []).forEach(c => {
        const fixed = [];
        (c.directors || []).forEach(d => {
          if (!d.name) { fixed.push(d); return; }
          const hasMcaNoise = /\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}\b/.test(d.name) || /\bProfessional\b/i.test(d.name);
          if (hasMcaNoise) {
            // Split on embedded DIN boundaries: text0, DIN1, text1, DIN2, text2 ...
            const parts = d.name.split(/\s*\b(\d{8})\w*\s*/);
            const firstName = cleanMcaDirectorName(parts[0] || "");
            if (firstName.length >= 3) fixed.push({ ...d, name: firstName });
            for (let i = 1; i + 1 < parts.length; i += 2) {
              const din = parts[i], nm = cleanMcaDirectorName(parts[i + 1] || "");
              if (nm.length >= 3) fixed.push({ id: uid("d"), name: nm, din, designation: d.designation || "Director", email: "" });
            }
            if (!fixed.some(x => x.id === d.id)) fixed.push({ ...d, name: cleanMcaDirectorName(d.name) });
          } else if (/^[A-Z][A-Z ]+\s+\d+\s+[A-Z]/.test(d.name)) {
            // Already-cleaned merged name with MCA row-number separator (e.g. "TIM ULMER 2 WILLIAM GRANT 3")
            const segs = d.name.split(/\s+\d+\s+/).map(s => s.replace(/\s+\d+\s*$/, "").trim()).filter(s => s.length >= 3);
            if (segs.length >= 2) {
              fixed.push({ ...d, name: segs[0] });
              segs.slice(1).forEach(nm => fixed.push({ id: uid("d"), name: nm, din: "", designation: d.designation || "Director", email: "" }));
            } else { fixed.push(d); }
          } else {
            fixed.push(d);
          }
        });
        c.directors = fixed;
      });
    }
    // dirPromoterClean — strip the stray "Promoter" token that older MCA imports fused
    // into director names (e.g. "AJAYKUMAR VAGHANI Promoter"). Runs once.
    if (!DB.migrations.dirPromoterClean) {
      DB.migrations.dirPromoterClean = true;
      (DB.companies || []).forEach(c => (c.directors || []).forEach(d => {
        if (d.name && /\bpromoter\b/i.test(d.name)) {
          d.name = d.name.replace(/\bpromoter\b/gi, " ").replace(/\s{2,}/g, " ").trim();
        }
      }));
    }
  }
  function save() {                       // local cache always; shared server too when connected
    try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {}
    Net.pushSoon();
  }

  /* ---- Per-device login session — NEVER shared (each user signs in on their own device) ---- */
  const SKEY = "bmp_bmms_session";
  let SESSION = null;
  function loadSession() { try { SESSION = JSON.parse(localStorage.getItem(SKEY)); } catch (e) { SESSION = null; } }
  function saveSession() { try { SESSION ? localStorage.setItem(SKEY, JSON.stringify(SESSION)) : localStorage.removeItem(SKEY); } catch (e) {} }

  /* ---- Shared-server sync — active only when the app is opened via serve-bm.ps1 ----
     Every client reads/writes ONE copy of the data on the server, so all users see
     each other's changes. Opened any other way (e.g. double-click), the app silently
     falls back to this browser's localStorage with no change in behaviour. */
  const Net = {
    enabled: false, rev: 0, wasEmpty: false, _t: null, _busy: false, _poll: null,
    async init() {
      try {
        const r = await fetch("api/data", { cache: "no-store" });
        if (!r.ok) return false;
        this.enabled = true;
        this.rev = parseInt(r.headers.get("X-Data-Rev") || "0", 10) || 0;
        const txt = (await r.text()).trim();
        this.wasEmpty = !txt;
        if (txt) { try { DB = JSON.parse(txt); } catch (e) { DB = null; } } else DB = null;
        return true;
      } catch (e) { return false; }     // no server → fall back to localStorage
    },
    pushSoon() { if (!this.enabled) return; clearTimeout(this._t); this._t = setTimeout(() => this.push(), 500); },
    async push() {
      if (!this.enabled) return;
      if (this._busy) { this.pushSoon(); return; }
      this._busy = true;
      try {
        const r = await fetch("api/data", { method: "POST", headers: { "Content-Type": "application/json", "X-Base-Rev": String(this.rev) }, body: JSON.stringify(DB) });
        if (r.status === 409) {                       // another user saved first — take theirs
          this.rev = parseInt(r.headers.get("X-Data-Rev") || "0", 10) || this.rev;
          const txt = (await r.text()).trim();
          if (txt) { try { DB = JSON.parse(txt); normalizeDB(); } catch (e) {} }
          try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {}
          toast("Another user just saved — reloaded the latest data. Re-apply your last change if needed.", "info");
          try { render(); } catch (e) {}
        } else if (r.ok) {
          this.rev = parseInt(r.headers.get("X-Data-Rev") || "0", 10) || (this.rev + 1);
        }
      } catch (e) { /* server unreachable — local cache keeps the change; next save retries */ }
      this._busy = false;
    },
    async poll() {
      if (!this.enabled || this._busy) return;
      if (document.querySelector("#modalOverlay:not([hidden])")) return;          // don't interrupt an open form
      const ae = document.activeElement;
      if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;   // user is typing
      try {
        const r = await fetch("api/rev", { cache: "no-store" }); if (!r.ok) return;
        const j = await r.json();
        if (j.rev !== this.rev) {                     // someone else changed it — pull & redraw
          const d = await fetch("api/data", { cache: "no-store" });
          this.rev = parseInt(d.headers.get("X-Data-Rev") || j.rev, 10) || j.rev;
          const txt = (await d.text()).trim();
          if (txt) { DB = JSON.parse(txt); normalizeDB(); try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {} try { render(); } catch (e) {} }
        }
      } catch (e) { /* ignore poll blip */ }
    },
    start() { if (this.enabled && !this._poll) this._poll = setInterval(() => this.poll(), 4000); }
  };

  async function initData() {
    if (await Net.init()) {                // shared server is present
      if (!DB) DB = seed();                // server empty → seed it once
      normalizeDB();
      if (Net.wasEmpty) Net.push();        // initialise the shared store
      Net.start();
    } else {
      load();                              // localStorage (single-user) fallback
    }
    try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {}
    updateConnStatus();
  }
  // Show whether the app is on the SHARED server (all browsers/users see the same data)
  // or LOCAL-ONLY (this browser's storage). This removes the silent confusion where a
  // second browser opened via file:// showed an empty, separate dataset.
  function updateConnStatus() {
    const el = document.getElementById("connStatus");
    if (!el) return;
    if (Net.enabled) {
      el.textContent = "● Shared";
      el.className = "conn-status ok";
      el.title = "Connected to the shared server — every browser and user sees the same data and each other's changes.";
    } else {
      el.textContent = "● Local only";
      el.className = "conn-status warn";
      el.title = "This browser is NOT connected to the shared server, so its data is private to this browser. Open the app via the server URL (e.g. http://192.168.20.2:8787/) — not by double-clicking the file — so everyone shares one dataset.";
    }
  }

  /* =================================================================
     3. AUTH + RBAC
     ================================================================= */
  // Roles loosely follow the firm's maker / checker hierarchy.
  const PERMS = {
    manageUsers: ["Admin"],
    resetData:   ["Admin"],
    editClient:  ["Admin", "Partner", "Manager", "Associate", "Trainee"],
    deleteClient:["Admin", "Partner", "Manager"],
    editMeeting: ["Admin", "Partner", "Manager", "Associate", "Trainee"],
    draft:       ["Admin", "Partner", "Manager", "Associate", "Trainee"],
    docSettings: ["Admin", "Partner", "Manager"],
    viewAudit:   ["Admin", "Partner", "Manager"],
  };
  function currentUser() {
    if (!SESSION) return null;
    return DB.users.find(u => u.id === SESSION.userId) || null;
  }
  function can(action) {
    const u = currentUser();
    if (!u) return false;
    const allowed = PERMS[action];
    return !!allowed && allowed.includes(u.role);
  }
  // One shared firm password for everyone. Members sign in with their own
  // @bmpandco.com email; first sign-in auto-creates their account.
  const FIRM_PASSWORD = "BMP@123";
  const FIRM_DOMAIN = "@bmpandco.com";
  // Turn an email's local part into a readable display name ("john.doe" → "John Doe").
  function nameFromEmail(email) {
    const local = String(email).split("@")[0] || "";
    const n = local.split(/[._-]+/).filter(Boolean)
      .map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(" ");
    return n || email;
  }
  function login(email, password, remember) {
    email = String(email || "").toLowerCase().trim();
    if (!email) return { ok: false, msg: "Enter your email address." };
    if (!email.endsWith(FIRM_DOMAIN)) return { ok: false, msg: "Use your " + FIRM_DOMAIN + " email address." };
    if (password !== FIRM_PASSWORD) return { ok: false, msg: "Incorrect firm password." };
    let u = DB.users.find(x => x.email.toLowerCase() === email);
    if (u && u.active === false) return { ok: false, msg: "This account is disabled. Contact your administrator." };
    if (!u) {
      // Self-registration — create the member's account on first sign-in.
      u = { id: uid("u"), name: nameFromEmail(email), email, role: "Associate", active: true, createdAt: nowISO(), selfRegistered: true };
      DB.users.push(u);
      SESSION = { userId: u.id, sid: uid("sess"), loginAt: nowISO(), remember: !!remember };
      saveSession();
      audit("New member registered", { entity: "User", ref: email, newValue: "Role: Associate" });
      save();
      return { ok: true, created: true };
    }
    SESSION = { userId: u.id, sid: uid("sess"), loginAt: nowISO(), remember: !!remember };
    saveSession();
    audit("User signed in", { entity: "Session" });
    return { ok: true };
  }
  function logout() { audit("User signed out", { entity: "Session" }); SESSION = null; saveSession(); }
  function userName(id) { const u = DB.users.find(u => u.id === id); return u ? u.name : "—"; }

  /* =================================================================
     4. AUDIT ENGINE  (append-only)
     ================================================================= */
  // Best-effort current client for an audit entry: an explicit companyId, else the client/meeting
  // currently being viewed — so the trail can show WHICH client the action was on.
  function auditCompanyId() {
    if (state.companyId) return state.companyId;
    if (state.meetingId) { const m = DB.meetings.find(x => x.id === state.meetingId); return m ? m.companyId : null; }
    return null;
  }
  function audit(action, opts = {}) {
    const u = currentUser();
    DB.audit.push({
      id: uid("aud"), ts: nowISO(),
      userId: u ? u.id : null, userName: u ? u.name : "System", userRole: u ? u.role : "System",
      action, entity: opts.entity || "", ref: opts.ref || "",
      companyId: opts.companyId != null ? opts.companyId : auditCompanyId(),
      oldValue: opts.oldValue != null ? String(opts.oldValue) : "",
      newValue: opts.newValue != null ? String(opts.newValue) : "",
      sid: SESSION ? SESSION.sid : "—",
    });
    save();
  }
  function notify(text, level, ref) {
    DB.notifications.unshift({ id: uid("ntf"), ts: nowISO(), text, level: level || "info", ref: ref || "", read: false });
  }

  /* =================================================================
     5. REPOSITORY HELPERS
     ================================================================= */
  const getCompany = (id) => DB.companies.find(c => c.id === id) || null;
  const getMeeting = (id) => DB.meetings.find(m => m.id === id) || null;
  // Board meetings ONLY — committee meetings are excluded so board numbering, first-BM-of-FY,
  // the 120-day gap and "previous Board Meeting" references never mix with committee meetings.
  const companyMeetings = (cid) => DB.meetings.filter(m => m.companyId === cid && !isCmtMtg(m))
    .slice().sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  /* ---- Committee meetings (Sec 177/178/135 committees of the Board; SS-1 applies mutatis mutandis) ---- */
  function isCmtMtg(m) { return !!(m && m.kind === "Committee"); }
  function getCommittee(c, id) { return ((c && c.committees) || []).find(k => k.id === id) || null; }
  function committeeOf(c, m) { return m ? getCommittee(c, m.committeeId) : null; }
  function cmtName(c, m) { return (m && m.committeeName) || (committeeOf(c, m) || {}).name || "Committee"; }
  // Committee members — directors of the company who are on the committee (a committee of the
  // Board consists of directors; the CS/invitees attend separately).
  function cmtMembers(c, m) {
    const k = committeeOf(c, m);
    const ids = k ? (k.memberIds || []) : [];
    const members = ids.map(id => director(c, id)).filter(Boolean);
    return members.length ? members : (c && c.directors || []).filter(isBoardDirector);
  }
  // SS-1 para 3.5: quorum for a Committee meeting is as specified by the Board; in the absence of
  // such stipulation, the presence of ALL the members of the Committee is necessary.
  function cmtQuorum(c, m) {
    const k = committeeOf(c, m);
    const n = cmtMembers(c, m).length;
    const q = k && Number(k.quorumNum);
    return q > 0 ? Math.min(q, Math.max(n, 1)) : Math.max(n, 1);
  }
  function mtgQuorum(c, m) { return isCmtMtg(m) ? cmtQuorum(c, m) : quorum(c); }
  // Meetings of ONE committee of a company, chronological.
  const committeeMeetings = (cid, cmtId) => DB.meetings
    .filter(m => m.companyId === cid && isCmtMtg(m) && (!cmtId || m.committeeId === cmtId))
    .slice().sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  function directorName(company, did) { const d = (company.directors || []).find(x => x.id === did); return d ? d.name : "—"; }
  function director(company, did) { return (company.directors || []).find(x => x.id === did) || null; }
  // Fuzzy name match that tolerates abbreviations/initials, e.g. "V S Mahadevan" ↔
  // "Venganellur Subramaniam Mahadevan" (surname must match; given names match by initial,
  // prefix, or full, in order, allowing an omitted middle name).
  function namesMatch(a, b) {
    const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z\s]/g, " ").replace(/\s+/g, " ").trim();
    a = norm(a); b = norm(b);
    if (!a || !b) return false;
    if (a === b) return true;
    const ta = a.split(" "), tb = b.split(" ");
    if (ta[ta.length - 1] !== tb[tb.length - 1]) return false;   // surname must match
    const seq = (short, full) => {
      let i = 0, j = 0;
      while (i < short.length && j < full.length) {
        const s = short[i], f = full[j];
        if (s === f || f.startsWith(s) || s.startsWith(f)) { i++; j++; }
        else { j++; }                                            // skip an omitted middle name
      }
      return i === short.length;
    };
    const ga = ta.slice(0, -1), gb = tb.slice(0, -1);
    return seq(ga, gb) || seq(gb, ga);
  }
  // Does a director's name appear in a block of text (e.g. the "Directors Present" region)?
  // Matches the full name OR its initials-abbreviation ("V S Mahadevan" for a full name).
  function nameAppearsIn(fullName, region) {
    const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z\s]/g, " ").replace(/\s+/g, " ").trim();
    const R = norm(region); const toks = norm(fullName).split(" ").filter(Boolean);
    if (!R || !toks.length) return false;
    const surname = toks[toks.length - 1];
    if (toks.length === 1) return new RegExp("\\b" + surname + "\\b").test(R);
    const nonsur = toks.slice(0, -1);
    const full = toks.join("\\s+");
    const abbr = nonsur.map(w => w[0]).join("\\s*\\.?\\s*") + "\\s*\\.?\\s*" + surname;  // full name → "V S MAHADEVAN"
    // Symmetric match: each fore-name token matches its full word OR its initial, and a stored
    // single-letter initial matches a full fore-name — so "V S Mahadevan" (stored) also finds
    // "Venganellur Subramaniam Mahadevan" in the table, and vice-versa.
    const expand = nonsur.map(w => w.length === 1 ? w + "[A-Za-z]*" : "(?:" + w + "|" + w[0] + ")").join("\\s*\\.?\\s*") + "\\s*\\.?\\s*" + surname;
    return new RegExp(full).test(R) || new RegExp(abbr).test(R) || new RegExp(expand).test(R);
  }
  // Find a director/KMP by (possibly abbreviated) name.
  function directorByName(company, name) {
    if (!name) return null;
    const dirs = (company && company.directors) || [];
    return dirs.find(d => (d.name || "").toLowerCase() === name.toLowerCase()) || dirs.find(d => namesMatch(d.name, name)) || null;
  }
  // A board director (counts toward strength/quorum) — NOT a KMP (Company Secretary / CEO / CFO / Manager).
  function isBoardDirector(d) { const g = ((d && d.designation) || "").trim(); return !g || (/director|designated partner/i.test(g)); }
  function quorum(company) {
    // Section 174(1): one-third of total strength or two directors, whichever is higher — directors only.
    const n = (company.directors || []).filter(isBoardDirector).length;
    return Math.max(2, Math.ceil(n / 3));
  }
  // Present count for quorum — only directors present (KMPs/invitees don't count toward quorum).
  function presentCount(m) {
    const c = getCompany(m.companyId);
    return (m.attendance || []).filter(a => a.present && !a.leave).filter(a => { const d = c && director(c, a.directorId); return d ? isBoardDirector(d) : true; }).length;
  }

  /* =================================================================
     6. DATE & COMPLIANCE ENGINE (Companies Act 2013 + SS-1)
     ================================================================= */
  // Derived statutory dates that hang off a board meeting.
  function bmDates(m) {
    // For a COMMITTEE meeting the peer set is that committee's own meetings (its "previous
    // meeting" is the committee's, and Sec 173(1)'s 120-day gap / next-due does not apply).
    const isCmt = isCmtMtg(m);
    const meetings = isCmt ? committeeMeetings(m.companyId, m.committeeId) : companyMeetings(m.companyId);
    const idx = meetings.findIndex(x => x.id === m.id);
    // Previous Board Meeting = the most recent one for this company actually dated before this
    // meeting (falls back to the position-based previous). Used to fill the "minutes of the
    // previous Board Meeting held on …" wording in the Notice and Minutes.
    let prev = idx > 0 ? meetings[idx - 1] : null;
    const earlier = meetings.filter(x => x.id !== m.id && x.date && (!m.date || x.date < m.date));
    if (earlier.length) prev = earlier[earlier.length - 1];
    return {
      prev,
      noticeDue: m.date ? addDays(m.date, -7) : "",            // s.173(3) / SS-1 1.3.7: >= 7 days notice
      draftMinutesCirc: m.date ? addDays(m.date, 15) : "",     // SS-1 7.3.1: within 15 days
      minutesEntry: m.date ? addDays(m.date, 30) : "",         // s.118 / SS-1 7.4: within 30 days
      nextDue: !isCmt && m.date ? addDays(m.date, 110) : "",   // s.173(1) board only: limit 120 days — firm keeps a 110-day buffer
      gapFromPrev: !isCmt && prev ? daysBetween(prev.date, m.date) : null,
    };
  }
  // Returns Pass / Warn / Fail / Note compliance findings for a meeting.
  function bmCompliance(m) {
    if (isCmtMtg(m)) return cmtCompliance(m);
    const c = getCompany(m.companyId);
    const d = bmDates(m);
    const out = [];
    const push = (status, title, detail, ref) => out.push({ status, title, detail, ref });

    // Notice period
    if (m.shorterNotice) {
      push("note", "Meeting convened at shorter notice",
        "At least one Independent Director must be present; if absent, decisions are final only on ratification by an ID. A consent to shorter notice should be on record.",
        "Sec 173(3) proviso · SS-1 1.3.7");
    } else if (m.noticeDate && m.date) {
      const gap = daysBetween(m.noticeDate, m.date);
      if (gap == null) push("note", "Notice date not set", "Enter the notice date to verify the 7-day notice period.", "Sec 173(3)");
      else if (gap >= 7) push("pass", "Notice period satisfied", `Notice issued ${fmtDate(m.noticeDate)} — ${gap} days before the meeting (≥ 7 days).`, "Sec 173(3)");
      else push("fail", "Notice period short", `Only ${gap} day(s) between notice and meeting; 7 days' notice required unless convened as a shorter-notice meeting.`, "Sec 173(3) · SS-1 1.3.7");
    } else {
      push("warn", "Notice date missing", "Record the date the notice was issued to confirm the 7-day notice period.", "Sec 173(3)");
    }

    // Gap from previous meeting — statutory limit 120 days; firm keeps a 110-day buffer.
    if (d.prev) {
      if (d.gapFromPrev != null && d.gapFromPrev > 110)
        push("fail", "Gap between meetings exceeds 110 days", `${d.gapFromPrev} days since the previous meeting (${fmtDate(d.prev.date)}). The firm target is 110 days (statutory limit 120) between two consecutive Board meetings.`, "Sec 173(1) · SS-1 2.2");
      else if (d.gapFromPrev != null)
        push("pass", "Gap within 110 days", `${d.gapFromPrev} days since the previous meeting (${fmtDate(d.prev.date)}).`, "Sec 173(1)");
    } else {
      push("note", "No previous meeting on record", "The 110-day gap check needs an earlier meeting for this client.", "Sec 173(1)");
    }

    // Quorum
    if (c) {
      const q = quorum(c), p = presentCount(m);
      if (m.status === "Scheduled" && p === 0)
        push("note", `Quorum required: ${q} director(s)`, "Mark attendance after the meeting to confirm quorum was present.", "Sec 174(1)");
      else if (p >= q)
        push("pass", "Quorum present", `${p} director(s) present — quorum is ${q} (one-third of strength or two, whichever higher).`, "Sec 174(1)");
      else
        push("fail", "Quorum not met", `Only ${p} present; quorum is ${q}. Resolutions passed without quorum are void.`, "Sec 174(1)");
    }

    // Minutes timelines — compare the ACTUAL recorded date (Compliance tab) to the statutory due date.
    const log = m.complianceLog || {};
    if (m.date) {
      const circDue = daysUntil(d.draftMinutesCirc);
      if (log.circulated) {
        if (d.draftMinutesCirc && log.circulated > d.draftMinutesCirc)
          push("fail", "Draft minutes circulated late", `Circulated ${fmtDate(log.circulated)} — the 15-day limit was ${fmtDate(d.draftMinutesCirc)}.`, "SS-1 7.3.1");
        else push("pass", "Draft minutes circulated in time", `Circulated ${fmtDate(log.circulated)} (limit ${fmtDate(d.draftMinutesCirc)}).`, "SS-1 7.3.1");
      } else {
        push("note", "Draft minutes circulation", `Circulate draft minutes to all directors within 15 days — by ${fmtDate(d.draftMinutesCirc)}${circDue != null && circDue < 0 ? " (overdue)" : ""}. Record the actual date below.`, "SS-1 7.3.1");
      }
      if (log.signed) {
        if (d.minutesEntry && log.signed > d.minutesEntry)
          push("fail", "Minutes signed late", `Entered & signed ${fmtDate(log.signed)} — the 30-day limit was ${fmtDate(d.minutesEntry)}.`, "Sec 118 · SS-1 7.4");
        else push("pass", "Minutes entered & signed in time", `Entered & signed ${fmtDate(log.signed)} (limit ${fmtDate(d.minutesEntry)}).`, "Sec 118 · SS-1 7.4");
      } else {
        push("note", "Minutes entry & signing", `Minutes to be entered and signed within 30 days — by ${fmtDate(d.minutesEntry)}. Record the actual date below.`, "Sec 118 · SS-1 7.4");
      }
    }

    // Disclosure of interest (first meeting of FY) — passes once the actual date is recorded.
    if (log.disclosures)
      push("pass", "Directors' disclosure of interest placed", `Form MBP-1 disclosures placed on ${fmtDate(log.disclosures)}.`, "Sec 184(1) · Rule 9");
    else
      push("note", "Directors' disclosure of interest", "Confirm Form MBP-1 disclosures of interest are placed (at the first Board meeting of the FY and on any change). Record the actual date below.", "Sec 184(1) · Rule 9");

    return out;
  }
  function complianceSummary(m) {
    const r = bmCompliance(m);
    return {
      fail: r.filter(x => x.status === "fail").length,
      warn: r.filter(x => x.status === "warn").length,
      pass: r.filter(x => x.status === "pass").length,
    };
  }

  /* =================================================================
     7. RESOLUTION MASTER (built-in suggestions)
     ================================================================= */
  // Each: category, title, type (Resolution / Noting), and a body template
  // using {{tokens}} resolved from company + meeting context.
  // Smart title-case sets (used by smartTitleCase below) — declared here so the docket merge
  // that title-cases imported resolution titles can run at module-init without a TDZ error.
  const TC_UPPER = new Set(["LLP", "LLC", "CIN", "PAN", "GST", "TAN", "OPC", "INDIA", "RBI", "SEBI", "IT", "BPO", "KPO", "USA", "UK", "UAE", "HUF", "AOP", "NRI", "FDI", "NBFC", "IFSC", "MSME"]);
  const TC_LOWER = new Set(["and", "of", "the", "for", "in", "at", "on", "to", "&", "a", "an", "or", "with", "by"]);
  const RESOLUTION_MASTER_BUILTIN = [
    { cat: "Routine", title: "Grant of Leave of Absence", type: "Noting",
      preamble: "The Board shall consider and grant leave of absence to the Director(s) who has/have intimated the Board of their inability to attend the Meeting.",
      body: "Leave of absence was granted to the Director(s) who had expressed their inability to attend the Meeting, with the permission of the Board." },
    { cat: "Routine", title: "Confirmation of Minutes of the previous Board Meeting", type: "Noting",
      preamble: "The Minutes of the previous Meeting of the Board of Directors held on ____________, a copy of which was circulated to all the Directors along with the agenda, are placed before the Board for confirmation.",
      body: "The Minutes of the previous Meeting of the Board of Directors held on ____________ were tabled before the Board, reviewed and confirmed." },
    { cat: "Routine", title: "Noting of Disclosure of Interest (MBP-1)", type: "Noting",
      preamble: "Disclosures of interest under Section 184(1) of the Companies Act, 2013 read with Rule 9 of the Companies (Meetings of Board and its Powers) Rules, 2014, in Form MBP-1, received from the Directors, are placed before the Board. The Board may take note of the same.",
      body: "The Board took note of the disclosures of interest in Form MBP-1 received from the Directors under Section 184(1) of the Companies Act, 2013." },
    { cat: "Accounts", title: "Approval of Audited Financial Statements", type: "Resolution",
      preamble: "The Audited Financial Statements of the Company for the financial year ended ____________, together with the Auditor's Report thereon, having been examined, are placed before the Board for its approval. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT the Audited Financial Statements of the Company for the financial year ended ____________, comprising the Balance Sheet, the Statement of Profit and Loss, the Cash Flow Statement and the Notes thereto, as placed before the Board, be and are hereby approved and adopted.\n\nRESOLVED FURTHER THAT _________________, Director, be and is hereby authorised to sign the said Financial Statements on behalf of the Board.\"" },
    { cat: "Accounts", title: "Approval of Board's Report", type: "Resolution",
      preamble: "The draft Board's Report for the financial year ended ____________, together with its annexures, is placed before the Board. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT the Board's Report for the financial year ended ____________, together with its annexures, as placed before the Board, be and is hereby approved.\n\nRESOLVED FURTHER THAT the Chairperson / any Director be and is hereby authorised to sign the said Report on behalf of the Board.\"" },
    { cat: "Meetings", title: "Calling of Annual General Meeting", type: "Resolution",
      preamble: "It is proposed to convene the Annual General Meeting of the Company. The draft Notice convening the said Meeting is placed before the Board. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT the Annual General Meeting of the Company be held on ____________ at ____ at the Registered Office of the Company, and the draft Notice of the AGM as placed before the Board be and is hereby approved.\n\nRESOLVED FURTHER THAT the Company Secretary / any Director be and is hereby authorised to issue the said Notice to all the Members and other persons entitled to receive the same.\"" },
    { cat: "Banking", title: "Opening of Bank Account", type: "Resolution",
      preamble: "It is proposed to open a current account of the Company with the bank named below to facilitate its banking operations. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT a Current Account be opened in the name of the Company with ____________ Bank, ____________ Branch, and that the said Bank be and is hereby authorised to honour cheques and instructions for the said account.\n\nRESOLVED FURTHER THAT the said account be operated by ____________ , and that the Bank's prescribed account-opening forms and resolutions be and are hereby approved.\"" },
    { cat: "Banking", title: "Authorisation of Signatories for Banking Operations", type: "Resolution",
      preamble: "It is proposed to authorise the Director(s)/official(s) named below to operate the bank account(s) of the Company. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT ____________ and ____________ , Directors of the Company, be and are hereby authorised, severally / jointly, to operate the bank account(s) of the Company and to give all necessary instructions to the Bank in connection therewith.\"" },
    { cat: "Appointments", title: "Appointment of Additional Director", type: "Resolution",
      preamble: "It is proposed to appoint ____________ as an Additional Director of the Company. The Company has received his/her consent in Form DIR-2 and the declaration in Form DIR-8 that he/she is not disqualified from being appointed as a Director under Section 164 of the Act. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT pursuant to Section 161(1) of the Companies Act, 2013 and the Articles of Association of the Company, ____________ (DIN: ________) be and is hereby appointed as an Additional Director of the Company, to hold office up to the date of the ensuing Annual General Meeting.\n\nRESOLVED FURTHER THAT the Company Secretary / any Director be and is hereby authorised to file the necessary forms with the Registrar of Companies.\"" },
    { cat: "Appointments", title: "Appointment of Company Secretary (KMP)", type: "Resolution",
      preamble: "It is proposed to appoint ____________ as the Company Secretary and Key Managerial Personnel of the Company under Section 203 of the Act. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT pursuant to Section 203 of the Companies Act, 2013, ____________ (Membership No. ________) be and is hereby appointed as the Company Secretary and Key Managerial Personnel of the Company with effect from ____________ , on the terms and conditions placed before the Board.\"" },
    { cat: "Appointments", title: "Recommendation of Appointment / Re-appointment of Statutory Auditor", type: "Resolution",
      preamble: "It is proposed to recommend to the Members the appointment / re-appointment of the Statutory Auditors of the Company. The Company has received their eligibility certificate and consent under Section 139 of the Act. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT pursuant to Section 139 of the Companies Act, 2013, the Board recommends to the Members the appointment of M/s ____________ , Chartered Accountants (Firm Regn. No. ________), as the Statutory Auditors of the Company to hold office from the conclusion of the ensuing Annual General Meeting until the conclusion of the ____ Annual General Meeting.\"" },
    { cat: "Secretarial", title: "Authorisation to File Forms with ROC", type: "Resolution",
      preamble: "To give effect to the resolution(s) passed at this Meeting, it is proposed to authorise the filing of the necessary e-forms with the Registrar of Companies. The Directors are requested to consider and, if thought fit, pass the following resolution:",
      body: "\"RESOLVED THAT the Company Secretary / any Director of the Company be and is hereby severally authorised to digitally sign and file the necessary e-forms with the Registrar of Companies and to do all such acts as may be necessary to give effect to the above resolution(s).\"" },
    { cat: "General", title: "Vote of Thanks", type: "Noting",
      preamble: "There being no other business to be transacted, the Meeting was concluded.",
      body: "There being no other business, the Meeting concluded with a vote of thanks to the Chair." },
  ];
  // ---- CSR COMMITTEE business items (Sec 135 + Companies (CSR Policy) Rules, 2014) ----------
  // FIRM HOUSE FORMAT - generated from the reference pack in "Documents/CSR Committee/"
  // (DHRPL CSR meeting Notice & Minutes), generalised with [●] placeholders. COMMITTEE-level
  // wording (the Committee RECOMMENDS to the Board); the Board-side CSR resolutions live in the
  // imported docket under cat "CSR". Filed in the Resolution Master under "CSR Committee" AND
  // pre-loaded as the business agenda of a CSR Committee meeting (addCsrAgenda).
  const CSR_COMMITTEE_ITEMS = [
 {
  "cat": "CSR Committee",
  "type": "Resolution",
  "title": "To take note of CSR Expenditure in relation to Ongoing Projects",
  "noticePreamble": "The Chairman to inform the Committee that, during FY [●], the Company had approved a CSR activity for the “[Name of Project]”, falling within the scope of Schedule VII of the Companies Act, 2013. The activity is being implemented through [Name of Implementing Agency] (CSR Registration No. [●]) (“the Agency”). The project qualifies as an “ongoing project” and was proposed to be completed over a period of [●] months.\nThe Committee to be further informed that an amount of Rs. [●]/- ([Amount in words] Only), which was lying in the Unspent CSR Account, has been disbursed to the Agency on [date] towards the said ongoing project.\nThe Committee to take note of the same and pass the following resolution with or without modification(s):",
  "minutesPreamble": "The Chairman informed the Committee that, during FY [●], the Company had approved a CSR activity for the “[Name of Project]”, falling within the scope of Schedule VII of the Companies Act, 2013. The activity is being implemented through [Name of Implementing Agency] (CSR Registration No. [●]) (“the Agency”). The project qualifies as an “ongoing project” and was proposed to be completed over a period of [●] months.\nThe Committee was further informed that an amount of Rs. [●]/- ([Amount in words] Only), which was lying in the Unspent CSR Account, has been disbursed to the Agency on [date] towards the said ongoing project.\nThe Committee took note of the same and passed the following resolution:",
  "body": "“RESOLVED THAT pursuant to the provisions of Section 135 of the Companies Act, 2013 read with Schedule VII and the Companies (Corporate Social Responsibility Policy) Rules, 2014, the CSR Committee hereby takes note of the CSR expenditure amounting to Rs. [●]/- ([Amount in words] Only) incurred towards the ongoing project titled “[Name of Project]”, implemented through [Name of Implementing Agency] (CSR Registration No. [●]) (“the Agency”) for the FY [●].\nRESOLVED FURTHER THAT the Committee hereby notes that the aforesaid amount has been disbursed from the Unspent CSR Account on [date] and that the said project shall continue to be monitored as an ongoing project in accordance with the applicable provisions of the Companies Act, 2013 and the CSR Rules.”"
 },
 {
  "cat": "CSR Committee",
  "type": "Resolution",
  "title": "To approve and recommend the CSR budget of the Company for the FY [●]",
  "noticePreamble": "The Chairman to inform the Committee that pursuant to the provisions of Section 135 of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, every company to which CSR provisions are applicable is required to spend, in every financial year, at least two per cent (2%) of the average net profits of the Company made during the three immediately preceding financial years, towards Corporate Social Responsibility (“CSR”) activities.\nThe Members further note that the CSR provisions are applicable to the Company for the Financial Year [●].\nThe Chairman to place before the Committee the computation of average net profits of the Company for the three immediately preceding financial years and the corresponding CSR obligation for FY [●], as set out in the table below.\nThe Members to take note that the Company has earned an average net profit of Rs. [●]/- ([Amount in words] Only) during the three immediately preceding financial years and accordingly, the prescribed CSR amount to be spent for FY [●] works out to Rs. [●]/- ([Amount in words] Only).\nThe Committee to consider and approve the following resolution with or without modification(s):",
  "minutesPreamble": "The Chairman informed the Committee that pursuant to the provisions of Section 135 of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, every company to which CSR provisions are applicable is required to spend, in every financial year, at least two per cent (2%) of the average net profits of the Company made during the three immediately preceding financial years, towards Corporate Social Responsibility (“CSR”) activities.\nThe Members were further informed that the CSR provisions are applicable to the Company for the Financial Year [●].\nThe Chairman placed before the Committee the computation of average net profits of the Company for the three immediately preceding financial years and the corresponding CSR obligation for FY [●], as set out in the table below.\nThe Members noted that the Company has earned an average net profit of Rs. [●]/- ([Amount in words] Only) during the three immediately preceding financial years and accordingly, the prescribed CSR amount to be spent for FY [●] works out to Rs. [●]/- ([Amount in words] Only).\nAfter due discussion and deliberation, the Committee unanimously approved the CSR Budget for FY [●] and recommended the same to the Board of Directors for its approval. The following resolution was passed unanimously:",
  "body": "“RESOLVED THAT pursuant to the provisions of Section 135 of the Companies Act, 2013 read with Schedule VII thereto and the Companies (Corporate Social Responsibility Policy) Rules, 2014 (including any statutory modification(s), amendment(s) or re-enactment(s) thereof for the time being in force), the Corporate Social Responsibility Budget of the Company for the Financial Year [●], amounting to Rs. [●]/- ([Amount in words] Only), as placed before the Committee, be and is hereby approved.\nRESOLVED FURTHER THAT the aforesaid CSR Budget be and is hereby recommended to the Board of Directors of the Company for its consideration and approval.”",
  "tables": [
   "<table><tr><td><p>Particulars</p></td><td><p>Amount (in Rs.)</p></td></tr><tr><td><p>FY [●] (A)</p></td><td><p>[●]</p></td></tr><tr><td><p>FY [●] (B)</p></td><td><p>[●]</p></td></tr><tr><td><p>FY [●] (C)</p></td><td><p>[●]</p></td></tr><tr><td><p>Total (D=A+B+C)</p></td><td><p>[●]</p></td></tr><tr><td><p>Average Net profit for the last 3 years</p></td><td><p>[●]</p></td></tr><tr><td><p>CSR Budget for FY [●] (2% of the Average Net Profit) - (D×2%)</p></td><td><p>[●]</p></td></tr></table>"
  ]
 },
 {
  "cat": "CSR Committee",
  "type": "Resolution",
  "title": "To approve and recommend the adoption of CSR Annual Action Plan",
  "noticePreamble": "The Chairperson to inform the Committee that pursuant to the provisions of Section 135 of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, the Company is required to formulate a CSR Annual Action Plan for each financial year.\nThe draft CSR Annual Action Plan for the Financial Year [●] to be placed before the Committee for its consideration.\nThe Committee to consider the same and pass the following resolution with or without modification(s):",
  "minutesPreamble": "The Chairman informed the Committee that pursuant to the provisions of Section 135 of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, the Company is required to formulate a CSR Annual Action Plan for each financial year.\nThe draft CSR Annual Action Plan for the Financial Year [●], duly initialed by the Chairman for the purpose of identification, was placed before the Committee for its consideration.\nThe Committee reviewed the proposed plan and, after due deliberations, found the plan to be aligned with the CSR Policy and statutory requirements and recommended the same to the Board for its approval:",
  "body": "“RESOLVED THAT pursuant to the provisions of Section 135 of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, the CSR Committee do hereby recommend to the Board of Directors the CSR Annual Action Plan for the Financial Year [●], as placed before the Committee as follows for its approval:\n(a) List of CSR projects/programmes to be undertaken in areas specified under Schedule VII of the Act\n(b) Manner of execution of such projects/programmes\n(c) Modalities of utilisation of funds and implementation schedules\n(d) Monitoring and reporting mechanisms\n(e) Need and impact assessment, wherever applicable\nRESOLVED FURTHER THAT the CSR Committee shall, subject to approval of the Board, monitor the implementation of the CSR Annual Action Plan and may recommend modifications, if required, from time to time, within the overall framework of the CSR Policy.”"
 },
 {
  "cat": "CSR Committee",
  "type": "Resolution",
  "title": "To formulate and recommend the Corporate Social Responsibility (CSR) Policy to the Board",
  "noticePreamble": "The Chairman to inform the Committee that pursuant to Section 135(3)(a) of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, the Committee is required to formulate and recommend to the Board a CSR Policy indicating the activities to be undertaken by the Company in the areas or subjects specified in Schedule VII to the Act.\nThe draft CSR Policy of the Company to be placed before the Committee for its consideration.\nThe Committee to consider the same and pass the following resolution with or without modification(s):",
  "minutesPreamble": "The Chairman informed the Committee that pursuant to Section 135(3)(a) of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, the Committee is required to formulate and recommend to the Board a CSR Policy indicating the activities to be undertaken by the Company in the areas or subjects specified in Schedule VII to the Act.\nThe draft CSR Policy, duly initialed by the Chairman for the purpose of identification, was placed before the Committee for its consideration.\nAfter due discussion, the Committee passed the following resolution unanimously:",
  "body": "“RESOLVED THAT pursuant to the provisions of Section 135(3)(a) of the Companies Act, 2013 read with the Companies (Corporate Social Responsibility Policy) Rules, 2014, the draft Corporate Social Responsibility Policy of the Company, as placed before the meeting and initialled by the Chairman for the purpose of identification, be and is hereby approved and recommended to the Board of Directors of the Company for its adoption.\nRESOLVED FURTHER THAT the Chairman of the Committee and/or the Company Secretary, if appointed, be and is hereby severally authorised to place the recommendation of the Committee before the Board of Directors and to do all such acts, deeds and things as may be necessary to give effect to this resolution.”"
 },
 {
  "cat": "CSR Committee",
  "type": "Resolution",
  "title": "To note the unspent CSR amount for the financial year [●] and recommend its treatment to the Board",
  "noticePreamble": "The Chairman to inform the Committee that out of the CSR obligation of Rs. [●]/- for the financial year [●], an amount of Rs. [●]/- remains unspent.\nPursuant to Sections 135(5) and 135(6) of the Companies Act, 2013: (a) any unspent amount relating to an ongoing project is required to be transferred to a special account called the ‘Unspent Corporate Social Responsibility Account’ within thirty days from the end of the financial year, to be spent within three financial years; and (b) any other unspent amount is required to be transferred to a Fund specified in Schedule VII within six months of the expiry of the financial year.\nThe Committee to consider the same and pass the following resolution with or without modification(s):",
  "minutesPreamble": "The Chairman informed the Committee that out of the CSR obligation of Rs. [●]/- for the financial year [●], an amount of Rs. [●]/- remained unspent, and apprised the Committee of the requirements of Sections 135(5) and 135(6) of the Companies Act, 2013 regarding the treatment of unspent CSR amounts.\nAfter due discussion, the Committee passed the following resolution unanimously:",
  "body": "“RESOLVED THAT the unspent CSR amount of Rs. [●]/- for the financial year [●] be and is hereby noted, and the Committee hereby recommends to the Board of Directors that: (a) the amount of Rs. [●]/- relating to the ongoing project(s) [●] be transferred to the Unspent Corporate Social Responsibility Account within thirty days from the end of the financial year, in terms of Section 135(6) of the Companies Act, 2013; and/or (b) the amount of Rs. [●]/- not relating to any ongoing project be transferred to [name of the Fund specified in Schedule VII] within six months of the expiry of the financial year, in terms of the second proviso to Section 135(5) of the Act.\nRESOLVED FURTHER THAT the Chairman of the Committee and/or the Company Secretary, if appointed, be and is hereby severally authorised to place the recommendation of the Committee before the Board of Directors and to do all such acts, deeds and things as may be necessary to give effect to this resolution.”"
 }
];
  // The model-resolution library: keep the firm's ROUTINE items, use the imported docket
  // ("Private Company Resolution Docket, CA 2013") for all the rest, and add the CSR COMMITTEE
  // pack. Each entry carries a separate Notice preamble AND Minutes preamble, adopted
  // automatically by the respective generators.
  const RESOLUTION_MASTER = RESOLUTION_MASTER_BUILTIN.filter(r => r.cat === "Routine").concat(
    (window.RESOLUTION_DOCKET || []).map(r => ({
      cat: r.cat || "General", title: smartTitleCase(String(r.title || "")), type: r.type || "Resolution",
      preamble: r.minutesPreamble || r.noticePreamble || "",     // legacy single-preamble fallback
      noticePreamble: r.noticePreamble || "", minutesPreamble: r.minutesPreamble || "",
      body: r.body || "", resolutionTables: r.tables || [],
    })),
    CSR_COMMITTEE_ITEMS.map(r => ({ ...r, preamble: r.minutesPreamble || r.noticePreamble || "", resolutionTables: r.tables || [] })));

  // Topic-aware firm-style context sentence for a resolution, by its subject matter.
  // Each entry: [pattern, lead-in text, selfComplete?]. selfComplete skips the tail.
  const PREAMBLE_TOPICS = [
    [/leave of absence/i, "The Board shall consider granting leave of absence to the Director(s) who has/have intimated their inability to attend the Meeting.", true],
    [/\bquorum\b/i, "The Chairperson shall ascertain the quorum as required under Section 174 of the Companies Act, 2013, both at the commencement of and throughout the Meeting.", true],
    [/chairperson|chairman of the meeting|elect.*chair|appoint.*chair/i, "The Directors present at the Meeting shall appoint a Chairperson from amongst themselves to conduct the proceedings of the Meeting.", true],
    [/circular resolution/i, "The resolutions passed by way of circulation since the previous Board meeting are, pursuant to Section 175(2) of the Companies Act, 2013, placed before the Board to be noted.", true],
    [/minutes of the (previous|last)|confirm.*minutes|note.*minutes/i, "The Minutes of the previous Meeting of the Board of Directors, circulated to all the Directors along with the agenda, are placed before the Board for confirmation."],
    [/disclosure of interest|\bmbp.?1\b|section 184|interest.*director/i, "Disclosures of interest received from the Directors under Section 184(1) of the Companies Act, 2013 in Form MBP-1 are placed before the Board."],
    [/\bdir.?8\b|declaration.*164|disqualif/i, "Declarations received from the Directors under Section 164 of the Companies Act, 2013 in Form DIR-8 are placed before the Board."],
    [/casual vacancy/i, "It is proposed to fill the casual vacancy in the office of the Statutory Auditor of the Company, subject to the approval of the Members."],
    [/internal auditor/i, "It is proposed to appoint the Internal Auditor of the Company pursuant to Section 138 of the Companies Act, 2013."],
    [/secretarial auditor/i, "It is proposed to appoint the Secretarial Auditor of the Company pursuant to Section 204 of the Companies Act, 2013."],
    [/cost auditor/i, "It is proposed to appoint the Cost Auditor of the Company pursuant to Section 148 of the Companies Act, 2013."],
    [/re-?appoint.*auditor|appoint.*(statutory )?auditor|ratif.*auditor/i, "It is proposed to recommend to the Members the appointment / re-appointment of the Statutory Auditors of the Company. The Company has received their consent and eligibility certificate under Section 139 of the Act."],
    [/resignation/i, "The Company has received a resignation, the relevant intimation in respect of which is placed before the Board."],
    [/additional director/i, "It is proposed to appoint an Additional Director on the Board. The Company has received the consent in Form DIR-2 and the declaration in Form DIR-8 that he/she is not disqualified from appointment under Section 164 of the Act."],
    [/independent director/i, "It is proposed to appoint an Independent Director on the Board, who has furnished a declaration of independence under Section 149(6) of the Act."],
    [/change in designation|appoint.*(managing director|whole.?time director|executive director)|regulari[sz]e/i, "It is proposed to appoint / change the designation of a Director of the Company on the terms placed before the Board, subject to such approvals as may be required."],
    [/company secretary|chief financial officer|\bcfo\b|\bkmp\b|key managerial|chief executive|\bceo\b/i, "It is proposed to appoint Key Managerial Personnel of the Company pursuant to Section 203 of the Companies Act, 2013."],
    [/annual general meeting|\bagm\b/i, "It is proposed to convene the Annual General Meeting of the Company. The draft Notice convening the said Meeting is placed before the Board."],
    [/extra.?ordinary general meeting|\begm\b|general meeting/i, "It is proposed to convene a General Meeting of the Company. The draft Notice convening the said Meeting is placed before the Board."],
    [/related party|\brpt\b|section 188/i, "It is proposed to approve the related party transaction(s) of the Company pursuant to Section 188 of the Companies Act, 2013, the particulars of which are placed before the Board."],
    [/open.*bank account|bank account.*open|opening of (the )?bank/i, "It is proposed to open a bank account of the Company with the bank named below to facilitate its banking operations."],
    [/close.*bank account|closure of (the )?bank/i, "It is proposed to close the bank account of the Company particularised below."],
    [/authori[sz]e.*signator|signator.*bank|operate.*account|change.*signator/i, "It is proposed to authorise the official(s) named below as the authorised signatory(ies) to operate the bank account(s) of the Company."],
    [/borrow|section 180|section 186|loan|guarantee|invest/i, "It is proposed to consider the borrowing / loan / investment proposal of the Company, within the limits permitted under the applicable provisions of the Companies Act, 2013."],
    [/allot|bonus|rights issue|sweat equity|\besop\b|preferential|transfer of shares|increase.*(authorised|authorized).*capital|share capital/i, "It is proposed to consider the proposal relating to the securities / share capital of the Company, the particulars of which are placed before the Board."],
    [/financial statement|audited account|adopt.*account|approve.*(the )?account|unaudited|financial result/i, "The Financial Statements of the Company together with the Auditor's Report thereon are placed before the Board for its approval."],
    [/board.?s report|director.?s report/i, "The draft Board's Report for the financial year, together with its annexures, is placed before the Board."],
    [/dividend/i, "It is proposed to consider the payment / declaration of dividend, the particulars of which are placed before the Board."],
    [/registered office|shift.*office|change.*office/i, "It is proposed to consider the change in the registered office of the Company pursuant to Section 12 of the Companies Act, 2013."],
    [/\bcharge\b|chg-?\d/i, "It is proposed to consider the creation / modification / satisfaction of charge and the filing of the requisite particulars with the Registrar of Companies."],
    [/digital signature|\bdsc\b/i, "It is proposed to authorise the procurement / use of the Digital Signature Certificate for and on behalf of the Company."],
    [/common seal/i, "It is proposed to adopt the common seal of the Company and to lay down the manner of its affixation."],
    [/power of attorney|authori[sz]e.*(sign|execute|represent|deal)|authori[sz]ed representative|represent the company|complaints officer|nodal officer/i, "It is proposed to authorise the person named below to represent / sign / execute documents for and on behalf of the Company, the particulars of which are placed before the Board."],
    [/file.*(form|roc|registrar)|authori[sz]e.*filing/i, "To give effect to the resolution(s) passed at this Meeting, it is proposed to authorise the filing of the necessary e-forms with the Registrar of Companies."],
  ];
  // Firm-style preamble for any resolution — uses the stored preamble, else generates one
  // tailored to the resolution's subject matter.
  function preambleOf(r) {
    if (r && r.preamble && String(r.preamble).trim()) return r.preamble;
    const title = (r && r.title ? String(r.title).trim() : "").replace(/[.:]\s*$/, "");
    if (!title) return "";
    const isNoting = r && r.type === "Noting";
    const tail = isNoting ? "The Board may take note of the same."
      : "The Directors are requested to consider and, if thought fit, pass the following resolution with or without modification(s):";
    const hay = (title + " " + ((r && r.body) || "")).slice(0, 600);
    for (const [re, txt, selfComplete] of PREAMBLE_TOPICS) {
      if (re.test(hay)) return selfComplete ? txt : (txt + " " + tail);
    }
    return `The matter in respect of "${title}" was placed before the Board for its consideration. ${tail}`;
  }

  // Built-in defaults + the firm's own imported library (DB.resolutions, persisted locally).
  function allResolutions() {
    return RESOLUTION_MASTER.map((r, i) => ({ ...r, _id: "b" + i, builtin: true }))
      .concat((DB.resolutions || []).map(r => ({ ...r, builtin: false })));
  }
  function searchResolutions(q, limit) {
    const all = allResolutions();
    q = (q || "").trim().toLowerCase();
    if (!q) return limit ? all.slice(0, limit) : all;
    const terms = q.split(/\s+/).filter(Boolean);
    const scored = all.map(r => {
      const title = r.title.toLowerCase();
      const hay = (r.title + " " + (r.cat || "") + " " + (r.noticePreamble || "") + " " + (r.minutesPreamble || "") + " " + r.body).toLowerCase();
      // AND semantics: every search term must appear somewhere, else this resolution is excluded —
      // so a query with no real match returns an empty list (no unrelated fallbacks).
      let score = 0, allMatch = true;
      terms.forEach(t => {
        if (title.includes(t)) score += 3;
        else if (hay.includes(t)) score += 1;
        else allMatch = false;
      });
      return { r, score, allMatch };
    }).filter(x => x.allMatch).sort((a, b) => b.score - a.score);
    const res = scored.map(x => x.r);
    return limit ? res.slice(0, limit) : res;
  }
  function resBodyToHtml(body) {
    return String(body || "").split(/\n\s*\n/).map(p => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("");
  }
  function resById(id) { return allResolutions().find(r => (r._id || r.id) === id) || null; }

  // Parse model resolutions out of an uploaded compendium / textbook (e.g. CimplyFive's
  // "Text of Model Resolutions"). Heuristic; results are reviewed before saving.
  function extractResolutions(text) {
    const clean = (s) => s.replace(/ /g, " ")
      .replace(/Ci?mplyFive[’'`s ]*Text of Model Resolutions[\s\S]*?2013/gi, " ")
      .replace(/Page\s*\|\s*\w+/gi, " ")
      .replace(/(January|February|March|April|May|June|July|August|September|October|November|December)\s*\d{4}\s*Edition/gi, " ")
      .replace(/[ \t]+/g, " ");
    const tidy = (s) => String(s).replace(/^[\s"“”']+/, "").replace(/[\s"“”']+$/, "").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
    const cleanTitle = (s) => String(s).replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").replace(/\b([a-z]) (?=[a-z]\b)/g, "$1").replace(/\s+\d{1,3}$/, "").trim();
    const t = clean(text);
    const out = [], seen = new Set();

    // Build a number → title map from a table of contents, if present.
    const tocMap = {}; let m;
    const tre = /(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\s+([A-Za-z][^\n]{3,110}?)\s+(\d{1,3})\b/g;
    while ((m = tre.exec(t))) { if (!tocMap[m[1]]) tocMap[m[1]] = cleanTitle(m[2]); }

    // Primary strategy: split on the "Proposed Resolution" anchor used by the book.
    const segs = t.split(/Proposed Resolution\s*:?/i);
    if (segs.length > 2) {
      for (let i = 1; i < segs.length; i++) {
        const nums = [...segs[i - 1].matchAll(/(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)/g)];
        const num = nums.length ? nums[nums.length - 1][1] : null;
        let body = tidy(segs[i].split(/Minutes\s*[–\-]\s*Gist|Gist of Discussion|Minutes\s*[–\-]|Explanation\b/i)[0]);
        let title = (num && tocMap[num]) ? tocMap[num] : "";
        if (!title) { const g = segs[i - 1].match(/(To\s+[A-Z][^\n]{3,90})\s*$/); title = g ? cleanTitle(g[1]) : ""; }
        if (body.length > 20 && title) {
          const key = title.toLowerCase();
          if (!seen.has(key)) { seen.add(key); out.push({ title, body, type: /\bspecial resolution\b/i.test(body) ? "Special" : "Resolution", cat: "Model Resolutions" }); }
        }
      }
    }
    // Second pass: TOC-driven — for any contents entry not yet captured (e.g. noting
    // items with no "Proposed Resolution"), locate its heading in the body and read
    // up to the next numbered heading.
    Object.keys(tocMap).forEach(num => {
      const title = tocMap[num], key = title.toLowerCase();
      if (seen.has(key) || title.length < 5) return;
      const titleStart = title.split(/\s+/).slice(0, 4).join(" ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(num.replace(/\./g, "\\.") + "\\s+" + titleStart, "gi");
      let mm, last = null; while ((mm = re.exec(t))) last = mm;     // last occurrence = body (TOC is earlier)
      if (!last) return;
      let chunk = t.slice(last.index, last.index + 1600);
      const rest = chunk.slice(num.length + 2);
      const nextH = rest.search(/\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\s+(?:To\s+[A-Z]|[A-Z][a-z])/);
      if (nextH > 60) chunk = chunk.slice(0, num.length + 2 + nextH);
      const pr = chunk.search(/Proposed Resolution|Draft Resolution/i);
      let body = pr >= 0
        ? tidy(chunk.slice(pr).replace(/^[^]*?Resolution\s*:?/i, "").split(/Minutes\s*[–\-]|Gist of Discussion/i)[0])
        : tidy(chunk.replace(new RegExp("^" + num.replace(/\./g, "\\.") + "\\s*"), "").replace(new RegExp(titleStart, "i"), "").split(/Minutes\s*[–\-]|Gist of Discussion/i)[0]);
      if (body.length > 15) {
        seen.add(key);
        out.push({ title: cleanTitle(title), body, type: /\bspecial resolution\b/i.test(body) ? "Special" : (/resolved that/i.test(body) ? "Resolution" : "Noting"), cat: "Model Resolutions" });
      }
    });

    // Fallback: generic "<Title> … RESOLVED THAT …" blocks.
    if (!out.length) {
      const re = /((?:To|That|Resolution)\b[^\n]{4,110})\s+([\s\S]{0,400}?(?:RESOLVED THAT|RESOLVED FURTHER THAT)[\s\S]{10,1400}?)(?=(?:\s(?:To\s+[A-Z])|\s\d{1,2}\.\d|$))/gi;
      while ((m = re.exec(t))) {
        const title = cleanTitle(m[1]), body = tidy(m[2]);
        const key = title.toLowerCase();
        if (title && body.length > 20 && !seen.has(key)) { seen.add(key); out.push({ title, body, type: /\bspecial resolution\b/i.test(body) ? "Special" : "Resolution", cat: "Imported" }); }
      }
    }
    return out;
  }

  // Parse an MCA "View Company/LLP Master Data" page (PDF/Word/text) into a client record.
  function parseMcaMasterData(text) {
    const t = String(text || "").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
    // Ordered MCA labels; we slice each value from its label to the next found label.
    // No trailing \b and case-insensitive: MCA PDFs export two-column tables that fuse the
    // label directly onto its value with no space (e.g. "Registered AddressStage…"), so a
    // trailing word-boundary would fail to match.
    const LABELS = [
      ["cin", /\b(?:CIN|LLPIN)\b/], ["name", /\bCompany Name|\bLLP Name|\bName of Company/i],
      ["roc", /\bROC Name|\bROC Code/i], ["regNo", /\bRegistration Number/i],
      ["incDate", /\bDate of Incorporation/i], ["email", /\bEmail Id|\bEmail/i],
      ["regd", /\bRegistered Address|\bAddress of Registered Office/i],
      ["books", /\bAddress at which the books/i],
      ["listed", /\bListed in Stock Exchange/i], ["category", /\bCategory of Company/i],
      ["subcategory", /\bSubcategory of the Company/i], ["cls", /\bClass of Company/i],
      ["activeStatus", /\bACTIVE compliance/i], ["authCap", /\bAuthorised Capital/i],
      ["paidCap", /\bPaid up Capital/i], ["lastAgm", /\bDate of last AGM/i],
      ["balanceSheet", /\bDate of Balance Sheet/i], ["status", /\bCompany Status/i],
      ["small", /\bSmall Company/i], ["jurisdiction", /\bJurisdiction/i],
      ["totalContribution", /\bTotal Obligation of Contribution/i],
      ["dirHeader", /\bDirector\s*\/\s*Signatory Details|\bDesignated Partner\s*\/\s*Signatory details|\bDirector\/Signatory Details/i],
    ];
    // Find the position of each label.
    const found = LABELS.map(([key, re]) => { const m = t.match(re); return { key, re, idx: m ? m.index : -1, end: m ? m.index + m[0].length : -1 }; })
      .filter(x => x.idx >= 0).sort((a, b) => a.idx - b.idx);
    const vals = {};
    found.forEach((f, i) => { const next = found[i + 1]; const raw = t.slice(f.end, next ? next.idx : f.end + 120).trim(); vals[f.key] = raw; });

    const deobfEmail = (s) => String(s).replace(/\[dot\]/gi, ".").replace(/\[at\]/gi, "@").replace(/\s+/g, "").replace(/^[:\-]+/, "");
    const cleanNum = (s) => { const m = String(s).replace(/[,\s]/g, "").match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : ""; };
    const company = {};
    if (vals.cin) company.cin = (vals.cin.match(/[A-Z]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}|[A-Z]{3}-?\d{4}/i) || [vals.cin.split(/\s/)[0]])[0];

    // Company name — MCA PDFs split the name VALUE around the "Company Name" label (one
    // fragment ABOVE the label, "LIMITED" BELOW it), so a plain label→next-label slice
    // collapses to just "LIMITED". We instead take the window from the previous label's end
    // to the next label's start, drop the name-label words and any digit token (CIN / reg no.),
    // and keep the rest — which reassembles into the full "… LIMITED / … LLP" name.
    // NAME_STOP deliberately excludes "Corporate"/"Affairs"/"of" so names like
    // "LIGHTROCK CORPORATE SERVICES" or "BANK OF BARODA" survive.
    const NAME_STOP = /^(?:Company|Name|CIN|LLPIN|Address|Email|Id|ROC|Code|Registration|Number|Director|Signatory|Details|Category|Subcategory|Class|Status|Capital|Authorised|Paid|Date|Incorporation|Jurisdiction|Balance|Sheet|AGM|Listed|Stock|Exchange|Obligation|Contribution|Books|Account|Small|Active|Compliance|Registered|Information)$/i;
    const NAME_LABEL_RE = /Company Name|LLP Name|Name of Company/gi;
    const nameLabel = found.find(f => f.key === "name");
    if (nameLabel) {
      const i = found.indexOf(nameLabel);
      const prev = found[i - 1], next = found[i + 1];
      const start = prev ? prev.end : Math.max(0, nameLabel.idx - 120);
      const w = t.slice(start, next ? next.idx : nameLabel.end + 120).replace(NAME_LABEL_RE, " ");
      const toks = w.split(/\s+/).filter(Boolean)
        .filter(tok => /[A-Za-z]/.test(tok) && !/\d/.test(tok) && !NAME_STOP.test(tok));
      const cand = toks.join(" ").replace(/\s{2,}/g, " ").trim();
      if (cand.length >= 6 && /(?:limited|llp)$/i.test(cand)) company.name = cand;
    }
    if (!company.name) {
      // Fallback for scrambled two-column dumps: anchor on LIMITED/LLP and walk left.
      const limRe = /\b(?:PRIVATE\s+|PUBLIC\s+)?LIMITED\b|\bLLP\b/gi;
      let lm, best = null;
      while ((lm = limRe.exec(t))) {
        const endIdx = lm.index + lm[0].length;
        const words = t.slice(Math.max(0, endIdx - 220), endIdx).split(/\s+/).filter(Boolean);
        const collected = [];
        for (let i = words.length - 1; i >= 0; i--) {
          const w = words[i];
          if (NAME_STOP.test(w) || /\d/.test(w) || !/[A-Za-z]/.test(w)) break;
          collected.unshift(w);
        }
        const cand = collected.join(" ").replace(/\s{2,}/g, " ").trim();
        if (cand.length >= 6 && !/^(?:private\s+|public\s+)?limited$/i.test(cand) && /(?:limited|llp)$/i.test(cand)) {
          if (!best) best = { s: cand, end: endIdx };
          if (nameLabel && endIdx >= nameLabel.end) { best = { s: cand, end: endIdx }; break; }
        }
      }
      if (best) company.name = best.s;
    }
    if (!company.name && vals.name) company.name = vals.name.replace(/\s{2,}/g, " ").trim();

    // Email — prefer a clean "name@domain" anywhere in the text; otherwise handle the MCA
    // obfuscated form "name[dot]x[at]domain[dot]com". The [dot] can sit in the LOCAL part
    // (before [at]), so the whole token must be captured — matching only around [at] would
    // drop the leading "compliance." segment.
    const OBF_EMAIL = /[A-Za-z0-9._%+\-]+(?:\s*\[dot\]\s*[A-Za-z0-9._%+\-]+)*\s*\[at\]\s*[A-Za-z0-9.\-]+(?:\s*\[dot\]\s*[A-Za-z0-9.\-]+)+/i;
    const cleanEmail = t.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
    if (cleanEmail) company.email = cleanEmail[0];
    else {
      const obf = t.match(OBF_EMAIL);
      const em = deobfEmail(obf ? obf[0] : (vals.email || ""));
      if (/@/.test(em)) company.email = em;
    }

    // Registered address — like the name, the value can wrap around its (fused) label. Window
    // from the previous label's end to the next label's start, then strip the address-label
    // words and any email (clean OR obfuscated) that shares the window.
    const regdLabel = found.find(f => f.key === "regd");
    if (regdLabel) {
      const i = found.indexOf(regdLabel);
      const prev = found[i - 1], next = found[i + 1];
      const w = t.slice(prev ? prev.end : regdLabel.end, next ? next.idx : regdLabel.end + 220)
        .replace(/\bRegistered Address|\bAddress of Registered Office/gi, " ")
        .replace(/\bEmail Id|\bEmail/gi, " ")
        .replace(new RegExp(OBF_EMAIL.source, "gi"), " ")
        .replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/gi, " ")
        .replace(/\s{2,}/g, " ").replace(/^[\s,:\-]+|[\s,]+$/g, "").trim();
      if (w && !/^-?$/.test(w) && w.length >= 4) company.regdOffice = formatIfMonocase(w);
    }

    if (vals.cls) company.type = /private/i.test(vals.cls) ? "Private" : (/public/i.test(vals.cls) ? (/(listed)/i.test(vals.listed || "") && !/^no/i.test(vals.listed || "") ? "Listed" : "Public Unlisted") : "");
    if (/^yes/i.test(vals.listed || "")) company.type = "Listed";
    if (vals.authCap) company.authCapital = cleanNum(vals.authCap);
    if (vals.paidCap) company.paidUpCapital = cleanNum(vals.paidCap);
    if (vals.incDate) { const dm = String(vals.incDate).match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}/); if (dm) company.incorporationDate = dm[0]; }
    if (vals.roc) company.roc = vals.roc.replace(/\s{2,}/g, " ").trim().slice(0, 60);

    // Directors / signatories table.
    // Boundary: each row starts with Sr.No (1-3 digits) + DIN/PAN (8-10 chars).
    // We capture everything up to the NEXT row's Sr.No+DIN — this handles both
    // column orders (Name-then-Designation AND Designation-then-Name).
    // Directors / KMPs / signatories table. Each row = Sr.No + (DIN=8 digits | PAN=ABCDE1234F)
    // + Name + Designation (+ optional Date of Appointment / Cessation). We capture directors
    // AND key managerial personnel (CEO / CFO / Company Secretary / Manager).
    let directors = [];
    const dirStart = found.find(f => f.key === "dirHeader");
    if (dirStart) {
      let seg = t.slice(dirStart.end);
      // ID = an 8-digit DIN, a full PAN, OR a MASKED PAN like "*****4548L" (MCA hides the first
      // five characters). Without the masked case, CEO/CS rows aren't detected as row starts and
      // their names get merged into the previous director.
      const ID = "(?:[A-Z*]{5}\\d{4}[A-Z]|\\d{8})";
      const DESIG_ALT = "Chairperson\\s*(?:&|and)\\s*Managing\\s+Director|Additional Director|Managing Director|Whole-?time Director|Nominee Director|Independent Director|Executive Director|Designated Partner|Chief Executive Officer|Chief Financial Officer|Company Secretary|Manager|Director|CEO|CFO|CS";
      const DESIG_RE = new RegExp("(?:" + DESIG_ALT + ")\\b", "i");
      // COLUMN-MAJOR MCA tables render the whole "DIN/PAN" column, then the whole "Name" column,
      // etc. (e.g. "DIN/PAN 111 222 333  Name  A  B  C  Designation …"). Detect that and parse by
      // column — the row parser below only works for row-major ("Sr DIN Name Desig" per line).
      const colM = new RegExp("DIN\\s*\\/?\\s*PAN\\s+(?:" + ID + "\\s+){1,}" + ID, "i").test(seg);
      if (colM) {
        const idBlock = (seg.match(new RegExp("DIN\\s*\\/?\\s*PAN\\s+([\\s\\S]*?)(?=\\bName\\b|$)", "i")) || [, ""])[1];
        const dins = (idBlock.match(new RegExp(ID, "g")) || []);
        let nameRegion = (seg.match(/\bName\b([\s\S]*?)(?=\bCategory\b|\bDate of Appointment\b|\bCessation\b|\bSignatory\b|$)/i) || [, ""])[1];
        nameRegion = nameRegion.replace(/\bDesignation\b/gi, " ").replace(/\s{2,}/g, " ");
        const pairRe = new RegExp("([A-Z][A-Z.&'’\\-]*(?:\\s+[A-Z][A-Z.&'’\\-]*){0,5}?)\\s+(" + DESIG_ALT + ")\\b", "g");
        const cm = [], seenN = new Set(); let pm, k = 0;
        while ((pm = pairRe.exec(nameRegion))) {
          const nm = cleanMcaDirectorName(pm[1]); if (nm.length < 3) continue;
          const key = nm.toLowerCase().replace(/\s+/g, " "); if (seenN.has(key)) continue; seenN.add(key);
          const desig = normaliseDesig(pm[2]);
          cm.push({ name: nm, din: /^\d{8}$/.test(dins[k] || "") ? dins[k] : "", pan: /^[A-Z]{5}\d{4}[A-Z]$/.test(dins[k] || "") ? dins[k] : "", designation: desig, isDir: /^\d{8}$/.test(dins[k] || "") || /director|designated partner/i.test(desig) });
          k++;
        }
        if (cm.length) return { company, directors: cm };
      }
      const firstRow = seg.search(new RegExp("\\d{1,3}\\s+" + ID + "\\b"));   // drop column-header labels
      if (firstRow > 0) seg = seg.slice(firstRow);
      const rowRe = new RegExp("(\\d{1,3})\\s+(" + ID + ")\\s+([\\s\\S]*?)(?=\\s+\\d{1,3}\\s+" + ID + "\\b|\\s*$)", "gi");
      const rows = [];
      let m;
      while ((m = rowRe.exec(seg))) {
        const idcode = m[2].toUpperCase();
        const rowText = m[3].replace(/\s{2,}/g, " ").trim();
        if (!rowText) continue;
        const desigMatch = rowText.match(DESIG_RE);
        const designation = normaliseDesig(desigMatch ? desigMatch[0] : "Director");
        const name = cleanMcaDirectorName(rowText);
        if (name.length < 3 || /ministry of corporate|signatory details/i.test(name)) continue;
        const isDin = /^\d{8}$/.test(idcode);
        rows.push({ name, din: isDin ? idcode : "", pan: /^[A-Z]{5}\d{4}[A-Z]$/.test(idcode) ? idcode : "", designation, isDir: isDin || /director/i.test(designation) });
      }
      // De-duplicate by name. The same person can appear twice (e.g. as CEO with a PAN and as a
      // Director with a DIN) — keep the DIRECTOR entry so quorum/signing is correct; a distinct
      // KMP (e.g. Company Secretary) with a unique name stays.
      const byName = new Map();
      rows.forEach(r => {
        const key = r.name.toLowerCase().replace(/\s+/g, " ");
        const cur = byName.get(key);
        if (!cur) { byName.set(key, r); return; }
        if (r.isDir && !cur.isDir) byName.set(key, r);             // prefer the director row
        else if (r.isDir && cur.isDir && r.din && !cur.din) byName.set(key, r);
      });
      directors = [...byName.values()];
    }
    return { company, directors };
  }

  // Add / edit a resolution. Editing a built-in saves an editable copy to the library.
  // The preamble is edited on two tabs — Notice preamble and Minutes preamble — matching how the
  // resolution is displayed (and how the notice / minutes generators use each text).
  function openResolutionEditModal(id) {
    const src = id ? resById(id) : null;
    const editingImported = src && !src.builtin;
    const e = src || { title: "", type: "Resolution", cat: "Custom", body: "" };
    const npVal = e.noticePreamble || e.preamble || "";
    const mpVal = e.minutesPreamble || e.preamble || "";
    modal(src ? (editingImported ? "Edit resolution" : "Edit a copy of this resolution") : "Add resolution", `
      ${src && !editingImported ? `<p class="hint">This is a built-in resolution; saving creates an editable copy in your library (built-ins stay unchanged).</p>` : ""}
      <div class="form-grid">
        <div class="field full"><label class="req">Title</label><input id="re_title" value="${esc(e.title)}" placeholder="e.g. To approve opening of a bank account"></div>
        <div class="field"><label>Type</label><select id="re_type"><option ${e.type !== "Noting" ? "selected" : ""}>Resolution</option><option ${e.type === "Noting" ? "selected" : ""}>Noting</option></select></div>
        <div class="field"><label>Category</label><input id="re_cat" value="${esc(e.cat || "Custom")}"></div>
        <div class="field full"><label>Preamble <span class="hint">(explanatory note placed before the resolution; leave blank to auto-generate)</span></label>
          <div class="pre-tabs" id="re_pretabs">
            <button type="button" class="pre-tab active" data-pretab="np">Notice preamble</button>
            <button type="button" class="pre-tab" data-pretab="mp">Minutes preamble</button>
          </div>
          <textarea id="re_pre_np" style="min-height:110px" placeholder="Used in the Notice / agenda — e.g. The Board shall be informed that … The Board is requested to consider and pass the following resolution:">${esc(npVal)}</textarea>
          <textarea id="re_pre_mp" hidden style="min-height:110px" placeholder="Used in the Minutes — e.g. The Chairman informed the Board that … After due discussion, the Board passed the following resolution unanimously:">${esc(mpVal)}</textarea>
        </div>
        <div class="field full"><label class="req">Resolution text</label><textarea id="re_body" style="min-height:140px">${esc(e.body)}</textarea></div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save", cls: "btn-primary", act: () => {
        const title = $("#re_title").value.trim(), body = $("#re_body").value.trim();
        if (!title || !body) { toast("Title and text are required", "error"); return; }
        const np = $("#re_pre_np").value.trim(), mp = $("#re_pre_mp").value.trim();
        const rec = { title, type: $("#re_type").value, cat: $("#re_cat").value.trim() || "Custom",
          noticePreamble: np, minutesPreamble: mp,
          preamble: mp || np,          // legacy single-preamble fallback (matches RESOLUTION_MASTER mapping)
          body };
        if (src && (src.resolutionTables || []).length) rec.resolutionTables = src.resolutionTables;   // keep any embedded table on the copy
        const real = editingImported ? DB.resolutions.find(r => r.id === src.id) : null;
        if (real) { Object.assign(real, rec); audit("Resolution edited", { entity: "Resolution Master", newValue: title }); }
        else { DB.resolutions.push({ id: uid("res"), ...rec, source: src ? "Edited built-in" : "Custom", importedAt: nowISO() }); audit(src ? "Resolution copied & edited" : "Resolution added", { entity: "Resolution Master", newValue: title }); }
        save(); closeModal(); render(); toast("Resolution saved", "success");
      } },
    ]);
    // Tab switching between the two preamble textareas.
    $("#re_pretabs").addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-pretab]"); if (!b) return;
      $$("#re_pretabs .pre-tab").forEach(x => x.classList.toggle("active", x === b));
      $("#re_pre_np").hidden = b.dataset.pretab !== "np";
      $("#re_pre_mp").hidden = b.dataset.pretab !== "mp";
      (b.dataset.pretab === "np" ? $("#re_pre_np") : $("#re_pre_mp")).focus();
    });
  }

  // Import-resolutions modal: read a compendium → review → save to the local library.
  function openImportResolutionsModal() {
    let rows = state._resImp || [];
    const draw = () => {
      const list = rows.length ? rows.map((r, i) => `<div class="agenda-item ${r.type === "Noting" ? "routine" : "special"}" style="margin-bottom:6px">
        <div class="ai-head"><input type="checkbox" data-ri="${i}" ${r.apply ? "checked" : ""}>
          <input data-rititle="${i}" value="${esc(r.title)}" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12.5px">
          <select data-ritype="${i}" style="padding:5px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text)"><option ${r.type !== "Noting" ? "selected" : ""}>Resolution</option><option ${r.type === "Noting" ? "selected" : ""}>Noting</option></select>
        </div><div class="ai-body" style="max-height:54px;overflow:auto">${esc(String(r.body).slice(0, 280))}${r.body.length > 280 ? "…" : ""}</div></div>`).join("")
        : `<p class="muted">Upload or paste a model-resolutions document above, then click <b>Extract</b>. Each resolution is detected for review.</p>`;
      modal("Import resolutions from a document", `
        <p class="hint">Reads a model-resolution textbook / compendium (Word or PDF, scanned files via OCR) and extracts each resolution into <b>your local library</b> on this device. Review the list and untick anything you don't want.</p>
        <div class="dropzone dz-inline" id="riDrop"><span class="dz-ico">⤒</span>Drag &amp; drop the document, or click to upload<div class="dz-sub">.docx · .pdf (incl. scanned) · .txt</div></div>
        <input type="file" id="riFile" accept=".txt,.md,.html,.htm,.docx,.pdf,.xlsx,.xls" hidden>
        <textarea id="riText" placeholder="…or paste the resolutions text here, then click Extract" style="width:100%;min-height:90px;margin-top:8px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)"></textarea>
        <div class="flex" style="margin-top:8px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm" id="riExtract">⚙ Extract from text</button>
          <button class="btn btn-ghost btn-sm" id="riAll">Select all</button><button class="btn btn-ghost btn-sm" id="riNone">Select none</button>
          <span class="muted" id="riCount">${rows.length ? rows.filter(r => r.apply).length + " / " + rows.length + " selected" : ""}</span></div>
        <div class="field" style="margin-top:8px"><label>File the imported resolutions under category</label><input id="riCat" value="Model Resolutions"></div>
        <div id="riList" style="margin-top:8px;max-height:320px;overflow:auto">${list}</div>
      `, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._resImp = null; closeModal(); } },
        { label: "Add to library", cls: "btn-primary", act: () => {
          sync();
          const picked = rows.filter(r => r.apply && r.title.trim() && String(r.body).trim());
          if (!picked.length) { toast("Nothing selected to add", "info"); return; }
          const cat = ($("#riCat").value || "Imported").trim();
          // Skip resolutions already in the library (so re-importing only adds the missing ones).
          const have = new Set(allResolutions().map(r => (r.title || "").trim().toLowerCase()));
          let added = 0, skipped = 0;
          picked.forEach(r => {
            if (have.has(r.title.trim().toLowerCase())) { skipped++; return; }
            have.add(r.title.trim().toLowerCase()); added++;
            DB.resolutions.push({ id: uid("res"), title: r.title.trim(), preamble: (r.preamble || "").trim(), body: r.body, type: r.type === "Noting" ? "Noting" : "Resolution", cat, source: state._resImpName || "Imported", importedAt: nowISO() });
          });
          audit("Resolutions imported", { entity: "Resolution Master", newValue: added + " added from " + (state._resImpName || "document") });
          state._resImp = null; save(); closeModal(); render();
          toast(added + " resolution(s) added" + (skipped ? `; ${skipped} already in your library (skipped)` : ""), "success");
        } },
      ], true);
      const sync = () => {
        $$("[data-rititle]").forEach(inp => { if (rows[+inp.dataset.rititle]) rows[+inp.dataset.rititle].title = inp.value; });
        $$("[data-ritype]").forEach(sel => { if (rows[+sel.dataset.ritype]) rows[+sel.dataset.ritype].type = sel.value; });
        $$("[data-ri]").forEach(cb => { if (rows[+cb.dataset.ri]) rows[+cb.dataset.ri].apply = cb.checked; });
      };
      const setAll = (v) => { sync(); rows.forEach(r => r.apply = v); state._resImp = rows; draw(); };
      const run = (text, name) => {
        if (!text || !text.trim()) { toast("No text to extract", "info"); return; }
        rows = extractResolutions(text).map(r => ({ ...r, apply: true })); state._resImp = rows; state._resImpName = name || "";
        toast(rows.length + " resolution(s) detected", rows.length ? "success" : "info"); draw();
      };
      wireDrop($("#riDrop"), $("#riFile"), async (files) => {
        const f = files[0]; if (!f) return;
        toast("Reading document… (large books take a few seconds)", "info");
        try { const { text, ocr } = await extractDocText(f); run(text, f.name); if (ocr) toast("Read via OCR", "info"); }
        catch (e) { toast("Could not read the document", "error"); }
      });
      $("#riExtract").onclick = () => run($("#riText").value, "Pasted text");
      $("#riAll").onclick = () => setAll(true);
      $("#riNone").onclick = () => setAll(false);
      $$("[data-ri]").forEach(cb => cb.onchange = () => { rows[+cb.dataset.ri].apply = cb.checked; });
      $$("[data-rititle]").forEach(inp => inp.oninput = () => { rows[+inp.dataset.rititle].title = inp.value; });
      $$("[data-ritype]").forEach(sel => sel.onchange = () => { rows[+sel.dataset.ritype].type = sel.value; });
    };
    state._resImp = rows; draw();
  }

  /* =================================================================
     8. SEED DATA — one demonstration client + meetings + master
     ================================================================= */
  function seed() {
    // The firm administrator. Everyone else self-registers with their own
    // @bmpandco.com email on first sign-in (see login()).
    const users = [
      { id: "u_admin", name: "Varsha Chopra", email: "varsha@bmpandco.com", role: "Admin", active: true, createdAt: nowISO() },
    ];

    const db = {
      users, companies: [], meetings: [], resolutions: [],
      audit: [], notifications: [],
      docSettings: defaultDocSettings(),
      session: null, seededAt: nowISO(),
    };

    db.audit.push({ id: uid("aud"), ts: nowISO(), userId: "u_admin", userName: "System", userRole: "System",
      action: "System initialised — ready for use", entity: "System", ref: "", oldValue: "", newValue: "", sid: "—" });

    return db;
  }

  // Build a meeting record with attendance rows pre-built from directors.
  function makeMeeting(company, o) {
    // A committee meeting's attendance is seeded from the COMMITTEE members only.
    const isCmt = o.kind === "Committee";
    const cmt = isCmt ? getCommittee(company, o.committeeId) : null;
    const attendees = isCmt
      ? ((cmt && (cmt.memberIds || []).map(id => director(company, id)).filter(Boolean)) || [])
      : (company.directors || []);
    const m = {
      id: uid("bm"), companyId: company.id, kind: isCmt ? "Committee" : "Board",
      committeeId: isCmt ? (o.committeeId || "") : "", committeeName: isCmt ? (o.committeeName || (cmt && cmt.name) || "") : "",
      number: o.number || "", date: o.date || "", startTime: o.startTime || "", endTime: o.endTime || "",
      mode: o.mode || "Physical", venue: o.venue || "Registered Office of the Company",
      chairmanId: o.chairmanId || "",   // independent of the notice signatory — never auto-assumed
      signatoryId: o.signatoryId || "", signatoryName: o.signatoryName || "",
      noticeDate: o.noticeDate || "", shorterNotice: !!o.shorterNotice,
      fy: o.fy || fyOf(o.date), status: o.status || "Scheduled",
      attendance: attendees.map(d => ({ directorId: d.id, present: false, leave: false, mode: o.mode === "Physical" ? "In person" : "Through VC" })),
      invitees: o.invitees || [{ name: company.csName || "", role: "Company Secretary" }],
      agenda: (o.agenda || []).map((a, i) => ({ id: uid("ag"), no: i + 1, type: a.type || "Routine", title: a.title || "", preamble: a.preamble || "", resolution: a.resolution || "" })),
      drafts: {},  // docType -> { html, savedAt, savedBy }
      docStatus: {},// docType -> { state:'Not started'|'Draft'|'Signed', physical:bool }
      createdAt: nowISO(), createdBy: (SESSION && SESSION.userId) || "u_admin",
    };
    return m;
  }

  /* =================================================================
     9. DOCUMENT GENERATORS
     ================================================================= */
  const BLANK = "____________";
  const v = (x, blank) => (x == null || x === "" ? (blank || BLANK) : x);

  // ---- Firm house-style helpers (modelled on BMP & Co's own templates) ----
  function seqOrd(c, m) { const s = parseInt(String(m.number || "").match(/\d+/) || 0, 10); return s ? ordinal(s) : ordinalMeeting(c, m); }
  function regdOf(c, m) { return (c && c.regdOffice) || m.venue || BLANK; }
  // Render a resolution as SEPARATE paragraphs (one per line/clause) so multi-clause
  // resolutions (RESOLVED THAT … / RESOLVED FURTHER THAT …) get proper paragraph spacing
  // instead of being crammed together with <br>. Sub-clause lines (not starting with a new
  // "RESOLVED"/heading) are indented slightly. Resolutions are rendered in normal (non-italic)
  // text everywhere (the firm's style) — the `italic` arg is ignored, kept for call-site compat.
  // Tables captured from an imported CTC/resolution (e.g. an authorised-signatory specimen table),
  // rendered after the resolution text so the Notice/Minutes keep the original table format.
  function resTablesHtml(a) {
    const tbls = (a && a.resolutionTables) || [];
    if (!tbls.length) return "";
    return tbls.map(t => `<div class="res-table">${t}</div>`).join("");
  }
  // Render a multi-line preamble as SEPARATE justified paragraphs (one per line), matching the
  // firm's reference minutes — instead of one block with <br> breaks (which justify stretched ugly).
  // A real blank LINE between paragraphs — the firm's documents separate every block with an
  // empty paragraph (the reference .docx has w:after="0" throughout), not with paragraph spacing.
  const BLANK_P = "<p>&nbsp;</p>";
  // `indent` (px) shifts the whole block right — used by the committee minutes, where the section
  // number hangs at the margin and the text under it is indented (the firm's minutes format).
  function preambleParas(text, indent) {
    const lines = String(text || "").split(/\n+/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return "";
    const ind = indent ? `margin-left:${indent}px;` : "";
    return lines.map(l => `<p style="${ind}text-align:justify">${esc(l)}</p>`).join(BLANK_P);
  }
  // The CTC renders its resolution in the firm's certified-copy style: every clause BOLD and
  // indented from both margins, one clause per paragraph with a blank line between them.
  function ctcParas(text, indentStyle) {
    const raw = String(text || "").replace(/\s+(FURTHER\s+RESOLVED\s+THAT|RESOLVED\s+FURTHER\s+THAT|RESOLVED\s+THAT)\b/gi, "\n$1");
    const lines = raw.split(/\n+/).map(x => x.trim()).filter(Boolean);
    if (!lines.length) return "<p></p>";
    return lines.map(ln => {
      const isMarker = /^\s*(?:\([a-z0-9ivx]+\)|[a-z0-9]+[.\)]|•|-)\s+/i.test(ln);
      const sub = isMarker ? "margin-left:24px;text-indent:-24px;" : "";
      return `<p style="${indentStyle}${sub}text-align:justify"><b>${esc(ln)}</b></p>`;
    }).join(BLANK_P);
  }
  function resolutionParas(text, italic, indent) {
    // Each operative clause starts a NEW paragraph. Documents (esp. imported circular resolutions)
    // often flatten "RESOLVED THAT … RESOLVED FURTHER THAT … FURTHER RESOLVED THAT …" onto one line,
    // so insert a break before every such lead-in (keeping any opening quote with the clause).
    // Break before an operative lead-in that follows whitespace (so it never fires on the opening
    // quote, and "FURTHER RESOLVED THAT" is consumed whole — its inner "RESOLVED THAT" isn't re-split).
    const raw = String(text || "").replace(/\s+(FURTHER\s+RESOLVED\s+THAT|RESOLVED\s+FURTHER\s+THAT|RESOLVED\s+THAT)\b/gi, "\n$1");
    const lines = raw.split(/\n+/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return "<p></p>";
    return lines.map((ln) => {
      const isClause = /^["'“]?\s*resolved\b/i.test(ln);         // RESOLVED THAT / RESOLVED FURTHER THAT
      const isMarker = /^\s*(?:\([a-z0-9ivx]+\)|[a-z0-9]+[.\)]|•|-)\s+/i.test(ln);   // (a) / 1. / • sub-point
      // Clause lines full-width & justified; lettered/numbered sub-points get a hanging indent so the
      // marker sits proud and wrapped lines align under the text; other continuation lines just indent.
      const base = indent || 0;
      const style = isClause ? (base ? `margin-left:${base}px;text-align:justify` : "text-align:justify")
        : isMarker ? `margin-left:${base + 48}px;text-indent:-24px;text-align:justify`
        : `margin-left:${base + 24}px;text-align:justify`;
      // Bold the operative lead-in ("RESOLVED THAT" / "RESOLVED FURTHER THAT" / "RESOLVED").
      // Note: esc() has already turned any leading straight quote into &quot; / &#39;, and curly
      // quotes (“ ”) pass through literally — allow all of them before the keyword.
      const html = esc(ln).replace(/^(\s*(?:&quot;|&#39;|["'“”]|\s)*)(RESOLVED(?:\s+FURTHER)?\s+THAT|RESOLVED)\b/i, (w, q, kw) => `${q}<b>${kw}</b>`);
      return `<p style="${style}">${html}</p>`;
    }).join(BLANK_P);
  }
  // ---- Rich-text clipboard for the Resolution Master --------------------------------------
  // A resolution copied from the master keeps its FORMATTING when pasted into Word / email:
  // bold title & section labels, bold RESOLVED lead-ins, one paragraph per line with real
  // paragraph spacing, and bordered tables. Everything is INLINE-styled (class-based CSS
  // doesn't survive the clipboard) and wrapped in the firm's document font.
  function inlineTableStyles(html) {
    return String(html || "")
      .replace(/<table>/g, '<table style="border-collapse:collapse;width:100%;margin:8pt 0">')
      .replace(/<td>/g, '<td style="border:1px solid #000;padding:5px;vertical-align:top">')
      .replace(/<th>/g, '<th style="border:1px solid #000;padding:5px;text-align:center">');
  }
  function resClipboardHtml(r) {
    const np = r.noticePreamble || preambleOf(r);
    const mp = r.minutesPreamble || r.preamble || np;
    const label = (t) => `<p style="margin:12pt 0 4pt"><b>${t}</b></p>`;
    const parts = [`<p style="text-align:justify"><b>${esc(r.title || "")}</b></p>`];
    if (np) parts.push(label("Notice preamble:") + preambleParas(np));
    if (mp && mp !== np) parts.push(label("Minutes preamble:") + preambleParas(mp));
    if (r.body) parts.push(label("Resolution:") + resolutionParas(r.body));
    const tbl = inlineTableStyles(((r.resolutionTables || r.tables || [])).join(""));
    if (tbl) parts.push(tbl);
    return `<div style="${docFontCss()}">${parts.join("")}</div>`;
  }
  function resClipboardText(r) {
    const np = r.noticePreamble || preambleOf(r);
    const mp = r.minutesPreamble || r.preamble || np;
    const parts = [r.title || ""];
    if (np) parts.push("Notice preamble:\n" + np);
    if (mp && mp !== np) parts.push("Minutes preamble:\n" + mp);
    if (r.body) parts.push("Resolution:\n" + r.body);
    return parts.filter(Boolean).join("\n\n");
  }
  // Write BOTH text/html and text/plain to the clipboard; falls back to a hidden-selection
  // execCommand copy (older browsers / file://), then to plain text as a last resort.
  async function copyRichHtml(html, plain) {
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        })]);
        return true;
      }
    } catch (e) { /* fall through */ }
    try {
      const d = document.createElement("div");
      d.setAttribute("contenteditable", "true");
      d.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
      d.innerHTML = html;
      document.body.appendChild(d);
      const range = document.createRange(); range.selectNodeContents(d);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      const ok = document.execCommand("copy");
      sel.removeAllRanges(); d.remove();
      if (ok) return true;
    } catch (e) { /* fall through */ }
    try { await navigator.clipboard.writeText(plain); return true; } catch (e) { return false; }
  }
  // Directors actually present at the meeting (present & not on leave). If no attendance
  // has been marked yet, treat all directors as present so drafts aren't left blank.
  function presentDirectorList(c, m) {
    const att = (m && m.attendance) || [];
    const ids = att.filter(a => a.present && !a.leave).map(a => a.directorId);
    if (!att.length || !ids.length) return (c && c.directors) || [];
    return ((c && c.directors) || []).filter(d => ids.includes(d.id));
  }
  // The person who actually chairs the meeting: the designated chairperson if present,
  // otherwise the first director present. An absent chairperson is never named as chair.
  function meetingChair(c, m) {
    const pres = presentDirectorList(c, m);
    const chosen = director(c, m && m.chairmanId);
    if (chosen && (!pres.length || pres.some(d => d.id === chosen.id))) return chosen;
    return pres[0] || {};
  }
  // Compare venue strings loosely: ignore case, a leading "AT ", trailing punctuation & spacing.
  const venueCmp = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").replace(/^at\s+/, "").replace(/[.,\s]+$/, "").trim();
  // A client's saved venues, cleaned: de-duplicated (case-insensitive) and with fragments removed
  // (an entry that is just a substring of a longer saved/regd address — e.g. a truncated import).
  function venueList(c) {
    const regd = (c && c.regdOffice) || "";
    const all = ((c && c.knownVenues) || []).map(v => String(v || "").replace(/\s+/g, " ").trim())
      .filter(v => v && v !== "Registered Office of the Company" && venueCmp(v) !== venueCmp(regd));
    const pool = all.concat(regd ? [regd] : []);
    const out = [];
    all.forEach(v => {
      const vc = venueCmp(v);
      if (!vc) return;
      if (pool.some(o => o !== v && venueCmp(o).length > vc.length && venueCmp(o).includes(vc))) return;  // fragment of a longer address
      if (out.some(o => venueCmp(o) === vc)) return;                                                       // case-insensitive duplicate
      out.push(v);
    });
    return out;
  }
  function saveKnownVenue(c, venue) {
    if (!c || !venue) return;
    const v = String(venue).replace(/\s+/g, " ").trim();
    if (!v || v === "Registered Office of the Company" || venueCmp(v) === venueCmp(c.regdOffice || "")) return;
    c.knownVenues = c.knownVenues || [];
    const vc = venueCmp(v);
    if (venueCmp(c.regdOffice || "").length > vc.length && venueCmp(c.regdOffice || "").includes(vc)) return;  // fragment of the regd office
    if (c.knownVenues.some(x => venueCmp(x) === vc)) return;                                                    // already saved
    c.knownVenues.push(v);
  }
  function modeVenueClause(c, m) {
    const regd = regdOf(c, m);
    if (m.mode === "Physical") return `at ${esc(m.venue || regd)}`;
    const vc = m.mode === "Hybrid" ? "Video Conferencing (hybrid mode)" : "Video Conferencing";
    return `via ${vc} at the deemed venue being the Registered Office of the Company situated at ${esc(regd)}`;
  }
  function firstName(n) { return String(n || "").trim().split(/\s+/).slice(0, 2).join(" ") || "The Chairperson"; }
  function smartTitleCase(s) {
    if (!s) return s;
    const str = String(s);
    // Leave well-formed mixed-case text (already has lowercase + uppercase per word) untouched.
    const words = str.split(/(\s+|,|\/|-)/);
    return words.map((w, i) => {
      if (/^(\s+|,|\/|-)$/.test(w) || !w) return w;
      const bare = w.replace(/[.,]/g, "");
      const up = bare.toUpperCase();
      if (TC_UPPER.has(up)) return w.toUpperCase();
      const low = bare.toLowerCase();
      if (TC_LOWER.has(low) && i !== 0) return w.toLowerCase();
      // Abbreviations like "Pvt." / "Ltd." → keep first cap.
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join("");
  }
  // Only reformat when the text is mostly single-case (ALL CAPS or all lower); leave mixed alone.
  // A person's name for use INSIDE a document — client masters (and MCA imports) often hold names
  // in ALL CAPS, which reads wrong dropped into a sentence ("NIKHIL CHOPRA was elected…"). Names
  // already typed in mixed case are left exactly as entered.
  function personName(n) { return formatIfMonocase(String(n == null ? "" : n).trim()); }
  function formatIfMonocase(s) {
    if (!s) return s;
    const letters = String(s).replace(/[^A-Za-z]/g, "");
    if (!letters) return s;
    const upper = (letters.match(/[A-Z]/g) || []).length;
    const ratio = upper / letters.length;
    if (ratio > 0.85 || ratio < 0.15) return smartTitleCase(s);   // near all-caps or all-lower
    return s;
  }
  // Standard routine agenda items have fixed preamble wording (firm house text) that
  // is always auto-filled in the Notice and the Minutes.
  function routineKind(title) {
    const t = String(title || "").toLowerCase();
    if (/appoint.*chair|elect.*chair|chairperson of the meeting|chairman of the meeting/.test(t)) return "chair";
    if (/ascertain.*quorum|\bquorum\b/.test(t)) return "quorum";
    if (/leave of absence/.test(t)) return "leave";
    if (/committee/.test(t) && /minutes/.test(t)) return "cmtminutes";
    if (/acknowledge.*notice/.test(t)) return "acknotice";
    if (/(take note|confirm).*minutes|minutes of the (previous|last)/.test(t)) return "minutes";
    if (/circular resolution/.test(t)) return "circular";
    if (/disclosure of interest|\bmbp.?1\b|section 184|annual declaration|\bdir.?8\b/.test(t)) return "disclosure";
    if (/any other (matter|business)/.test(t)) return "anyother";
    return null;
  }
  // Firm-wide editable standard wording (master templates). Admin/Partner/Manager can override
  // these under Document Settings; when set, the override replaces the built-in wording in every
  // meeting's documents (dynamic details like dates/names are still auto-filled around it).
  const DEFAULT_WORDING = {
    "notice.chair": "The members of the Board attending the meeting can amongst themselves appoint a chairperson to conduct the proceedings of the meeting.",
    "notice.quorum": "The Chairperson shall confirm the presence of the Directors at the meeting. The Chairperson shall ascertain the quorum throughout the meeting. The quorum for a Meeting of the Board of Directors of a Company shall be one third of its total strength or two directors, whichever is higher. No business shall be transacted at any Board Meeting unless there is a valid quorum both at the time when the meeting is called to order and throughout the Meeting.",
    "notice.leave": "The Members of the Board may consider granting leave of absence if any of the directors are not able to attend the meeting.",
    "notice.circular": "The Directors had approved the following resolutions by way of circulation since the previous Board meeting. The Board be hereby informed that as per section 175(2) of the Companies Act, 2013, resolutions passed by circulation shall be noted at a subsequent meeting of the Board and therefore the copy of the resolutions passed by circulation since the last board meeting will be placed before the Board. The Board members be requested to take such circular resolutions on record:",
    "notice.disclosure": "Disclosures by the Directors under Section 184(1) of the Act notifying their interest in other entities, associations, or individuals whether directly or through their relatives (in Form MBP-1), and declarations by the Directors under Section 164 (1) and (2) of the Act (in Form DIR-8) have been received by the Company. The copies of these disclosures and declarations will be tabled before the Board.",
    "notice.anyother": "The Board may discuss any other matter with the permission of the Chair and the majority of the Directors present in the meeting.",
    "minutes.quorum": "The quorum was assessed at the commencement of the Board Meeting of the Company. It was declared that a valid quorum was present in the meeting and the proceedings were accordingly commenced.",
    "minutes.circular": "The Board took note of the Circular Resolutions passed by the Board of Directors of the Company by way of circulation since the previous Board Meeting.",
    "minutes.disclosure": "The disclosures of interest in Form MBP-1 and the declarations in Form DIR-8 received from the Directors under Sections 184 and 164 of the Companies Act, 2013 were tabled before the Board and were noted.",
    "minutes.leadIn": "The Board Members considered and approved the same by passing the following resolution unanimously:",
    "minutes.voteOfThanks": "There being no other business, the meeting concluded with a vote of thanks to the Chair.",
    "disclosureResolution": "“RESOLVED THAT the notices and declarations as required under Section 184 and Section 164 of the Companies Act, 2013 made by the Directors of the Company be and are hereby taken on record.\n\nRESOLVED FURTHER THAT any Director of the Company be and is hereby authorised to do all such acts, deeds and things as would be necessary to give effect to this resolution, including filing of the necessary forms with the Registrar of Companies, if any.”",
  };
  function wordingOverride(key) { const o = DB.docSettings && DB.docSettings.wording; return (o && o[key] != null && o[key] !== "") ? o[key] : ""; }
  function wording(key) { return wordingOverride(key) || DEFAULT_WORDING[key] || ""; }

  function routinePreamble(title, mode, c, m) {
    const k = routineKind(title); if (!k) return "";
    const ov = wordingOverride(mode + "." + k); if (ov) return ov;   // firm master-template override wins
    const chair = meetingChair(c, m);   // the chairperson actually present (never an absent director)
    if (mode === "notice") return ({
      chair: "The members of the Board attending the meeting can amongst themselves appoint a chairperson to conduct the proceedings of the meeting.",
      quorum: `${m.mode === "Physical" ? "The Chairperson shall confirm the presence of the Directors at the meeting." : "The Chairperson shall confirm the participation of the Directors through Video Conferencing Mode."} The Chairperson shall ascertain the quorum throughout the meeting. The quorum for a Meeting of the Board of Directors of a Company shall be one third of its total strength or two directors, whichever is higher. No business shall be transacted at any Board Meeting unless there is a valid quorum both at the time when the meeting is called to order and throughout the Meeting.`,
      leave: "The Members of the Board may consider granting leave of absence if any of the directors are not able to attend the meeting.",
      minutes: `The Board of Directors of the Company will be requested to take note of the Minutes of the ${(() => { const pv = bmDates(m).prev; return pv && pv.date ? `previous Board Meeting held on ${fmtDateLong(pv.date)}` : "previous Board Meeting"; })()}.`,
      cmtminutes: "The Board of Directors of the Company will be requested to take note of the Minutes of the previous meeting(s) of the Committee(s) of the Board.",
      circular: "The Directors had approved the following resolutions by way of circulation since the previous Board meeting. The Board be hereby informed that as per section 175(2) of the Companies Act, 2013, resolutions passed by circulation shall be noted at a subsequent meeting of the Board and therefore the copy of the resolutions passed by circulation since the last board meeting will be placed before the Board. The Board members be requested to take such circular resolutions on record:",
      disclosure: "Disclosures by the Directors under Section 184(1) of the Act notifying their interest in other entities, associations, or individuals whether directly or through their relatives (in Form MBP-1), and declarations by the Directors under Section 164 (1) and (2) of the Act (in Form DIR-8) have been received by the Company. The copies of these disclosures and declarations will be tabled before the Board.",
      anyother: "The Board may discuss any other matter with the permission of the Chair and the majority of the Directors present in the meeting.",
    })[k] || "";
    const prev = bmDates(m).prev;
    if (k === "chair") {
      const nm = personName(chair.name) || BLANK;
      if (m.mode === "Physical") return `With the unanimous consent of the Directors present at the meeting, ${nm} was appointed as the Chairperson of the meeting and took the Chair.`;
      return `With the unanimous consent of the Directors present at the meeting, ${nm} was appointed as the Chairperson for the meeting. ${firstName(nm)} took the Chair and confirmed that the participants could see and hear each other clearly, that the agenda and all relevant material for the meeting were available, and that no unauthorised or uninvited person had access to the proceedings.\n\nIn accordance with Rule 3 of the Companies (Meetings of Board and its Powers) Rules, 2014, a roll call of all the Directors and invitees participating through video conferencing was conducted. All the participants announced their names and confirmed that no other person had access to the proceedings of the meeting, that they had received the agenda and all relevant material, and that they could clearly see and hear the other participants.\n\nThe Board was further informed that all compliances with respect to the holding of the meeting, as required under the Companies Act, 2013 read with the rules made thereunder, had been duly complied with.`;
    }
    if (k === "quorum") return "The quorum was assessed at the commencement of the Board Meeting of the Company. It was declared that a valid quorum was present in the meeting and the proceedings were accordingly commenced.";
    if (k === "leave") { const lv = (m.attendance || []).filter(a => a.leave).map(a => personName(directorName(c, a.directorId))); return lv.length ? `Leave of absence was granted to ${lv.join(", ")} for not attending the Board Meeting, with the permission of the Board.` : "All the members of the Board being present in the meeting, there was no requirement to grant leave of absence."; }
    if (k === "minutes") return `The Minutes of the previous Board Meeting${prev && prev.date ? " held on " + fmtDateLong(prev.date) : ""} were tabled before the Board for its review. The Board reviewed and confirmed the contents of the Minutes of the Meeting.`;
    if (k === "cmtminutes") return "The Minutes of the previous meeting(s) of the Committee(s) of the Board were tabled before the Board and were noted and confirmed.";
    if (k === "circular") return "The Board took note of the Circular Resolutions passed by the Board of Directors of the Company by way of circulation since the previous Board Meeting.";
    if (k === "disclosure") return "The disclosures of interest in Form MBP-1 and the declarations in Form DIR-8 received from the Directors under Sections 184 and 164 of the Companies Act, 2013 were tabled before the Board and were noted.";
    if (k === "anyother") return "There being no other matter, the Meeting concluded with a vote of thanks to the Chair.";
    return "";
  }

  // Disclosure-of-interest resolution — taken only at the first Board Meeting of the FY.
  function disclosureResolution(c) {
    return wording("disclosureResolution");
  }

  // The firm's standard "general" agenda items, common to every Board Meeting.
  // The disclosure-of-interest item is taken only at the FIRST Board Meeting of the FY.
  const GENERAL_AGENDA = [
    { title: "To appoint the Chairperson of the meeting", type: "Routine", section: "Sec. 175, SS-1" },
    { title: "To ascertain quorum of the meeting", type: "Routine", section: "Sec. 174, SS-1 4.1" },
    { title: "To grant leave of absence, if any", type: "Routine", section: "SS-1 3.2" },
    { title: "To take note and confirm the minutes of the previous Board Meeting", type: "Routine", section: "Sec. 118, SS-1 7" },
    { title: "To take note and confirm the minutes of the previous Committee Meeting(s)", type: "Routine", section: "Sec. 118, SS-1 7" },
    { title: "To take note of circular resolutions passed since the last Board Meeting", type: "Routine", section: "Sec. 175(2)" },
    { title: "To take notice(s) of disclosure of interest(s) and annual declaration(s) pursuant to Sections 184 and 164 of the Companies Act, 2013, received from the Directors", type: "Routine", firstBMonly: true, section: "Sec. 184(1), Sec. 164" },
    { title: "Any other matter with the consent of the Chairperson", type: "Routine", last: true, section: "" },
  ];
  // Is this the first Board Meeting of its financial year for the company?
  function isFirstBMofFY(m) {
    // Compare within the same financial year (by meeting NUMBER, e.g. "04/2026-27"), and rank by
    // the meeting's sequence number ("01","02",…) — falling back to date only when a number is
    // absent. This is robust to mis-dated meetings (a 4th BM numbered 04/… is never "first").
    // Meetings of the same FY are ranked on a TOTAL order: sequence number first (a 4th BM
    // numbered "04/…" is never first, even if mis-dated), then date, then creation order, then id.
    // A total order guarantees EXACTLY ONE meeting of the year is the first — previously a tie
    // (a second meeting mis-numbered "01/…", or a blank number on the same date) made BOTH
    // meetings "first", so the disclosure-of-interest item was added to each of them.
    const seq = (x) => { const mm = String((x && x.number) || "").match(/^\s*(\d+)/); return mm ? parseInt(mm[1], 10) : Infinity; };
    const key = (x) => [seq(x), String((x && x.date) || "9999-99-99"), String((x && x.createdAt) || ""), String((x && x.id) || "")];
    const ranksBefore = (a, b) => {
      const ka = key(a), kb = key(b);
      for (let i = 0; i < ka.length; i++) { if (ka[i] < kb[i]) return true; if (ka[i] > kb[i]) return false; }
      return false;
    };
    const fy = meetingFY(m);
    const peers = companyMeetings(m.companyId).filter(x => x.id !== m.id && meetingFY(x) === fy);
    return !peers.some(x => ranksBefore(x, m));
  }
  // Does the agenda already contain a same-kind / same-titled item? (avoids repeats)
  function agendaHasSimilar(m, title) {
    const k = routineKind(title);
    const norm = (s) => String(s || "").toLowerCase().replace(/\W+/g, " ").trim();
    return (m.agenda || []).some(a => (k && routineKind(a.title) === k) || norm(a.title) === norm(title));
  }
  // Insert an agenda item, keeping any "Any other matter" item last.
  function insertAgendaItem(m, item) {
    m.agenda = m.agenda || [];
    const rec = { id: uid("ag"), title: item.title || "", type: item.type || "Routine", section: item.section || "", preamble: item.preamble || "", noticePreamble: item.noticePreamble || "", minutesPreamble: item.minutesPreamble || "", resolution: item.resolution || "", resolutionTables: item.resolutionTables || [] };
    const lastIdx = m.agenda.findIndex(a => routineKind(a.title) === "anyother");
    if (!item.last && lastIdx >= 0) m.agenda.splice(lastIdx, 0, rec); else m.agenda.push(rec);
    renumberAgenda(m);
    return rec;
  }
  // Add the firm's general agenda items (deduped; disclosure only for the first BM of the FY).
  function addGeneralAgenda(m) {
    const first = isFirstBMofFY(m);
    let added = 0;
    GENERAL_AGENDA.forEach(g => {
      if (g.firstBMonly && !first) return;
      if (agendaHasSimilar(m, g.title)) return;
      insertAgendaItem(m, { title: g.title, type: g.type, last: g.last });
      added++;
    });
    return { added, first };
  }

  // CSR applicability — a per-company flag (set on Add/Edit Client). Gates the CSR item below.
  function isCsrApplicable(c) { return !!(c && c.csrApplicable); }
  // Pre-AGM (annual-accounts) Board-Meeting agenda — the items that must appear in the BM held
  // before the AGM, ON TOP OF the routine general agenda. Financial years are derived from the
  // meeting date; names for authorisation and the AGM day/date/time/place are left blank (____)
  // for the user to fill. The CSR item is included only when CSR applies to the company.
  function preAgmItems(c, m) {
    const d = m && m.date ? new Date(m.date) : null;
    const valid = d && !isNaN(d);
    const y = valid ? d.getFullYear() : null, mo = valid ? d.getMonth() : 8;
    const endY = y ? (mo >= 3 ? y : y - 1) : null;         // FY that just ended (31 March endY)
    const fyEnd = endY ? "31 March " + endY : "31 March ____";
    const fyLabel = endY ? (endY - 1) + "-" + String(endY).slice(2) : "____-__";      // e.g. 2024-25
    const nextFy = endY ? endY + "-" + String(endY + 1).slice(2) : "____-__";         // e.g. 2025-26 (CSR plan year)
    const fyStart = endY ? "01 April " + (endY - 1) : "01 April ____";
    const items = [
      { title: "To take note of the related party transactions entered during the year", type: "Special",
        preamble: `The list of related party transactions entered between ${fyStart} and ${fyEnd} is placed before the Board to take note. All such transactions were in the ordinary course of business and on an arm's length basis and did not require approval under Section 188 of the Companies Act, 2013.`,
        resolution: `"RESOLVED THAT the list of related party transactions entered during the financial year ${fyLabel} as placed before the Board be and is hereby taken on record.\nRESOLVED FURTHER THAT any of the Directors or the Company Secretary of the Company be and are hereby severally authorized to do all such acts, deeds, matters and things as may be necessary to give effect to the above resolution."` },
      { title: `To consider and approve the Annual Financial Statements for the financial year ended ${fyEnd}`, type: "Special",
        preamble: `The draft Annual Financial Statements of the Company, comprising the Balance Sheet as at ${fyEnd}, the Statement of Profit and Loss and the Cash Flow Statement for the financial year ended ${fyEnd}, together with the Notes and Schedules, as reviewed by the Statutory Auditors, are placed before the Board for approval.`,
        resolution: `"RESOLVED THAT pursuant to Section 129 of the Companies Act, 2013 and the rules made thereunder, the Annual Financial Statements comprising the Balance Sheet, the Statement of Profit and Loss and the Cash Flow Statement for the financial year ended ${fyEnd}, together with the Notes and Schedules and the accounting policies, as tabled before the Board, be and are hereby approved.\nRESOLVED FURTHER THAT ____________, Director and ____________, Director of the Company be and are hereby authorized to sign the Annual Financial Statements for the financial year ended ${fyEnd}.\nRESOLVED FURTHER THAT any of the Directors and/or the Company Secretary of the Company be and are hereby authorized to do all such acts, matters and things as may be necessary to give effect to the above resolution."` },
      { title: `To take note of the Auditors' Report on the Audited Financial Statements for the financial year ended ${fyEnd}`, type: "Special",
        preamble: `The Auditors' Report on the Audited Financial Statements of the Company for the financial year ended ${fyEnd}, issued by the Statutory Auditors of the Company, is placed before the Board. The Board is requested to consider the report and any remarks contained therein.`,
        resolution: `"RESOLVED THAT the Board hereby takes note of the Auditors' Report issued by the Statutory Auditors of the Company, together with the signed Audited Financial Statements for the financial year ended ${fyEnd}, to be placed before the members of the Company at the forthcoming Annual General Meeting for their adoption and approval."` },
      ...(isCsrApplicable(c) ? [{ title: `To approve the CSR Annual Action Plan for the financial year ${nextFy}`, type: "Special",
        preamble: `The draft CSR Annual Action Plan for the financial year ${nextFy}, as formulated and recommended by the CSR Committee, is placed before the Board for approval.`,
        resolution: `"RESOLVED THAT pursuant to the recommendation of the CSR Committee, the draft CSR Annual Action Plan for the financial year ${nextFy} as placed before the Board be and is hereby approved.\nRESOLVED FURTHER THAT any deviation or alteration in the said Annual Action Plan shall be carried out based on the recommendation of the CSR Committee."` }] : []),
      { title: `To approve the Board's Report for the financial year ended ${fyEnd}`, type: "Special",
        preamble: `The draft Board's Report of the Company for the financial year ended ${fyEnd}, together with its annexures, is placed before the Board for approval.`,
        resolution: `"RESOLVED THAT pursuant to Section 134 of the Companies Act, 2013, the draft Board's Report of the Company for the financial year ended ${fyEnd}, together with its annexures, as placed before the Board, be and is hereby approved.\nRESOLVED FURTHER THAT ____________, Director and ____________, Director of the Company be and are hereby jointly authorized to sign the Board's Report on behalf of the Board.\nRESOLVED FURTHER THAT any of the Directors and/or the Company Secretary of the Company be and are hereby authorized to issue the same to the members of the Company along with the Annual Financial Statements and the Auditors' Report thereon."` },
      { title: "To fix the day, date, time and place of the Annual General Meeting and to approve the notice thereof", type: "Special",
        preamble: `The Annual General Meeting of the members of the Company for the financial year ended ${fyEnd} is required to be convened. The Board is requested to fix the day, date, time and place of the Annual General Meeting and to approve the notice convening the same.`,
        resolution: `"RESOLVED THAT the Annual General Meeting of the members of the Company for the financial year ended ${fyEnd} be held on ____________ (day), ____________ (date) at ____________ (time) at ____________ (place).\nRESOLVED FURTHER THAT the draft notice convening the said Annual General Meeting as placed before the Board be and is hereby approved and any of the Directors and/or the Company Secretary of the Company be and is hereby authorized to issue the same."` },
      { title: "To authorize the Directors to sign the annual e-forms", type: "Special",
        preamble: "In order to file the annual e-forms with the Registrar of Companies, the Board is requested to authorize the Directors and/or the Company Secretary to digitally sign and file the same.",
        resolution: `"RESOLVED THAT any of the Directors and/or the Company Secretary of the Company be and are hereby severally authorized to digitally sign the annual e-forms arising out of the items transacted at the Annual General Meeting and to file the same with the Registrar of Companies."` },
    ];
    items.forEach(it => { it.type = "Pre-AGM"; });          // tag as pre-AGM (a resolution-bearing business item)
    return items;
  }
  // Add the pre-AGM agenda to a meeting (deduped; keeps "any other matter" last).
  function addPreAgmAgenda(m) {
    const c = getCompany(m.companyId);
    let added = 0;
    preAgmItems(c, m).forEach(it => { if (agendaHasSimilar(m, it.title)) return; insertAgendaItem(m, it); added++; });
    // A pre-AGM Board Meeting does NOT carry the annual disclosure-of-interest item — remove it.
    const before = (m.agenda || []).length;
    m.agenda = (m.agenda || []).filter(a => routineKind(a.title) !== "disclosure");
    if (m.agenda.length !== before) renumberAgenda(m);
    return { added };
  }

  function agendaSectionRef(a) {
    if (a.section) return a.section;
    const ga = GENERAL_AGENDA.find(g => g.title === a.title);
    return ga ? ga.section || "" : "";
  }
  function agendaNotesTable(c, m) {
    const rows = (m.agenda || []).map((a, i) => {
      const num = String(i + 1).padStart(2, "0");
      const rk = routineKind(a.title);
      const pre = a.noticePreamble || a.preamble || routinePreamble(a.title, "notice", c, m) || "The Board may consider and take note of the same.";
      // Routine items carry only a preamble — except disclosure of interest, whose resolution
      // is taken at the FIRST Board Meeting of the financial year.
      let resBlock = "";
      if (!rk && (a.resolution || (a.resolutionTables || []).length)) resBlock = `<p>The Board may, if thought fit, pass the following resolution with or without modification:</p>${resolutionParas(a.resolution, true)}${resTablesHtml(a)}`;
      else if (rk === "disclosure" && isFirstBMofFY(m)) resBlock = `<p>The Board may take note of the disclosures by the Directors and pass the following resolution with or without modification:</p>${resolutionParas(disclosureResolution(c), true)}`;
      else if (rk === "circular" && (a.circularResolutions || []).length) {
        // List each circular resolution passed since the last meeting (for the notice notes).
        resBlock = a.circularResolutions.map(cr => {
          const parts = ["CIRCULAR RESOLUTION"];
          if (cr.ref) parts.push(`– ${cr.ref}`);
          if (cr.date) parts.push(`DATED (${String(cr.date).toUpperCase()})`);
          if (cr.subject) parts.push(`– ${String(cr.subject).toUpperCase()}`);
          const manner = cr.passing === "majority" ? "by majority" : "unanimously";
          return `<p><b>${esc(parts.join(" "))}:</b></p><p>The following resolution was passed by circulation ${manner}${cr.date ? ` on ${esc(cr.date)}` : ""}:</p>${resolutionParas(cr.resolution, true)}`;
        }).join("<br>");
      }
      return `<tr><td style="vertical-align:top;white-space:nowrap"><b>Agenda Point ${num}</b></td>
        <td><p style="margin:0"><b>${esc((a.title || BLANK).toUpperCase())}:</b></p>${BLANK_P}
        ${preambleParas(pre)}${resBlock}</td></tr>`;
    }).join("");
    return `<table><thead><tr><th>Agenda Number</th><th>Agenda Points</th></tr></thead><tbody>${rows || `<tr><td>—</td><td>${BLANK}</td></tr>`}</tbody></table>`;
  }
  function noticeSignatory(c, m) {
    const nm = (m.signatoryName || "").trim();
    // A typed name that matches a director/KMP uses their full particulars; a name not on the
    // list is used verbatim (custom signer); blank falls back to the chairperson / first director.
    let d = nm ? directorByName(c, nm) : null;
    if (!nm) d = director(c, m.signatoryId) || director(c, m.chairmanId) || (c.directors || [])[0] || {};
    const name = nm ? (d ? d.name : nm) : (d && d.name) || BLANK;
    const desig = (d && d.designation) || "Director";
    const din = (d && d.din) || "________";
    const addr = d && d.address;
    return `<p>For <b>${esc((c.name || "").toUpperCase())}</b></p><br><br>
      <p>${esc(name)}<br>${esc(desig)} (DIN: ${esc(din)})<br>Address: ${addr ? esc(addr) : "____________"}</p>`;
  }

  function genNotice(c, m) {
    if (isCmtMtg(m)) return genCmtNotice(c, m);
    const items = (m.agenda || []).map(a => `<li>${esc(a.title || BLANK)}</li>`).join("") || `<li>${BLANK}</li>`;
    const coName = formatIfMonocase(c.name || "");      // intro reads in normal case, not ALL CAPS
    const shorter = !!m.shorterNotice;
    const noticeHead = `Notice: Convening the ${esc(m.number || BLANK)} Board Meeting`;
    const lead = shorter ? "SHORTER NOTICE" : "NOTICE";
    const mail = esc(c.email || "____________");
    return `<p>Date: ${esc(fmtDateLong(m.noticeDate || m.date))}</p><br>
      <p>To,<br>The Board of Directors,<br><b>${esc((c.name || "").toUpperCase())}</b><br>${esc(regdOf(c, m))}</p><br>
      <p class="doc-center"><b>${esc(noticeHead)}</b></p><br>
      <p>${lead} is hereby given that the ${esc(m.number || BLANK)} Meeting of the Board of Directors of ${esc(coName)} is to be held on <b>${esc(dayName(m.date))}, ${esc(fmtDateLong(m.date))}</b> at <b>${esc(fmtTime(m.startTime))} (IST)</b> ${modeVenueClause(c, m)}, to transact the following business:</p>
      <ol>${items}</ol>
      <p>Requesting you all to make it convenient to attend the meeting. Video conference facility is available for the Directors to attend the Board meeting. The Director interested to participate through video conferencing shall communicate their intention to the following mail ID: ${mail}. In case of your inability to attend the meeting, please do inform by emailing us at ${mail} to enable the Board to grant you leave of absence.</p>
      ${noticeSignatory(c, m)}
      <hr>
      <p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>
      ${agendaNotesTable(c, m)}`;
  }

  function genAgenda(c, m) {
    if (isCmtMtg(m)) return genCmtAgenda(c, m);
    return `<p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>
      <p class="doc-center">${esc(m.number || "")} Meeting of the Board of Directors of <b>${esc(c.name)}</b><br>
      to be held on ${esc(dayName(m.date))}, ${esc(fmtDateLong(m.date))} at ${esc(fmtTime(m.startTime))} (IST)</p><hr>
      ${agendaNotesTable(c, m)}`;
  }

  // The directors' attendance table (board directors only — no KMPs). Reused by the template engine.
  function attendanceTable(c, m) {
    const sig = m.mode !== "Physical" ? "Attended via video conferencing" : "";
    const dirsOnly = (c.directors || []).filter(d => { const g = (d.designation || "").trim(); return !g || /director|designated partner/i.test(g); });
    const rows = dirsOnly.map((d, i) => `<tr><td>${i + 1}</td><td>${esc(d.name)}</td><td style="height:34px">${sig}</td></tr>`).join("")
      || `<tr><td>1</td><td>${BLANK}</td><td>${sig}</td></tr>`;
    return `<table><thead><tr><th>Sl. No.</th><th>Name of the Director</th><th>Signature</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function genAttendance(c, m) {
    if (isCmtMtg(m)) return genCmtAttendance(c, m);
    const venue = m.mode === "Physical" ? (m.venue || regdOf(c, m)) : regdOf(c, m);
    return `<p class="doc-center"><b>${esc((c.name || "").toUpperCase())}</b></p>
      <p class="doc-center">CIN: ${esc(c.cin || "________")}</p><br>
      <p class="doc-center"><b>ATTENDANCE SHEET</b></p><br>
      <p class="doc-center"><b>${esc(m.number || BLANK)} MEETING OF BOARD OF DIRECTORS</b></p><br>
      <p><b>Venue :</b> ${esc(venue)}</p>
      <p><b>Date :</b> ${esc(fmtDateLong(m.date))}</p>
      <p><b>Time :</b> ${esc(fmtTime(m.startTime))}</p><br>
      ${attendanceTable(c, m)}
      <br><br>
      <p>Place: ${esc((DB.docSettings && DB.docSettings.place) || "")}</p>
      <p>Date: ${esc(fmtDateLong(m.date))}</p><br><br>
      <p style="text-align:left"><b>Authenticated by Chairperson</b></p>`;
  }

  // The minutes body — Directors Present / In Attendance tables + the numbered sections
  // (opening, business items, vote of thanks). Reused by the template engine ({{MINUTES_BODY}}).
  function minutesBody(c, m) {
    const present = (m.attendance || []).filter(a => a.present && !a.leave);
    const presentList = present.length ? present.map(a => director(c, a.directorId)).filter(Boolean) : (c.directors || []);
    const modeText = m.mode === "Physical" ? "In person" : "Video-conference";
    const row = (name, desig) => `<tr><td>${esc(name || BLANK)}</td><td>${esc(desig || "Director")}</td><td>${modeText}</td><td>____________</td></tr>`;
    const isDir = (d) => { const g = (d && d.designation || "").trim(); return !g || /director|designated partner/i.test(g); };
    const dirsPresent = presentList.filter(isDir);
    const kmpsPresent = presentList.filter(d => !isDir(d));
    const dirTable = (dirsPresent.length ? dirsPresent : [{}]).map(d => row(d.name, d.designation)).join("");
    const inv = (m.invitees || []).filter(x => x.name);
    const invTable = kmpsPresent.map(d => row(d.name, d.designation)).join("") + inv.map(x => row(x.name, x.role || "Invitee")).join("");
    const hasAttendance = kmpsPresent.length || inv.length;
    const tbl = (rows) => `<table><thead><tr><th>Name</th><th>Designation</th><th>Mode of Presence</th><th>Location</th></tr></thead><tbody>${rows}</tbody></table>`;
    let hn = 0;
    const H = (t) => `<p style="margin:0;text-align:left"><b>${++hn}.&nbsp;&nbsp;<u>${esc(t)}:</u></b></p>`;
    const section = (heading, text) => `${H(heading)}${BLANK_P}${preambleParas(text)}${BLANK_P}`;
    const opening = section("APPOINTMENT OF THE CHAIRPERSON OF THE MEETING", routinePreamble("To appoint the Chairperson of the meeting", "minutes", c, m))
      + section("QUORUM", routinePreamble("To ascertain quorum of the meeting", "minutes", c, m))
      + section("LEAVE OF ABSENCE", routinePreamble("To grant leave of absence", "minutes", c, m));
    const SKIP = new Set(["chair", "leave", "quorum", "anyother"]);
    const body = (m.agenda || []).filter(a => !SKIP.has(routineKind(a.title))).map(a => {
      const rk = routineKind(a.title);
      const willResolve = !rk && (!!a.resolution || a.type === "Special" || a.type === "Pre-AGM");
      const discRes = rk === "disclosure" && isFirstBMofFY(m);
      const crs = rk === "circular" ? (a.circularResolutions || []) : [];
      const circularPre = crs.length
        ? (a.preamble || "The Directors had approved the following resolutions by way of circulation since the previous Board Meeting. The Board members were requested to take such circular resolutions on record. The Directors considered and took note of the below resolutions:")
        : null;
      const pre = rk === "circular" && circularPre ? circularPre
        : rk ? (a.minutesPreamble || a.preamble || routinePreamble(a.title, "minutes", c, m) || "The matter was noted by the Board.")   // imported minutes text wins (e.g. Noting of Minutes)
        : (a.minutesPreamble || a.preamble || "The matter was placed before the Board and discussed.");
      const resText = willResolve ? (a.resolution || "“RESOLVED THAT ____________________________________.”") : (discRes ? disclosureResolution(c) : "");
      const leadIn = discRes
        ? "The Board took note of the disclosures received from the Directors and passed the following resolution unanimously:"
        : wording("minutes.leadIn");
      if (rk === "circular" && crs.length) {
        const crBlocks = crs.map(cr => {
          const parts = ["CIRCULAR RESOLUTION"];
          if (cr.ref) parts.push(`– ${cr.ref}`);
          if (cr.date) parts.push(`DATED (${cr.date.toUpperCase()})`);
          if (cr.subject) parts.push(`– ${cr.subject.toUpperCase()}`);
          const subHead = parts.join(" ");
          const manner = cr.passing === "majority" ? "by majority" : "unanimously";
          return `<p><b>${esc(subHead)}:</b></p><p>The following resolution was passed by circulation ${manner}${cr.date ? ` on ${esc(cr.date)}` : ""}:</p>${resolutionParas(cr.resolution, true)}`;
        }).join("<br>");
        return `${H((a.title || BLANK).toUpperCase())}${BLANK_P}${preambleParas(pre)}${BLANK_P}${crBlocks}${BLANK_P}`;
      }
      return `${H((a.title || BLANK).toUpperCase())}${BLANK_P}
        ${preambleParas(pre)}
        ${resText ? `${BLANK_P}<p>${leadIn}</p>${BLANK_P}${resolutionParas(resText, false)}` : ""}${resTablesHtml(a)}${BLANK_P}`;
    }).join("");
    return `<p><b><u>DIRECTORS PRESENT:</u></b></p>${tbl(dirTable)}
      ${hasAttendance ? `<p style="margin-top:10px"><b><u>IN ATTENDANCE:</u></b></p>${tbl(invTable)}` : ""}
      <br>${opening}${body}
      ${H("VOTE OF THANKS")}${BLANK_P}
      <p style="text-align:justify">${esc(wording("minutes.voteOfThanks"))}</p>`;
  }
  function genMinutes(c, m) {
    if (isCmtMtg(m)) return genCmtMinutes(c, m);
    const startU = (m.startTime || "____").toUpperCase(), endU = (m.endTime || "____").toUpperCase();
    const dateLine = `${dayName(m.date)}, ${fmtDateOrdinal(m.date)}`;   // e.g. "Wednesday, 14th January 2026"
    const regd = regdOf(c, m);
    // When the venue is the registered office (or blank), spell out the full registered-office address.
    const isRegdVenue = !m.venue || /regd|regist/i.test(m.venue);
    const venue = m.mode === "Physical"
      ? (isRegdVenue
          ? `AT THE REGISTERED OFFICE OF THE COMPANY SITUATED AT ${esc(regd.toUpperCase())}`
          : `AT ${esc(m.venue.toUpperCase())}`)
      : `THROUGH VIDEO CONFERENCE, DEEMED TO BE HELD AT THE REGISTERED OFFICE OF THE COMPANY SITUATED AT ${esc(regd.toUpperCase())}`;
    const head = `MINUTES OF THE ${esc(m.number || BLANK).toUpperCase()} MEETING OF THE BOARD OF DIRECTORS OF ${esc((c.name || "").toUpperCase())} (&ldquo;COMPANY&rdquo;) HELD ON ${esc(dateLine).toUpperCase()} ${venue}.`;
    return `<p><b>${head}</b></p><br>
      <p><b>CALLED AT: ${startU} (IST)</b></p>
      <p><b>COMMENCED AT ${startU} (IST)</b></p>
      <p><b>CONCLUDED AT ${endU} (IST)</b></p><br>
      ${minutesBody(c, m)}
      <br><br>
      <p>Date of entry in the minutes book: </p>
      <p>Date of signing of the minutes: </p><br>
      <table style="border:none;width:100%"><tbody><tr>
        <td style="border:none;padding:0">Place: ${esc((DB.docSettings && DB.docSettings.place) || "")}</td>
        <td style="border:none;padding:0;text-align:right">CHAIRPERSON</td>
      </tr></tbody></table>`;
  }

  function genShorterConsent(c, m) {
    if (isCmtMtg(m)) return genCmtShorterConsent(c, m);
    const regd = regdOf(c, m);
    const venueClause = m.mode === "Physical" ? `at ${esc(m.venue || regd)}` : `at the registered office of the Company at ${esc(regd)} through video conferencing`;
    const block = (d) => `<p class="doc-center"><b>Consent of Director</b><br>For holding Board Meeting at Shorter Notice<br>[Pursuant to Proviso of Section 173 (3) of the Companies Act, 2013]</p><br>
      <p>To:<br>The Board of Directors<br><b>${esc((c.name || "").toUpperCase())}</b><br>${esc(regd)}</p><br>
      <p>Dear Sir/Ma&rsquo;am,</p>
      <p>I, ${esc(d.name || BLANK)}, Director of ${esc((c.name || "").toUpperCase())}, hereby give my consent, pursuant to Proviso of Section 173 (3) of the Companies Act, 2013, to hold the Board Meeting on <b>${esc(dayName(m.date))}, ${esc(fmtDateLong(m.date))}</b> at <b>${esc(fmtTime(m.startTime))} (IST)</b> ${venueClause} at a shorter notice.</p><br>
      <p>Signature:</p><br><br>
      <p>Name : ${esc(d.name || BLANK)} (DIN: ${esc(d.din || "________")})<br>Date :</p>`;
    const dirs = (c.directors || []);
    return dirs.length ? dirs.map(block).join('<hr style="page-break-after:always">') : block({});
  }

  // The business items of a meeting that carry (or should carry) a resolution — used by the
  // CTC generator and its per-agenda dropdown. Routine procedural items are excluded (except
  // the disclosure resolution at the first BM of the FY).
  function ctcResolutionItems(m) {
    return (m.agenda || []).filter(a => {
      const rk = routineKind(a.title);
      if (!rk) return true;                       // all special / business items
      if (rk === "disclosure") return isFirstBMofFY(m);
      return false;
    });
  }
  // ---- CTC house format (reference: the firm's "CTC - ..." / "BR - ..." Word copies) ----------
  // Whole document bold & justified, indented a little from both margins, blocks separated by a
  // real blank line: heading → subject (bold + underlined) → resolution(s) →
  // //Certified True Copy// → "For and on behalf of the Board of" → signatory particulars.
  const CTC_IND = "margin-left:36px;margin-right:34px;";
  function ctcVenuePhrase(c, m) {
    const regd = regdOf(c, m);
    const isRegdVenue = !m.venue || /regd|regist/i.test(m.venue);
    return m.mode === "Physical"
      ? (isRegdVenue ? regd : m.venue)
      : `the Registered Office of the Company at ${regd} through Video Conferencing`;
  }
  function ctcHeadHtml(c, m) {
    return `CERTIFIED TRUE COPY OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS (&ldquo;THE BOARD&rdquo;) OF ${esc(((c && c.name) || BLANK).toUpperCase())} (&ldquo;THE COMPANY&rdquo;) HELD ON ${esc(dayName(m.date).toUpperCase())}, ${esc(fmtDateOrdinal(m.date).toUpperCase())} AT ${esc(ctcVenuePhrase(c, m).toUpperCase())}.`;
  }
  function ctcSignatory(c, m) {
    const signDir = (c && c.directors || []).find(d => /managing\s+director/i.test(d.designation || ""))
      || director(c, m.signatoryId) || director(c, m.chairmanId) || (c && c.directors || [])[0] || {};
    const addr = signDir.address
      ? `<p style="${CTC_IND}text-align:justify"><b>Address: ${esc(signDir.address)}</b></p>` : "";
    return `<p style="${CTC_IND}text-align:justify"><b>//Certified True Copy//</b></p>
      <p style="${CTC_IND}text-align:justify"><b>For and on behalf of the Board of</b></p>
      <p style="${CTC_IND}text-align:justify"><b>${esc(personName((c && c.name) || BLANK))}</b></p>
      ${BLANK_P}${BLANK_P}
      <p style="${CTC_IND}text-align:justify"><b>${esc(personName(signDir.name) || BLANK)}</b></p>
      <p style="${CTC_IND}text-align:justify"><b>${esc(signDir.designation || "Director")}</b></p>
      <p style="${CTC_IND}text-align:justify"><b>DIN: ${esc(signDir.din || "________")}</b></p>
      ${addr}`;
  }
  function ctcResBlock(c, m, a) {
    const rk = routineKind(a.title);
    const resText = a.resolution || (rk === "disclosure" ? disclosureResolution(c) : "“RESOLVED THAT ____________________________________.”");
    // A CTC certifies ONLY the resolution — no preamble / deliberation intro (per firm practice).
    // The subject line is bold + underlined and the resolution runs bold throughout (house style).
    return `<p style="${CTC_IND}text-align:justify"><b><u>${esc((a.title || BLANK).toUpperCase())}</u></b></p>${BLANK_P}
      ${ctcParas(resText, CTC_IND)}${resTablesHtml(a)}`;
  }
  // A CTC for ONE resolution (a separate certified copy per agenda item — never merged).
  function genCTCFor(c, m, a) {
    return `<p style="${CTC_IND}text-align:justify"><b>${ctcHeadHtml(c, m)}</b></p>${BLANK_P}
      ${ctcResBlock(c, m, a)}${BLANK_P}
      ${ctcSignatory(c, m)}`;
  }
  // genCTC(c, m, agendaId?) — a CTC for a single agenda item (the given one, else the first
  // resolution item). CTCs are produced ONE PER RESOLUTION, never merged into a single doc.
  function genCTC(c, m, agendaId) {
    if (isCmtMtg(m)) return genCmtCTC(c, m, agendaId);
    const items = ctcResolutionItems(m);
    if (!items.length) {
      return `<p style="${CTC_IND}text-align:justify"><b>${ctcHeadHtml(c, m)}</b></p>${BLANK_P}
        <p class="hint">No business resolutions found in this meeting. Add Special agenda items on the Agenda tab, then regenerate.</p>`;
    }
    const item = (agendaId && items.find(a => a.id === agendaId)) || items[0];
    return genCTCFor(c, m, item);
  }

  // Meeting count → "5th" for the FY (uses position among the company's meetings).
  function ordinalMeeting(c, m) {
    const list = companyMeetings(c.id);
    const idx = list.findIndex(x => x.id === m.id);
    return idx >= 0 ? ordinal(idx + 1) : (m.number || BLANK);
  }

  const DOC_TYPES = [
    { key: "notice",     ico: "📨", title: "Notice & Agenda",        sub: "Cover notice + detailed notes to agenda, in the firm's format.", gen: genNotice },
    { key: "attendance", ico: "✍",  title: "Attendance Sheet",       sub: "Directors' attendance sheet for signature.",                    gen: genAttendance },
    { key: "minutes",    ico: "📝", title: "Minutes",                sub: "Minutes in the firm's format (SS-1 / Companies Act).",          gen: genMinutes },
    { key: "shorter",    ico: "⏱",  title: "Shorter-Notice Consent", sub: "Each director's consent to convene at shorter notice.",         gen: genShorterConsent },
    { key: "ctc",        ico: "📋", title: "Certified True Copy",    sub: "CTC extract of minutes for Board resolutions (all items with a resolution text).", gen: genCTC },
    // Committee-meeting-only documents (firm CSR pack): members' acknowledgements of receipt.
    { key: "ackNotice", ico: "🖊", title: "Ack — Notice & Agenda",  sub: "Members' acknowledgement of receipt of the notice and agenda.",              gen: genCmtAckNotice,       committeeOnly: true },
    { key: "ackDraft",  ico: "🖊", title: "Ack — Draft Minutes",    sub: "Members' acknowledgement of receipt of the draft minutes (no comments).",    gen: genCmtAckDraftMinutes, committeeOnly: true },
    { key: "ackSigned", ico: "🖊", title: "Ack — Signed Minutes",   sub: "Members' acknowledgement of receipt of the signed minutes.",                 gen: genCmtAckSignedMinutes, committeeOnly: true },
  ];
  // The document types available for a given meeting (acknowledgements are committee-only).
  function docTypesFor(m) { return DOC_TYPES.filter(d => !d.committeeOnly || isCmtMtg(m)); }

  /* =================================================================
     9-A. COMMITTEE MEETINGS (Sec 135 / 177 / 178; SS-1 applies mutatis mutandis)
     ---------------------------------------------------------------
     Committees are stored per client as c.committees = [{id, name, ref, memberIds,
     chairId, quorumNum}]. A committee meeting is a DB.meetings record with
     kind:"Committee" + committeeId/committeeName — it reuses the whole meeting
     workspace (agenda, attendance, drafting, documents, compliance) with
     committee-specific wording. The document wording below is a PLACEHOLDER
     house format (per the Act and SS-1) to be replaced with the firm's own
     committee templates when provided.
     ================================================================= */
  // CSR Committee first — the firm's current focus (it's the default in the pickers).
  const STANDARD_COMMITTEES = [
    { name: "Corporate Social Responsibility Committee", ref: "Sec 135(1)" },
    { name: "Audit Committee", ref: "Sec 177" },
    { name: "Nomination and Remuneration Committee", ref: "Sec 178(1)" },
    { name: "Stakeholders Relationship Committee", ref: "Sec 178(5)" },
  ];
  // Is this committee / committee meeting the CSR Committee?
  function isCsrName(nm) { return /csr|corporate social/i.test(String(nm || "")); }
  function isCsrCmtMtg(c, m) { return isCmtMtg(m) && isCsrName(cmtName(c, m)); }
  // Pre-load the standard CSR Committee BUSINESS agenda (Sec 135 / CSR Rules) — the committee-level
  // recommendations. Deduped; inserted before "Any other matter". Prune what a given meeting
  // doesn't need on the Agenda tab.
  function addCsrAgenda(m) {
    let added = 0;
    CSR_COMMITTEE_ITEMS.forEach(r => {
      if (agendaHasSimilar(m, r.title)) return;
      insertAgendaItem(m, {
        title: r.title, type: r.type === "Noting" ? "Routine" : "Special",
        preamble: r.minutesPreamble || r.noticePreamble || "",
        noticePreamble: r.noticePreamble || "", minutesPreamble: r.minutesPreamble || "",
        resolution: r.type === "Noting" ? "" : r.body,
        resolutionTables: r.tables || [],
      });
      added++;
    });
    renumberAgenda(m);
    return { added };
  }
  // The standard "general" agenda of a committee meeting — the FIRM's order & titles (from the
  // reference CSR pack in Documents/CSR Committee/): elect Chairman → leave → quorum →
  // previous minutes → acknowledge the notice → … → any other matter.
  const COMMITTEE_GENERAL_AGENDA = [
    { title: "To elect the Chairman of the Meeting", type: "Routine", section: "SS-1" },
    { title: "To grant leave of absence", type: "Routine", section: "SS-1 3.2" },
    { title: "To ascertain the Quorum present at the meeting", type: "Routine", section: "SS-1 3.5" },
    { title: "To take note of the minutes of the previous Meeting of the Committee", type: "Routine", section: "Sec 118 · SS-1 7" },
    { title: "To acknowledge the notice of the Meeting", type: "Routine", section: "SS-1 1.3" },
    { title: "Any other matter with the permission of the Chair and majority of the members present at the Meeting", type: "Routine", last: true, section: "" },
  ];
  function addCommitteeGeneralAgenda(m) {
    let added = 0;
    COMMITTEE_GENERAL_AGENDA.forEach(g => {
      if (agendaHasSimilar(m, g.title)) return;
      insertAgendaItem(m, { title: g.title, type: g.type, last: g.last, section: g.section });
      added++;
    });
    renumberAgenda(m);
    return { added };
  }
  // Next number within the committee's own series for the relevant FY, e.g. "01/2025-26".
  function suggestCmtMeetingNo(cid, cmtId) {
    const ms = committeeMeetings(cid, cmtId);
    const seqOf = (x) => { const mm = String((x && x.number) || "").match(/^\s*(\d+)/); return mm ? parseInt(mm[1], 10) : 0; };
    const fys = ms.map(meetingFY).filter(f => /^\d{4}-\d{2}$/.test(f));
    const latestFY = fys.sort().slice(-1)[0];
    const curFY = fyOf(nowISO());
    const targetFY = (latestFY && latestFY > curFY) ? latestFY : curFY;
    const inFY = ms.filter(x => meetingFY(x) === targetFY);
    const maxSeq = inFY.length ? Math.max(...inFY.map(seqOf)) : 0;
    return String(maxSeq + 1).padStart(2, "0") + "/" + targetFY;
  }
  // Chairperson of the committee meeting (never an absent member).
  function cmtChair(c, m) {
    const att = (m.attendance || []);
    const isAbsent = (did) => att.some(a => a.directorId === did && (a.leave || (!a.present && att.some(x => x.present))));
    const chosen = director(c, m.chairmanId);
    if (chosen && !isAbsent(chosen.id)) return chosen;
    const k = committeeOf(c, m);
    const kChair = k && director(c, k.chairId);
    if (kChair && !isAbsent(kChair.id)) return kChair;
    return cmtMembers(c, m).find(d => !isAbsent(d.id)) || chosen || {};
  }
  /* ---- Firm-format helpers (from the reference CSR pack in Documents/CSR Committee/) ---- */
  // Short name: "CSR Committee" for the CSR committee, else the committee's full name.
  function cmtShortName(c, m) { return isCsrCmtMtg(c, m) ? "CSR Committee" : cmtName(c, m); }
  // Heading name (caps): the CSR committee reads "CORPORATE SOCIAL RESPONSIBILITY (CSR) COMMITTEE".
  function cmtHeadName(c, m) { return isCsrCmtMtg(c, m) ? "CORPORATE SOCIAL RESPONSIBILITY (CSR) COMMITTEE" : cmtName(c, m).toUpperCase(); }
  // "9:45" for the firm's "IST 9:45 Hours" phrasing (24-hour, no leading zero).
  function cmtTimeHrs(t) {
    const mm = String(t || "").trim().match(/^(\d{1,2})[:.](\d{2})\s*(A\.?\s?M\.?|P\.?\s?M\.?)?\s*$/i);
    if (!mm) return String(t || "____");
    let h = parseInt(mm[1], 10);
    const ap = (mm[3] || "").replace(/[^APM]/gi, "").toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    return h + ":" + mm[2];
  }
  function cmtOrdSuffix(n) { const v = n % 100; if (v >= 11 && v <= 13) return "th"; return ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th"; }
  // "Friday, the 08th day of May 2026" — the firm's minutes/attendance date phrase.
  function cmtDayPhrase(iso) {
    if (!iso) return BLANK;
    const d = new Date(iso + "T00:00:00");
    if (isNaN(d)) return BLANK;
    const dd = String(d.getDate()).padStart(2, "0");
    const mon = d.toLocaleString("en-GB", { month: "long" });
    return `${dayName(iso)}, the ${dd}${cmtOrdSuffix(d.getDate())} day of ${mon} ${d.getFullYear()}`;
  }
  // "01.05.2026" — the firm's notice date format.
  function cmtDotDate(iso) { if (!iso) return "__.__.____"; const p = String(iso).split("-"); return p.length === 3 ? `${p[2]}.${p[1]}.${p[0]}` : String(iso); }
  // "at the registered office of the Company situated at {regd}" / VC-deemed variant.
  function cmtVenuePhrase(c, m, caps) {
    const regd = regdOf(c, m);
    const isRegdVenue = !m.venue || /regd|regist/i.test(m.venue);
    let ph = m.mode === "Physical"
      ? (isRegdVenue ? `at the registered office of the Company situated at ${regd}` : `at ${m.venue}`)
      : `through video conference, deemed to be held at the registered office of the Company situated at ${regd}`;
    return esc(caps ? ph.toUpperCase() : ph);
  }
  // The notice signatory (director/KMP picked on the meeting, else the chair / first director).
  function cmtSignatory(c, m) {
    const nmSig = (m.signatoryName || "").trim();
    let sd = nmSig ? directorByName(c, nmSig) : null;
    if (!nmSig) sd = director(c, m.signatoryId) || director(c, m.chairmanId) || (c.directors || [])[0] || {};
    return { name: nmSig ? (sd ? sd.name : nmSig) : (sd && sd.name) || BLANK, desig: (sd && sd.designation) || "Director", din: (sd && sd.din) || "________", addr: (sd && sd.address) || "" };
  }

  // Committee wording for the routine items — the FIRM's wording (reference CSR pack), with the
  // committee name generalised. "notice" mode = the Notes-to-Agenda text; "minutes" mode = the
  // recorded-minutes text.
  function cmtRoutinePreamble(title, mode, c, m) {
    const k = routineKind(title); if (!k) return "";
    const short = cmtShortName(c, m);
    const prev = bmDates(m).prev;
    const prevHeld = prev && prev.date ? ` held on ${fmtDateOrdinal(prev.date)}` : "";
    if (mode === "notice") return ({
      chair: "The Committee members to discuss and elect a member amongst themselves who shall chair the Meeting and discharge all necessary duties of the Chairman of the Meeting.",
      leave: "The Chairman to grant the leave of absence to any member who has requested such leave in advance.",
      quorum: "The Chairman to ascertain the required Quorum to commence the meeting.",
      minutes: `The Committee members are requested to take note of the Minutes of the previous ${short} Meeting${prevHeld}, which shall be placed before the Committee members at the time of the Meeting.`,
      cmtminutes: `The Committee members are requested to take note of the Minutes of the previous ${short} Meeting${prevHeld}, which shall be placed before the Committee members at the time of the Meeting.`,
      acknotice: "The Committee members are requested to acknowledge the notice of the Meeting.",
      anyother: "The Committee may discuss any other matter with the permission of the Chair and the majority of the members present at the Meeting.",
    })[k] || "";
    if (k === "chair") { const ch = cmtChair(c, m); return `${personName(ch.name) || BLANK} was elected unanimously the Chairman for the Meeting.`; }
    if (k === "leave") { const lv = (m.attendance || []).filter(a => a.leave).map(a => personName(directorName(c, a.directorId))); return lv.length ? `Leave of absence was granted to ${lv.join(", ")}.` : "Since all the members of the Committee are present, there was no requirement to grant any leave of absence."; }
    if (k === "quorum") return "The business before the Meeting was taken up after having established that the requisite quorum was present.";
    if (k === "minutes" || k === "cmtminutes") return `The minutes of the previous ${short} Meeting${prevHeld} were approved by the Chairman and accordingly circulated to the Members. Since there were no comments received from any of the Members, the proceedings were confirmed as correctly recorded.\nThe Minutes of the previous ${short} Meeting${prevHeld}, as circulated to the Members, were read and noted.`;
    if (k === "acknotice") return "The Chairman informed the Committee Members that the notice calling the Meeting was duly circulated and, with the permission of the Committee Members present, the Notice convening the Meeting, having already been circulated, was taken as read.\nFurther, the Committee Members took note that the notice of the Meeting had been given in accordance with the Secretarial Standard-1 issued by the Institute of Company Secretaries of India and as mandated under the Companies Act, 2013.";
    if (k === "anyother") return "There being no other matter for discussion, the Chairman announced the summary of the decisions taken in the Meeting in respect of each agenda item as listed above, and all the members gave their consent to the same.";
    return "";
  }
  // Notice / preview default preamble for an agenda item — committee- or board-worded.
  function stdPreamble(title, mode, c, m) {
    return isCmtMtg(m) ? cmtRoutinePreamble(title, mode, c, m) : routinePreamble(title, mode, c, m);
  }

  /* ---- Committee document generators (FIRM house format — reference pack in Documents/CSR Committee/) ---- */
  // Notes to Agenda — "Agenda Item No. NN: Title:" headings with the note text and any resolution
  // (a computation table renders between the note and the resolution, per the reference).
  function cmtNotesToAgenda(c, m) {
    return (m.agenda || []).map((a, i) => {
      const num = String(i + 1).padStart(2, "0");
      const pre = a.noticePreamble || a.preamble || cmtRoutinePreamble(a.title, "notice", c, m) || "The Committee may consider and take note of the same.";
      let resBlock = "";
      if (!routineKind(a.title) && a.resolution) {
        const lead = /modification\(s\)\s*:?\s*$/i.test(pre.trim()) ? "" : `${BLANK_P}<p style="text-align:justify">The Committee to consider the same and pass the following resolution with or without modification(s):</p>`;
        resBlock = `${lead}${BLANK_P}${resolutionParas(a.resolution, true)}`;
      }
      return `<p style="margin:0;text-align:left"><b><u>Agenda Item No. ${num}: ${esc(a.title || BLANK)}:</u></b></p>${BLANK_P}
        ${preambleParas(pre)}${resTablesHtml(a)}${resBlock}${BLANK_P}`;
    }).join("") || `<p>${BLANK}</p>`;
  }
  function genCmtNotice(c, m) {
    const items = (m.agenda || []).map(a => `<li>${esc(a.title || BLANK)}${/[.:]$/.test((a.title || "").trim()) ? "" : "."}</li>`).join("") || `<li>${BLANK}</li>`;
    const short = cmtShortName(c, m);
    const full = isCsrCmtMtg(c, m) ? `Corporate Social Responsibility (\u201cCSR\u201d) Committee` : cmtName(c, m);
    const sig = cmtSignatory(c, m);
    const lead = m.shorterNotice ? "SHORTER NOTICE" : "NOTICE";
    return `<p class="doc-center"><b>${lead} OF ${esc(short.toUpperCase())} MEETING</b></p><br>
      <p><b>To,</b><br><b>Members of Committee,</b><br><b>${esc(c.name || "")}</b><br>${esc(regdOf(c, m))}</p><br>
      <p>Dear Ma&rsquo;am/ Sir(s),</p>
      <p style="text-align:justify">Kindly take note that the <b>${esc(m.number || BLANK)}</b> Meeting of the ${esc(full)} of the Company <b>${esc(c.name || "")}</b> will be convened on <b>${esc(dayName(m.date))}, ${esc(fmtDateOrdinal(m.date))}</b>, at <b>IST ${esc(cmtTimeHrs(m.startTime))} Hours</b> ${cmtVenuePhrase(c, m)} to transact the following business agendas:</p>
      <ol>${items}</ol>
      <p style="text-align:justify">Further, the ${esc(short)} Members of the Company have an option to attend this Meeting virtually via Audio and Video Conferencing. Any Member who wishes to attend this meeting via Audio Visual means has to inform the Company within 48 hours before the start of the meeting and the link for attending the meeting shall be sent to the Member&rsquo;s registered email.</p>
      <p>Kindly make it convenient to attend the meeting.</p><br>
      <p><b>For and on Behalf of</b><br><b>${esc(c.name || "")}</b></p><br><br>
      <p><b>${esc(personName(sig.name))}</b><br><b>${esc(sig.desig)}</b><br><b>DIN: ${esc(sig.din)}</b>${sig.addr ? `<br><b>Address:</b> ${esc(sig.addr)}` : ""}</p><br>
      <p><b>Date: ${esc(cmtDotDate(m.noticeDate || m.date))}</b><br><b>Place: ${esc((DB.docSettings && DB.docSettings.place) || "")}</b></p><br>
      <p><b>Encl: Notes to Agenda for the ${esc(short)} Meeting dated ${esc(fmtDateOrdinal(m.date))}</b></p>
      <hr>
      <p class="doc-center"><b>NOTES TO AGENDA</b></p><br>
      ${cmtNotesToAgenda(c, m)}`;
  }
  function genCmtAgenda(c, m) {
    return `<p class="doc-center"><b>NOTES TO AGENDA</b></p>
      <p class="doc-center">${esc(m.number || "")} Meeting of the ${esc(cmtName(c, m))} of <b>${esc(c.name)}</b><br>
      to be held on ${esc(dayName(m.date))}, ${esc(fmtDateOrdinal(m.date))} at IST ${esc(cmtTimeHrs(m.startTime))} Hours</p><hr>
      ${cmtNotesToAgenda(c, m)}`;
  }
  // Register of Attendance — the firm's committee attendance format.
  // The members' attendance table (also the {{CMT_MEMBER_TABLE}} token).
  function cmtMemberTable(c, m) {
    const rows = cmtMembers(c, m).map(d => `<tr><td>${esc(personName(d.name))}</td><td>${esc(d.din || "")}</td><td style="height:34px">${m.mode !== "Physical" ? "Attended via video conferencing" : ""}</td></tr>`).join("")
      || `<tr><td>${BLANK}</td><td></td><td></td></tr>`;
    return `<table><thead><tr><th>Name of Directors</th><th>DIN</th><th>Signature</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function genCmtAttendance(c, m) {
    const chair = cmtChair(c, m);
    return `<p style="text-align:justify"><b>REGISTER OF ATTENDANCE OF THE ${esc(m.number || BLANK)} MEETING OF THE ${esc(cmtHeadName(c, m))} OF ${esc((c.name || "").toUpperCase())} HELD ON ${esc(cmtDayPhrase(m.date).toUpperCase())} ${cmtVenuePhrase(c, m, true)}</b></p>${BLANK_P}
      <p><b>Time of Commencement of Meeting: ${esc(cmtTimeHrs(m.startTime))} HOURS</b></p>
      <p><b>Time of Conclusion of Meeting: ${esc(m.endTime ? cmtTimeHrs(m.endTime) : "____")} HOURS</b></p>${BLANK_P}
      ${cmtMemberTable(c, m)}
      ${BLANK_P}
      <p><b>For and on Behalf of the Board of Directors of</b><br><b>${esc(c.name || "")}</b></p><br><br><br>
      <p><b>${esc(personName(chair.name) || BLANK)}</b><br><b>Chairman</b><br><b>DIN:</b> ${esc(chair.din || "________")}${chair.address ? `<br><b>Address:</b> ${esc(chair.address)}` : ""}</p>`;
  }
  // The minutes body — MEMBER'S PRESENT list + the numbered sections in the firm's format.
  function cmtMinutesBody(c, m) {
    const members = cmtMembers(c, m);
    const memberIds = new Set(members.map(d => d.id));
    const present = (m.attendance || []).filter(a => a.present && !a.leave && memberIds.has(a.directorId))
      .map(a => director(c, a.directorId)).filter(Boolean);
    const presentList = present.length ? present : members;
    const chair = cmtChair(c, m);
    const memRows = (presentList.length ? presentList : [{}]).map((d, i) =>
      `<p>${i + 1}. ${esc(personName(d.name) || BLANK)}&nbsp;&nbsp;&mdash;&nbsp;&nbsp;${d.id && chair && d.id === chair.id ? "Chairman" : "Member"}</p>`).join("");
    const inv = (m.invitees || []).filter(x => x.name);
    const invRows = inv.map((x, i) => `<p>${i + 1}. ${esc(personName(x.name))}&nbsp;&nbsp;&mdash;&nbsp;&nbsp;${esc(x.role || "Invitee")}</p>`).join("");
    let hn = 0;
    const IND = 36;   // px — the section text sits indented; the number hangs at the margin
    const H = (t) => `<p style="margin:0;margin-left:${IND}px;text-indent:-${IND}px;text-align:left"><b>${++hn}.&nbsp;&nbsp;<u>${esc(t)}</u></b></p>`;
    // heading → blank line → body → blank line (the firm's minutes layout)
    const section = (heading, text) => `${H(heading)}${BLANK_P}${preambleParas(text, IND)}${BLANK_P}`;
    const opening = section("CHAIRMAN", cmtRoutinePreamble("To elect the Chairman of the Meeting", "minutes", c, m))
      + section("LEAVE OF ABSENCE", cmtRoutinePreamble("To grant leave of absence", "minutes", c, m))
      + section("QUORUM", cmtRoutinePreamble("To ascertain the Quorum present at the meeting", "minutes", c, m));
    const SKIP = new Set(["chair", "leave", "quorum", "anyother"]);
    const body = (m.agenda || []).filter(a => !SKIP.has(routineKind(a.title))).map(a => {
      const rk = routineKind(a.title);
      const head = rk === "cmtminutes" || rk === "minutes" ? `NOTING OF MINUTES OF THE PREVIOUS MEETING OF ${cmtShortName(c, m).toUpperCase()}`
        : rk === "acknotice" ? "ACKNOWLEDGEMENT OF NOTICE OF THE MEETING"
        : (a.title || BLANK).toUpperCase();
      const willResolve = !rk && (!!a.resolution || a.type === "Special" || a.type === "Pre-AGM");
      const pre = a.minutesPreamble || a.preamble || cmtRoutinePreamble(a.title, "minutes", c, m) || "The matter was placed before the Committee and discussed.";
      const resText = willResolve ? (a.resolution || "\u201cRESOLVED THAT ____________________________________.\u201d") : "";
      const lead = resText && !/:\s*$/.test(pre.trim()) ? `<p style="margin-left:${IND}px;text-align:justify">After due discussion, the Committee passed the following resolution unanimously:</p>` : "";
      return `${H(head)}${BLANK_P}${preambleParas(pre, IND)}${resTablesHtml(a)}${resText ? `${BLANK_P}${lead}${BLANK_P}${resolutionParas(resText, false, IND)}` : ""}${BLANK_P}`;
    }).join("");
    return `<p><b>MEMBER&rsquo;S PRESENT:</b></p>${BLANK_P}${memRows}${BLANK_P}
      ${invRows ? `<p><b>IN ATTENDANCE:</b></p>${BLANK_P}${invRows}${BLANK_P}` : ""}
      ${opening}${body}
      ${H("VOTE OF THANKS")}${BLANK_P}
      <p style="margin-left:${IND}px;text-align:justify">There being no other matter for discussion, the Chairman announced the summary of the decisions taken in the Meeting in respect of each agenda item as listed above.</p>${BLANK_P}
      <p style="margin-left:${IND}px;text-align:justify">Thereafter, the Meeting concluded with a vote of thanks to the Chair.</p>`;
  }
  function genCmtMinutes(c, m) {
    const chair = cmtChair(c, m);
    const head = `MINUTES OF THE ${esc((m.number || BLANK).toUpperCase())} ${esc(cmtHeadName(c, m))} MEETING OF ${esc((c.name || "").toUpperCase())} HELD ON ${esc(cmtDayPhrase(m.date).toUpperCase())}, ${cmtVenuePhrase(c, m, true)} AT IST ${esc(cmtTimeHrs(m.startTime))} HOURS AND CONCLUDED AT IST ${esc(m.endTime ? cmtTimeHrs(m.endTime) : "____")} HOURS`;
    // No company name / CIN / registered-office block on Minutes — the minutes open straight at
    // the heading (the letterhead is likewise not applied to Minutes, per the firm's practice).
    return `<p style="text-align:justify"><b>${head}</b></p>${BLANK_P}
      ${cmtMinutesBody(c, m)}
      <br><br>
      <p style="text-align:right"><b>${esc(personName(chair.name) || BLANK)}</b><br><b>Chairman</b><br><b>DIN: ${esc(chair.din || "________")}</b></p><br>
      <p><b>Date of signing the Minutes:</b></p>
      <p><b>Place of signing:</b></p><br>
      <p><b>Date of placing Minutes in the Minutes Book:</b></p>`;
  }
  function genCmtShorterConsent(c, m) {
    const regd = regdOf(c, m);
    const nm = cmtName(c, m);
    const venueClause = m.mode === "Physical" ? `at ${esc(m.venue || regd)}` : `at the registered office of the Company at ${esc(regd)} through video conferencing`;
    const block = (d) => `<p class="doc-center"><b>Consent of Committee Member</b><br>For holding the meeting of the ${esc(nm)} at Shorter Notice<br>[Pursuant to the applicable provisions of the Companies Act, 2013 read with Secretarial Standard-1]</p><br>
      <p>To:<br>The Members of the ${esc(nm)}<br><b>${esc((c.name || "").toUpperCase())}</b><br>${esc(regd)}</p><br>
      <p>Dear Sir/Ma&rsquo;am,</p>
      <p>I, ${esc(personName(d.name) || BLANK)}, Member of the ${esc(nm)} of ${esc((c.name || "").toUpperCase())}, hereby give my consent to hold the meeting of the ${esc(nm)} on <b>${esc(dayName(m.date))}, ${esc(fmtDateLong(m.date))}</b> at <b>${esc(fmtTime(m.startTime))} (IST)</b> ${venueClause} at a shorter notice.</p><br>
      <p>Signature:</p><br><br>
      <p>Name : ${esc(personName(d.name) || BLANK)}${d.din ? ` (DIN: ${esc(d.din)})` : ""}<br>Date :</p>`;
    const members = cmtMembers(c, m);
    return members.length ? members.map(block).join('<hr style="page-break-after:always">') : block({});
  }
  function genCmtCTC(c, m, agendaId) {
    const regd = regdOf(c, m);
    const modeStr = m.mode === "Physical"
      ? `at ${esc(m.venue || regd)}`
      : `through Audio Video Conferencing and Other Audio-Visual Means (VC/OAVM) deemed to be held at the Registered Office of the Company at ${esc(regd)}`;
    const head = `CERTIFIED TRUE COPY OF EXTRACT OF THE MINUTES OF THE ${esc(m.number || BLANK)} MEETING OF THE ${esc(cmtName(c, m).toUpperCase())} OF ${esc((c ? c.name : BLANK).toUpperCase())} HELD ON ${esc(dayName(m.date).toUpperCase())}, ${esc(fmtDateLong(m.date).toUpperCase())}, AT ${esc((m.startTime || BLANK).toUpperCase())} (IST) ${modeStr.toUpperCase()}:`;
    const items = ctcResolutionItems(m);
    if (!items.length) {
      return `<p style="text-align:justify"><b>${head}</b></p><hr style="margin:10px 0">
        <p class="hint">No business resolutions found in this meeting. Add Special agenda items on the Agenda tab, then regenerate.</p>`;
    }
    const item = (agendaId && items.find(a => a.id === agendaId)) || items[0];
    return `<p style="text-align:justify"><b>${head}</b></p>
      <p>${"_".repeat(90)}</p><br>
      <p><b>${esc((item.title || BLANK).toUpperCase())}:</b></p>
      ${resolutionParas(item.resolution || "“RESOLVED THAT ____________________________________.”", true)}
      <br><br>
      ${ctcSignatory(c, m)}`;
  }

  /* ---- Acknowledgement documents (firm format — members sign for receipt) ---- */
  function cmtAckTable(c, m, dateColLabel) {
    const rows = cmtMembers(c, m).map((d, i) =>
      `<tr><td>${i + 1}</td><td>${esc(personName(d.name))}${d.din ? `<br>(DIN: ${esc(d.din)})` : ""}</td><td style="height:38px"></td><td></td></tr>`).join("")
      || `<tr><td>1</td><td>${BLANK}</td><td style="height:38px"></td><td></td></tr>`;
    return `<table><thead><tr><th>S. No.</th><th>Member's Particulars</th><th>${dateColLabel}</th><th>Signature</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function cmtAckHead(c, m, what, toBeHeld) {
    return `<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF ${what} OF ${esc((m.number || BLANK).toUpperCase())} MEETING OF THE ${esc(cmtHeadName(c, m))} OF ${esc((c.name || "").toUpperCase())} ${toBeHeld ? "TO BE HELD" : "HELD"} ON ${esc(cmtDayPhrase(m.date).toUpperCase())} AT IST ${esc(cmtTimeHrs(m.startTime))} HOURS ${cmtVenuePhrase(c, m, true)}</b></p>`;
  }
  function genCmtAckNotice(c, m) {
    return `${cmtAckHead(c, m, "NOTICE AND AGENDA", true)}<br>
      ${cmtAckTable(c, m, "Date of receipt of notice and agenda")}`;
  }
  function genCmtAckDraftMinutes(c, m) {
    return `${cmtAckHead(c, m, "DRAFT OF THE MINUTES", false)}
      <p style="text-align:justify"><b>WE CONFIRM THAT WE DO NOT HAVE ANY COMMENTS ON THE SAME</b></p><br>
      ${cmtAckTable(c, m, "Date of receipt of draft of the Minutes")}`;
  }
  function genCmtAckSignedMinutes(c, m) {
    return `${cmtAckHead(c, m, "SIGNED MINUTES", false)}<br>
      ${cmtAckTable(c, m, "Date of receipt of signed Minutes")}`;
  }

  /* ---- Committee compliance (SS-1 mutatis mutandis; no Sec 173(1) gap / MBP-1 items) ---- */
  function cmtCompliance(m) {
    const c = getCompany(m.companyId);
    const d = bmDates(m);
    const out = [];
    const push = (status, title, detail, ref) => out.push({ status, title, detail, ref });
    const nm = cmtName(c, m);
    // Notice period — SS-1 applies to committee meetings mutatis mutandis.
    if (m.shorterNotice) {
      push("note", "Meeting convened at shorter notice", `A consent of the members of the ${nm} to the shorter notice should be on record.`, "SS-1 1.3.7 (mutatis mutandis)");
    } else if (m.noticeDate && m.date) {
      const gap = daysBetween(m.noticeDate, m.date);
      if (gap == null) push("note", "Notice date not set", "Enter the notice date to verify the 7-day notice period.", "SS-1 1.3.7");
      else if (gap >= 7) push("pass", "Notice period satisfied", `Notice issued ${fmtDate(m.noticeDate)} — ${gap} days before the meeting (≥ 7 days).`, "SS-1 1.3.7 (mutatis mutandis)");
      else push("fail", "Notice period short", `Only ${gap} day(s) between notice and meeting; 7 days' notice applies to committee meetings as well, unless convened at shorter notice.`, "SS-1 1.3.7");
    } else {
      push("warn", "Notice date missing", "Record the date the notice was issued to confirm the 7-day notice period.", "SS-1 1.3.7");
    }
    // Quorum — SS-1 3.5: as stipulated by the Board; else ALL members of the committee.
    if (c) {
      const q = cmtQuorum(c, m), p = presentCount(m);
      const k = committeeOf(c, m);
      const basis = k && Number(k.quorumNum) > 0 ? "as stipulated for this committee" : "all committee members (no quorum stipulated — SS-1 default)";
      if (m.status === "Scheduled" && p === 0)
        push("note", `Quorum required: ${q} member(s)`, `Quorum basis: ${basis}. Mark attendance after the meeting to confirm quorum was present.`, "SS-1 3.5");
      else if (p >= q)
        push("pass", "Quorum present", `${p} member(s) present — quorum is ${q} (${basis}).`, "SS-1 3.5");
      else
        push("fail", "Quorum not met", `Only ${p} present; quorum is ${q} (${basis}).`, "SS-1 3.5");
    }
    // Minutes timelines — Sec 118 / SS-1 7 apply to committee minutes too.
    const log = m.complianceLog || {};
    if (m.date) {
      if (log.circulated) {
        if (d.draftMinutesCirc && log.circulated > d.draftMinutesCirc)
          push("fail", "Draft minutes circulated late", `Circulated ${fmtDate(log.circulated)} — the 15-day limit was ${fmtDate(d.draftMinutesCirc)}.`, "SS-1 7.3.1");
        else push("pass", "Draft minutes circulated in time", `Circulated ${fmtDate(log.circulated)} (limit ${fmtDate(d.draftMinutesCirc)}).`, "SS-1 7.3.1");
      } else {
        push("note", "Draft minutes circulation", `Circulate draft minutes to the members of the ${nm} within 15 days — by ${fmtDate(d.draftMinutesCirc)}. Record the actual date below.`, "SS-1 7.3.1");
      }
      if (log.signed) {
        if (d.minutesEntry && log.signed > d.minutesEntry)
          push("fail", "Minutes signed late", `Entered & signed ${fmtDate(log.signed)} — the 30-day limit was ${fmtDate(d.minutesEntry)}.`, "Sec 118 · SS-1 7.4");
        else push("pass", "Minutes entered & signed in time", `Entered & signed ${fmtDate(log.signed)} (limit ${fmtDate(d.minutesEntry)}).`, "Sec 118 · SS-1 7.4");
      } else {
        push("note", "Minutes entry & signing", `Minutes to be entered and signed within 30 days — by ${fmtDate(d.minutesEntry)}. Record the actual date below.`, "Sec 118 · SS-1 7.4");
      }
    }
    // The minutes of committee meetings are to be noted at the next Board meeting.
    push("note", `Place the minutes before the Board`, `The minutes of this meeting of the ${nm} should be noted at the next meeting of the Board of Directors.`, "SS-1 7.5 · firm practice");
    // ---- CSR Committee specifics (Sec 135 + CSR Rules) ----
    if (isCsrName(nm) && c) {
      const k = committeeOf(c, m);
      const nMem = k ? (k.memberIds || []).length : cmtMembers(c, m).length;
      if (nMem >= 2)
        push("pass", "CSR Committee composition", `${nMem} directors on the Committee. Sec 135(1) requires three or more directors (with at least one independent director where the Company is required to appoint one); a company NOT required to appoint independent directors may have two or more directors on the Committee.`, "Sec 135(1) + provisos");
      else
        push("fail", "CSR Committee composition short", `Only ${nMem} director(s) on the Committee — Sec 135(1) requires at least two directors even for a private company.`, "Sec 135(1) proviso");
      const hasPlan = (m.agenda || []).some(a => /annual action plan/i.test(a.title || ""));
      push(hasPlan ? "pass" : "note", "CSR Annual Action Plan",
        hasPlan ? "The Annual Action Plan is on this meeting's agenda — the Committee formulates and recommends it to the Board." : "The Committee is required to formulate and recommend to the Board an Annual Action Plan in pursuance of the CSR Policy (list of projects, manner of execution, fund modalities & schedules, monitoring, impact assessment). Add it to the agenda of the appropriate meeting.", "Rule 5(2), CSR Rules");
      push("note", "CSR spend & unspent amounts", "The Board must ensure spending of at least 2% of the average net profits (Sec 198) of the three preceding FYs. Unspent amounts of an ongoing project go to the Unspent CSR Account within 30 days of the FY end; other unspent amounts go to a Schedule VII fund within 6 months.", "Sec 135(5) & (6)");
      push("note", "Committee optional below ₹50 lakh", "Where the amount required to be spent on CSR does not exceed ₹50 lakh, a CSR Committee is not mandatory and its functions may be discharged by the Board itself.", "Sec 135(9)");
    }
    return out;
  }

  /* ---- Committee management (per client) + committee-meeting modal ---- */
  function openCommitteeModal(c, cmtId) {
    const k = cmtId ? getCommittee(c, cmtId) : null;
    const e = k || { name: "", ref: "", memberIds: [], chairId: "", quorumNum: "" };
    const dirs = (c.directors || []).filter(isBoardDirector);
    if (!dirs.length) { toast("Add the client's directors first — committee members are directors of the Board", "error"); return; }
    const stdOpts = STANDARD_COMMITTEES.map(s => `<option value="${esc(s.name)}" ${e.name === s.name ? "selected" : ""}>${esc(s.name)} (${esc(s.ref)})</option>`).join("");
    const isStd = !e.name || STANDARD_COMMITTEES.some(s => s.name === e.name);
    const memberBoxes = dirs.map(d => `<label class="flex" style="font-weight:500;gap:8px"><input type="checkbox" data-cmtmem="${d.id}" ${(e.memberIds || []).includes(d.id) ? "checked" : ""}> <span>${esc(d.name)}${d.din ? ` <span class="muted">(DIN ${esc(d.din)})</span>` : ""}</span></label>`).join("");
    modal(k ? "Edit committee" : "Add committee", `
      <div class="form-grid">
        <div class="field full"><label class="req">Committee</label>
          <select id="cm_name_sel">${stdOpts}<option value="__other__" ${!isStd ? "selected" : ""}>Other (enter below)…</option></select>
          <input id="cm_name" placeholder="Committee name" style="margin-top:6px;${isStd ? "display:none" : ""}" value="${esc(isStd ? "" : e.name)}"></div>
        <div class="field full"><label class="req">Members <span class="hint">(directors of the Board — Sec 177/178/135 committees are constituted from the Board)</span></label>
          <div style="display:flex;flex-direction:column;gap:6px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2)">${memberBoxes}</div></div>
        <div class="field"><label>Chairperson of the committee</label><select id="cm_chair"><option value="">(not selected)</option>${dirs.map(d => `<option value="${d.id}" ${e.chairId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
        <div class="field"><label>Quorum (members)</label><input id="cm_quorum" type="number" min="1" value="${esc(e.quorumNum || "")}" placeholder="blank = all members">
          <span class="hint">SS-1 3.5 — the quorum is as stipulated by the Board; if none is stipulated, ALL members of the committee must be present. Enter a number only if the Board has fixed one.</span></div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save", cls: "btn-primary", act: () => {
        const name = ($("#cm_name_sel").value === "__other__" ? $("#cm_name").value : $("#cm_name_sel").value).trim();
        const memberIds = $$("[data-cmtmem]").filter(x => x.checked).map(x => x.dataset.cmtmem);
        if (!name) { toast("Committee name is required", "error"); return; }
        if (memberIds.length < 2) { toast("Pick at least two members", "error"); return; }
        const chairId = $("#cm_chair").value;
        if (chairId && !memberIds.includes(chairId)) { toast("The chairperson must be one of the selected members", "error"); return; }
        const std = STANDARD_COMMITTEES.find(s => s.name === name);
        const rec = { name, ref: std ? std.ref : "", memberIds, chairId, quorumNum: parseInt($("#cm_quorum").value, 10) > 0 ? parseInt($("#cm_quorum").value, 10) : "" };
        c.committees = c.committees || [];
        if (k) { Object.assign(k, rec); audit("Committee edited", { entity: "Client", ref: c.name, newValue: name }); }
        else { c.committees.push({ id: uid("cmt"), ...rec, createdAt: nowISO() }); audit("Committee added", { entity: "Client", ref: c.name, newValue: name }); }
        save(); closeModal(); render(); toast("Committee saved", "success");
      } },
    ]);
    $("#cm_name_sel").onchange = () => { $("#cm_name").style.display = $("#cm_name_sel").value === "__other__" ? "" : "none"; };
  }

  function openCmtMeetingModal(m, presetCompany) {
    if (!can("editMeeting")) { toast("You don't have permission to edit meetings", "error"); return; }
    if (!DB.companies.length) { toast("Add a client first", "error"); return; }
    const e = m || {};
    const cid = e.companyId || presetCompany || DB.companies[0].id;
    const c = getCompany(cid);
    if (!m && !((c.committees || []).length)) {
      toast("Set up this client's committees first (members & quorum), then draft the meeting", "info");
      openCommitteeModal(c);
      return;
    }
    const cmtOpts = (comp, selId) => (comp.committees || []).map(k => `<option value="${k.id}" ${selId === k.id ? "selected" : ""}>${esc(k.name)}${k.ref ? ` (${esc(k.ref)})` : ""}</option>`).join("") || `<option value="">(no committees set up)</option>`;
    const chairOpts = (comp, kId, selId) => {
      const k = getCommittee(comp, kId);
      const mem = k ? (k.memberIds || []).map(id => director(comp, id)).filter(Boolean) : [];
      return `<option value="">(not selected)</option>` + mem.map(d => `<option value="${d.id}" ${selId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("");
    };
    const selCmt = e.committeeId || ((c.committees || [])[0] || {}).id || "";
    modal(m ? "Edit Committee Meeting" : "New Committee Meeting", `
      <div class="form-grid">
        <div class="field"><label class="req">Client</label><select id="km_co" ${m ? "disabled" : ""}>${DB.companies.map(x => `<option value="${x.id}" ${cid === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
        <div class="field"><label class="req">Committee</label><select id="km_cmt" ${m ? "disabled" : ""}>${cmtOpts(c, selCmt)}</select>
          ${m ? "" : `<button type="button" class="btn btn-ghost btn-sm" id="km_addcmt" style="margin-top:6px">+ Add / edit committees…</button>`}</div>
        <div class="field"><label>Meeting No.</label><input id="km_num" value="${esc(e.number || suggestCmtMeetingNo(cid, selCmt))}" placeholder="e.g. 01/2025-26"><span class="hint">Numbered per committee, per FY</span></div>
        <div class="field"><label class="req">Date</label>${datePickerHTML("km_date", e.date || "")}</div>
        <div class="field"><label>Start time</label>${timePickerHTML("km_start", e.startTime || "11:00 AM")}</div>
        <div class="field"><label>Mode</label><select id="km_mode">${["Physical", "Video Conferencing"].map(x => `<option ${e.mode === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        <div class="field full"><label>Venue</label><select id="km_venue_sel">
            <option value="Registered Office of the Company" ${(!e.venue || e.venue === "Registered Office of the Company") ? "selected" : ""}>Registered Office of the Company</option>
            <option value="__other__" ${e.venue && e.venue !== "Registered Office of the Company" ? "selected" : ""}>Other (enter below)…</option></select>
          <input id="km_venue" placeholder="Enter address" style="margin-top:6px;${e.venue && e.venue !== "Registered Office of the Company" ? "" : "display:none"}" value="${esc(e.venue && e.venue !== "Registered Office of the Company" ? e.venue : "")}"></div>
      </div>
      ${m ? "" : `<label class="flex" style="margin-top:12px;font-weight:500"><input type="checkbox" id="km_general" checked> <span>Pre-load the standard <b>&nbsp;committee general agenda&nbsp;</b> (chairperson, quorum, leave of absence, previous committee-meeting minutes, any other matter)</span></label>
      <label class="flex" id="km_csrWrap" style="margin-top:10px;font-weight:500;${isCsrName((getCommittee(c, selCmt) || {}).name) ? "" : "display:none"}"><input type="checkbox" id="km_csr" checked> <span>Also add the standard <b>&nbsp;CSR Committee business agenda&nbsp;</b> (recommend the CSR Policy, the Annual Action Plan &amp; the CSR expenditure to the Board, monitor the projects, treat any unspent amount — Sec 135 / CSR Rules; remove what this meeting doesn't need)</span></label>`}
      <label class="flex" style="margin-top:10px;font-size:13px;font-weight:600;color:var(--text-soft)"><input type="checkbox" id="km_shorter" ${e.shorterNotice ? "checked" : ""}> <span>Convened at shorter notice</span></label>
      <details style="margin-top:12px" ${m ? "open" : ""}>
        <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--text-soft)">Additional details <span class="muted">— end time, chairperson, notice date (usually filled after the meeting)</span></summary>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>End time</label>${timePickerHTML("km_end", e.endTime, true)}</div>
          <div class="field"><label>Chairperson of the meeting</label><select id="km_chair">${chairOpts(c, selCmt, e.chairmanId)}</select></div>
          <div class="field"><label>Notice issued on</label>${datePickerHTML("km_notice", e.noticeDate || "", true)}</div>
          <div class="field"><label>Status</label><select id="km_status">${["Scheduled", "Held", "Minutes Pending", "Completed"].map(x => `<option ${e.status === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        </div>
      </details>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: m ? "Save" : "Create committee meeting", cls: "btn-primary", act: () => {
        const date = readDatePicker("km_date");
        if (!date) { toast("Date is required", "error"); return; }
        const company = getCompany($("#km_co").value);
        const kId = m ? m.committeeId : $("#km_cmt").value;
        const k = getCommittee(company, kId);
        if (!k) { toast("Pick a committee (or add one first)", "error"); return; }
        const fields = {
          number: $("#km_num").value.trim(), date, startTime: readTimePicker("km_start"), endTime: readTimePicker("km_end"),
          mode: $("#km_mode").value, venue: ($("#km_venue_sel").value === "__other__" ? $("#km_venue").value.trim() : $("#km_venue_sel").value),
          chairmanId: $("#km_chair").value, noticeDate: readDatePicker("km_notice"),
          shorterNotice: $("#km_shorter").checked, fy: fyOf(date), status: $("#km_status").value,
        };
        if (m) {
          Object.assign(m, fields);
          m.committeeName = k.name;
          audit("Committee meeting updated", { entity: "Meeting", ref: m.number, newValue: k.name });
          save(); closeModal(); render(); toast("Committee meeting saved", "success");
        } else {
          const nm = makeMeeting(company, Object.assign({ agenda: [], kind: "Committee", committeeId: kId, committeeName: k.name }, fields));
          DB.meetings.push(nm);
          if ($("#km_general") && $("#km_general").checked) addCommitteeGeneralAgenda(nm);
          if (isCsrName(k.name) && $("#km_csr") && $("#km_csr").checked) addCsrAgenda(nm);
          audit("Committee meeting created", { entity: "Meeting", ref: nm.number, newValue: k.name });
          save(); closeModal();
          go("meetingDetail", { meetingId: nm.id, meetingTab: "agenda" });
          toast("Committee meeting created — add the business items, then draft the documents", "success");
        }
      } },
    ]);
    // Client / committee switches refresh the dependent dropdowns (and the CSR-agenda offer,
    // which only applies to the CSR Committee).
    const syncCsrOffer = () => {
      const comp = getCompany($("#km_co").value);
      const k = getCommittee(comp, $("#km_cmt").value);
      const w = $("#km_csrWrap"); if (w) w.style.display = isCsrName(k && k.name) ? "" : "none";
    };
    const refresh = () => {
      const comp = getCompany($("#km_co").value);
      $("#km_cmt").innerHTML = cmtOpts(comp, "");
      const kId = $("#km_cmt").value;
      $("#km_chair").innerHTML = chairOpts(comp, kId, "");
      $("#km_num").value = suggestCmtMeetingNo(comp.id, kId);
      syncCsrOffer();
    };
    if (!m) {
      $("#km_co").onchange = refresh;
      $("#km_cmt").onchange = () => {
        const comp = getCompany($("#km_co").value);
        $("#km_chair").innerHTML = chairOpts(comp, $("#km_cmt").value, "");
        $("#km_num").value = suggestCmtMeetingNo(comp.id, $("#km_cmt").value);
        syncCsrOffer();
      };
      $("#km_addcmt") && ($("#km_addcmt").onclick = () => { const comp = getCompany($("#km_co").value); openCommitteeModal(comp); });
    }
    $("#km_venue_sel").onchange = () => { $("#km_venue").style.display = $("#km_venue_sel").value === "__other__" ? "" : "none"; };
  }

  /* ---- Editable full-document templates (firm-wide, Admin/Partner/Manager) ----------------
     Each doc type has a full HTML template with {{TOKENS}}. Scalar tokens (company, date, no.,
     venue …) and dynamic blocks (business list, notes to agenda, minutes body, attendance table,
     resolutions) are filled per meeting. If a firm template is saved it's used; otherwise the
     built-in generator runs. Templates are only a starting point — editing them changes layout
     & wording while the per-meeting details still fill in automatically. */
  function docTokens(c, m) {
    const regd = regdOf(c, m);
    const isRegdVenue = !m.venue || /regd|regist/i.test(m.venue);
    const minutesVenue = m.mode === "Physical"
      ? (isRegdVenue ? `AT THE REGISTERED OFFICE OF THE COMPANY SITUATED AT ${esc(regd.toUpperCase())}` : `AT ${esc((m.venue || "").toUpperCase())}`)
      : `THROUGH VIDEO CONFERENCE, DEEMED TO BE HELD AT THE REGISTERED OFFICE OF THE COMPANY SITUATED AT ${esc(regd.toUpperCase())}`;
    const shorter = !!m.shorterNotice;
    return {
      COMPANY: esc(c.name || BLANK), COMPANY_UC: esc((c.name || "").toUpperCase()), COMPANY_TC: esc(formatIfMonocase(c.name || "")),
      CIN: esc(c.cin || "________"), MEETING_NO: esc(m.number || BLANK),
      DAY: esc(dayName(m.date)), DATE_LONG: esc(fmtDateLong(m.date)), DATE_ORDINAL: esc(fmtDateOrdinal(m.date)),
      TIME: esc(fmtTime(m.startTime)), END_TIME: esc(m.endTime ? fmtTime(m.endTime) : "____"),
      START_UC: esc((m.startTime || "____").toUpperCase()), END_UC: esc((m.endTime || "____").toUpperCase()),
      VENUE: esc(m.mode === "Physical" ? (m.venue || regd) : regd), REGD_OFFICE: esc(regd), PLACE: esc((DB.docSettings && DB.docSettings.place) || ""),
      NOTICE_DATE: esc(fmtDateLong(m.noticeDate || m.date)), MODE_VENUE_CLAUSE: modeVenueClause(c, m), MINUTES_VENUE: minutesVenue,
      NOTICE_HEAD: esc(`Notice: Convening the ${m.number || BLANK} Board Meeting`),
      NOTICE_LEAD: shorter ? "SHORTER NOTICE" : "NOTICE",
      MAIL: esc(c.email || "____________"),
      SHORTER_INLINE: shorter ? " at shorter notice" : "",
      SHORTER_LINE: shorter ? `<p>This Notice is being issued at <b>shorter notice</b> in accordance with the proviso to Section 173(3) of the Companies Act, 2013, with the consent of the requisite number of Directors.</p>` : "",
      BUSINESS_LIST: (m.agenda || []).map(a => `<li>${esc(a.title || BLANK)}</li>`).join("") || `<li>${BLANK}</li>`,
      NOTES_TO_AGENDA: agendaNotesTable(c, m), SIGNATORY: noticeSignatory(c, m),
      MINUTES_BODY: minutesBody(c, m), ATTENDANCE_TABLE: attendanceTable(c, m),
      CTC_BLOCKS: (ctcResolutionItems(m).length ? ctcResolutionItems(m) : [null]).map(a => a ? ctcResBlock(c, m, a) : "").join(BLANK_P + BLANK_P),
      CTC_SIGNATORY: ctcSignatory(c, m), CTC_HEAD: `<p style="${CTC_IND}text-align:justify"><b>${ctcHeadHtml(c, m)}</b></p>`,
      SHORTER_CONSENTS: genShorterConsent(c, m),
      // ---- Committee-meeting tokens (used by the CMT_* templates) ----
      CMT_NAME: esc(cmtName(c, m)), CMT_SHORT: esc(cmtShortName(c, m)),
      CMT_SHORT_UC: esc(cmtShortName(c, m).toUpperCase()), CMT_HEAD_NAME: esc(cmtHeadName(c, m)),
      CMT_FULL: isCsrCmtMtg(c, m) ? `Corporate Social Responsibility (\u201cCSR\u201d) Committee` : esc(cmtName(c, m)),
      CMT_DAY_PHRASE: esc(cmtDayPhrase(m.date)), CMT_DAY_PHRASE_UC: esc(cmtDayPhrase(m.date).toUpperCase()),
      CMT_TIME_HRS: esc(cmtTimeHrs(m.startTime)), CMT_END_HRS: esc(m.endTime ? cmtTimeHrs(m.endTime) : "____"),
      CMT_VENUE_PHRASE: cmtVenuePhrase(c, m), CMT_VENUE_PHRASE_UC: cmtVenuePhrase(c, m, true),
      CMT_DOT_DATE: esc(cmtDotDate(m.noticeDate || m.date)),
      CMT_SIGN_NAME: esc(personName(cmtSignatory(c, m).name)), CMT_SIGN_DESIG: esc(cmtSignatory(c, m).desig),
      CMT_SIGN_DIN: esc(cmtSignatory(c, m).din),
      CMT_SIGN_ADDR: cmtSignatory(c, m).addr ? `<br><b>Address:</b> ${esc(cmtSignatory(c, m).addr)}` : "",
      CMT_CHAIR_NAME: esc(personName(cmtChair(c, m).name) || BLANK), CMT_CHAIR_DIN: esc(cmtChair(c, m).din || "________"),
      CMT_BUSINESS_LIST: (m.agenda || []).map(a => `<li>${esc(a.title || BLANK)}${/[.:]$/.test((a.title || "").trim()) ? "" : "."}</li>`).join("") || `<li>${BLANK}</li>`,
      CMT_NOTES_TO_AGENDA: cmtNotesToAgenda(c, m), CMT_MINUTES_BODY: cmtMinutesBody(c, m),
      CMT_MEMBER_TABLE: cmtMemberTable(c, m),
      CMT_ACK_NOTICE_TABLE: cmtAckTable(c, m, "Date of receipt of notice and agenda"),
      CMT_ACK_DRAFT_TABLE: cmtAckTable(c, m, "Date of receipt of draft of the Minutes"),
      CMT_ACK_SIGNED_TABLE: cmtAckTable(c, m, "Date of receipt of signed Minutes"),
      CMT_SHORTER_CONSENTS: genCmtShorterConsent(c, m),
      BLANK_LINE: BLANK_P,
    };
  }
  function renderDocTemplate(tmpl, c, m) {
    const tok = docTokens(c, m);
    return String(tmpl).replace(/\{\{(\w+)\}\}/g, (whole, k) => (tok[k] != null ? tok[k] : whole));
  }
  const DEFAULT_DOC_TEMPLATES = {
    notice: `<p>Date: {{NOTICE_DATE}}</p><br>
      <p>To,<br>The Board of Directors,<br><b>{{COMPANY_UC}}</b><br>{{REGD_OFFICE}}</p><br>
      <p class="doc-center"><b>{{NOTICE_HEAD}}</b></p><br>
      <p>{{NOTICE_LEAD}} is hereby given that the {{MEETING_NO}} Meeting of the Board of Directors of {{COMPANY_TC}} is to be held on <b>{{DAY}}, {{DATE_LONG}}</b> at <b>{{TIME}} (IST)</b> {{MODE_VENUE_CLAUSE}}, to transact the following business:</p>
      <ol>{{BUSINESS_LIST}}</ol>
      <p>Requesting you all to make it convenient to attend the meeting. Video conference facility is available for the Directors to attend the Board meeting. The Director interested to participate through video conferencing shall communicate their intention to the following mail ID: {{MAIL}}. In case of your inability to attend the meeting, please do inform by emailing us at {{MAIL}} to enable the Board to grant you leave of absence.</p>
      {{SIGNATORY}}
      <hr>
      <p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>
      {{NOTES_TO_AGENDA}}`,
    attendance: `<p class="doc-center"><b>{{COMPANY_UC}}</b></p>
      <p class="doc-center">CIN: {{CIN}}</p><br>
      <p class="doc-center"><b>ATTENDANCE SHEET</b></p><br>
      <p class="doc-center"><b>{{MEETING_NO}} MEETING OF BOARD OF DIRECTORS</b></p><br>
      <p><b>Venue :</b> {{VENUE}}</p>
      <p><b>Date :</b> {{DATE_LONG}}</p>
      <p><b>Time :</b> {{TIME}}</p><br>
      {{ATTENDANCE_TABLE}}
      <br><br>
      <p>Place: {{PLACE}}</p>
      <p>Date: {{DATE_LONG}}</p><br><br>
      <p style="text-align:left"><b>Authenticated by Chairperson</b></p>`,
    minutes: `<p><b>MINUTES OF THE {{MEETING_NO}} MEETING OF THE BOARD OF DIRECTORS OF {{COMPANY_UC}} (&ldquo;COMPANY&rdquo;) HELD ON {{DAY}}, {{DATE_ORDINAL}} {{MINUTES_VENUE}}.</b></p><br>
      <p><b>CALLED AT: {{START_UC}} (IST)</b></p>
      <p><b>COMMENCED AT {{START_UC}} (IST)</b></p>
      <p><b>CONCLUDED AT {{END_UC}} (IST)</b></p><br>
      {{MINUTES_BODY}}
      <br><br>
      <p>Date of entry in the minutes book: </p>
      <p>Date of signing of the minutes: </p><br>
      <table style="border:none;width:100%"><tbody><tr>
        <td style="border:none;padding:0">Place: {{PLACE}}</td>
        <td style="border:none;padding:0;text-align:right">CHAIRPERSON</td>
      </tr></tbody></table>`,
    ctc: `{{CTC_HEAD}}{{BLANK_LINE}}
      {{CTC_BLOCKS}}{{BLANK_LINE}}
      {{CTC_SIGNATORY}}`,
    shorter: `{{SHORTER_CONSENTS}}`,

    /* ---- CSR / Committee meeting documents (kept separate from the Board Meeting ones).
       Same {{TOKEN}} system; a committee meeting uses the cmt_* template of its document type. ---- */
    cmt_notice: `<p class="doc-center"><b>{{NOTICE_LEAD}} OF {{CMT_SHORT_UC}} MEETING</b></p>{{BLANK_LINE}}
      <p><b>To,</b><br><b>Members of Committee,</b><br><b>{{COMPANY}}</b><br>{{REGD_OFFICE}}</p>{{BLANK_LINE}}
      <p>Dear Ma&rsquo;am/ Sir(s),</p>{{BLANK_LINE}}
      <p style="text-align:justify">Kindly take note that the <b>{{MEETING_NO}}</b> Meeting of the {{CMT_FULL}} of the Company <b>{{COMPANY}}</b> will be convened on <b>{{DAY}}, {{DATE_ORDINAL}}</b>, at <b>IST {{CMT_TIME_HRS}} Hours</b> {{CMT_VENUE_PHRASE}} to transact the following business agendas:</p>{{BLANK_LINE}}
      <ol>{{CMT_BUSINESS_LIST}}</ol>{{BLANK_LINE}}
      <p style="text-align:justify">Further, the {{CMT_SHORT}} Members of the Company have an option to attend this Meeting virtually via Audio and Video Conferencing. Any Member who wishes to attend this meeting via Audio Visual means has to inform the Company within 48 hours before the start of the meeting and the link for attending the meeting shall be sent to the Member&rsquo;s registered email.</p>{{BLANK_LINE}}
      <p>Kindly make it convenient to attend the meeting.</p>{{BLANK_LINE}}
      <p><b>For and on Behalf of</b><br><b>{{COMPANY}}</b></p>{{BLANK_LINE}}{{BLANK_LINE}}
      <p><b>{{CMT_SIGN_NAME}}</b><br><b>{{CMT_SIGN_DESIG}}</b><br><b>DIN: {{CMT_SIGN_DIN}}</b>{{CMT_SIGN_ADDR}}</p>{{BLANK_LINE}}
      <p><b>Date: {{CMT_DOT_DATE}}</b><br><b>Place: {{PLACE}}</b></p>{{BLANK_LINE}}
      <p><b>Encl: Notes to Agenda for the {{CMT_SHORT}} Meeting dated {{DATE_ORDINAL}}</b></p>
      <hr>
      <p class="doc-center"><b>NOTES TO AGENDA</b></p>{{BLANK_LINE}}
      {{CMT_NOTES_TO_AGENDA}}`,

    cmt_minutes: `<p style="text-align:justify"><b>MINUTES OF THE {{MEETING_NO}} {{CMT_HEAD_NAME}} MEETING OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}}, {{CMT_VENUE_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS AND CONCLUDED AT IST {{CMT_END_HRS}} HOURS</b></p>{{BLANK_LINE}}
      {{CMT_MINUTES_BODY}}{{BLANK_LINE}}
      <p style="text-align:right"><b>{{CMT_CHAIR_NAME}}</b><br><b>Chairman</b><br><b>DIN: {{CMT_CHAIR_DIN}}</b></p>{{BLANK_LINE}}
      <p><b>Date of signing the Minutes:</b></p>
      <p><b>Place of signing:</b></p>{{BLANK_LINE}}
      <p><b>Date of placing Minutes in the Minutes Book:</b></p>`,

    cmt_attendance: `<p style="text-align:justify"><b>REGISTER OF ATTENDANCE OF THE {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}} {{CMT_VENUE_PHRASE_UC}}</b></p>{{BLANK_LINE}}
      <p><b>Time of Commencement of Meeting: {{CMT_TIME_HRS}} HOURS</b></p>
      <p><b>Time of Conclusion of Meeting: {{CMT_END_HRS}} HOURS</b></p>{{BLANK_LINE}}
      {{CMT_MEMBER_TABLE}}{{BLANK_LINE}}
      <p><b>For and on Behalf of the Board of Directors of</b><br><b>{{COMPANY}}</b></p>{{BLANK_LINE}}{{BLANK_LINE}}
      <p><b>{{CMT_CHAIR_NAME}}</b><br><b>Chairman</b><br><b>DIN:</b> {{CMT_CHAIR_DIN}}</p>`,

    cmt_ackNotice: `<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF NOTICE AND AGENDA OF {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} TO BE HELD ON {{CMT_DAY_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS {{CMT_VENUE_PHRASE_UC}}</b></p>{{BLANK_LINE}}
      {{CMT_ACK_NOTICE_TABLE}}`,

    cmt_ackDraft: `<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF DRAFT OF THE MINUTES OF {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS {{CMT_VENUE_PHRASE_UC}}</b></p>
      <p style="text-align:justify"><b>WE CONFIRM THAT WE DO NOT HAVE ANY COMMENTS ON THE SAME</b></p>{{BLANK_LINE}}
      {{CMT_ACK_DRAFT_TABLE}}`,

    cmt_ackSigned: `<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF SIGNED MINUTES OF {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS {{CMT_VENUE_PHRASE_UC}}</b></p>{{BLANK_LINE}}
      {{CMT_ACK_SIGNED_TABLE}}`,

    cmt_shorter: `{{CMT_SHORTER_CONSENTS}}`,
  };
  // Generate a document for a meeting — firm template if one is saved, else the built-in generator.
  function genDoc(type, c, m) {
    const def = DOC_TYPES.find(x => x.key === type);
    // A committee meeting uses the committee ("cmt_") template of the same document type — the
    // Board-Meeting templates carry Board-of-Directors wording, so the two never mix.
    const key = isCmtMtg(m) ? "cmt_" + type : type;
    const tmpl = ((DB.docSettings || {}).docTemplates || {})[key] || DEFAULT_DOC_TEMPLATES[key];
    if (tmpl && tmpl.trim()) { try { return renderDocTemplate(tmpl, c, m); } catch (e) { /* fall back */ } }
    return def ? def.gen(c, m) : "";
  }

  /* =================================================================
     10. DRAFTING — letterhead / formatting / export
     ================================================================= */
  function docSettings() { return DB.docSettings || defaultDocSettings(); }
  function docFontCss() { const s = docSettings(); return `font-family:'${esc(s.font)}',serif;font-size:${s.fontSize}pt;line-height:${s.lineHeight};text-align:justify;`; }
  function docHeaderPreview(lh) {
    const img = lh ? lh.headerImg : docSettings().headerImg;
    return img ? `<div class="lh-preview"><img src="${img}"></div>` : "";
  }

  function downloadBlob(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = filename;
    // Firefox (and some others) ignore .click() on an anchor that isn't in the DOM — attach it first.
    a.style.display = "none"; document.body.appendChild(a); a.click();
    setTimeout(() => { try { document.body.removeChild(a); } catch (e) {} URL.revokeObjectURL(url); }, 1500);
  }

  // Bytes → data: URI (chunked base64 so large images don't overflow the call stack).
  function bytesToDataUri(bytes, mime) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return `data:${mime};base64,${btoa(bin)}`;
  }
  const IMG_MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", svg: "image/svg+xml", emf: "image/emf", wmf: "image/wmf" };
  // Pull the letterhead out of an uploaded .docx. We capture the ENTIRE header/footer part
  // (its WordML + every embedded image) so text, logos and formatting can be transplanted
  // VERBATIM into generated Word files. We also keep the largest image as a preview thumbnail
  // for the on-screen editor and the in-app PDF. Fully offline.
  async function extractLetterheadFromDocx(buf) {
    const zip = parseZip(buf);
    const names = zip.entries.map(e => e.name);
    const dec = async (n) => { const b = await zipRead(zip, n); return b ? new TextDecoder().decode(b) : ""; };
    const docXml = await dec("word/document.xml");
    const docRels = await dec("word/_rels/document.xml.rels");
    // rId → target map from the main document rels (to resolve header/footer references).
    const idMap = {};
    docRels.replace(/<Relationship\b[^>]*>/g, (t) => { const id = (t.match(/Id="([^"]+)"/) || [])[1], tg = (t.match(/Target="([^"]+)"/) || [])[1]; if (id && tg) idMap[id] = tg; return t; });
    // Capture one header/footer part: its XML + each relationship (images inlined as data URIs).
    const capture = async (partName) => {
      const xml = await dec(partName); if (!xml) return null;
      const dir = partName.replace(/[^/]*$/, ""), base = partName.slice(dir.length);
      const relXml = await dec(dir + "_rels/" + base + ".rels");
      const media = [];
      relXml.replace(/<Relationship\b[^>]*>/g, (t) => {
        const id = (t.match(/Id="([^"]+)"/) || [])[1];
        const target = (t.match(/Target="([^"]+)"/) || [])[1] || "";
        const type = (t.match(/Type="([^"]+)"/) || [])[1] || "";
        const external = /TargetMode="External"/i.test(t);
        if (id) media.push({ id, target, type, external });
        return t;
      });
      // Inline embedded (non-external) image bytes as data URIs.
      for (const rel of media) {
        if (rel.external || !/\.(png|jpe?g|gif|bmp|emf|wmf|svg)$/i.test(rel.target)) continue;
        const path = rel.target.replace(/^\.\//, "");
        const full = path.startsWith("media/") ? "word/" + path : (dir + path).replace(/word\/word\//, "word/");
        const bytes = await zipRead(zip, full);
        if (bytes) { rel.ext = (full.match(/\.(\w+)$/) || [, "png"])[1].toLowerCase(); rel.dataUri = bytesToDataUri(bytes, IMG_MIME[rel.ext] || "image/png"); }
      }
      const imgs = media.filter(x => x.dataUri).sort((a, b) => b.dataUri.length - a.dataUri.length);
      const textLen = xml.replace(/<[^>]+>/g, "").replace(/\s+/g, "").length;
      return { xml, media, img: imgs[0] ? imgs[0].dataUri : "", hasContent: imgs.length > 0 || textLen > 0 };
    };
    // Choose the part referenced as w:type="default" in the section (else "first"/any, else first file).
    const pick = async (kind) => {
      const refs = [...docXml.matchAll(new RegExp(`<w:${kind}Reference\\b[^>]*>`, "g"))].map(x => x[0]);
      const chosen = refs.find(r => /w:type="default"/.test(r)) || refs.find(r => /w:type="first"/.test(r)) || refs[0];
      let part = null;
      if (chosen) { const id = (chosen.match(/r:id="([^"]+)"/) || [])[1]; if (id && idMap[id]) part = ("word/" + idMap[id].replace(/^\.\//, "")).replace(/word\/word\//, "word/"); }
      if (!part || !names.includes(part)) part = names.filter(n => new RegExp(`^word/${kind}\\d*\\.xml$`, "i").test(n)).sort()[0];
      if (!part) return null;
      let cap = await capture(part);
      // If the default part is empty, try any other same-kind part that has content.
      if (cap && !cap.hasContent) {
        for (const alt of names.filter(n => new RegExp(`^word/${kind}\\d*\\.xml$`, "i").test(n))) {
          if (alt === part) continue;
          const c2 = await capture(alt);
          if (c2 && c2.hasContent) { cap = c2; break; }
        }
      }
      return cap && cap.hasContent ? cap : null;
    };
    const header = await pick("header");
    const footer = await pick("footer");
    return {
      headerImg: header ? header.img : "",
      footerImg: footer ? footer.img : "",
      headerPart: header ? { xml: header.xml, media: header.media } : null,
      footerPart: footer ? { xml: footer.xml, media: footer.media } : null,
    };
  }

  // Letterhead resolution: per-company image (falling back to the global one),
  // but NEVER on Minutes or Shorter-Notice Consents.
  function useLetterhead(docType) { return docType !== "minutes" && docType !== "shorter" && docType !== "ctc"; }
  function lhFor(c, docType) {
    if (docType && !useLetterhead(docType)) return { headerImg: "", footerImg: "" };
    const cl = (c && c.letterhead) || {};       // letterhead is per-company only — never global
    return { headerImg: cl.headerImg || "", footerImg: cl.footerImg || "", headerPart: cl.headerPart || null, footerPart: cl.footerPart || null };
  }

  // Split a combined Notice & Agenda into { notice, agenda } at the "Detailed Notes to Agenda" break.
  function splitNoticeAgenda(html) {
    const mk = html.search(/DETAILED NOTES TO AGENDA/i);
    if (mk < 0) return null;
    let cut = html.lastIndexOf("<hr", mk);
    if (cut < 0) cut = html.lastIndexOf("<p", mk);
    if (cut < 0) return null;
    const notice = html.slice(0, cut).trim();
    const agenda = html.slice(cut).replace(/^\s*<hr[^>]*>/i, "").trim();
    return { notice, agenda };
  }

  function exportPDF(title, innerHTML, opts) {
    const w = window.open("", "_blank");
    if (!w) { toast("Pop-up blocked — allow pop-ups to export PDF", "error"); return; }
    const s = docSettings();
    const lh = opts && opts.lh !== undefined ? (opts.lh || {}) : { headerImg: s.headerImg, footerImg: s.footerImg };
    const hasLH = !!(lh.headerImg || lh.footerImg);
    // Letterhead uses a repeating <thead>/<tfoot> table so it prints at the top & bottom of
    // EVERY page without overlapping the text (position:fixed caused overlap on later pages
    // and stuck to the screen while scrolling). Content flows in the tbody cell.
    const body = hasLH
      ? `<table id="pagewrap">
          <thead><tr><td>${lh.headerImg ? `<div class="lh-band lh-top"><img src="${lh.headerImg}"></div>` : ""}</td></tr></thead>
          <tfoot><tr><td>${lh.footerImg ? `<div class="lh-band lh-bot"><img src="${lh.footerImg}"></div>` : ""}</td></tr></tfoot>
          <tbody><tr><td class="pagebody">${innerHTML}</td></tr></tbody>
        </table>`
      : innerHTML;
    w.document.write(`<html><head><title>${esc(title)}</title><style>
      @page{margin:${hasLH ? "10mm 14mm" : "16mm 14mm"}}
      *{font-family:'${s.font}',serif}
      body{font-size:${s.fontSize}pt;line-height:${s.lineHeight};color:#000;margin:0;text-align:justify}
      p{text-align:justify;margin:0 0 8px}
      /* content tables (nested inside the page wrapper) keep their borders */
      td,th{border:1px solid #555;padding:5px 7px;text-align:left;vertical-align:top}
      table{width:100%;border-collapse:collapse;font-size:${Math.max(8, s.fontSize - 1)}pt;margin:8px 0}
      img{max-width:100%} hr{border:none;border-top:1px solid #000;margin:8px 0}
      .doc-center{text-align:center} .doc-right{text-align:right} ol,ul{margin:8px 0 8px 22px}
      /* page wrapper: its own cells are borderless; the repeating letterhead bands */
      #pagewrap{width:100%;border-collapse:collapse;margin:0;font-size:${s.fontSize}pt}
      #pagewrap>thead>tr>td,#pagewrap>tbody>tr>td,#pagewrap>tfoot>tr>td{border:0;padding:0}
      #pagewrap>tbody>tr>td.pagebody{padding:6px 0}
      .lh-band{text-align:center} .lh-band img{max-width:100%;height:auto;display:block;margin:0 auto}
      .lh-top{margin-bottom:6px} .lh-bot{margin-top:6px}
    </style></head><body>${body}</body></html>`);
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); }, 350);
    audit("Exported PDF", { entity: "Drafting", newValue: title });
  }

  // ---- Real Word header/footer injection ----------------------------------
  // html-docx.js embeds our content as an HTML "altChunk", so letterhead images placed in
  // the body just flow as content (the footer lands after the first paragraph). To make the
  // letterhead a TRUE page header/footer that repeats on every page independent of content,
  // we post-process the generated .docx: add header1/footer1 parts with the images and point
  // the section at them. If anything fails we fall back to the inline-image build (never corrupt).
  function dataUriToBytes(uri) {
    const m = /^data:([^;]+);base64,(.*)$/.exec(String(uri || "").replace(/\s/g, ""));
    if (!m) return null;
    const bin = atob(m[2]); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    let ext = (m[1].split("/")[1] || "png").toLowerCase(); if (ext === "jpeg") ext = "jpg";
    return { bytes: arr, ext };
  }
  function readImgSize(b) {
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) {                          // PNG
      return { w: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, h: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 };
    }
    if (b.length > 4 && b[0] === 0xFF && b[1] === 0xD8) {                            // JPEG
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xFF) { i++; continue; }
        const mk = b[i + 1];
        if (mk >= 0xC0 && mk <= 0xCF && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) return { w: (b[i + 7] << 8) | b[i + 8], h: (b[i + 5] << 8) | b[i + 6] };
        i += 2 + ((b[i + 2] << 8) | b[i + 3]);
      }
    }
    if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49) return { w: b[6] | (b[7] << 8), h: b[8] | (b[9] << 8) }; // GIF
    return { w: 0, h: 0 };
  }
  async function injectDocxLetterhead(zipBytes, lh) {
    if (!lh || (!lh.headerImg && !lh.footerImg && !lh.headerPart && !lh.footerPart)) return zipBytes;
    const zip = parseZip(zipBytes.buffer instanceof ArrayBuffer ? zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength) : zipBytes);
    const files = [];
    for (const e of zip.entries) { if (e.name.endsWith("/")) continue; const data = await zipRead(zip, e.name); if (data) files.push({ name: e.name, data }); }
    const getText = (n) => { const f = files.find(x => x.name === n); return f ? new TextDecoder().decode(f.data) : ""; };
    const setText = (n, s) => { const data = new TextEncoder().encode(s); const f = files.find(x => x.name === n); if (f) f.data = data; else files.push({ name: n, data }); };
    const CONTENT_W = 5943600;                       // 6.5" content width in EMU
    const drawing = (cx, cy) => `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="1" name="Letterhead"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="lh"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const partXml = (tag, cx, cy) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>${drawing(cx, cy)}</w:p></w:${tag}>`;
    const REL_IMG = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
    const exts = new Set(); const ctOverrides = []; const docRels = []; let hdrRef = "", ftrRef = "", topTw = 1440, botTw = 1440;
    // (a) Transplant a captured header/footer part VERBATIM (text + images, exact format).
    const buildFromPart = (which) => {
      const part = lh[which + "Part"];
      setText(`word/${which}1.xml`, String(part.xml || "").replace(/^﻿/, ""));
      const rels = []; let maxImgTw = 0, idx = 0;
      (part.media || []).forEach(rel => {
        if (rel.external) { rels.push(`<Relationship Id="${rel.id}" Type="${rel.type}" Target="${esc(rel.target)}" TargetMode="External"/>`); return; }
        if (!rel.dataUri) return;                    // embedded non-image we can't reproduce → drop
        const d = dataUriToBytes(rel.dataUri); if (!d) return;
        idx++;
        const ext = rel.ext || d.ext;
        const mediaName = `media/lh_${which}_${idx}.${ext}`;
        files.push({ name: "word/" + mediaName, data: d.bytes }); exts.add(ext);
        rels.push(`<Relationship Id="${rel.id}" Type="${rel.type || REL_IMG}" Target="${mediaName}"/>`);
        const sz = readImgSize(d.bytes);
        if (sz.w) maxImgTw = Math.max(maxImgTw, Math.round((CONTENT_W * sz.h / sz.w) / 635));
      });
      setText(`word/_rels/${which}1.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`);
      return Math.min(maxImgTw, 2880) || 2016;       // reserve up to ~2" (image) or ~1.4" (text-only)
    };
    // (b) Build a header/footer from a single letterhead image (no captured part).
    const buildFromImage = (which, wType) => {
      const d = dataUriToBytes(lh[which + "Img"]); if (!d) return 0;
      const mediaName = `media/lh_${which}.${d.ext}`;
      files.push({ name: "word/" + mediaName, data: d.bytes }); exts.add(d.ext);
      const sz = readImgSize(d.bytes);
      let cx = CONTENT_W, cy = sz.w ? Math.round(CONTENT_W * sz.h / sz.w) : Math.round(CONTENT_W * 0.16);
      const MAX_CY = 1828800; if (cy > MAX_CY) { cx = Math.round(cx * MAX_CY / cy); cy = MAX_CY; }
      setText(`word/${which}1.xml`, partXml(wType, cx, cy));
      setText(`word/_rels/${which}1.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_IMG}" Target="${mediaName}"/></Relationships>`);
      return Math.round(cy / 635);
    };
    const addPart = (which, wType) => {
      const h = (lh[which + "Part"] && lh[which + "Part"].xml) ? buildFromPart(which) : buildFromImage(which, wType);
      if (!h) return 0;
      const relId = which === "header" ? "rIdHdr1" : "rIdFtr1";
      docRels.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${which}" Target="${which}1.xml"/>`);
      ctOverrides.push(`<Override PartName="/word/${which}1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${which}+xml"/>`);
      return h;
    };
    if (lh.headerPart || lh.headerImg) { const h = addPart("header", "hdr"); if (h) { hdrRef = `<w:headerReference w:type="default" r:id="rIdHdr1"/>`; topTw = Math.max(1440, h + 500); } }
    if (lh.footerPart || lh.footerImg) { const h = addPart("footer", "ftr"); if (h) { ftrRef = `<w:footerReference w:type="default" r:id="rIdFtr1"/>`; botTw = Math.max(1440, h + 500); } }
    if (!hdrRef && !ftrRef) return zipBytes;
    // Content types: image extension defaults + header/footer overrides.
    let ct = getText("[Content_Types].xml"); let ctIns = "";
    if (exts.has("png") && !/Extension="png"/i.test(ct)) ctIns += `<Default Extension="png" ContentType="image/png"/>`;
    if (exts.has("jpg") && !/Extension="jpg"/i.test(ct)) ctIns += `<Default Extension="jpg" ContentType="image/jpeg"/>`;
    if (exts.has("gif") && !/Extension="gif"/i.test(ct)) ctIns += `<Default Extension="gif" ContentType="image/gif"/>`;
    ct = ct.replace(/<\/Types>/, ctIns + ctOverrides.join("") + "</Types>"); setText("[Content_Types].xml", ct);
    // Document rels: add header/footer relationships.
    let dr = getText("word/_rels/document.xml.rels");
    dr = dr.replace(/<\/Relationships>/, docRels.join("") + "</Relationships>"); setText("word/_rels/document.xml.rels", dr);
    // Section: reference header/footer (must precede pgSz) + widen top/bottom margins to clear them.
    let doc = getText("word/document.xml");
    doc = doc.replace(/<w:sectPr(\s[^>]*)?>/, (mm) => `${mm}${hdrRef}${ftrRef}`);
    doc = doc.replace(/<w:pgMar\b[^>]*\/>/, `<w:pgMar w:top="${topTw}" w:right="1440" w:bottom="${botTw}" w:left="1440" w:header="360" w:footer="360" w:gutter="0"/>`);
    setText("word/document.xml", doc);
    return buildZip(files, "application/octet-stream");
  }

  // Inject the critical formatting (font, size, line-height, text-align, table borders) as INLINE
  // styles on every block element. html-docx.js embeds our HTML as an MHT that Word re-imports on
  // open, and Word's HTML importer HONOURS inline styles but largely IGNORES <style>-block element
  // selectors — so relying on the <style> alone lost the font, justification, alignment and table
  // borders in the downloaded .docx. This adds them where they survive.
  function wordInline(html, s) {
    const fam = `'${esc(s.font)}', serif`;
    const fs = `${s.fontSize}pt`;
    const lh = s.lineHeight || 1.5;
    // Merge `add` (leading declarations) into an element's start tag without clobbering styles it
    // already carries. `alignDefault` is applied only when the element has no alignment yet and no
    // doc-center / doc-right class.
    const merge = (tag, attrs, decls, alignDefault) => {
      const clsCenter = /class="[^"]*\bdoc-center\b/i.test(attrs);
      const clsRight = /class="[^"]*\bdoc-right\b/i.test(attrs);
      const m = attrs.match(/style="([^"]*)"/i);
      let style = m ? m[1] : "";
      const has = (prop) => new RegExp("(^|;)\\s*" + prop + "\\s*:", "i").test(style);
      let add = "";
      if (!has("font-family")) add += `font-family:${fam};`;
      if (!has("font-size")) add += `font-size:${fs};`;
      decls.forEach(([prop, val]) => { if (!has(prop)) add += `${prop}:${val};`; });
      // An explicit .doc-center / .doc-right always wins — including inside a table cell, where
      // there is no default alignment (the cell's own alignment applies instead).
      if (!has("text-align")) {
        if (clsCenter) add += "text-align:center;";
        else if (clsRight) add += "text-align:right;";
        else if (alignDefault) add += `text-align:${alignDefault};`;
      }
      if (!add) return `<${tag}${attrs}>`;
      style = add + style;
      attrs = m ? attrs.replace(/style="[^"]*"/i, `style="${style}"`) : `${attrs} style="${style}"`;
      return `<${tag}${attrs}>`;
    };
    // A paragraph INSIDE a table cell must not be justified — a narrow column stretches the
    // words right across it ("Name of  the  Signatory"). Mark those paragraphs so they simply
    // inherit the cell's own alignment instead.
    const CELL_MARK = " data-in-cell";
    html = String(html || "").replace(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
      (m0, tag, attrs, inner) => `<${tag}${attrs}>${inner.replace(/<(p|li)\b/gi, (m1, t1) => `<${t1}${CELL_MARK}`)}</${tag}>`);
    const cellAware = (t, a, decls) => {
      const inCell = a.indexOf(CELL_MARK) >= 0;
      return merge(t, a.split(CELL_MARK).join(""), decls, inCell ? null : "justify");
    };
    return String(html || "")
      // Word starts paragraphs with NO spacing, so a generated document came out as one solid
      // block. Give every paragraph space after it (an element that sets its own margin — e.g. a
      // heading or an indented sub-clause — keeps its own, since existing declarations win).
      .replace(/<(p)\b([^>]*)>/gi, (x, t, a) => cellAware(t, a, [["line-height", lh], ["margin", "0"]]))
      .replace(/<(li)\b([^>]*)>/gi, (x, t, a) => cellAware(t, a, [["line-height", lh], ["margin", "0"]]))
      .replace(/<(div)\b([^>]*)>/gi, (x, t, a) => merge(t, a, [], "justify"))
      .replace(/<(h[1-6])\b([^>]*)>/gi, (x, t, a) => merge(t, a, [], null))
      .replace(/<(td|th)\b([^>]*)>/gi, (x, t, a) => merge(t, a, [["border", "1px solid #000"], ["padding", "5px"], ["vertical-align", "top"]], t.toLowerCase() === "th" ? "center" : "left"))
      .replace(/<(table)\b([^>]*)>/gi, (x, t, a) => merge(t, a, [["border-collapse", "collapse"], ["width", "100%"], ["margin", "6pt 0"]], null))
      // Inline formatting tags: force the font only, so bold/italic runs never fall back to Calibri.
      .replace(/<(span|b|strong|i|em|u|a)\b([^>]*)>/gi, (x, t, a) => merge(t, a, [], null));
  }
  // Word-ready HTML for html-docx. Letterhead is added as a real header/footer AFTER build
  // (see docxBlob); pass inline=true only for the fallback path. Font is forced on every
  // element (incl. inline tags & tables) so Word never falls back to Calibri.
  function docxHtml(innerHTML, lh, inline) {
    const s = docSettings();
    lh = lh || {};
    const fam = `'${esc(s.font)}', serif`;
    const hdr = (inline && lh.headerImg) ? `<div style="text-align:center;margin:0 0 6pt"><img src="${lh.headerImg}" style="max-width:100%;height:auto"></div>` : "";
    const ftr = (inline && lh.footerImg) ? `<div style="text-align:center;margin:6pt 0 0"><img src="${lh.footerImg}" style="max-width:100%;height:auto"></div>` : "";
    const body = wordInline(innerHTML, s);
    return `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8">
      <style>
        body,p,div,span,td,th,li,h1,h2,h3,h4,b,strong,i,em,u,a,ol,ul,table,tr{font-family:${fam};font-size:${s.fontSize}pt}
        body{line-height:${s.lineHeight};text-align:justify}
        p{margin:0;text-align:justify}
        table{border-collapse:collapse;width:100%;margin:6pt 0} td,th{border:1px solid #000;padding:5px;text-align:left;vertical-align:top}
        img{max-width:100%} .doc-center{text-align:center} .doc-right{text-align:right}
      </style></head>
      <body>${hdr}${body}${ftr}</body></html>`;
  }
  async function docxBlob(innerHTML, lh) {
    if (!(window.htmlDocx && typeof window.htmlDocx.asBlob === "function")) return null;
    lh = lh || {};
    // Preferred path: build without letterhead in the body, then inject a real header/footer.
    if (lh.headerImg || lh.footerImg || lh.headerPart || lh.footerPart) {
      try {
        const base = window.htmlDocx.asBlob(docxHtml(innerHTML, lh, false));
        const injected = await injectDocxLetterhead(new Uint8Array(await base.arrayBuffer()), lh);
        return new Blob([injected], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
      } catch (e) {
        // Fallback: inline letterhead image (still shows, just not a repeating page header/footer).
        try { return window.htmlDocx.asBlob(docxHtml(innerHTML, lh, true)); } catch (e2) { return null; }
      }
    }
    try { return window.htmlDocx.asBlob(docxHtml(innerHTML, lh, false)); } catch (e) { return null; }
  }
  async function exportWord(name, innerHTML, opts) {
    try {
      const s = docSettings();
      const lh = opts && opts.lh !== undefined ? (opts.lh || {}) : { headerImg: s.headerImg, footerImg: s.footerImg };
      const blob = await docxBlob(innerHTML, lh);
      if (blob) { downloadBlob(name + ".docx", blob); audit("Document drafted (docx)", { entity: "Drafting", newValue: name }); return; }
      downloadBlob(name + ".doc", docxHtml(innerHTML, lh, true), "application/msword");
      audit("Document drafted (Word)", { entity: "Drafting", newValue: name });
    } catch (e) {
      toast("Couldn't generate the Word file: " + (e.message || e), "error");
    }
  }

  // One-click Board-Meeting pack: all documents → a single ZIP of .docx files.
  // Uses saved drafts where present, else generates fresh in the firm format.
  async function generateBMPack(c, m) {
    if (!can("draft")) { toast("You don't have drafting rights", "error"); return; }
    if (!c) { toast("Open a meeting first", "error"); return; }
    if (!window.htmlDocx) { toast("Word export isn't available in this browser", "error"); return; }
    toast("Building Board Meeting pack…", "info");
    const saved = (k) => (m.drafts && m.drafts[k] && m.drafts[k].html) ? m.drafts[k].html : genDoc(k, c, m);   // saved draft, else firm template / generator
    const noticeFull = saved("notice");
    const split = splitNoticeAgenda(noticeFull);
    const items = [
      { label: "1. Notice & Agenda", html: split ? split.notice : noticeFull, lh: lhFor(c, "notice") },
      { label: "2. Notes to Agenda", html: split ? split.agenda : genAgenda(c, m), lh: lhFor(c, "notice") },
      { label: "3. Attendance Sheet", html: saved("attendance"), lh: lhFor(c, "attendance") },
      { label: "4. Shorter Notice Consent", html: saved("shorter"), lh: lhFor(c, "shorter") },
      { label: "5. Draft Minutes Template", html: saved("minutes"), lh: lhFor(c, "minutes") },
    ];
    // Committee packs also carry the members' acknowledgement documents (firm CSR pack).
    if (isCmtMtg(m)) items.push(
      { label: "6. Acknowledgement - Notice and Agenda", html: saved("ackNotice"), lh: lhFor(c, "notice") },
      { label: "7. Acknowledgement - Draft Minutes", html: saved("ackDraft"), lh: lhFor(c, "minutes") },
      { label: "8. Acknowledgement - Signed Minutes", html: saved("ackSigned"), lh: lhFor(c, "minutes") },
    );
    const safe = (s) => String(s || "").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
    const tag = safe((c.name || "") + " " + (m.number || ""));
    try {
      const files = [];
      for (const it of items) {
        const blob = await docxBlob(it.html, it.lh);
        if (!blob) { toast("Couldn't build " + it.label, "error"); return; }
        files.push({ name: safe(it.label) + " - " + tag + ".docx", data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const zip = buildZip(files, "application/zip");
      downloadBlob(safe((c.name || "") + " " + (isCmtMtg(m) ? (m.committeeName || "Committee") + " Mtg " : "BM ") + (m.number || "") + " Pack") + ".zip", zip);
      audit("Generated Board Meeting pack (ZIP)", { entity: "Drafting", ref: m.number, newValue: files.length + " documents" });
      toast("BM Pack downloaded — " + files.length + " documents", "success");
    } catch (e) { toast("Could not build the pack: " + (e.message || e), "error"); }
  }

  function openDocSettingsModal() {
    if (!can("docSettings")) { toast("You don't have permission to change document settings", "error"); return; }
    const FONTS = ["Times New Roman", "Arial", "Calibri", "Georgia", "Garamond", "Cambria", "Verdana", "Helvetica"];
    const SPACING = [{ v: 1, l: "Single" }, { v: 1.15, l: "1.15" }, { v: 1.5, l: "1.5" }, { v: 2, l: "Double" }];
    const SIZES = [9, 10, 10.5, 11, 11.5, 12, 13, 14];
    const s = Object.assign(defaultDocSettings(), DB.docSettings || {});
    const syncTypo = (o) => { o.font = $("#ds_font").value; o.fontSize = +$("#ds_size").value; o.lineHeight = +$("#ds_lh").value; o.place = $("#ds_place").value; };
    modal("Document Settings", `
      <p class="hint">These apply firm-wide to the typography of <b>all generated documents</b>. The <b>letterhead is set per client</b>, on each client's page — it is never applied universally.</p>
      <h4 style="margin:6px 0 8px">Typography &amp; spacing</h4>
      <div class="form-grid">
        <div class="field"><label>Font</label><select id="ds_font">${FONTS.map(f => `<option ${s.font === f ? "selected" : ""}>${f}</option>`).join("")}</select></div>
        <div class="field"><label>Font size (pt)</label><select id="ds_size">${SIZES.map(z => `<option ${(+s.fontSize) === z ? "selected" : ""}>${z}</option>`).join("")}</select></div>
        <div class="field"><label>Line spacing</label><select id="ds_lh">${SPACING.map(o => `<option value="${o.v}" ${(+s.lineHeight) === o.v ? "selected" : ""}>${o.l}</option>`).join("")}</select></div>
        <div class="field"><label>Default place (for signing)</label><input id="ds_place" value="${esc(s.place || "")}"></div>
      </div>
      <div style="margin-top:12px;border:1px solid var(--border);border-radius:8px;padding:16px;background:#fff;color:#000;font-family:'${esc(s.font)}',serif;font-size:${s.fontSize}pt;line-height:${s.lineHeight}">
        <b>Aa</b> — Preview: this is how the body text of your documents will look.</div>
      <div class="divider"></div>
      <button class="btn btn-ghost" id="ds_wording">✎ Edit master document wording (standard clauses)</button>
      <p class="hint" style="margin-top:6px">Customise the firm's standard boilerplate used across all documents (chairperson, quorum, disclosures, resolution lead-in, vote of thanks, etc.). Dynamic details like dates &amp; names are still filled automatically.</p>
    `, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save settings", cls: "btn-primary", act: () => {
        syncTypo(s); DB.docSettings = Object.assign({}, DB.docSettings, s);
        audit("Document settings updated", { entity: "Drafting" });
        save(); closeModal(); render(); toast("Document settings saved", "success");
      } },
    ], true);
    $("#ds_wording") && ($("#ds_wording").onclick = () => openMasterWordingModal());
  }

  // Master document wording editor — firm-wide standard clauses (Admin/Partner/Manager only).
  const WORDING_FIELDS = [
    ["notice.chair", "Notice — appoint chairperson"],
    ["notice.quorum", "Notice — quorum note"],
    ["notice.leave", "Notice — leave of absence"],
    ["notice.circular", "Notice — circular resolutions note"],
    ["notice.disclosure", "Notice — disclosures (s.184/164) note"],
    ["notice.anyother", "Notice — any other matter"],
    ["minutes.quorum", "Minutes — quorum"],
    ["minutes.circular", "Minutes — circular resolutions"],
    ["minutes.disclosure", "Minutes — disclosures noted"],
    ["minutes.leadIn", "Minutes — resolution lead-in"],
    ["minutes.voteOfThanks", "Minutes — vote of thanks / conclusion"],
    ["disclosureResolution", "Disclosure resolution (RESOLVED THAT…)"],
  ];
  function openMasterWordingModal() {
    if (!can("docSettings")) { toast("Only Admin / Partner / Manager can edit master wording", "error"); return; }
    const ov = (DB.docSettings && DB.docSettings.wording) || {};
    const body = `<p class="hint">Edit the firm's standard wording for all documents. Leave a box at its default to keep the app default. Applies to every client &amp; meeting.</p>
      <div style="max-height:420px;overflow:auto">${WORDING_FIELDS.map(([k, l]) =>
        `<div class="field full" style="margin-bottom:10px"><label>${esc(l)}</label>
          <textarea data-wk="${esc(k)}" style="min-height:64px;font-size:12px">${esc(ov[k] != null && ov[k] !== "" ? ov[k] : (DEFAULT_WORDING[k] || ""))}</textarea></div>`).join("")}</div>`;
    modal("Master document wording", body, [
      { label: "Back", cls: "btn-ghost", act: () => openDocSettingsModal() },
      { label: "Reset all to default", cls: "btn-ghost", act: () => { if (DB.docSettings) DB.docSettings.wording = {}; audit("Master wording reset to default", { entity: "Drafting" }); save(); toast("Reset to firm defaults", "success"); openMasterWordingModal(); } },
      { label: "Save wording", cls: "btn-primary", act: () => {
        const w = {};
        $$("[data-wk]").forEach(t => { const k = t.dataset.wk, v = t.value.trim(); if (v && v !== (DEFAULT_WORDING[k] || "")) w[k] = v; });   // store only real changes
        DB.docSettings = DB.docSettings || defaultDocSettings(); DB.docSettings.wording = w;
        audit("Master document wording updated", { entity: "Drafting", newValue: Object.keys(w).length + " clause(s) customised" });
        save(); closeModal(); render(); toast("Master wording saved", "success");
      } },
    ], true);
  }

  // Document Templates page — the master-wording editor as a full view (role-gated nav tab).
  function viewTemplates() {
    if (!can("docSettings")) return `<div class="empty">Only an Admin, Partner or Manager can edit document templates.</div>`;
    const ov = (DB.docSettings && DB.docSettings.wording) || {};
    const rows = WORDING_FIELDS.map(([k, l]) =>
      `<div class="field full" style="margin-bottom:12px"><label><b>${esc(l)}</b></label>
        <textarea data-wk="${esc(k)}" style="min-height:70px;font-size:12.5px">${esc(ov[k] != null && ov[k] !== "" ? ov[k] : (DEFAULT_WORDING[k] || ""))}</textarea></div>`).join("");
    const dt = (DB.docSettings && DB.docSettings.docTemplates) || {};
    // Two separate sets: Board Meeting documents, and CSR / Committee meeting documents.
    const cardsFor = (prefix) => DOC_TYPES.filter(d => DEFAULT_DOC_TEMPLATES[prefix + d.key]).map(d => {
      const key = prefix + d.key;
      const custom = dt[key] && dt[key].trim();
      return `<div class="chk-row ${custom ? "pass" : "info"}" style="margin-bottom:8px"><span class="chk-ico">${d.ico}</span>
        <div class="chk-body"><div class="chk-title">${esc(d.title)} ${custom ? `<span class="badge green">Custom template</span>` : `<span class="badge grey">Firm default</span>`}</div>
          <div class="chk-detail">${esc(d.sub)}</div></div>
        <span class="ai-actions"><button class="btn btn-ghost btn-sm" data-tpledit="${key}">✎ Edit template</button>${custom ? `<button class="btn btn-ghost btn-sm" data-tplclear="${key}">Reset</button>` : ""}</span></div>`;
    }).join("");
    const docCards = cardsFor("");
    const cmtCards = cardsFor("cmt_");
    return `<div class="page-head"><div><h2>Document Templates</h2><div class="sub">Firm-wide document layouts &amp; standard wording — Admin / Partner / Manager only</div></div>
        <div class="toolbar"><button class="btn btn-ghost" id="tplWordReset">↺ Reset wording</button><button class="btn btn-primary" id="tplWordSave">💾 Save wording</button></div></div>
      <div class="card"><div class="card-head"><h3>Board Meeting documents</h3></div>
        ${docCards}
        <p class="hint">Edit the whole layout &amp; wording of each document. The per-meeting details — company, dates, meeting no., venue, agenda, resolutions, attendance — fill in automatically where you see the <code>{{TOKENS}}</code>. Reset any template to go back to the firm default.</p></div>
      <div class="card"><div class="card-head"><h3>CSR / Committee meeting documents</h3></div>
        ${cmtCards}
        <p class="hint">Used for meetings of a Committee of the Board (CSR, Audit, NRC, SRC). Kept separate from the Board Meeting layouts above, so committee wording never mixes with Board-of-Directors wording. Committee tokens include <code>{{CMT_NAME}}</code>, <code>{{CMT_HEAD_NAME}}</code>, <code>{{CMT_NOTES_TO_AGENDA}}</code>, <code>{{CMT_MINUTES_BODY}}</code>, <code>{{CMT_MEMBER_TABLE}}</code> and <code>{{BLANK_LINE}}</code> (a blank line between paragraphs).</p></div>
      <div class="card"><div class="card-head"><h3>Standard clause wording</h3></div>
        <p class="hint">Quick edits to the recurring boilerplate phrases (used by the built-in layouts). Dynamic details still fill in automatically.</p>
        ${rows}</div>`;
  }
  // Full-document template editor (per doc type).
  function openDocTemplateModal(type) {
    if (!can("docSettings")) { toast("Only Admin / Partner / Manager can edit templates", "error"); return; }
    // "cmt_minutes" → the Minutes doc type, committee variant.
    const isCmtTpl = /^cmt_/.test(type);
    const def = DOC_TYPES.find(x => x.key === type.replace(/^cmt_/, "")); if (!def) return;
    const saved = ((DB.docSettings || {}).docTemplates || {})[type];
    const cur = (saved && saved.trim()) ? saved : DEFAULT_DOC_TEMPLATES[type];
    modal(`Edit ${def.title} template${isCmtTpl ? " — CSR / Committee" : " — Board Meeting"}`, `
      <p class="hint">This is the document's actual layout — edit the wording, headings and formatting directly, just like the Drafting tab. Leave the <code>{{PLACEHOLDERS}}</code> where the per-meeting details go (company, dates, meeting no., agenda, resolutions, attendance) — they fill in automatically. Use <b>Preview</b> to see it with sample data.</p>
      <div style="font-size:11px;color:var(--text-soft);margin-bottom:6px">Placeholders: <code>{{COMPANY}}</code> <code>{{COMPANY_UC}}</code> <code>{{CIN}}</code> <code>{{MEETING_NO}}</code> <code>{{DAY}}</code> <code>{{DATE_LONG}}</code> <code>{{DATE_ORDINAL}}</code> <code>{{TIME}}</code> <code>{{VENUE}}</code> <code>{{REGD_OFFICE}}</code> <code>{{PLACE}}</code> <code>{{NOTICE_DATE}}</code> <code>{{BLANK_LINE}}</code>${isCmtTpl
        ? ` <code>{{CMT_NAME}}</code> <code>{{CMT_SHORT}}</code> <code>{{CMT_HEAD_NAME}}</code> <code>{{CMT_DAY_PHRASE_UC}}</code> <code>{{CMT_TIME_HRS}}</code> <code>{{CMT_END_HRS}}</code> <code>{{CMT_VENUE_PHRASE}}</code> <code>{{CMT_BUSINESS_LIST}}</code> <code>{{CMT_NOTES_TO_AGENDA}}</code> <code>{{CMT_MINUTES_BODY}}</code> <code>{{CMT_MEMBER_TABLE}}</code> <code>{{CMT_CHAIR_NAME}}</code> <code>{{CMT_SIGN_NAME}}</code>`
        : ` <code>{{BUSINESS_LIST}}</code> <code>{{NOTES_TO_AGENDA}}</code> <code>{{SIGNATORY}}</code> <code>{{MINUTES_BODY}}</code> <code>{{ATTENDANCE_TABLE}}</code> <code>{{CTC_BLOCKS}}</code> <code>{{SHORTER_CONSENTS}}</code>`}</div>
      <div class="doc-editor" id="tplDocEditor" contenteditable="true" spellcheck="false" style="${docFontCss()};min-height:320px;max-height:52vh;overflow:auto">${cur}</div>
      <div class="flex" style="margin-top:8px;gap:8px">
        <button class="btn btn-ghost btn-sm" id="tplDocPreview">👁 Preview with sample</button>
        <button class="btn btn-ghost btn-sm" id="tplDocRaw">⟨⟩ Edit raw HTML</button>
      </div>
      <textarea id="tplDocText" spellcheck="false" style="display:none;width:100%;min-height:260px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;margin-top:8px;background:var(--surface-2);color:var(--text)">${esc(cur)}</textarea>
      <div id="tplDocPreviewBox" class="card" style="margin-top:8px;background:#fff;color:#000;display:none;max-height:340px;overflow:auto;padding:16px"></div>
    `, [
      { label: "Back", cls: "btn-ghost", act: () => go("templates") },
      { label: "Reset to firm default", cls: "btn-ghost", act: () => { $("#tplDocEditor").innerHTML = DEFAULT_DOC_TEMPLATES[type]; if ($("#tplDocText")) $("#tplDocText").value = DEFAULT_DOC_TEMPLATES[type]; } },
      { label: "Save template", cls: "btn-primary", act: () => {
        // Raw-HTML textarea (if the user switched to it) wins; else read the formatted editor.
        const rawOpen = $("#tplDocText") && $("#tplDocText").style.display !== "none";
        const html = rawOpen ? $("#tplDocText").value : $("#tplDocEditor").innerHTML;
        DB.docSettings = DB.docSettings || defaultDocSettings();
        DB.docSettings.docTemplates = DB.docSettings.docTemplates || {};
        if (html.trim() && html.trim() !== DEFAULT_DOC_TEMPLATES[type].trim()) DB.docSettings.docTemplates[type] = html;
        else delete DB.docSettings.docTemplates[type];
        audit("Document template updated", { entity: "Drafting", newValue: def.title });
        save(); closeModal(); render(); toast(def.title + " template saved", "success");
      } },
    ], true);
    const sample = templateSampleContext(isCmtTpl);
    const curHtml = () => { const rawOpen = $("#tplDocText") && $("#tplDocText").style.display !== "none"; return rawOpen ? $("#tplDocText").value : $("#tplDocEditor").innerHTML; };
    $("#tplDocPreview") && ($("#tplDocPreview").onclick = () => {
      const box = $("#tplDocPreviewBox");
      try { box.innerHTML = renderDocTemplate(curHtml(), sample.c, sample.m); box.style.display = ""; }
      catch (e) { box.innerHTML = `<p style="color:#c0392b">Template error: ${esc(e.message || e)}</p>`; box.style.display = ""; }
    });
    // Toggle between the formatted editor and a raw-HTML textarea (kept in sync).
    $("#tplDocRaw") && ($("#tplDocRaw").onclick = () => {
      const ta = $("#tplDocText"), edt = $("#tplDocEditor");
      if (ta.style.display === "none") { ta.value = edt.innerHTML; ta.style.display = ""; edt.style.display = "none"; $("#tplDocRaw").textContent = "🖹 Formatted view"; }
      else { edt.innerHTML = ta.value; ta.style.display = "none"; edt.style.display = ""; $("#tplDocRaw").textContent = "⟨⟩ Edit raw HTML"; }
    });
  }
  // A placeholder company + meeting (with the general agenda) for previewing templates.
  function templateSampleContext(committee) {
    const c = { id: "sampleco", name: "Sample Company Private Limited", cin: "U00000KA2020PTC000000", regdOffice: "Registered Office Address, City, State", email: "", directors: [
      { id: "s1", name: "First Director", designation: "Managing Director", din: "00000001" },
      { id: "s2", name: "Second Director", designation: "Director", din: "00000002" },
      { id: "s3", name: "Company Secretary Name", designation: "Company Secretary", din: "" },
    ]};
    if (committee) c.committees = [{ id: "sk1", name: "Corporate Social Responsibility Committee", ref: "Sec 135(1)", memberIds: ["s1", "s2"], chairId: "s1", quorumNum: "" }];
    const m = { id: "samplem", companyId: "sampleco", number: "01/2025-26", date: "2026-04-15", startTime: "11:00 A.M.", endTime: "12:00 P.M.", mode: "Physical", venue: "", chairmanId: "s1",
      attendance: [{ directorId: "s1", present: true }, { directorId: "s2", present: true }, { directorId: "s3", present: true }], invitees: [], agenda: [] };
    if (committee) { m.kind = "Committee"; m.committeeId = "sk1"; m.committeeName = c.committees[0].name; }
    try { committee ? (addCommitteeGeneralAgenda(m), addCsrAgenda(m)) : addGeneralAgenda(m); } catch (e) {}
    if (committee) return { c, m };
    m.agenda.push({ id: "sa1", no: m.agenda.length + 1, type: "Special", title: "To approve a sample special business item", preamble: "It is proposed to approve the sample item placed before the Board.", resolution: "“RESOLVED THAT the sample matter be and is hereby approved.”" });
    return { c, m };
  }
  function wireTemplates() {
    $("#tplWordSave") && ($("#tplWordSave").onclick = () => {
      const w = {};
      $$("[data-wk]").forEach(t => { const k = t.dataset.wk, v = t.value.trim(); if (v && v !== (DEFAULT_WORDING[k] || "")) w[k] = v; });
      DB.docSettings = DB.docSettings || defaultDocSettings(); DB.docSettings.wording = w;
      audit("Master document wording updated", { entity: "Drafting", newValue: Object.keys(w).length + " clause(s) customised" });
      save(); toast("Document templates saved", "success");
    });
    $("#tplWordReset") && ($("#tplWordReset").onclick = () => confirmModal("Reset all document wording?", "This restores every clause to the app's firm default.", () => {
      if (DB.docSettings) DB.docSettings.wording = {};
      audit("Master wording reset to default", { entity: "Drafting" });
      save(); closeModal(); render(); toast("Reset to firm defaults", "success");
    }));
    $$("[data-tpledit]").forEach(b => b.onclick = () => openDocTemplateModal(b.dataset.tpledit));
    $$("[data-tplclear]").forEach(b => b.onclick = () => confirmModal("Reset this template?", "Revert this document to the firm's built-in layout.", () => {
      const k = b.dataset.tplclear;
      if (DB.docSettings && DB.docSettings.docTemplates) delete DB.docSettings.docTemplates[k];
      audit("Document template reset", { entity: "Drafting", newValue: k });
      save(); closeModal(); render(); toast("Template reset to firm default", "success");
    }));
  }

  // Make an element a drag-&-drop zone that also click-opens a file input.
  function wireDrop(zone, input, onFiles) {
    if (!zone) return;
    if (input) {
      zone.addEventListener("click", () => input.click());
      // CRITICAL: clicking the zone opens the file dialog, but the chosen file only
      // arrives via the input's "change" event — without this, click-to-upload does
      // nothing (only drag-and-drop worked). Reset value so re-picking the same file fires.
      input.addEventListener("change", () => {
        const f = input.files;
        if (f && f.length) onFiles(f);
        input.value = "";
      });
    }
    ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); zone.classList.add("drag"); }));
    ["dragleave", "dragend"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); zone.classList.remove("drag"); }));
    zone.addEventListener("drop", e => {
      e.preventDefault(); e.stopPropagation(); zone.classList.remove("drag");
      const f = e.dataTransfer && e.dataTransfer.files; if (f && f.length) onFiles(f);
    });
  }
  function insertAtCursor(el, html) {
    const sel = window.getSelection();
    let inEl = sel && sel.rangeCount && el.contains(sel.anchorNode);
    // If focus drifted (e.g. to the search box), restore the editor's last caret.
    if (!inEl && state._edRange && el.contains(state._edRange.startContainer)) {
      el.focus(); sel.removeAllRanges(); sel.addRange(state._edRange); inEl = true;
    } else { el.focus(); }
    if (inEl && sel.rangeCount && el.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0); r.deleteContents();
      const frag = r.createContextualFragment(html);
      const last = frag.lastChild;
      r.insertNode(frag);
      if (last) { r.setStartAfter(last); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); }
    } else { el.innerHTML += " " + html; }
  }

  /* =================================================================
     11. VIEW ROUTER
     ================================================================= */
  const state = { view: "dashboard", companyId: null, meetingId: null, meetingTab: "details", docType: null };
  const VIEW_TITLES = {
    dashboard: "Dashboard", companies: "Clients", meetings: "Board Meetings", meetingDetail: "Board Meeting",
    companyDetail: "Client", drafting: "Drafting", resolutions: "Resolution Master", reviewer: "Document Reviewer",
    calendar: "Compliance Calendar", audit: "Audit Trail", users: "Users & Roles",
  };
  function go(view, params = {}) {
    Object.assign(state, params, { view });
    $$("#mainNav .nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    $("#sidebar").classList.remove("open");
    render();
  }
  function render() {
    $("#viewTitle").textContent = VIEW_TITLES[state.view] || "Dashboard";
    const C = $("#viewContainer");
    let html = "";
    switch (state.view) {
      case "dashboard":     html = viewDashboard(); break;
      case "companies":     html = viewCompanies(); break;
      case "companyDetail": html = viewCompanyDetail(); break;
      case "meetings":      html = viewMeetings(); break;
      case "meetingDetail": html = viewMeetingDetail(); break;
      case "drafting":      html = viewDrafting(); break;
      case "resolutions":   html = viewResolutions(); break;
      case "reviewer":      html = viewReviewer(); break;
      case "calendar":      html = viewCalendar(); break;
      case "templates":     html = viewTemplates(); break;
      case "audit":         html = viewAudit(); break;
      case "users":         html = viewUsers(); break;
      default:              html = viewDashboard();
    }
    C.innerHTML = html;
    C.scrollTop = 0;
    wireView();
    refreshNotifBadge();
  }

  /* =================================================================
     12. VIEWS
     ================================================================= */
  function viewDashboard() {
    const companies = DB.companies.length;
    const meetings = DB.meetings.length;
    const upcoming = DB.meetings.filter(m => { const d = daysUntil(m.date); return d != null && d >= 0; })
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    let failCount = 0, overdueMinutes = 0;
    DB.meetings.forEach(m => {
      failCount += complianceSummary(m).fail;
      const bd = bmDates(m);
      const signed = m.docStatus && m.docStatus.minutes && m.docStatus.minutes.state === "Signed";
      if (!signed && bd.minutesEntry && daysUntil(bd.minutesEntry) < 0) overdueMinutes++;
    });

    const upRows = upcoming.slice(0, 8).map(m => {
      const c = getCompany(m.companyId);
      const d = daysUntil(m.date);
      const badge = d === 0 ? `<span class="badge amber">Today</span>` : d <= 7 ? `<span class="badge amber">in ${d}d</span>` : `<span class="badge blue">in ${d}d</span>`;
      return `<tr class="row-link" data-go-meeting="${m.id}">
        <td><b>${esc(c ? c.name : "—")}</b></td><td>${esc(m.number || "—")}${isCmtMtg(m) ? ` <span class="badge navy">${esc(cmtName(c, m).replace(/committee/i, "").trim() || "Committee")}</span>` : ""}</td>
        <td>${fmtDate(m.date)} · ${esc(m.startTime || "")}</td><td>${esc(m.mode)}</td><td>${badge}</td></tr>`;
    }).join("") || `<tr><td colspan="5" class="empty">No upcoming meetings scheduled.</td></tr>`;

    return `
      <div class="page-head"><div><h2>Dashboard</h2><div class="sub">Board-meeting compliance &amp; drafting at a glance — ${fmtDate(nowISO())}</div></div>
        <div class="toolbar">
          <button class="btn btn-ghost" data-go="companies">+ Client</button>
          <button class="btn btn-primary" id="dashNewMeeting">+ New Board Meeting</button>
        </div></div>
      <div class="kpi-grid">
        <div class="kpi navy"><div class="kpi-stripe"></div><div class="kpi-label">Clients</div><div class="kpi-value">${companies}</div><div class="kpi-foot">on the master repository</div></div>
        <div class="kpi blue"><div class="kpi-stripe"></div><div class="kpi-label">Board Meetings</div><div class="kpi-value">${meetings}</div><div class="kpi-foot">recorded across clients</div></div>
        <div class="kpi ${failCount ? "red" : "green"}"><div class="kpi-stripe"></div><div class="kpi-label">Compliance Flags</div><div class="kpi-value">${failCount}</div><div class="kpi-foot">items needing attention</div></div>
        <div class="kpi ${overdueMinutes ? "amber" : "green"}"><div class="kpi-stripe"></div><div class="kpi-label">Minutes Overdue</div><div class="kpi-value">${overdueMinutes}</div><div class="kpi-foot">past the 30-day window</div></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Upcoming Board Meetings</h3><button class="btn btn-ghost btn-sm" data-go="meetings">View all</button></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Client</th><th>Meeting</th><th>Date &amp; Time</th><th>Mode</th><th>When</th></tr></thead>
        <tbody>${upRows}</tbody></table></div>
      </div>`;
  }

  function viewCompanies() {
    const q = (state._clientQ || "").trim().toLowerCase();
    const CAP = 100;
    const all = DB.companies.slice();
    // No search → most-recently-added first (so a just-added client is always at the top).
    // Searching → alphabetical within the matches.
    if (q) all.sort((a, b) => a.name.localeCompare(b.name));
    else all.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "") || a.name.localeCompare(b.name));
    const matched = q ? all.filter(c => (c.name + " " + (c.cin || "")).toLowerCase().includes(q)) : all;
    const shown = matched.slice(0, CAP);
    const rows = shown.map(c => {
      const ms = companyMeetings(c.id);
      const last = ms[ms.length - 1];
      return `<tr class="row-link" data-go-company="${c.id}">
        <td><b>${esc(c.name)}</b><br><small class="muted">${esc(c.cin || "")}</small></td>
        <td><span class="badge ${c.type === "Listed" ? "navy" : c.type === "Private" ? "blue" : "grey"}">${esc(c.type)}</span></td>
        <td>${(c.directors || []).length}</td>
        <td>${ms.length}</td>
        <td>${last ? fmtDate(last.date) : "—"}</td></tr>`;
    }).join("") || `<tr><td colspan="5" class="empty">${all.length ? "No clients match “" + esc(q) + "”." : "No clients yet. Add your first client."}</td></tr>`;
    const note = matched.length > CAP ? `<p class="hint" style="margin-top:8px">Showing ${q ? "the first " + CAP + " of " + matched.length + " matches" : "the " + CAP + " most recently added of " + matched.length + " clients"} — use the search box to find any client by name or CIN.</p>` : "";
    return `
      <div class="page-head"><div><h2>Clients</h2><div class="sub">${all.length} client${all.length !== 1 ? "s" : ""} — ${q ? "search results" : "most recently added first"}; search to open any client</div></div>
        <div class="toolbar"><button class="btn btn-primary" id="newCompanyBtn">+ Add Client</button></div></div>
      <div class="filters"><input id="clientSearch" placeholder="🔍 Search clients by name or CIN…" value="${esc(state._clientQ || "")}" style="min-width:340px;flex:1"></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Company</th><th>Type</th><th>Directors</th><th>Meetings</th><th>Last Meeting</th></tr></thead>
      <tbody>${rows}</tbody></table></div>${note}`;
  }

  function viewCompanyDetail() {
    const c = getCompany(state.companyId);
    if (!c) return `<div class="empty">Client not found. <a data-go="companies">Back to clients</a></div>`;
    const dirRows = (c.directors || []).map(d => `<tr>
      <td><b>${esc(d.name)}</b></td><td>${esc(d.designation || "")}</td><td>${esc(d.din || "")}</td><td>${esc(d.email || "")}</td>
      <td class="right" style="white-space:nowrap"><button class="btn btn-ghost btn-sm" data-edit-dir="${d.id}">Edit</button><button class="btn btn-ghost btn-sm" data-del-dir="${d.id}" style="margin-left:6px">✕</button></td></tr>`).join("")
      || `<tr><td colspan="5" class="empty">No directors added.</td></tr>`;
    const allMs = companyMeetings(c.id);
    const allCmtMs = committeeMeetings(c.id);
    const fyKey = meetingFY;
    // Financial years present across BOTH board and committee meetings, latest first — one
    // switcher drives both tables so they always show the same year.
    const fys = [...new Set([...allMs, ...allCmtMs].map(fyKey))].sort((a, b) => b.localeCompare(a));
    let selFY = state._bmFY;
    if (!fys.includes(selFY)) selFY = fys[0] || "";
    const chrono = (list) => list.filter(m => fyKey(m) === selFY)
      .slice().sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.number || "").localeCompare(b.number || ""));
    const ms = chrono(allMs), cmtMs = chrono(allCmtMs);
    const yearSel = (id) => fys.length
      ? `<select id="${id}" title="Show meetings of a financial year" style="margin-left:auto;padding:4px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:13px">${fys.map(f => `<option value="${esc(f)}" ${f === selFY ? "selected" : ""}>FY ${esc(f)}</option>`).join("")}</select>`
      : "";
    const mRows = ms.map(m => `<tr class="row-link" data-go-meeting="${m.id}">
      <td>${esc(m.number || "—")}</td><td>${fmtDate(m.date)}</td><td>${esc(m.mode)}</td>
      <td><span class="badge ${m.status === "Completed" ? "green" : "blue"}">${esc(m.status)}</span></td></tr>`).join("")
      || `<tr><td colspan="4" class="empty">No meetings in FY ${esc(selFY) || "—"}.</td></tr>`;
    // Committee meetings — same table format as the board meetings, with the committee named first.
    const cmtRows = cmtMs.map(m => `<tr class="row-link" data-go-meeting="${m.id}">
      <td><b>${esc(cmtShortName(c, m))}</b></td><td>${esc(m.number || "—")}</td><td>${fmtDate(m.date)}</td><td>${esc(m.mode)}</td>
      <td><span class="badge ${m.status === "Completed" ? "green" : "blue"}">${esc(m.status)}</span></td></tr>`).join("")
      || `<tr><td colspan="5" class="empty">No committee meetings in FY ${esc(selFY) || "—"}.</td></tr>`;
    return `
      <div class="crumb"><a data-go="companies">Clients</a> › ${esc(c.name)}</div>
      <div class="page-head"><div><h2>${esc(c.name)}</h2><div class="sub">${esc(c.cin || "")} · ${esc(c.type)}</div></div>
        <div class="toolbar">
          <button class="btn btn-ghost" id="editCompanyBtn">Edit details</button>
          ${can("deleteClient") ? `<button class="btn btn-ghost" id="removeCompanyBtn" style="color:#c0392b">Remove client</button>` : ""}
          <button class="btn btn-ghost" id="companyNewCmtMeeting">+ New Committee Meeting</button>
          <button class="btn btn-primary" id="companyNewMeeting">+ New Board Meeting</button>
        </div></div>
      <div class="grid-2">
        <div class="card"><div class="card-head"><h3>Directors &amp; KMPs</h3><button class="btn btn-ghost btn-sm" id="addDirBtn">+ Add director / KMP</button></div>
          <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Designation</th><th>DIN</th><th>Email</th><th></th></tr></thead><tbody>${dirRows}</tbody></table></div>
        </div>
        <div class="card"><div class="card-head"><h3>Company particulars</h3></div>
          <p><b>Registered Office</b><br>${esc(c.regdOffice || "—")}</p>
          <p><b>Email</b> ${esc(c.email || "—")} · <b>Tel</b> ${esc(c.phone || "—")}</p>
          <p><b>Date of Incorporation</b> ${c.incorporationDate ? fmtDate(c.incorporationDate) : "—"}</p>
          <p><b>Authorised Capital</b> ${c.authCapital ? fmtMoney(c.authCapital) : "—"} · <b>Paid-up</b> ${c.paidUpCapital ? fmtMoney(c.paidUpCapital) : "—"}</p>
          <p><b>Quorum (Sec 174)</b> ${quorum(c)} director(s)</p>
        </div>
      </div>
      <div class="card"><div class="card-head"><h3>Letterhead</h3>
          <span class="sub">Used automatically on Notice, Agenda &amp; Attendance — not on Minutes or Shorter-Notice Consents</span>
          <button class="btn btn-ghost btn-sm" id="lhFromWordBtn" title="Upload a Word document that already has your letterhead — its header &amp; footer images are imported automatically">⤓ Import from Word</button></div>
        <div class="form-grid">
          ${lhBox(c, "Header — top of every page", "headerImg")}
          ${lhBox(c, "Footer — bottom of every page", "footerImg")}
        </div>
        <input type="file" id="coLhFile" accept="image/*" hidden>
        <input type="file" id="coLhWord" accept=".docx" hidden>
        <p class="hint">Add the header/footer as images, or <b>Import from Word</b> to pull the letterhead out of an existing .docx. Typography (font, size, spacing) is set firm-wide under <b>⚙ Settings</b>; this letterhead is per-client.</p>
      </div>
      <div class="card"><div class="card-head"><h3>Board Meetings</h3>${yearSel("bmYearSel")}</div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Meeting</th><th>Date</th><th>Mode</th><th>Status</th></tr></thead><tbody>${mRows}</tbody></table></div>
      </div>
      <div class="card"><div class="card-head"><h3>Committee Meetings</h3>${yearSel("cmtYearSel")}</div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Committee</th><th>Meeting</th><th>Date</th><th>Mode</th><th>Status</th></tr></thead><tbody>${cmtRows}</tbody></table></div>
      </div>
      <div class="card"><div class="card-head"><h3>Committees of the Board</h3><button class="btn btn-ghost btn-sm" id="addCommitteeBtn">+ Add committee</button></div>
          ${(c.committees || []).map(k => {
            const mem = (k.memberIds || []).map(id => directorName(c, id)).filter(n => n !== "—");
            const chair = k.chairId ? directorName(c, k.chairId) : "";
            const q = Number(k.quorumNum) > 0 ? k.quorumNum : `All (${mem.length})`;
            return `<div class="agenda-item routine" style="margin-bottom:8px">
              <div class="ai-head" style="flex-wrap:wrap">
                <span class="ai-title" style="flex:1 1 180px;min-width:160px">${esc(k.name)}</span>
                ${k.ref ? `<span class="pill" style="white-space:nowrap">${esc(k.ref)}</span>` : ""}
                <span class="badge blue" title="SS-1 3.5 — as stipulated by the Board; if none is stipulated, all members must be present" style="white-space:nowrap">Quorum: ${esc(String(q))}</span>
                <span class="ai-actions"><button class="btn btn-ghost btn-sm" data-cmt-edit="${k.id}">✎ Edit</button><button class="btn btn-ghost btn-sm" data-cmt-del="${k.id}">✕</button></span></div>
              <div class="ai-body" style="white-space:normal"><b>Members:</b> ${mem.map(esc).join(" · ") || "—"}${chair && chair !== "—" ? ` &nbsp;·&nbsp; <b>Chairperson:</b> ${esc(chair)}` : ""}</div>
            </div>`;
          }).join("") || `<div class="empty">No committees set up. Add one (CSR — Sec 135 — / Audit / NRC / SRC or custom) to draft its meetings.</div>`}
          <p class="hint">SS-1 3.5 — a committee's quorum is as stipulated by the Board; if none is stipulated, all members must be present.</p>
        </div>`;
  }
  function lhBox(c, label, key) {
    const cl = c.letterhead || {};
    const lh = cl[key];
    const partKey = key === "headerImg" ? "headerPart" : "footerPart";
    const hasPart = !!(cl[partKey] && cl[partKey].xml);   // full Word header/footer captured from a .docx
    return `<div class="field"><label>${label}</label>
      <div class="dropzone" data-colhzone="${key}" style="padding:8px;${lh ? "background:#fff" : ""}">
        ${lh ? `<img src="${lh}" style="max-width:100%;max-height:90px;object-fit:contain">` : `<span class="dz-ico">🖼️</span>Drag &amp; drop image, or click`}</div>
      ${hasPart ? `<div class="hint" style="margin-top:4px;color:#1a7f4b">✓ Full Word letterhead captured (text &amp; formatting) — used in Word exports.</div>` : ""}
      <div class="flex" style="margin-top:6px"><button class="btn btn-ghost btn-sm" data-colhpick="${key}">⤒ Upload image</button>${(lh || hasPart) ? `<button class="btn btn-ghost btn-sm" data-colhclear="${key}">Remove</button>` : ""}</div>
    </div>`;
  }

  function viewMeetings() {
    const fc = state._mtgClient || "";
    const list = DB.meetings.filter(m => !fc || m.companyId === fc)
      .slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const rows = list.map(m => {
      const c = getCompany(m.companyId);
      const cs = complianceSummary(m);
      const flag = cs.fail ? `<span class="badge red">${cs.fail} flag${cs.fail > 1 ? "s" : ""}</span>` : `<span class="badge green">OK</span>`;
      return `<tr class="row-link" data-go-meeting="${m.id}">
        <td><b>${esc(c ? c.name : "—")}</b></td><td>${esc(m.number || "—")}${isCmtMtg(m) ? ` <span class="badge navy" title="${esc(cmtName(c, m))}">${esc(cmtName(c, m).replace(/committee/i, "").trim() || "Committee")}</span>` : ""}</td>
        <td>${fmtDate(m.date)}</td><td>${esc(m.mode)}</td>
        <td><span class="badge ${m.status === "Completed" ? "green" : "blue"}">${esc(m.status)}</span></td>
        <td>${flag}</td></tr>`;
    }).join("") || `<tr><td colspan="6" class="empty">No board meetings. Create one to start drafting.</td></tr>`;
    const opts = DB.companies.map(c => `<option value="${c.id}" ${fc === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("");
    return `
      <div class="page-head"><div><h2>Board Meetings</h2><div class="sub">Every recorded meeting, newest first</div></div>
        <div class="toolbar"><button class="btn btn-primary" id="newMeetingBtn">+ New Board Meeting</button></div></div>
      <div class="filters"><label class="muted">Client:</label>
        <select id="mtgClientFilter"><option value="">All clients</option>${opts}</select></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Client</th><th>Meeting</th><th>Date</th><th>Mode</th><th>Status</th><th>Compliance</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function viewMeetingDetail() {
    const m = getMeeting(state.meetingId);
    if (!m) return `<div class="empty">Meeting not found. <a data-go="meetings">Back to meetings</a></div>`;
    const c = getCompany(m.companyId);
    const past = !!m.recordedPast;                       // created via "record a past meeting"
    // Compliance sits right next to Details. A recorded past meeting doesn't need Drafting.
    let tabs = [
      ["details", "Details", "Meeting particulars, auto-calculated statutory dates and attendance"],
      ["compliance", "Compliance", "SS-1 / Companies Act checks for this meeting"],
      ["agenda", "Agenda", "The items of business — drives the Notice, Agenda and Minutes"],
      ["drafting", "Drafting", "Generate and edit the documents for this meeting"],
      ["documents", "Documents", "Track each document's draft / signed status and physical copy"],
    ];
    if (past) tabs = tabs.filter(t => t[0] !== "drafting");
    // Past meeting: don't let the user jump ahead until the Details (attendance) are filled in.
    const detailsDone = presentCount(m) > 0;
    const locked = (k) => past && !detailsDone && k !== "details";
    let tab = state.meetingTab || "details";
    if (!tabs.some(t => t[0] === tab) || locked(tab)) tab = "details";   // fall back if tab is hidden/locked
    state.meetingTab = tab;                                              // keep wiring in sync with what's rendered
    const tabBtns = tabs.map(([k, l, d]) => `<button data-mtab="${k}" ${locked(k) ? 'data-locked="1" style="opacity:.45;cursor:not-allowed"' : ""} class="${tab === k ? "active" : ""}" title="${locked(k) ? "Fill in the meeting details (mark attendance) first" : esc(d)}">${l}</button>`).join("");
    let pane = "";
    if (tab === "details") pane = paneDetails(c, m);
    else if (tab === "agenda") pane = paneAgenda(c, m);
    else if (tab === "drafting") pane = paneDrafting(c, m);
    else if (tab === "documents") pane = paneDocuments(c, m);
    else if (tab === "compliance") pane = paneCompliance(c, m);
    return `
      <div class="crumb"><a data-go="companies">Clients</a> › <a data-go-company="${m.companyId}">${esc(c ? c.name : "")}</a> › ${esc(m.number || "Meeting")}</div>
      <div class="page-head"><div><h2>${esc(c ? c.name : "")} — ${esc(m.number || (isCmtMtg(m) ? "Committee Meeting" : "Board Meeting"))}${isCmtMtg(m) ? ` <span class="badge navy" style="vertical-align:middle">${esc(cmtName(c, m))}</span>` : ""}</h2>
        <div class="sub">${esc(dayName(m.date))}, ${fmtDate(m.date)} · ${esc(m.startTime || "")} · ${esc(m.mode)}${isCmtMtg(m) ? " · Committee meeting (SS-1 applies mutatis mutandis)" : ""}</div></div>
        <div class="toolbar"><button class="btn btn-ghost" id="editMeetingBtn">Edit details</button>
          ${can("editMeeting") ? `<button class="btn btn-ghost" id="deleteMeetingBtn" style="color:#c0392b">Delete meeting</button>` : ""}
          <button class="btn btn-primary" id="genPackBtn" title="Download all meeting documents (Notice & Agenda, Notes, Attendance, Shorter-Notice Consent, Draft Minutes) as one ZIP">📦 Generate BM Pack</button></div></div>
      <div class="section-tabs">${tabBtns}</div>
      ${(past && !detailsDone) ? `<div class="chk-row info" style="margin:10px 0"><span class="chk-ico">🔒</span><div class="chk-body"><div class="chk-title">Complete the Details tab first</div><div class="chk-detail">Fill in this meeting's details and <b>mark attendance</b> on the Details tab. The other tabs unlock once that's done.</div></div></div>` : ""}
      ${pane}`;
  }

  function paneDetails(c, m) {
    const bd = bmDates(m);
    const isCmt = isCmtMtg(m);
    const dateRow = (label, val, ref) => `<tr><td>${label}</td><td><b>${val}</b></td><td class="muted" style="font-size:11px">${ref}</td></tr>`;
    return `<div class="grid-2">
      <div class="card"><div class="card-head"><h3>Meeting particulars</h3></div>
        <table class="data"><tbody>
          ${isCmt ? `<tr><td>Committee</td><td><b>${esc(cmtName(c, m))}</b>${(() => { const k = committeeOf(c, m); return k && k.ref ? ` <span class="muted" style="font-size:11px">${esc(k.ref)}</span>` : ""; })()}</td></tr>` : ""}
          <tr><td>Meeting No.</td><td><b>${esc(m.number || "—")}</b></td></tr>
          <tr><td>Date &amp; time</td><td>${fmtDate(m.date)} at ${esc(m.startTime || "—")}${m.endTime ? " – " + esc(m.endTime) : ""}</td></tr>
          <tr><td>Mode</td><td>${esc(m.mode)}</td></tr>
          <tr><td>Venue</td><td>${esc(m.venue || "—")}</td></tr>
          <tr><td>Chairperson</td><td>${esc(directorName(c, m.chairmanId))}</td></tr>
          <tr><td>Notice issued</td><td>${fmtDate(m.noticeDate)}${m.shorterNotice ? ` <span class="badge amber">Shorter notice</span>` : ""}</td></tr>
          <tr><td>Financial year</td><td>${esc(m.fy || fyOf(m.date))}</td></tr>
          <tr><td>Status</td><td><span class="badge ${m.status === "Completed" ? "green" : "blue"}">${esc(m.status)}</span></td></tr>
        </tbody></table>
      </div>
      <div class="card"><div class="card-head"><h3>Auto-calculated dates</h3><span class="sub">${isCmt ? "SS-1 applied to committee meetings mutatis mutandis" : "Companies Act 2013 + SS-1"}</span></div>
        <table class="data"><tbody>
          ${dateRow("Notice due on or before", fmtDate(bd.noticeDue), isCmt ? "SS-1 1.3.7 — 7 days" : "Sec 173(3) — 7 days")}
          ${dateRow("Circulate draft minutes by", fmtDate(bd.draftMinutesCirc), "SS-1 7.3.1 — 15 days")}
          ${dateRow("Enter &amp; sign minutes by", fmtDate(bd.minutesEntry), "Sec 118 / SS-1 7.4 — 30 days")}
          ${!isCmt ? dateRow("Next meeting due by", fmtDate(bd.nextDue), "Sec 173(1) — 110-day buffer (limit 120)") : ""}
          ${bd.gapFromPrev != null ? dateRow("Gap from previous meeting", bd.gapFromPrev + " days", bd.gapFromPrev > 110 ? "⚠ exceeds 110 days" : "within limit") : ""}
          ${isCmt && bd.prev ? dateRow("Previous committee meeting", fmtDate(bd.prev.date), "its minutes are confirmed at this meeting") : ""}
        </tbody></table>
      </div></div>
      <div class="card"><div class="card-head"><h3>Attendance</h3><button class="btn btn-ghost btn-sm" id="markAttendanceBtn">Mark attendance</button></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>${isCmt ? "Committee member" : "Director / KMP"}</th><th>Designation</th><th>Status</th><th>Mode</th></tr></thead>
        <tbody>${(m.attendance || []).map(a => { const d = director(c, a.directorId); if (!d) return ""; return `<tr><td>${esc(d.name)}</td><td>${esc(d.designation || "")}</td>
          <td>${a.leave ? `<span class="badge amber">Leave</span>` : a.present ? `<span class="badge green">Present</span>` : `<span class="badge grey">—</span>`}</td>
          <td>${esc(a.mode || "")}</td></tr>`; }).join("")}</tbody></table></div>
        ${(() => {
          const p = presentCount(m), q = c ? mtgQuorum(c, m) : 0;
          const ref = isCmt ? "SS-1 3.5" : "Sec 174(1)";
          const who = isCmt ? "member(s)" : "director(s)";
          const shortfall = p > 0 && p < q;   // attendance marked but quorum not met
          return shortfall
            ? `<div class="chk-row fail" style="margin-top:10px"><span class="chk-ico">⚠</span><div class="chk-body"><div class="chk-title">Quorum NOT met — ${p} present, ${q} required (${ref})</div><div class="chk-detail">No business may be transacted without a valid quorum. Record leave of absence / reschedule as needed.</div></div></div>`
            : `<p class="muted" style="margin-top:8px">Present: ${p} · Quorum required: ${c ? q : "—"} ${who}${p > 0 && p >= q ? ` <span class="badge green">Quorum met</span>` : ""}</p>`;
        })()}
      </div>`;
  }

  function paneAgenda(c, m) {
    const items = (m.agenda || []).map((a, i) => {
      const rk = routineKind(a.title);
      const pre = a.preamble || stdPreamble(a.title, "notice", c, m);
      const auto = !a.preamble && pre ? `<span class="muted" style="font-size:10px">(standard) </span>` : "";
      const crCount = rk === "circular" ? (a.circularResolutions || []).length : 0;
      const business = a.type === "Special" || a.type === "Pre-AGM";
      return `<div class="agenda-item ${business ? "special" : "routine"}" data-ag="${a.id}">
      <div class="ai-head"><span class="ai-no">${i + 1}.</span>
        <span class="ai-title">${esc(a.title || "(untitled)")}</span>
        <span class="badge ${a.type === "Pre-AGM" ? "navy" : a.type === "Special" ? "amber" : "blue"}">${esc(a.type)}</span>
        <span class="ai-actions">
          ${rk === "circular" ? `<button class="btn btn-ghost btn-sm" data-ag-cr="${a.id}">⊕ Circular resolutions${crCount ? ` (${crCount})` : ""}</button>` : ""}
          <button class="btn btn-ghost btn-sm" data-ag-up="${a.id}">↑</button>
          <button class="btn btn-ghost btn-sm" data-ag-down="${a.id}">↓</button>
          <button class="btn btn-ghost btn-sm" data-ag-edit="${a.id}">Edit</button>
          <button class="btn btn-ghost btn-sm" data-ag-del="${a.id}">✕</button>
        </span></div>
      ${pre ? `<div class="ai-body">${auto}${esc(pre)}</div>` : ""}
      ${(!rk && a.resolution) ? `<div class="ai-body"><i>${esc(a.resolution)}</i></div>` : ""}
      ${crCount ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px;white-space:normal">${(a.circularResolutions || []).map((cr, ci) => `<div style="border:1px solid var(--border);border-radius:8px;padding:7px 11px;background:var(--surface-2)"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="muted" style="font-weight:700;font-size:11px">${i + 1}.${ci + 1}</span><b style="font-size:12.5px">Circular Resolution${cr.ref ? ` – ${esc(cr.ref)}` : ""}</b>${cr.date ? `<span class="muted" style="font-size:11px">(${esc(cr.date)})</span>` : ""}<span class="badge ${cr.passing === "majority" ? "amber" : "blue"}" style="font-size:10px">${cr.passing === "majority" ? "By majority" : "Unanimous"}</span></div>${cr.subject ? `<div style="font-size:11.5px;color:var(--text-soft);margin-top:3px;line-height:1.45">${esc(cr.subject.slice(0, 220))}${cr.subject.length > 220 ? "…" : ""}</div>` : ""}</div>`).join("")}</div>` : ""}
    </div>`;
    }).join("") || `<div class="empty">No agenda items yet.</div>`;
    return `<div class="card">
      <div class="card-head"><h3>Agenda items</h3>
        <div class="toolbar">
          <button class="btn btn-ghost btn-sm" id="importAgendaBtn">⤓ Import from document</button>
          <button class="btn btn-ghost btn-sm" id="importCtcBtn" title="Upload Certified True Copies — pulls each resolution's heading, background and RESOLVED text into the agenda">📜 Import from CTC</button>
          <button class="btn btn-ghost btn-sm" id="agendaFromResBtn">§ From Resolution Master</button>
          <button class="btn btn-primary btn-sm" id="addAgendaBtn">+ Add item</button>
        </div></div>
      ${items}
      ${(() => { const cf = detectResolutionConflicts(m); return cf.length ? `<div class="chk-row fail" style="margin-top:10px"><span class="chk-ico">⚠</span><div class="chk-body"><div class="chk-title">Smart drafting: ${cf.length} potential conflict(s) detected</div><div class="chk-detail">${cf.map(esc).join("<br>")}</div></div></div>` : ""; })()}
      <p class="hint">Agenda items drive the Notice, Detailed Agenda and Minutes generators on the Drafting tab.</p>
    </div>`;
  }

  function paneDrafting(c, m) {
    const dt = state.docType;
    const tiles = docTypesFor(m).map(d => {
      const saved = m.drafts && m.drafts[d.key];
      return `<button class="gen-tile ${dt === d.key ? "active" : ""}" data-doctype="${d.key}">
        <span class="gt-ico">${d.ico}</span><span class="gt-title">${d.title}</span>
        <span class="gt-sub">${d.sub}</span>
        ${saved ? `<span class="badge green" style="margin-top:4px">Saved draft</span>` : ""}
      </button>`;
    }).join("");
    let editor = `<div class="card"><p class="muted">Select a document above to generate it for <b>${esc(c ? c.name : "")}</b> — ${esc(m.number || "this meeting")}.
      The output is fully editable; use <b>Insert a detail</b> to drop in any field, then export to PDF or Word.</p></div>`;
    if (dt) {
      const def = DOC_TYPES.find(x => x.key === dt);
      const saved = m.drafts && m.drafts[dt];
      // CTC is generated per resolution (never merged): the dropdown picks which agenda's CTC.
      const ctcItems = dt === "ctc" ? ctcResolutionItems(m) : [];
      if (dt === "ctc" && ctcItems.length && !ctcItems.some(a => a.id === state._ctcAgenda)) state._ctcAgenda = ctcItems[0].id;
      const html = dt === "ctc" ? genCTC(c, m, state._ctcAgenda) : (saved ? saved.html : genDoc(dt, c, m));
      editor = `<div class="card">
        <div class="card-head"><h3>${def.ico} ${def.title}</h3>
          <div class="toolbar">
            <button class="btn btn-ghost btn-sm" id="docRegen" title="Rebuild from the firm's format using this meeting's current details">↻ Regenerate</button>
            <button class="btn btn-ghost btn-sm" id="docUndo" title="Undo the last change (also Ctrl+Z)">↶ Undo</button>
            <button class="btn btn-ghost btn-sm" id="docTemplate" title="Upload a sample document — keep its format, fill in this meeting's details">📎 Use as template</button>
            <button class="btn btn-ghost btn-sm" id="docSettingsBtn" title="Firm-wide typography (letterhead is per client)">⚙ Typography</button>
            ${(dt === "notice" || dt === "minutes") ? `<button class="btn btn-ghost btn-sm" id="docReview" title="Check for clerical / SS-1 issues">🔍 Review</button>` : ""}
            <button class="btn btn-ghost btn-sm" id="docCopy">⧉ Copy</button>
            <button class="btn btn-ghost btn-sm" id="docPdf">⤓ PDF</button>
            <button class="btn btn-ghost btn-sm" id="docWord">⤓ Word</button>
            <button class="btn btn-primary btn-sm" id="docSave">💾 Save draft</button>
          </div></div>
        ${dt === "notice" ? `<label class="flex" style="margin-bottom:8px;font-size:12px"><input type="checkbox" id="docSeparate"> Download Notice and Agenda as <b>&nbsp;separate documents&nbsp;</b> (some companies keep them apart)</label>` : ""}
        ${dt === "shorter" ? `<label class="flex" style="margin-bottom:8px;font-size:12px"><input type="checkbox" id="docShorterSep"> Download each director's consent as a <b>&nbsp;separate Word file&nbsp;</b> (optional — zip download)</label>` : ""}
        ${dt === "ctc" ? (ctcItems.length ? `<div class="flex" style="margin-bottom:8px;gap:8px;flex-wrap:wrap;align-items:center;font-size:12px">
            <span>Certified True Copy for:</span>
            <select id="ctcAgenda" style="flex:1;min-width:220px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text)">
              ${ctcItems.map(a => `<option value="${a.id}" ${a.id === state._ctcAgenda ? "selected" : ""}>${esc((a.title || BLANK).slice(0, 80))}</option>`).join("")}
            </select>
            <button class="btn btn-ghost btn-sm" id="ctcAllWord" title="Download a separate Word CTC for every resolution (zipped) — not merged">⤓ Generate all (separate Word files)</button>
          </div>
          <p class="hint" style="margin-bottom:6px">A separate CTC is produced for each resolution — never a single merged document. Pick one above, or generate them all as separate files.</p>` : `<p class="hint" style="margin-bottom:6px">No business resolutions in this meeting yet.</p>`) : ""}
        ${useLetterhead(dt) ? docHeaderPreview(lhFor(c, dt)) : `<p class="hint" style="margin-bottom:6px">Letterhead is not applied to ${esc(def.title)} (as per practice).</p>`}
        <div class="doc-editor" id="docEditor" contenteditable="true" spellcheck="false" style="${docFontCss()}">${html}</div>
        ${useLetterhead(dt) && lhFor(c, dt).footerImg ? `<div class="lh-preview" style="margin-top:6px"><img src="${lhFor(c, dt).footerImg}"><div class="hint" style="text-align:center">Letterhead footer (appears at the bottom of every exported page)</div></div>` : ""}
        ${saved && saved.savedAt ? `<p class="hint">Last saved ${fmtDateTime(saved.savedAt)} by ${esc(userName(saved.savedBy))}.</p>` : ""}
      </div>${versionReviewCard(m, dt)}`;
    }
    return `<div class="card"><div class="card-head"><h3>Generate a document</h3></div>
      <div class="gen-grid">${tiles}</div></div>${editor}`;
  }

  // Maker–checker review + version-history card shown under the editor.
  function versionReviewCard(m, dt) {
    const d = m.drafts && m.drafts[dt];
    if (!d || !d.savedAt) return `<div class="card" style="margin-top:12px"><p class="hint">Save a draft to start <b>version tracking</b> and <b>maker–checker review</b>. The maker (Trainee / Associate) submits; the checker (Manager / Partner) approves or returns with notes, and every change is tracked.</p></div>`;
    const status = d.status || "Draft";
    const u = currentUser(); const isChecker = ["Manager", "Partner", "Admin"].includes(u.role);
    const badge = { Draft: "grey", "In Review": "amber", Approved: "green", Returned: "red" }[status] || "grey";
    const vlist = (d.versions || []).slice().reverse().slice(0, 10).map((vv, i, arr) => `<div class="spread" style="font-size:12px;padding:5px 0;border-bottom:1px solid var(--border)">
      <span><b>${esc(userName(vv.savedBy))}</b> <span class="pill">${esc(vv.role)}</span></span><span class="muted">${fmtDateTime(vv.savedAt)}</span></div>`).join("");
    return `<div class="card" style="margin-top:12px"><div class="card-head"><h3>Review &amp; versions</h3><span class="badge ${badge}">${esc(status)}</span></div>
      <div class="toolbar" style="margin-bottom:10px">
        ${status !== "In Review" && status !== "Approved" ? `<button class="btn btn-ghost btn-sm" id="docSubmit">📤 Submit for review</button>` : ""}
        ${isChecker && status === "In Review" ? `<button class="btn btn-success btn-sm" id="docApprove">✔ Approve</button><button class="btn btn-danger btn-sm" id="docReturn">↩ Return with note</button>` : ""}
        <button class="btn btn-ghost btn-sm" id="docCompare">⇄ Compare last two versions</button>
      </div>
      ${d.reviewNote ? `<div class="chk-row warn" style="margin-bottom:8px"><span class="chk-ico">↩</span><div class="chk-body"><div class="chk-title">Returned by checker</div><div class="chk-detail">${esc(d.reviewNote)}</div></div></div>` : ""}
      <div style="font-size:12px;font-weight:600;color:var(--text-soft);margin-bottom:4px">Version history (${(d.versions || []).length})</div>
      ${vlist || `<p class="muted">No versions yet.</p>`}</div>`;
  }

  function insertChips(c, m) {
    const chips = [
      ["Company name", c ? c.name : ""],
      ["CIN", c ? c.cin : ""],
      ["Regd. office", c ? c.regdOffice : ""],
      ["Meeting date", fmtDateLong(m.date)],
      ["Day", dayName(m.date)],
      ["Time", m.startTime || ""],
      ["Venue", m.venue || ""],
      ["Chairperson", directorName(c, m.chairmanId)],
      ["Financial year", m.fy || fyOf(m.date)],
      ["Quorum", c ? quorum(c) + " directors" : ""],
    ];
    return chips.filter(x => x[1]).map(x => `<button class="ins-chip" data-ins="${esc(x[1])}">${esc(x[0])}</button>`).join("");
  }

  function paneDocuments(c, m) {
    const rows = docTypesFor(m).map(d => {
      const st = (m.docStatus && m.docStatus[d.key]) || { state: "Not started", physical: false };
      const saved = m.drafts && m.drafts[d.key];
      return `<tr>
        <td><b>${d.ico} ${d.title}</b></td>
        <td>${saved ? `<span class="badge blue">Draft saved</span>` : `<span class="badge grey">—</span>`}</td>
        <td>
          <select data-docstate="${d.key}">
            ${["Not started", "Draft", "Signed"].map(s => `<option ${st.state === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </td>
        <td><label class="flex"><input type="checkbox" data-docphys="${d.key}" ${st.physical ? "checked" : ""}> Physical copy with us</label></td>
        <td class="right">${saved ? `<button class="btn btn-ghost btn-sm" data-openteditor="${d.key}">Open</button>` : `<button class="btn btn-ghost btn-sm" data-openteditor="${d.key}">Generate</button>`}</td>
      </tr>`;
    }).join("");
    return `<div class="card"><div class="card-head"><h3>Document register</h3><span class="sub">Track draft / signed / physical availability</span></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Document</th><th>Draft</th><th>Status</th><th>Physical</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      <p class="hint">Changes save automatically and are recorded in the audit trail.</p>
    </div>`;
  }

  function paneCompliance(c, m) {
    const checks = bmCompliance(m);
    const icon = { pass: "✓", warn: "▲", fail: "✕", note: "ℹ" };
    const rows = checks.map(ch => `<div class="chk-row ${ch.status}">
      <span class="chk-ico">${icon[ch.status]}</span>
      <div class="chk-body"><div class="chk-title">${esc(ch.title)}</div>
        <div class="chk-detail">${esc(ch.detail)}</div>
        ${ch.ref ? `<div class="chk-ref">📖 ${esc(ch.ref)}</div>` : ""}</div>
    </div>`).join("");
    const s = complianceSummary(m);
    return `<div class="card">
      <div class="card-head"><h3>Actual completion dates</h3><span class="sub">Record when each step was actually done — kept on record and checked against the statutory limits below.</span></div>
      <div class="form-grid" style="margin-top:10px">
        <div class="field"><label>Notice issued on</label><input type="date" data-clog="notice" value="${esc(m.noticeDate || "")}"></div>
        <div class="field"><label>Draft minutes circulated on</label><input type="date" data-clog="circulated" value="${esc((m.complianceLog || {}).circulated || "")}"></div>
        <div class="field"><label>Minutes entered &amp; signed on</label><input type="date" data-clog="signed" value="${esc((m.complianceLog || {}).signed || "")}"></div>
        ${isCmtMtg(m) ? "" : `<div class="field"><label>MBP-1 disclosures placed on</label><input type="date" data-clog="disclosures" value="${esc((m.complianceLog || {}).disclosures || "")}"></div>`}
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3>Compliance check</h3>
        <div class="toolbar"><button class="btn btn-ghost btn-sm" id="compPdf">⤓ PDF</button></div></div>
      <div class="kpi-grid" style="margin-bottom:14px">
        <div class="kpi ${s.fail ? "red" : "green"}"><div class="kpi-stripe"></div><div class="kpi-label">Failures</div><div class="kpi-value">${s.fail}</div></div>
        <div class="kpi ${s.warn ? "amber" : "green"}"><div class="kpi-stripe"></div><div class="kpi-label">Warnings</div><div class="kpi-value">${s.warn}</div></div>
        <div class="kpi green"><div class="kpi-stripe"></div><div class="kpi-label">Passed</div><div class="kpi-value">${s.pass}</div></div>
      </div>
      ${rows}
      </div>
    </div>`;
  }

  function viewDrafting() {
    // Standalone drafting entry: pick a client + meeting, then go to its Drafting tab.
    const opts = DB.meetings.slice().sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(m => {
      const c = getCompany(m.companyId);
      return `<option value="${m.id}">${esc(c ? c.name : "")} — ${esc(m.number || "")} (${fmtDate(m.date)})</option>`;
    }).join("");
    return `<div class="page-head"><div><h2>Drafting</h2><div class="sub">Generate Notice &amp; Agenda, Attendance, Minutes and Shorter-Notice Consent</div></div></div>
      <div class="card"><div class="card-head"><h3>Pick a board meeting to draft for</h3></div>
        ${DB.meetings.length ? `<div class="flex flex-wrap">
          <select id="draftPick" style="min-width:340px;padding:9px 11px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2);color:var(--text)">${opts}</select>
          <button class="btn btn-primary" id="draftGo">Open drafting →</button>
        </div>` : `<p class="muted">No board meetings yet. <a data-go="meetings">Create one first</a>.</p>`}
        <div class="divider"></div>
        <div class="gen-grid">${DOC_TYPES.filter(d => !d.committeeOnly).map(d => `<div class="gen-tile"><span class="gt-ico">${d.ico}</span><span class="gt-title">${d.title}</span><span class="gt-sub">${d.sub}</span></div>`).join("")}</div>
      </div>`;
  }

  function viewResolutions() {
    const q = state._resQ || "";
    const list = searchResolutions(q);
    const total = allResolutions().length, imported = (DB.resolutions || []).length;
    // Collapsed by default: the list shows only the heading; expanding a row reveals its Notice
    // preamble, Minutes preamble, resolution (with list markers) and any table.
    const detailBlock = (r) => {
      const np = r.noticePreamble || preambleOf(r);
      const mp = r.minutesPreamble || r.preamble || np;
      const bodyHtml = r.body ? resolutionParas(r.body) : `<p class="muted">Noting item — no resolution text.</p>`;
      // Real paragraphs (one per line, justified, spaced) — the same formatting the rich copy
      // carries, so what you see is what pastes.
      return `<div class="ai-body"><b>Notice preamble:</b>${preambleParas(np)}</div>
        ${mp && mp !== np ? `<div class="ai-body"><b>Minutes preamble:</b>${preambleParas(mp)}</div>` : ""}
        <div class="ai-body"><b>Resolution:</b>${bodyHtml}${resTablesHtml(r)}</div>`;
    };
    const card = (r) => `<details class="agenda-item res-card ${r.type === "Resolution" || r.type === "Special" ? "special" : "routine"}">
        <summary class="ai-head"><span class="ai-title">${esc(r.title)}</span>
          <span class="badge ${r.type === "Resolution" || r.type === "Special" ? "amber" : "blue"}">${esc(r.type || "Resolution")}</span>
          ${r.builtin ? `<span class="pill">${esc(r.cat || "built-in")}</span>` : `<span class="pill">${esc(r.cat || "imported")}</span>`}
          <span class="ai-actions"><button class="btn btn-ghost btn-sm" data-copy-res="${r._id || r.id}">⧉ Copy</button>
          <button class="btn btn-ghost btn-sm" data-edit-res="${r._id || r.id}" title="${r.builtin ? "Edit a copy in your library" : "Edit this resolution"}">✎ Edit</button>
          ${!r.builtin ? `<button class="btn btn-ghost btn-sm" data-del-res="${r.id}" title="Remove from your library">✕</button>` : ""}</span></summary>
        ${detailBlock(r)}
      </details>`;
    const body = list.length ? list.map(card).join("") : `<div class="empty">No resolutions match “${esc(q)}”.</div>`;
    return `<div class="page-head"><div><h2>Resolution Master</h2><div class="sub">${total} resolution${total !== 1 ? "s" : ""} (${imported} imported) — search, copy, or insert while drafting</div></div>
        <div class="toolbar">
          <button class="btn btn-ghost" id="resAddBtn" title="Write a new resolution and save it to your library">+ Add resolution</button>
          <button class="btn btn-primary" id="resImportBtn" title="Read a model-resolution textbook (Word/PDF) and load its resolutions into your local library">⤓ Import from document</button>
        </div></div>
      <div class="filters"><input id="resSearch" placeholder="🔍 Search resolutions by keyword (e.g. auditor, bank, dividend, AGM)…" value="${esc(q)}" style="min-width:340px;flex:1"></div>
      <p class="hint" style="margin-bottom:12px">Import your own model-resolution textbook/compendium (Word/PDF) to add to this library — it stays on this device. These model resolutions are used when preparing agenda items and their draft resolutions.</p>
      ${body}`;
  }

  function findingsHTML(findings) {
    const icon = { error: "✕", warn: "▲", info: "ℹ" }, cls = { error: "fail", warn: "warn", info: "note" };
    if (!findings || !findings.length) return `<div class="chk-row pass"><span class="chk-ico">✓</span><div class="chk-body"><div class="chk-title">No issues found</div><div class="chk-detail">The document passed all automated checks. Always apply professional judgement.</div></div></div>`;
    return findings.map(f => `<div class="chk-row ${cls[f.level]}"><span class="chk-ico">${icon[f.level]}</span>
      <div class="chk-body"><div class="chk-title">${esc(f.title)}</div><div class="chk-detail">${esc(f.detail)}</div>${f.ref ? `<div class="chk-ref">📖 ${esc(f.ref)}</div>` : ""}</div></div>`).join("");
  }
  function showReviewModal(findings, title) {
    const e = findings.filter(f => f.level === "error").length, w = findings.filter(f => f.level === "warn").length;
    modal(title || "Document review", `<p class="hint">${e} error(s), ${w} warning(s) — automated checks only.</p>${findingsHTML(findings)}`, [{ label: "Close", cls: "btn-ghost", act: closeModal }], true);
  }

  function viewReviewer() {
    const mtgOpts = DB.meetings.slice().sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(m => { const c = getCompany(m.companyId); return `<option value="${m.id}" ${state._revMeeting === m.id ? "selected" : ""}>${esc(c ? c.name : "")} — ${esc(m.number || "")}</option>`; }).join("");
    const findings = state._revFindings || null;
    return `<div class="page-head"><div><h2>Document Reviewer</h2><div class="sub">Upload or paste a finished document — it flags clerical mistakes, missing elements and SS-1 / Companies Act non-compliances</div></div></div>
      <div class="grid-2"><div class="card">
        <div class="card-head"><h3>Document to review</h3></div>
        <div class="field"><label>Check against client / meeting context (optional, enables more checks)</label>
          <select id="revMeeting"><option value="">— no context —</option>${mtgOpts}</select></div>
        <div class="dropzone dz-inline" id="revDrop" style="margin-top:10px"><span class="dz-ico">⤒</span>Drag &amp; drop a document, or click to upload
          <div class="dz-sub">.docx · .pdf (incl. scanned, via OCR) · .xlsx · .txt</div></div>
        <input type="file" id="revFile" accept=".txt,.md,.html,.htm,.docx,.pdf,.xlsx,.xls" hidden>
        <textarea id="revText" placeholder="…or paste the document text here" style="width:100%;min-height:220px;margin-top:8px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)">${esc(state._revText || "")}</textarea>
        <button class="btn btn-primary btn-block" id="revRun" style="margin-top:10px">⚙ Review document</button>
      </div>
      <div class="card"><div class="card-head"><h3>Findings</h3>${findings ? `<button class="btn btn-ghost btn-sm" id="revPdf">⤓ PDF</button>` : ""}</div>
        <div id="revFindings">${findings ? findingsHTML(findings) : `<p class="muted">Run a review to see findings here. The reviewer detects whether the document is a Notice or Minutes and checks the SS-1 / Companies Act elements each should contain, plus clerical issues and identity consistency.</p>`}</div>
      </div></div>`;
  }

  // Statutory dates derived from all meetings (shared by the grid + upcoming list).
  function calendarEvents() {
    const events = [];
    DB.meetings.forEach(m => {
      const c = getCompany(m.companyId); const cname = c ? c.name : "";
      // Venue = the actual/deemed place. A specific physical address if set, else the registered
      // office (VC meetings are deemed held at the registered office — Mode already says "VC").
      const regd = c ? regdOf(c, m) : (m.venue || "Registered Office of the Company");
      const venue = (m.mode === "Physical" && m.venue && !/registered office/i.test(m.venue)) ? m.venue : regd;
      // Only the board meetings themselves are shown on the calendar (deadlines removed on request).
      if (m.date) events.push({ date: m.date, label: `${cname}: ${m.number} board meeting`, lvl: "blue", meetingId: m.id,
        company: cname, number: m.number || "Board meeting",
        tip: `${cname}\n${m.number || "Board meeting"}\nDate: ${fmtDate(m.date)}\nTime: ${m.startTime || "—"}${m.endTime ? " – " + m.endTime : ""}\nMode: ${m.mode || "—"}\nVenue: ${venue}\nStatus: ${m.status || "—"}` });
    });
    return events;
  }
  function viewCalendar() {
    const events = calendarEvents();
    const byDate = {};
    events.forEach(e => { (byDate[e.date] = byDate[e.date] || []).push(e); });
    // Month being viewed (YYYY-MM). Defaults to the current month.
    const now = new Date();
    const cur = state._calMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const [yy, mm] = cur.split("-").map(Number);
    const first = new Date(yy, mm - 1, 1);
    const startDow = first.getDay();                       // 0=Sun
    const daysInMonth = new Date(yy, mm, 0).getDate();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const monthTitle = first.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => `<div class="cal-dow">${d}</div>`).join("");
    const focus = state._calFocus;
    let cells = "";
    for (let i = 0; i < startDow; i++) cells += `<div class="cal-cell cal-empty" style="background:transparent;border-color:transparent"></div>`;
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${yy}-${String(mm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const evs = byDate[iso] || [];
      const dots = evs.slice(0, 3).map(e => `<div class="cal-ev ${e.lvl}" ${e.meetingId ? `data-cal-open="${e.meetingId}"` : ""} data-tip="${esc(e.tip || e.label)}">${esc(e.label)}</div>`).join("")
        + (evs.length > 3 ? `<div class="cal-more">+${evs.length - 3} more</div>` : "");
      const isFocus = iso === focus;
      cells += `<div class="cal-cell${iso === todayIso ? " cal-today" : ""}"${isFocus ? ` style="outline:2px solid var(--accent);outline-offset:-2px"` : ""}>
        <div class="cal-dnum"${evs.length ? ` style="color:var(--accent)"` : ""}>${d}</div>${dots}</div>`;
    }
    // Upcoming list (next 60 days) under the grid — click a row to jump to that day on the grid.
    const future = events.filter(e => daysUntil(e.date) >= -1 && daysUntil(e.date) <= 60).sort((a, b) => a.date.localeCompare(b.date));
    const rows = future.map(e => { const d = daysUntil(e.date); const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:8px;vertical-align:middle;background:var(--blue)"></span>`; return `<tr class="row-link" data-cal-goto="${esc(e.date)}" title="Show on the calendar"><td class="nowrap">${fmtDate(e.date)}</td><td>${dot}${esc(e.label)}</td><td><span class="badge ${d < 0 ? "red" : "blue"}">${d < 0 ? Math.abs(d) + "d ago" : d === 0 ? "today" : "in " + d + "d"}</span></td></tr>`; }).join("") || `<tr><td colspan="3" class="empty">No board meetings in the next 60 days.</td></tr>`;
    return `<div class="page-head"><div><h2>Compliance Calendar</h2><div class="sub">Board meetings — hover an entry for details, click to open</div></div>
        <div class="toolbar"><button class="btn btn-ghost btn-sm" id="calPrev">‹ Prev</button><button class="btn btn-ghost btn-sm" id="calToday">Today</button><button class="btn btn-ghost btn-sm" id="calNext">Next ›</button></div></div>
      <div class="card"><div class="card-head"><h3>${esc(monthTitle)}</h3></div>
        <div class="cal-grid-head">${dows}</div>
        <div class="cal-grid">${cells}</div>
      </div>
      <div class="card"><div class="card-head"><h3>Upcoming board meetings (next 60 days)</h3></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Meeting</th><th>When</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div id="calTip" class="cal-tip" hidden></div>`;
  }
  function shiftCalMonth(delta) {
    const now = new Date();
    const cur = state._calMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const [yy, mm] = cur.split("-").map(Number);
    const d = new Date(yy, mm - 1 + delta, 1);
    state._calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    render();
  }

  function viewAudit() {
    if (!can("viewAudit")) return `<div class="empty">The Audit Trail is available to Admin, Partner and Manager roles only.</div>`;
    const q = (state._audQ || "").toLowerCase();
    const all = DB.audit.slice().filter(a => !q || JSON.stringify(a).toLowerCase().includes(q));
    // Group by person so the trail stays brief at firm scale (1000 clients / 100 people):
    // one summary row per user, expandable to that user's full detailed entries.
    const groups = {};
    all.forEach(a => { const k = String(a.userId || a.userName || "—"); (groups[k] = groups[k] || { name: a.userName, role: a.userRole, items: [] }).items.push(a); });
    const keys = Object.keys(groups);
    keys.forEach(k => groups[k].items.sort((x, y) => (y.ts || "").localeCompare(x.ts || "")));
    keys.sort((a, b) => (groups[b].items[0] ? groups[b].items[0].ts : "").localeCompare(groups[a].items[0] ? groups[a].items[0].ts : ""));
    const openUid = state._audOpen != null ? String(state._audOpen) : null;
    // Resolve each entry to a client NAME: the recorded companyId, else a Client-entity ref
    // (which is already a company name), else the raw ref (meeting no. etc.).
    // Resolve an entry to a CLIENT name only (companyId, or a meeting-number ref → its company,
    // or a Client-entity ref). Anything that isn't a client (bare meeting numbers, etc.) → "" so
    // the brief "Worked on" column lists clients, not dates/numbers (those stay in the detail view).
    const subjectOf = (a) => {
      if (a.companyId) { const co = getCompany(a.companyId); if (co) return co.name; }
      if (/client|company/i.test(a.entity || "")) return a.ref || "";
      if (a.ref && /^\d+\s*\/\s*\d{4}-\d{2}$/.test(a.ref.trim())) { const mm = DB.meetings.find(x => x.number === a.ref.trim()); if (mm) { const co = getCompany(mm.companyId); if (co) return co.name; } return ""; }
      return "";
    };
    const rows = keys.map(k => {
      const g = groups[k], last = g.items[0];
      const subjects = [...new Set(g.items.map(subjectOf).filter(Boolean))];
      const open = openUid === k;
      const summary = `<tr>
        <td><b>${esc(g.name || "—")}</b><br><small class="muted">${esc(g.role || "")}</small></td>
        <td>${g.items.length}</td>
        <td>${subjects.length ? esc(subjects.slice(0, 4).join(", ")) + (subjects.length > 4 ? ` <span class="muted">+${subjects.length - 4} more</span>` : "") : "—"}</td>
        <td class="nowrap">${last ? fmtDateTime(last.ts) : "—"}</td>
        <td style="text-align:right"><button class="btn btn-ghost btn-sm" data-aud-user="${esc(k)}">${open ? "Hide detail ▴" : "View detail ▾"}</button></td>
      </tr>`;
      const detail = open ? `<tr><td colspan="5" style="padding:0;background:var(--surface-2)">
        <div class="table-wrap" style="margin:0"><table class="data"><thead><tr><th>When</th><th>Client</th><th>Action</th><th>Entity</th><th>Detail</th></tr></thead><tbody>
          ${g.items.slice(0, 400).map(a => `<tr><td class="nowrap">${fmtDateTime(a.ts)}</td><td>${esc(subjectOf(a) || "—")}</td><td>${esc(a.action)}</td><td>${esc(a.entity)}</td><td>${esc(a.newValue || a.ref || "")}</td></tr>`).join("")}
        </tbody></table></div></td></tr>` : "";
      return summary + detail;
    }).join("") || `<tr><td colspan="5" class="empty">No audit entries.</td></tr>`;
    return `<div class="page-head"><div><h2>Audit Trail</h2><div class="sub">Who did what, per person — open <b>View detail</b> for the full log</div></div>
      <div class="toolbar"><button class="btn btn-ghost" id="auditPdf">⤓ Export PDF</button></div></div>
      <div class="filters"><input id="auditSearch" placeholder="Search audit (person, action, client)…" value="${esc(state._audQ || "")}" style="min-width:280px"></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Person</th><th>Actions</th><th>Worked on</th><th>Last active</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  const USER_ROLES = ["Admin", "Partner", "Manager", "Associate", "Trainee", "Viewer"];
  function viewUsers() {
    if (!can("manageUsers")) return `<div class="empty">Only an Admin can manage users.</div>`;
    const me = currentUser();
    const rows = DB.users.map(u => `<tr>
      <td><b>${esc(u.name)}</b>${u.id === (me && me.id) ? ` <span class="badge grey">you</span>` : ""}</td>
      <td>${esc(u.email)}</td><td><span class="badge navy">${esc(u.role)}</span></td>
      <td>${u.active !== false ? `<span class="badge green">Active</span>` : `<span class="badge grey">Disabled</span>`}</td>
      <td class="row-actions" style="white-space:nowrap;text-align:right">
        <button class="btn btn-ghost btn-sm" data-edit-user="${u.id}">Edit</button>
        ${u.id === (me && me.id) ? "" : `<button class="btn btn-ghost btn-sm" data-toggle-user="${u.id}">${u.active !== false ? "Disable" : "Enable"}</button>`}
      </td></tr>`).join("");
    return `<div class="page-head"><div><h2>Users &amp; Roles</h2><div class="sub">Firm members &amp; the maker / checker hierarchy</div></div>
      <button class="btn btn-primary" id="addUserBtn">+ Add User</button></div>
      <div class="card"><p class="hint">Members sign in with their <b>@bmpandco.com</b> email and the firm password — an account is created automatically on first sign-in. Roles: <b>Trainee / Associate</b> draft (maker); <b>Manager / Partner</b> review (checker); <b>Admin</b> manages users &amp; settings.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }
  function openUserModal(u) {
    if (!can("manageUsers")) { toast("Only an Admin can manage users", "error"); return; }
    const e = u || {};
    modal(u ? "Edit User" : "Add User", `
      <div class="form-grid">
        <div class="field full"><label class="req">Full name</label><input id="u_name" value="${esc(e.name || "")}"></div>
        <div class="field full"><label class="req">Email (@bmpandco.com)</label><input id="u_email" type="email" value="${esc(e.email || "")}" ${u ? "disabled" : ""}></div>
        <div class="field"><label>Role</label><select id="u_role">${USER_ROLES.map(r => `<option ${e.role === r ? "selected" : ""}>${r}</option>`).join("")}</select></div>
        <div class="field"><label>Status</label><select id="u_active"><option value="1" ${e.active !== false ? "selected" : ""}>Active</option><option value="0" ${e.active === false ? "selected" : ""}>Disabled</option></select></div>
      </div>
      <p class="hint">All members sign in with the shared firm password — you only set their role here.</p>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: u ? "Save" : "Add user", cls: "btn-primary", act: () => {
        const name = $("#u_name").value.trim();
        const email = ($("#u_email").value || "").toLowerCase().trim();
        const role = $("#u_role").value;
        const active = $("#u_active").value === "1";
        if (!name) { toast("Name is required", "error"); return; }
        if (u) {
          // Never let the firm lock itself out — keep at least one active Admin.
          if (u.role === "Admin" && (role !== "Admin" || !active)) {
            const admins = DB.users.filter(x => x.role === "Admin" && x.active !== false);
            if (admins.length <= 1) { toast("There must be at least one active Admin", "error"); return; }
          }
          Object.assign(u, { name, role, active });
          audit("User updated", { entity: "User", ref: u.email, newValue: `Role: ${role}, ${active ? "Active" : "Disabled"}` });
        } else {
          if (!email.endsWith(FIRM_DOMAIN)) { toast("Use an " + FIRM_DOMAIN + " email", "error"); return; }
          if (DB.users.some(x => x.email.toLowerCase() === email)) { toast("A user with that email already exists", "error"); return; }
          DB.users.push({ id: uid("u"), name, email, role, active, createdAt: nowISO() });
          audit("User added", { entity: "User", ref: email, newValue: `Role: ${role}` });
        }
        save(); closeModal(); render(); toast("User saved", "success");
      } },
    ]);
  }

  /* =================================================================
     13. VIEW WIRING
     ================================================================= */
  function wireView() {
    // generic navigation
    $$("[data-go]").forEach(el => el.onclick = () => go(el.dataset.go));
    $$("[data-go-company]").forEach(el => el.onclick = () => go("companyDetail", { companyId: el.dataset.goCompany }));
    $$("[data-go-meeting]").forEach(el => el.onclick = () => go("meetingDetail", { meetingId: el.dataset.goMeeting, meetingTab: "details", docType: null }));

    if (state.view === "dashboard") {
      $("#dashNewMeeting") && ($("#dashNewMeeting").onclick = () => openMeetingModal());
    }
    if (state.view === "companies") {
      $("#newCompanyBtn") && ($("#newCompanyBtn").onclick = () => openCompanyModal());
      $("#clientSearch") && ($("#clientSearch").oninput = debounce((e) => { state._clientQ = e.target.value; render(); const el = $("#clientSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200));
    }
    if (state.view === "companyDetail") wireCompanyDetail();
    if (state.view === "meetings") {
      $("#newMeetingBtn") && ($("#newMeetingBtn").onclick = () => openMeetingModal());
      $("#mtgClientFilter") && ($("#mtgClientFilter").onchange = (e) => { state._mtgClient = e.target.value; render(); });
    }
    if (state.view === "meetingDetail") wireMeetingDetail();
    if (state.view === "drafting") {
      $("#draftGo") && ($("#draftGo").onclick = () => { const id = $("#draftPick").value; if (id) go("meetingDetail", { meetingId: id, meetingTab: "drafting", docType: null }); });
    }
    if (state.view === "resolutions") {
      $("#resSearch") && ($("#resSearch").oninput = debounce((e) => { state._resQ = e.target.value; render(); const el = $("#resSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200));
      $("#resImportBtn") && ($("#resImportBtn").onclick = () => { state._resImp = null; openImportResolutionsModal(); });
      $("#resAddBtn") && ($("#resAddBtn").onclick = () => openResolutionEditModal(null));
      $$("[data-copy-res]").forEach(b => b.onclick = async (e) => {
        e.preventDefault(); e.stopPropagation();      // don't toggle the <details> row
        const r = resById(b.dataset.copyRes); if (!r) return;
        // Rich copy: pasting into Word / email keeps the bold title & RESOLVED lead-ins,
        // paragraph spacing, line structure and any table.
        const ok = await copyRichHtml(resClipboardHtml(r), resClipboardText(r));
        toast(ok ? "Copied with formatting — paste into Word / email" : "Could not copy to the clipboard", ok ? "success" : "error");
      });
      $$("[data-edit-res]").forEach(b => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openResolutionEditModal(b.dataset.editRes); });
      $$("[data-del-res]").forEach(b => b.onclick = (e) => {
        e.preventDefault(); e.stopPropagation();
        confirmModal("Delete resolution?", "This removes it from your imported library.", () => {
          DB.resolutions = (DB.resolutions || []).filter(r => r.id !== b.dataset.delRes);
          audit("Resolution deleted", { entity: "Resolution Master" }); save(); closeModal(); render();
        });
      });
    }
    if (state.view === "users") {
      $("#addUserBtn") && ($("#addUserBtn").onclick = () => openUserModal(null));
      $$("[data-edit-user]").forEach(b => b.onclick = () => openUserModal(DB.users.find(u => u.id === b.dataset.editUser)));
      $$("[data-toggle-user]").forEach(b => b.onclick = () => {
        const u = DB.users.find(x => x.id === b.dataset.toggleUser); if (!u) return;
        if (u.role === "Admin" && u.active !== false) {
          const admins = DB.users.filter(x => x.role === "Admin" && x.active !== false);
          if (admins.length <= 1) { toast("There must be at least one active Admin", "error"); return; }
        }
        u.active = u.active === false;   // toggle
        audit("User " + (u.active ? "enabled" : "disabled"), { entity: "User", ref: u.email });
        save(); render(); toast("User " + (u.active ? "enabled" : "disabled"), "success");
      });
    }
    if (state.view === "reviewer") wireReviewer();
    if (state.view === "calendar") {
      $("#calPrev") && ($("#calPrev").onclick = () => { state._calFocus = null; shiftCalMonth(-1); });
      $("#calNext") && ($("#calNext").onclick = () => { state._calFocus = null; shiftCalMonth(1); });
      $("#calToday") && ($("#calToday").onclick = () => { state._calMonth = null; state._calFocus = null; render(); });
      // Click an "Upcoming" row → jump the grid to that month and highlight the day.
      $$("[data-cal-goto]").forEach(row => row.onclick = () => {
        const iso = row.dataset.calGoto;
        state._calMonth = iso.slice(0, 7); state._calFocus = iso; render();
        const g = $(".cal-grid"); if (g) g.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      // Click a calendar event chip → open that meeting.
      $$("[data-cal-open]").forEach(ev => ev.onclick = (e) => { e.stopPropagation(); go("meetingDetail", { meetingId: ev.dataset.calOpen, meetingTab: "compliance", docType: null }); });
      // Custom styled hover card (replaces the plain browser title tooltip).
      const tip = $("#calTip");
      if (tip) {
        const renderTip = (raw) => {
          const lines = String(raw || "").split("\n").filter(Boolean);
          if (!lines.length) return "";
          const title = `<div class="ct-title">${esc(lines[0])}</div>`;
          const sub = lines[1] && lines[1].indexOf(":") < 0 ? `<div class="ct-sub">${esc(lines[1])}</div>` : "";
          const rest = lines.slice(sub ? 2 : 1).map(l => { const i = l.indexOf(":"); return i > 0 ? `<div class="ct-row"><span class="ct-k">${esc(l.slice(0, i))}</span><span class="ct-v">${esc(l.slice(i + 1).trim())}</span></div>` : `<div class="ct-row"><span class="ct-v">${esc(l)}</span></div>`; }).join("");
          return title + sub + rest;
        };
        const place = (el) => {
          const r = el.getBoundingClientRect();
          tip.style.left = Math.min(r.left, window.innerWidth - tip.offsetWidth - 12) + "px";
          let top = r.bottom + 8;
          if (top + tip.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - tip.offsetHeight - 8);
          tip.style.top = top + "px";
        };
        $$("[data-tip]").forEach(el => {
          el.addEventListener("mouseenter", () => { tip.innerHTML = renderTip(el.dataset.tip); tip.hidden = false; place(el); });
          el.addEventListener("mouseleave", () => { tip.hidden = true; });
        });
      }
    }
    if (state.view === "templates") wireTemplates();
    if (state.view === "audit") {
      $("#auditSearch") && ($("#auditSearch").oninput = debounce((e) => { state._audQ = e.target.value; render(); }, 250));
      $$("[data-aud-user]").forEach(b => b.onclick = () => { state._audOpen = (state._audOpen != null && String(state._audOpen) === b.dataset.audUser) ? null : b.dataset.audUser; render(); });
      $("#auditPdf") && ($("#auditPdf").onclick = () => exportPDF("Audit Trail", "<h2>Audit Trail</h2>" + auditTableHTML()));
    }
  }

  function wireReviewer() {
    $("#revMeeting") && ($("#revMeeting").onchange = (e) => { state._revMeeting = e.target.value; });
    $("#revText") && ($("#revText").oninput = (e) => { state._revText = e.target.value; });
    wireDrop($("#revDrop"), $("#revFile"), async (files) => {
      const f = files[0]; if (!f) return;
      toast("Reading document…", "info");
      try { const { text, ocr } = await extractDocText(f); if (!text || !text.trim()) { toast("Couldn't read any text", "error"); return; } state._revText = text; state._revFindings = null; render(); toast((ocr ? "OCR read — " : "") + "loaded; click Review", "success"); }
      catch (e) { toast("Could not read the document", "error"); }
    });
    $("#revRun") && ($("#revRun").onclick = () => {
      const txt = $("#revText").value; state._revText = txt;
      if (!txt.trim()) { toast("Provide a document to review", "info"); return; }
      const m = state._revMeeting ? getMeeting(state._revMeeting) : null;
      const c = m ? getCompany(m.companyId) : null;
      state._revFindings = reviewDocument(txt, { company: c, meeting: m });
      audit("Document reviewed", { entity: "Reviewer", newValue: state._revFindings.filter(f => f.level === "error").length + " error(s)" });
      render();
    });
    $("#revPdf") && ($("#revPdf").onclick = () => exportPDF("Document Review", "<h2>Document Review</h2>" + (state._revFindings || []).map(f => `<p><b>[${f.level.toUpperCase()}] ${esc(f.title)}</b><br>${esc(f.detail)}${f.ref ? "<br><i>" + esc(f.ref) + "</i>" : ""}</p>`).join("")));
  }

  function wireCompanyDetail() {
    const c = getCompany(state.companyId); if (!c) return;
    $("#editCompanyBtn") && ($("#editCompanyBtn").onclick = () => openCompanyModal(c));
    $("#removeCompanyBtn") && ($("#removeCompanyBtn").onclick = () => {
      const mtgCount = companyMeetings(c.id).length;
      confirmModal("Remove this client?",
        `This permanently deletes <b>${esc(c.name)}</b>${mtgCount ? ` and its ${mtgCount} board meeting${mtgCount > 1 ? "s" : ""}` : ""} from the system. This cannot be undone.`,
        () => {
          DB.meetings = DB.meetings.filter(m => m.companyId !== c.id);
          DB.companies = DB.companies.filter(x => x.id !== c.id);
          audit("Client removed", { entity: "Client", ref: c.name, oldValue: c.cin || "" });
          save(); closeModal(); go("companies"); toast("Client removed", "success");
        });
    });
    $("#companyNewMeeting") && ($("#companyNewMeeting").onclick = () => openMeetingModal(null, c.id));
    $("#companyNewCmtMeeting") && ($("#companyNewCmtMeeting").onclick = () => openCmtMeetingModal(null, c.id));
    $("#addCommitteeBtn") && ($("#addCommitteeBtn").onclick = () => openCommitteeModal(c));
    $$("[data-cmt-edit]").forEach(b => b.onclick = () => openCommitteeModal(c, b.dataset.cmtEdit));
    $$("[data-cmt-del]").forEach(b => b.onclick = () => {
      const k = getCommittee(c, b.dataset.cmtDel);
      const mtgCount = committeeMeetings(c.id, b.dataset.cmtDel).length;
      confirmModal("Remove this committee?",
        `This removes <b>${esc(k ? k.name : "the committee")}</b> from the client master${mtgCount ? ` — its ${mtgCount} recorded meeting(s) are kept` : ""}.`,
        () => {
          c.committees = (c.committees || []).filter(x => x.id !== b.dataset.cmtDel);
          audit("Committee removed", { entity: "Client", ref: c.name, oldValue: k ? k.name : "" });
          save(); closeModal(); render();
        });
    });
    // One FY selection drives both the Board and Committee meeting tables.
    ["#bmYearSel", "#cmtYearSel"].forEach(sel => $(sel) && ($(sel).onchange = (e) => { state._bmFY = e.target.value; render(); }));
    $("#addDirBtn") && ($("#addDirBtn").onclick = () => openDirectorModal(c));
    $$("[data-edit-dir]").forEach(b => b.onclick = () => openDirectorModal(c, b.dataset.editDir));
    $$("[data-del-dir]").forEach(b => b.onclick = () => {
      confirmModal("Remove director?", "This removes the director from the client master.", () => {
        c.directors = c.directors.filter(d => d.id !== b.dataset.delDir);
        audit("Director removed", { entity: "Client", ref: c.name }); save(); closeModal(); render();
      });
    });
    // Per-company letterhead upload
    let pickKey = null;
    const loadLh = (key, f) => {
      if (!f) return;
      if (!/^image\//.test(f.type)) { toast("Please choose an image (PNG/JPG)", "error"); return; }
      if (f.size > 2 * 1024 * 1024) { toast("Image exceeds the 2 MB limit", "error"); return; }
      const r = new FileReader(); r.onload = () => { c.letterhead = c.letterhead || {}; c.letterhead[key] = r.result; audit("Letterhead updated", { entity: "Client", ref: c.name, newValue: key }); save(); render(); toast("Letterhead saved", "success"); }; r.readAsDataURL(f);
    };
    $$("[data-colhpick]").forEach(b => b.onclick = (e) => { e.stopPropagation(); pickKey = b.dataset.colhpick; $("#coLhFile").click(); });
    $$("[data-colhclear]").forEach(b => b.onclick = (e) => { e.stopPropagation(); if (c.letterhead) { const k = b.dataset.colhclear; c.letterhead[k] = ""; c.letterhead[k === "headerImg" ? "headerPart" : "footerPart"] = null; } audit("Letterhead removed", { entity: "Client", ref: c.name }); save(); render(); });
    $$("[data-colhzone]").forEach(z => { wireDrop(z, null, (files) => loadLh(z.dataset.colhzone, files[0])); z.addEventListener("click", () => { pickKey = z.dataset.colhzone; $("#coLhFile").click(); }); });
    $("#coLhFile") && ($("#coLhFile").onchange = (e) => { if (pickKey) loadLh(pickKey, e.target.files[0]); });
    // Import letterhead from an existing Word (.docx) — pulls its header/footer images.
    $("#lhFromWordBtn") && ($("#lhFromWordBtn").onclick = () => $("#coLhWord").click());
    $("#coLhWord") && ($("#coLhWord").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      if (!/\.docx$/i.test(f.name)) { toast("Please choose a Word .docx file", "error"); return; }
      toast("Reading letterhead from the Word document…", "info");
      try {
        const { headerImg, footerImg, headerPart, footerPart } = await extractLetterheadFromDocx(await f.arrayBuffer());
        if (!headerImg && !footerImg && !headerPart && !footerPart) { toast("No header/footer content found in that document", "error"); return; }
        c.letterhead = c.letterhead || {};
        // Full parts (text + images, exact format) drive the Word output; images are the preview.
        if (headerPart) { c.letterhead.headerPart = headerPart; c.letterhead.headerImg = headerImg || c.letterhead.headerImg || ""; }
        if (footerPart) { c.letterhead.footerPart = footerPart; c.letterhead.footerImg = footerImg || c.letterhead.footerImg || ""; }
        if (!headerPart && headerImg) c.letterhead.headerImg = headerImg;
        if (!footerPart && footerImg) c.letterhead.footerImg = footerImg;
        const got = [headerPart && "header", footerPart && "footer"].filter(Boolean).join(" & ") || [headerImg && "header", footerImg && "footer"].filter(Boolean).join(" & ");
        audit("Letterhead imported from Word (full header/footer)", { entity: "Client", ref: c.name, newValue: got });
        save(); render();
        toast(`Letterhead imported (${got}) — full text & formatting kept for Word`, "success");
      } catch (err) { toast("Could not read the Word file: " + (err.message || err), "error"); }
    });
  }

  function wireMeetingDetail() {
    const m = getMeeting(state.meetingId); if (!m) return;
    const c = getCompany(m.companyId);
    $$("[data-mtab]").forEach(b => b.onclick = () => { if (b.dataset.locked) { toast("Fill in the meeting details (mark attendance) first", "info"); return; } state.meetingTab = b.dataset.mtab; render(); });
    $("#editMeetingBtn") && ($("#editMeetingBtn").onclick = () => isCmtMtg(m) ? openCmtMeetingModal(m) : openMeetingModal(m));
    $("#deleteMeetingBtn") && ($("#deleteMeetingBtn").onclick = () => {
      confirmModal("Delete this board meeting?",
        `This permanently deletes <b>${esc(m.number || "this meeting")}</b> of <b>${esc(c ? c.name : "")}</b> — its agenda, drafts, documents and attendance. This cannot be undone.`,
        () => {
          DB.meetings = DB.meetings.filter(x => x.id !== m.id);
          audit("Meeting deleted", { entity: "Meeting", ref: m.number, oldValue: c ? c.name : "" });
          save(); closeModal(); go("companyDetail", { companyId: m.companyId, meetingId: null }); toast("Meeting deleted", "success");
        });
    });
    $("#genPackBtn") && ($("#genPackBtn").onclick = () => generateBMPack(c, m));

    if (state.meetingTab === "details") {
      $("#markAttendanceBtn") && ($("#markAttendanceBtn").onclick = () => openAttendanceModal(c, m));
    }
    if (state.meetingTab === "agenda") wireAgendaPane(c, m);
    if (state.meetingTab === "drafting") wireDraftingPane(c, m);
    if (state.meetingTab === "documents") wireDocumentsPane(c, m);
    if (state.meetingTab === "compliance") {
      $("#compPdf") && ($("#compPdf").onclick = () => exportPDF("Compliance Check — " + (m.number || ""), compTableHTML(m)));
      $$("[data-clog]").forEach(inp => inp.onchange = () => {
        const k = inp.dataset.clog, v = inp.value || "";
        if (k === "notice") m.noticeDate = v;
        else { m.complianceLog = m.complianceLog || {}; m.complianceLog[k] = v; }
        audit("Compliance date recorded", { entity: "Compliance", ref: m.number, newValue: k + " = " + (v || "(cleared)") });
        save(); render();
      });
    }
  }

  function wireAgendaPane(c, m) {
    $("#addAgendaBtn") && ($("#addAgendaBtn").onclick = () => openAgendaModal(m));
    $("#importAgendaBtn") && ($("#importAgendaBtn").onclick = () => { state._impRows = null; openImportAgendaModal(m); });
    $("#importCtcBtn") && ($("#importCtcBtn").onclick = () => { state._ctcRows = null; openImportCTCModal(m); });
    $("#agendaFromResBtn") && ($("#agendaFromResBtn").onclick = () => openResolutionPicker(m));
    $$("[data-ag-cr]").forEach(b => b.onclick = () => openCircularResolutionsModal(m, b.dataset.agCr));
    $$("[data-ag-edit]").forEach(b => b.onclick = () => openAgendaModal(m, b.dataset.agEdit));
    $$("[data-ag-del]").forEach(b => b.onclick = () => {
      m.agenda = m.agenda.filter(a => a.id !== b.dataset.agDel); renumberAgenda(m);
      audit("Agenda item removed", { entity: "Meeting", ref: m.number }); save(); render();
    });
    $$("[data-ag-up]").forEach(b => b.onclick = () => moveAgenda(m, b.dataset.agUp, -1));
    $$("[data-ag-down]").forEach(b => b.onclick = () => moveAgenda(m, b.dataset.agDown, 1));
  }

  function wireDraftingPane(c, m) {
    $$("[data-doctype]").forEach(b => b.onclick = () => { state.docType = b.dataset.doctype; render(); });
    $("#draftImportBtn") && ($("#draftImportBtn").onclick = () => { state._impRows = null; openImportAgendaModal(m); });
    const ed = $("#docEditor");
    if (!ed) return;
    const dt = state.docType, def = DOC_TYPES.find(x => x.key === dt);
    // ---- Editor undo stack (↶ Undo button + Ctrl/Cmd+Z) ----------------------------------
    // Snapshots the editor HTML; captures both typing (debounced) and programmatic replacements
    // (Regenerate / Use-as-template / insert). We intercept Ctrl+Z so undo is consistent even
    // after a Regenerate wiped the browser's native undo history.
    const undoStack = [];
    const snap = () => { const h = ed.innerHTML; if (!undoStack.length || undoStack[undoStack.length - 1] !== h) { undoStack.push(h); if (undoStack.length > 80) undoStack.shift(); } };
    const doUndo = () => {
      const cur = ed.innerHTML;
      if (undoStack.length && cur !== undoStack[undoStack.length - 1]) { ed.innerHTML = undoStack[undoStack.length - 1]; }
      else if (undoStack.length > 1) { undoStack.pop(); ed.innerHTML = undoStack[undoStack.length - 1]; }
      else return;
      toast("Change undone", "info");
    };
    ed._undoSnap = snap;                                   // let out-of-closure code (applyTemplate) snapshot first
    snap();                                                // initial state
    let snapT = null;
    ed.addEventListener("input", () => { clearTimeout(snapT); snapT = setTimeout(snap, 500); });
    ed.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z")) { e.preventDefault(); clearTimeout(snapT); doUndo(); } });
    $("#docUndo") && ($("#docUndo").onclick = () => { clearTimeout(snapT); doUndo(); });
    $("#docRegen") && ($("#docRegen").onclick = () => { snap(); ed.innerHTML = dt === "ctc" ? genCTC(c, m, state._ctcAgenda) : genDoc(dt, c, m); toast("Regenerated from current data", "info"); });
    $("#docTemplate") && ($("#docTemplate").onclick = () => { state._tplPairs = null; openTemplateModal(c, m, dt); });
    // CTC per-agenda: switch which resolution's CTC is shown; generate all as separate files.
    $("#ctcAgenda") && ($("#ctcAgenda").onchange = (e) => { snap(); state._ctcAgenda = e.target.value; ed.innerHTML = genCTC(c, m, e.target.value); });
    $("#ctcAllWord") && ($("#ctcAllWord").onclick = async () => {
      const items = ctcResolutionItems(m);
      if (!items.length) { toast("No resolutions to generate", "info"); return; }
      if (!window.htmlDocx) { toast("Word export isn't available in this browser", "error"); return; }
      const lh = lhFor(c, "ctc"), safe = (s) => String(s || "").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
      const tag = safe((c.name || "") + " " + (m.number || ""));
      try {
        const files = [];
        for (let i = 0; i < items.length; i++) {
          const blob = await docxBlob(genCTCFor(c, m, items[i]), lh);
          if (!blob) { toast("Couldn't build CTC " + (i + 1), "error"); return; }
          files.push({ name: safe(`CTC ${i + 1} - ${(items[i].title || "").slice(0, 50)} - ${tag}`) + ".docx", data: new Uint8Array(await blob.arrayBuffer()) });
        }
        downloadBlob(safe((c.name || "") + " CTC " + (m.number || "")) + ".zip", buildZip(files, "application/zip"));
        audit("Generated all CTCs (separate files)", { entity: "Drafting", ref: m.number, newValue: files.length + " CTC(s)" });
        toast(`Downloaded ${files.length} separate CTC file(s) as a ZIP`, "success");
      } catch (e) { toast("Could not build the CTCs: " + (e.message || e), "error"); }
    });
    $("#docSettingsBtn") && ($("#docSettingsBtn").onclick = () => openDocSettingsModal());
    $("#docCopy") && ($("#docCopy").onclick = () => { const r = document.createRange(); r.selectNodeContents(ed); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); document.execCommand("copy"); sel.removeAllRanges(); toast("Document copied", "success"); });
    const wantSeparate = () => dt === "notice" && $("#docSeparate") && $("#docSeparate").checked;
    const wantShorterSep = () => dt === "shorter" && $("#docShorterSep") && $("#docShorterSep").checked;
    const base = (c ? c.name : "doc");
    $("#docPdf") && ($("#docPdf").onclick = () => {
      const lh = lhFor(c, dt), parts = wantSeparate() && splitNoticeAgenda(ed.innerHTML);
      if (parts) { exportPDF(base + " — Notice", parts.notice, { lh }); setTimeout(() => exportPDF(base + " — Agenda", parts.agenda, { lh }), 600); toast("Exporting Notice and Agenda separately (allow pop-ups)", "info"); }
      else exportPDF(base + " — " + def.title, ed.innerHTML, { lh });
    });
    $("#docWord") && ($("#docWord").onclick = async () => {
      const lh = lhFor(c, dt), nm = base.replace(/\s+/g, "_"), parts = wantSeparate() && splitNoticeAgenda(ed.innerHTML);
      if (parts) { exportWord(nm + "_Notice", parts.notice, { lh }); exportWord(nm + "_Agenda", parts.agenda, { lh }); toast("Downloaded Notice and Agenda as two documents", "success"); }
      else if (wantShorterSep()) {
        const dirs = (c.directors || []);
        if (!dirs.length) { toast("No directors on record", "error"); return; }
        const regd = regdOf(c, m);
        const venueClause = m.mode === "Physical" ? `at ${esc(m.venue || regd)}` : `at the registered office of the Company at ${esc(regd)} through video conferencing`;
        toast(`Downloading ${dirs.length} separate consent(s)…`, "info");
        dirs.forEach((d, i) => {
          const block = `<p class="doc-center"><b>Consent of Director</b><br>For holding Board Meeting at Shorter Notice<br>[Pursuant to Proviso of Section 173 (3) of the Companies Act, 2013]</p><br>
            <p>To:<br>The Board of Directors<br><b>${esc((c.name || "").toUpperCase())}</b><br>${esc(regd)}</p><br>
            <p>Dear Sir/Ma&rsquo;am,</p>
            <p>I, ${esc(d.name || BLANK)}, Director of ${esc((c.name || "").toUpperCase())}, hereby give my consent, pursuant to Proviso of Section 173 (3) of the Companies Act, 2013, to hold the Board Meeting on <b>${esc(dayName(m.date))}, ${esc(fmtDateLong(m.date))}</b> at <b>${esc(fmtTime(m.startTime))} (IST)</b> ${venueClause} at a shorter notice.</p><br>
            <p>Signature:</p><br><br>
            <p>Name : ${esc(d.name || BLANK)} (DIN: ${esc(d.din || "________")})<br>Date :</p>`;
          setTimeout(() => exportWord(`${nm}_ShorterConsent_${(d.name || "Dir" + (i + 1)).replace(/\s+/g, "_")}`, block, { lh }), i * 500);
        });
      }
      else exportWord((nm + "_" + def.key), ed.innerHTML, { lh });
    });
    $("#docReview") && ($("#docReview").onclick = () => showReviewModal(reviewDocument(ed.innerText, { company: c, meeting: m }), def.title + " — review"));
    $("#docSave") && ($("#docSave").onclick = () => {
      if (!can("draft")) { toast("You don't have drafting rights", "error"); return; }
      const d = draftRec(m, dt);
      d.html = ed.innerHTML; d.savedAt = nowISO(); d.savedBy = SESSION ? SESSION.userId : null;
      if (d.status === "Approved") d.status = "Draft";        // editing after approval reopens it
      pushVersion(m, dt, ed.innerHTML);
      if (!m.docStatus[dt]) m.docStatus[dt] = { state: "Draft", physical: false };
      else if (m.docStatus[dt].state === "Not started") m.docStatus[dt].state = "Draft";
      audit("Saved document draft", { entity: "Drafting", ref: m.number, newValue: def.title });
      save(); render(); toast("Draft saved (version " + d.versions.length + ")", "success");
    });
    $("#docSubmit") && ($("#docSubmit").onclick = () => { const d = draftRec(m, dt); d.status = "In Review"; d.reviewNote = ""; audit("Draft submitted for review", { entity: "Drafting", ref: m.number, newValue: def.title }); save(); render(); toast("Submitted for checker review", "success"); });
    $("#docApprove") && ($("#docApprove").onclick = () => { const d = draftRec(m, dt); d.status = "Approved"; audit("Draft approved by checker", { entity: "Drafting", ref: m.number, newValue: def.title }); save(); render(); toast("Approved", "success"); });
    $("#docReturn") && ($("#docReturn").onclick = () => {
      modal("Return to maker", `<div class="field full"><label>Note to the maker (what needs changing)</label><textarea id="retNote" placeholder="e.g. Correct the meeting date and add the disclosure-of-interest item."></textarea></div>`, [
        { label: "Cancel", cls: "btn-ghost", act: closeModal },
        { label: "Return", cls: "btn-danger", act: () => { const d = draftRec(m, dt); d.status = "Returned"; d.reviewNote = $("#retNote").value.trim(); audit("Draft returned to maker", { entity: "Drafting", ref: m.number, newValue: def.title }); save(); closeModal(); render(); toast("Returned to maker", "info"); } },
      ]);
    });
    $("#docCompare") && ($("#docCompare").onclick = () => openVersionCompare(m, dt));
    $$("[data-ins]").forEach(b => b.onclick = () => insertAtCursor(ed, esc(b.dataset.ins)));

    // Track the editor's caret so the resolution dropdown can insert at the right place.
    const saveRange = () => { const s = getSelection(); if (s && s.rangeCount && ed.contains(s.anchorNode)) state._edRange = s.getRangeAt(0).cloneRange(); };
    ["keyup", "mouseup", "blur"].forEach(ev => ed.addEventListener(ev, saveRange));

    // Keyword dropdown of resolution suggestions → insert the draft at the cursor.
    const rq = $("#resQuick"), rl = $("#resQuickList");
    if (rq && rl) {
      const renderList = () => {
        const q = rq.value;
        if (!q.trim()) { rl.hidden = true; return; }
        const matches = searchResolutions(q, 8);
        rl.innerHTML = matches.length ? matches.map(r => `<div class="res-dd-item" data-rq="${r._id || r.id}">
          <div class="rd-title">${esc(r.title)}</div>
          <div class="rd-meta">${esc(r.type || "Resolution")} · ${esc(r.cat || (r.builtin ? "built-in" : "imported"))}</div>
          <div class="rd-snip">${esc(String(r.body).slice(0, 150))}</div></div>`).join("")
          : `<div class="res-dd-empty">No resolutions match “${esc(q)}”. Import your textbook in the Resolution Master.</div>`;
        rl.hidden = false;
        rl.querySelectorAll("[data-rq]").forEach(el => el.onmousedown = (e) => {
          e.preventDefault();                       // keep editor caret; fire before input blur
          const r = resById(el.dataset.rq);
          if (r) { insertAtCursor(ed, resBodyToHtml(preambleOf(r)) + (r.type === "Noting" ? "" : resBodyToHtml(r.body))); toast("Inserted: " + r.title, "success"); state._edRange = null; }
          rl.hidden = true; rq.value = "";
        });
      };
      rq.oninput = renderList;
      rq.onfocus = renderList;
      rq.onblur = () => setTimeout(() => { rl.hidden = true; }, 160);
    }
  }

  function wireDocumentsPane(c, m) {
    $$("[data-docstate]").forEach(s => s.onchange = () => {
      const k = s.dataset.docstate;
      m.docStatus[k] = Object.assign({ state: "Not started", physical: false }, m.docStatus[k], { state: s.value });
      audit("Document status changed", { entity: "Documents", ref: m.number, newValue: k + " → " + s.value }); save();
      toast("Status updated", "success");
    });
    $$("[data-docphys]").forEach(s => s.onchange = () => {
      const k = s.dataset.docphys;
      m.docStatus[k] = Object.assign({ state: "Not started", physical: false }, m.docStatus[k], { physical: s.checked });
      audit("Physical availability changed", { entity: "Documents", ref: m.number, newValue: k + " physical=" + s.checked }); save();
    });
    $$("[data-openteditor]").forEach(b => b.onclick = () => go("meetingDetail", { meetingId: m.id, meetingTab: "drafting", docType: b.dataset.openteditor }));
  }

  function renumberAgenda(m) { (m.agenda || []).forEach((a, i) => a.no = i + 1); }
  function moveAgenda(m, id, dir) {
    const i = m.agenda.findIndex(a => a.id === id); const j = i + dir;
    if (i < 0 || j < 0 || j >= m.agenda.length) return;
    const t = m.agenda[i]; m.agenda[i] = m.agenda[j]; m.agenda[j] = t;
    renumberAgenda(m); save(); render();
  }

  /* =================================================================
     14. MODALS — Company / Director / Meeting / Agenda / Attendance
     ================================================================= */
  function openCompanyModal(c) {
    if (!can("editClient")) { toast("You don't have permission to edit clients", "error"); return; }
    const e = c || {};
    const f = (id, label, val, type) => `<div class="field"><label>${label}</label><input id="${id}" ${type ? `type="${type}"` : ""} value="${esc(val == null ? "" : val)}"></div>`;
    modal(c ? "Edit Client" : "Add Client", `
      ${c ? "" : `<div class="dropzone dz-inline" id="mcaDrop" style="margin-bottom:14px"><span class="dz-ico">⤓</span>Import from <b>MCA Master Data</b> — drop the PDF/Word, or click
        <div class="dz-sub">Auto-fills CIN, name, registered office, email, type, capital &amp; directors · .pdf · .docx · .txt</div></div>
      <input type="file" id="mcaFile" accept=".pdf,.docx,.txt,.html,.htm" hidden>
      <div id="mcaNote"></div>`}
      <div class="form-grid">
        <div class="field full"><label class="req">Company name</label><input id="co_name" value="${esc(e.name || "")}"></div>
        ${f("co_cin", "CIN", e.cin)}
        <div class="field"><label>Type</label><select id="co_type">${["Private", "Public Unlisted", "Listed"].map(t => `<option ${e.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div class="field full"><label>Registered office</label><textarea id="co_regd">${esc(e.regdOffice || "")}</textarea></div>
        ${f("co_email", "Email", e.email)}
        ${f("co_phone", "Telephone", e.phone)}
        ${f("co_incorp", "Date of Incorporation", e.incorporationDate, "date")}
        ${f("co_auth", "Authorised Capital (₹)", e.authCapital, "number")}
        ${f("co_paid", "Paid-up Capital (₹)", e.paidUpCapital, "number")}
        ${f("co_web", "Website", e.website)}
        <div class="field full"><label class="flex" style="font-weight:500"><input type="checkbox" id="co_csr" ${e.csrApplicable ? "checked" : ""}> <span>CSR is applicable to this company (Sec 135) — adds the CSR Annual Action Plan to pre-AGM Board Meetings</span></label></div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: c ? "Save" : "Add client", cls: "btn-primary", act: () => {
        const name = $("#co_name").value.trim();
        if (!name) { toast("Company name is required", "error"); return; }
        const common = () => ({ name, cin: $("#co_cin").value.trim(), type: $("#co_type").value,
          regdOffice: $("#co_regd").value.trim(), email: $("#co_email").value.trim(), phone: $("#co_phone").value.trim(),
          website: $("#co_web").value.trim(), incorporationDate: $("#co_incorp").value,
          authCapital: $("#co_auth").value, paidUpCapital: $("#co_paid").value,
          csrApplicable: $("#co_csr") ? $("#co_csr").checked : !!e.csrApplicable });
        if (c) {
          Object.assign(c, common());
          audit("Client updated", { entity: "Client", ref: name });
        } else {
          const dirs = (state._mcaDirs || []).map(d => ({ id: uid("d"), name: d.name, din: d.din || "", designation: d.designation || "Director", email: "" }));
          const nc = Object.assign({ id: uid("c") }, common(), { directors: dirs, createdAt: nowISO() });
          DB.companies.push(nc); state.companyId = nc.id; state._mcaDirs = null;
          audit("Client created", { entity: "Client", ref: name, newValue: dirs.length + " director(s)" });
        }
        save(); closeModal();
        if (!c) go("companyDetail", { companyId: state.companyId }); else render();
        toast("Client saved", "success");
      } },
    ]);
    if (!c) {
      state._mcaDirs = null;
      const runMca = async (file) => {
        if (!file) return;
        toast("Reading MCA master data…", "info");
        try {
          const { text, ocr } = await extractDocText(file, (p, total) => {
            toast(`Scanned PDF — running OCR: page ${p} of ${total}…`, "info");
          });
          if (!text || !text.trim()) { toast("Couldn't read any text from that file", "error"); return; }
          if (ocr) toast("Read via OCR — verify the imported values carefully", "info");
          const { company, directors } = parseMcaMasterData(text);
          const set = (id, v) => { if (v != null && v !== "" && $(id)) $(id).value = v; };
          set("#co_name", company.name); set("#co_cin", company.cin); set("#co_regd", company.regdOffice);
          set("#co_email", company.email);
          set("#co_incorp", parseLooseDate(company.incorporationDate || ""));
          set("#co_auth", company.authCapital); set("#co_paid", company.paidUpCapital);
          if (company.type && $("#co_type")) $("#co_type").value = company.type;
          state._mcaDirs = directors;
          const fields = Object.keys(company).filter(k => company[k] !== "" && company[k] != null).length;
          $("#mcaNote").innerHTML = `<div class="chk-row pass" style="margin-bottom:12px"><span class="chk-ico">✓</span><div class="chk-body"><div class="chk-title">Imported ${fields} field(s)${directors.length ? " and " + directors.length + " director(s)" : ""}</div><div class="chk-detail">Review the details below${directors.length ? "; directors will be added when you save" : ""}. Verify everything before saving.</div></div>`;
          toast("MCA data imported — review & save", "success");
        } catch (err) { toast("Could not read the document: " + (err.message || err), "error"); }
      };
      let mcaPick = false;
      wireDrop($("#mcaDrop"), $("#mcaFile"), (files) => runMca(files[0]));
      $("#mcaDrop") && ($("#mcaDrop").onclick = () => { mcaPick = true; $("#mcaFile").click(); });
      $("#mcaFile") && ($("#mcaFile").onchange = (ev) => runMca(ev.target.files[0]));
    }
  }

  function openDirectorModal(c, did) {
    const d = did ? c.directors.find(x => x.id === did) : {};
    const DESIG = ["Director", "Managing Director", "Whole-time Director", "Chairperson & Managing Director", "Independent Director", "Nominee Director", "Additional Director", "Designated Partner"];
    const f = (id, label, val) => `<div class="field"><label>${label}</label><input id="${id}" value="${esc(val == null ? "" : val)}"></div>`;
    modal(did ? "Edit Director" : "Add Director", `
      <div class="form-grid">
        <div class="field full"><label class="req">Name</label><input id="dir_name" value="${esc(d.name || "")}"></div>
        <div class="field"><label>Designation</label><select id="dir_desig">${DESIG.map(x => `<option ${d.designation === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        ${f("dir_din", "DIN", d.din)}
        ${f("dir_email", "Email", d.email)}
        <div class="field full"><label>Address <span class="hint">(used on the Notice signatory block, if set)</span></label><textarea id="dir_addr">${esc(d.address || "")}</textarea></div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save", cls: "btn-primary", act: () => {
        const name = $("#dir_name").value.trim();
        if (!name) { toast("Name is required", "error"); return; }
        const rec = { name, designation: $("#dir_desig").value, din: $("#dir_din").value.trim(), email: $("#dir_email").value.trim(), address: $("#dir_addr").value.trim() };
        if (did) { Object.assign(d, rec); audit("Director updated", { entity: "Client", ref: c.name, newValue: name }); }
        else { rec.id = uid("d"); c.directors.push(rec); audit("Director added", { entity: "Client", ref: c.name, newValue: name }); }
        save(); closeModal(); render(); toast("Director saved", "success");
      } },
    ]);
  }

  function openMeetingModal(m, presetCompany) {
    if (!can("editMeeting")) { toast("You don't have permission to edit meetings", "error"); return; }
    if (!DB.companies.length) { toast("Add a client first", "error"); return; }
    const e = m || {};
    const cid = e.companyId || presetCompany || DB.companies[0].id;
    const c = getCompany(cid);
    // Chairperson options — board DIRECTORS only (a KMP / Company Secretary cannot chair the Board).
    const dirOpts = (comp, selId) => `<option value="">(not selected)</option>` + (comp.directors || []).filter(isBoardDirector).map(d => `<option value="${d.id}" ${selId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("");
    // Signatory picker options: clear "NAME — Designation" labels + an "Other" entry for a custom name.
    const sigIsKnown = (comp, nm) => (comp.directors || []).some(d => d.name === nm);
    const sigOpts = (comp, selName) => `<option value="" ${!selName ? "selected" : ""}>(Default — Chairperson)</option>`
      + (comp.directors || []).map(d => `<option value="${esc(d.name)}" ${selName === d.name ? "selected" : ""}>${esc(d.name)} — ${esc(d.designation || "Director")}</option>`).join("")
      + `<option value="__other__" ${selName && !sigIsKnown(comp, selName) ? "selected" : ""}>➕ Other (type a name)…</option>`;
    const isPast = m ? !!(m.noticeDate || m.endTime || m.status === "Completed" || m.status === "Held") : false;
    state._pastAgenda = null;
    modal(m ? "Edit Board Meeting" : "New Board Meeting", `
      ${m ? `<div id="bm_pastImport" style="margin-bottom:14px">
          <div class="dropzone dz-inline" id="bm_pastDrop"><span class="dz-ico">⤓</span>Update from the meeting's <b>Notice</b> and/or <b>Minutes</b> — re-fills the fields below
            <div class="dz-sub">signatory from the Notice; chairperson, times, venue &amp; attendance from the Minutes · .docx · .pdf (incl. scanned) · .txt · multiple allowed</div></div>
          <input type="file" id="bm_pastFile" accept=".txt,.md,.html,.htm,.docx,.pdf" multiple hidden>
          <div id="bm_pastNote"></div>
        </div>
        <label class="flex" style="margin-bottom:14px;font-weight:500"><input type="checkbox" id="bm_preagm" ${e.preAgm ? "checked" : ""}> <span>This is a <b>&nbsp;pre-AGM Board Meeting&nbsp;</b> — add the annual agenda (financial statements, auditors' report, related-party transactions, CSR plan&nbsp;— if applicable&nbsp;—, Board's Report, fixing the AGM, e-form authorisation) if not already present</span></label>` : `<div class="field full" style="margin-bottom:14px"><label>What are you doing?</label>
        <div class="flex" style="gap:16px">
          <label class="flex" style="font-weight:500"><input type="radio" name="bm_mode_kind" value="draft" checked> Draft a new meeting (Notice, Agenda, Attendance)</label>
          <label class="flex" style="font-weight:500"><input type="radio" name="bm_mode_kind" value="past"> Record a past meeting (from its Notice / Minutes)</label>
        </div></div>
        <label class="flex" id="bm_generalWrap" style="margin-bottom:10px;font-weight:500"><input type="checkbox" id="bm_general" checked> <span>Pre-load the standard <b>&nbsp;general agenda&nbsp;</b> items (chairperson, quorum, leave, minutes, committees, circular resolutions, disclosure of interest&nbsp;— 1st BM of the FY&nbsp;—, and any other matter)</span></label>
        <label class="flex" id="bm_preagmWrap" style="margin-bottom:14px;font-weight:500"><input type="checkbox" id="bm_preagm"> <span>This is a <b>&nbsp;pre-AGM Board Meeting&nbsp;</b> — also add the annual agenda (financial statements, auditors' report, related-party transactions, CSR plan&nbsp;— if applicable&nbsp;—, Board's Report, fixing the AGM, e-form authorisation)</span></label>
        <div id="bm_pastImport" hidden style="margin-bottom:14px">
          <div class="dropzone dz-inline" id="bm_pastDrop"><span class="dz-ico">⤓</span>Upload the meeting's <b>Notice</b> and/or <b>Minutes</b> — everything below is filled in automatically
            <div class="dz-sub">Upload both to get the most detail (signatory from the Notice; chairperson, times &amp; attendance from the Minutes) · date, time, no., mode, venue &amp; agenda · .docx · .pdf (incl. scanned) · .txt · multiple allowed</div></div>
          <input type="file" id="bm_pastFile" accept=".txt,.md,.html,.htm,.docx,.pdf" multiple hidden>
          <div id="bm_pastNote"></div>
        </div>`}
      <div class="form-grid">
        <div class="field"><label class="req">Client</label><select id="bm_co" ${m ? "disabled" : ""}>${DB.companies.map(x => `<option value="${x.id}" ${cid === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
        <div class="field"><label>Meeting No.</label><input id="bm_num" value="${esc(e.number || suggestMeetingNo(cid))}" placeholder="e.g. 05/2025-26"></div>
        <div class="field"><label class="req">Date</label>${datePickerHTML("bm_date", e.date || "")}</div>
        <div class="field"><label>Start time</label>${timePickerHTML("bm_start", e.startTime || "11:00 AM")}</div>
        <div class="field"><label>Mode</label><select id="bm_mode">${["Physical", "Video Conferencing"].map(x => `<option ${e.mode === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        <div class="field"><label>Venue</label>
          ${(() => {
            // "Registered Office of the Company" already resolves to the regd address in generation,
            // so we DON'T also list the literal regd address (that was the duplicate). If a meeting's
            // saved venue equals the regd office, treat it as the standard "Registered Office" option.
            let cur = e.venue || "Registered Office of the Company";
            if (cur !== "Registered Office of the Company" && venueCmp(cur) === venueCmp((c && c.regdOffice) || "")) cur = "Registered Office of the Company";
            const fixed = ["Registered Office of the Company"];
            const saved = venueList(c);                       // cleaned & de-duplicated saved addresses (regd office excluded)
            const known = [...fixed, ...saved, ...(saved.includes(cur) || fixed.includes(cur) ? [] : cur && cur !== "__other__" ? [cur] : [])]
              .filter((v, i, arr) => v && arr.indexOf(v) === i);
            const isKnown = known.includes(cur);
            const removable = saved.includes(cur) && !fixed.includes(cur);
            return `<select id="bm_venue_sel">${known.map(kv => `<option value="${esc(kv)}" ${cur === kv ? "selected" : ""}>${esc(kv)}</option>`).join("")}<option value="__other__" ${!isKnown ? "selected" : ""}>Other (enter below)…</option></select>
              <input id="bm_venue" placeholder="Enter address" style="margin-top:6px;${isKnown ? "display:none" : ""}" value="${esc(isKnown ? "" : cur)}">
              <button type="button" id="bm_venue_del" class="btn btn-ghost btn-sm" title="Remove this saved address from the client's list" style="margin-top:6px;${removable ? "" : "display:none"}">✕ Remove this saved address</button>`;
          })()}
        </div>
      </div>
      <label class="flex" style="margin-top:12px;font-size:13px;font-weight:600;color:var(--text-soft)"><input type="checkbox" id="bm_shorter" ${e.shorterNotice ? "checked" : ""}> <span>Convened at shorter notice</span></label>
      <details id="bm_more" ${isPast ? "open" : ""} style="margin-top:12px">
        <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--text-soft)">Additional details <span class="muted">— end time, chairperson, notice date (usually filled after the meeting)</span></summary>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>End time</label>${timePickerHTML("bm_end", e.endTime, true)}</div>
          <div class="field"><label>Chairperson</label><select id="bm_chair">${dirOpts(c, e.chairmanId)}</select></div>
          <div class="field"><label>Notice signatory</label>
            ${(() => { const sn = e.signatoryName || (e.signatoryId ? ((director(c, e.signatoryId) || {}).name || "") : ""); const other = sn && !sigIsKnown(c, sn); return `
            <select id="bm_signatory">${sigOpts(c, sn)}</select>
            <input id="bm_sig_other" autocomplete="off" placeholder="Enter the signatory's name" style="margin-top:6px;${other ? "" : "display:none"}" value="${esc(other ? sn : "")}">`; })()}
            <span class="hint">Pick a director/KMP (e.g. Company Secretary), or choose <b>Other</b> to type any name — their name, designation &amp; DIN sign the Notice</span></div>
          <div class="field"><label>Notice issued on</label>${datePickerHTML("bm_notice", e.noticeDate || "", true)}</div>
          <div class="field"><label>Status</label><select id="bm_status">${["Scheduled", "Held", "Minutes Pending", "Completed"].map(x => `<option ${e.status === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        </div>
      </details>`, [
      { label: "Cancel", cls: "btn-ghost", act: () => { state._pastAgenda = null; closeModal(); } },
      { label: m ? "Save" : "Create meeting", cls: "btn-primary", act: () => {
        const date = readDatePicker("bm_date");
        if (!date) { toast("Date is required", "error"); return; }
        const company = getCompany($("#bm_co").value);
        const kind = (document.querySelector('input[name="bm_mode_kind"]:checked') || {}).value;
        const fields = {
          number: $("#bm_num").value.trim(), date, startTime: readTimePicker("bm_start"), endTime: readTimePicker("bm_end"),
          mode: $("#bm_mode").value, venue: ($("#bm_venue_sel").value === "__other__" ? $("#bm_venue").value.trim() : $("#bm_venue_sel").value), chairmanId: $("#bm_chair").value,
          signatoryName: ($("#bm_signatory").value === "__other__" ? ($("#bm_sig_other").value || "").trim() : $("#bm_signatory").value), signatoryId: "",
          noticeDate: readDatePicker("bm_notice"), shorterNotice: $("#bm_shorter").checked, fy: fyOf(date),
          status: $("#bm_status").value,
          preAgm: $("#bm_preagm") ? $("#bm_preagm").checked : !!(m && m.preAgm),
        };
        if (m) {
          const wasPreAgm = !!m.preAgm;
          Object.assign(m, fields);
          if (m.preAgm && !wasPreAgm) { const r = addPreAgmAgenda(m); if (r.added) toast(r.added + " pre-AGM agenda item(s) added", "info"); }
          // If details were re-pulled from an uploaded Notice/Minutes, apply attendance too.
          if (state._pastAttendance) {
            const { presentRegion, attendanceRegion, leaveRegion } = state._pastAttendance;
            (m.attendance || []).forEach(a => {
              const d = director(company, a.directorId); if (!d) return;
              if (leaveRegion && nameAppearsIn(d.name, leaveRegion)) { a.leave = true; a.present = false; }
              else if ((presentRegion && nameAppearsIn(d.name, presentRegion)) || (attendanceRegion && nameAppearsIn(d.name, attendanceRegion))) { a.present = true; a.leave = false; }
            });
          }
          state._pastAttendance = null; state._pastAgenda = null;
          audit("Meeting updated", { entity: "Meeting", ref: m.number }); saveKnownVenue(company, fields.venue); save(); closeModal(); render(); toast("Meeting saved", "success");
        }
        else {
          const nm = makeMeeting(company, Object.assign({ agenda: [] }, fields));
          if (kind === "past") nm.recordedPast = true;   // record-past flow: Compliance-focused, no Drafting tab
          DB.meetings.push(nm);   // push first so first-BM-of-FY is assessed against the full set
          const pa = state._pastAgenda || [];
          if (kind === "past" && pa.length) nm.agenda = pa.filter(a => a.apply !== false).map((a, i) => ({ id: uid("ag"), no: i + 1, type: a.type || "Routine", title: a.title || "", preamble: a.preamble || "", resolution: a.resolution || "" }));
          else if (kind !== "past" && $("#bm_general") && $("#bm_general").checked) addGeneralAgenda(nm);
          if (kind !== "past" && $("#bm_preagm") && $("#bm_preagm").checked) addPreAgmAgenda(nm);   // pre-AGM annual agenda
          // Auto-mark attendance parsed from the Minutes (tolerant of abbreviated names).
          if (kind === "past" && state._pastAttendance) {
            const { presentRegion, attendanceRegion, leaveRegion } = state._pastAttendance;
            nm.attendance.forEach(a => {
              const d = director(company, a.directorId); if (!d) return;
              if (leaveRegion && nameAppearsIn(d.name, leaveRegion)) { a.leave = true; a.present = false; }
              else if ((presentRegion && nameAppearsIn(d.name, presentRegion)) || (attendanceRegion && nameAppearsIn(d.name, attendanceRegion))) { a.present = true; a.leave = false; }   // present as director OR in attendance (KMP/CS)
            });
          }
          audit("Meeting created", { entity: "Meeting", ref: nm.number, newValue: kind === "past" ? "from document" : (nm.agenda.length + " general item(s)") });
          saveKnownVenue(company, fields.venue);
          state._pastAgenda = null; state._pastAttendance = null; save(); closeModal();
          go("meetingDetail", { meetingId: nm.id, meetingTab: kind === "past" ? "details" : "agenda", docType: null });
          toast(kind === "past" ? "Past meeting recorded from the document" : "Meeting created with the general agenda — add the special items", "success");
        }
      } },
    ]);
    {   // document-import wiring — runs for both new (record-past) and edit (update-from-docs)
      const pastImport = async (files) => {
        const list = Array.from(files || []); if (!list.length) return;
        toast(list.length > 1 ? `Reading ${list.length} documents…` : "Reading document…", "info");
        try {
          const parts = [];
          for (const f of list) {
            const { text } = await extractDocText(f, (pg, tot) => toast(`OCR: page ${pg} of ${tot}…`, "info"));
            if (text && text.trim()) parts.push(parseMeetingFromDoc(text));
          }
          if (!parts.length) { toast("Couldn't read any text from those files", "error"); return; }
          // Merge fields, preferring the document type that usually carries each detail.
          const has = (v) => v != null && v !== "" && !(Array.isArray(v) && !v.length);
          const pick = (field, preferType) => {
            const pref = preferType && parts.find(x => x.docType === preferType && has(x[field]));
            if (pref) return pref[field];
            const any = parts.find(x => has(x[field]));
            return any ? any[field] : undefined;
          };
          const p = {
            number: pick("number"), date: pick("date", "minutes"), startTime: pick("startTime", "minutes"),
            endTime: pick("endTime", "minutes"), mode: pick("mode", "minutes"), venue: pick("venue", "minutes"),
            noticeDate: pick("noticeDate", "notice"), signatoryName: pick("signatoryName", "notice"),
            chairName: pick("chairName", "minutes"), shorterNotice: pick("shorterNotice", "notice"),
            presentRegion: pick("presentRegion", "minutes"), attendanceRegion: pick("attendanceRegion", "minutes"), leaveRegion: pick("leaveRegion", "minutes"),
            agenda: pick("agenda", "minutes") || [],   // record-past: always prefer the Minutes' agenda/resolutions over the Notice
          };
          const company = getCompany($("#bm_co").value);
          if (p.number) $("#bm_num").value = p.number;
          if (p.date) setDatePicker("bm_date", p.date);
          if (p.startTime) setTimePicker("bm_start", p.startTime);
          if (p.mode) $("#bm_mode").value = p.mode;
          // Venue: registered office → keep the standard option; a specific address → "Other".
          if (p.venue && $("#bm_venue_sel")) {
            if (/registered office/i.test(p.venue)) { $("#bm_venue_sel").value = "Registered Office of the Company"; if ($("#bm_venue")) $("#bm_venue").style.display = "none"; }
            else { $("#bm_venue_sel").value = "__other__"; if ($("#bm_venue")) { $("#bm_venue").value = p.venue; $("#bm_venue").style.display = ""; } }
          }
          $("#bm_more").open = true;
          if (p.endTime) setTimePicker("bm_end", p.endTime);
          if (p.noticeDate) setDatePicker("bm_notice", p.noticeDate);
          if (p.shorterNotice && $("#bm_shorter")) $("#bm_shorter").checked = true;
          if ($("#bm_status")) $("#bm_status").value = "Completed";
          // Chairperson (from Minutes) → match to a director (tolerant of abbreviations).
          let chairMatched = false;
          if (p.chairName) { const cd = directorByName(company, p.chairName); if (cd && $("#bm_chair")) { $("#bm_chair").value = cd.id; chairMatched = true; } }
          // Notice signatory (from Notice) → set the picker.
          let sigMatched = false;
          if (p.signatoryName && $("#bm_signatory")) {
            const sd = directorByName(company, p.signatoryName);
            if (sd) { $("#bm_signatory").value = sd.name; sigMatched = true; }
            else { $("#bm_signatory").value = "__other__"; if ($("#bm_sig_other")) { $("#bm_sig_other").value = p.signatoryName; $("#bm_sig_other").style.display = ""; } sigMatched = true; }
          }
          state._pastAgenda = p.agenda || [];
          // Attendance to auto-mark once the meeting is created (matched against these regions).
          state._pastAttendance = (p.presentRegion || p.attendanceRegion || p.leaveRegion)
            ? { presentRegion: p.presentRegion || "", attendanceRegion: p.attendanceRegion || "", leaveRegion: p.leaveRegion || "" } : null;
          const detailBits = [
            p.date && "date", p.number && "no.", p.startTime && "time", p.endTime && "end time",
            p.mode && "mode", p.venue && "venue", chairMatched && "chairperson", sigMatched && "signatory",
            p.noticeDate && "notice date", state._pastAttendance && "attendance",
          ].filter(Boolean);
          $("#bm_pastNote").innerHTML = `<div class="chk-row pass" style="margin-top:8px"><span class="chk-ico">✓</span><div class="chk-body"><div class="chk-title">Extracted from ${parts.length} document(s): ${detailBits.join(", ") || "—"} + ${(p.agenda || []).length} agenda item(s)</div><div class="chk-detail">Review the fields below, then save.${state._pastAttendance ? " Attendance will be marked automatically." : ""}</div></div></div>`;
          toast("Details extracted — review & save", "success");
        } catch (err) { toast("Could not read the document(s): " + (err.message || err), "error"); }
      };
      $$('input[name="bm_mode_kind"]').forEach(r => r.onchange = () => {
        if (!r.checked) return;
        const past = r.value === "past";
        $("#bm_pastImport").hidden = !past;
        if ($("#bm_generalWrap")) $("#bm_generalWrap").style.display = past ? "none" : "";
        if ($("#bm_preagmWrap")) $("#bm_preagmWrap").style.display = past ? "none" : "";
        $("#bm_more").open = past;
        if ($("#bm_status")) $("#bm_status").value = past ? "Completed" : "Scheduled";
      });
      wireDrop($("#bm_pastDrop"), $("#bm_pastFile"), (files) => pastImport(files));
      $("#bm_co").onchange = () => { const nc = getCompany($("#bm_co").value); if ($("#bm_chair")) $("#bm_chair").innerHTML = dirOpts(nc, ""); if ($("#bm_signatory")) $("#bm_signatory").innerHTML = sigOpts(nc, ""); if ($("#bm_sig_other")) { $("#bm_sig_other").value = ""; $("#bm_sig_other").style.display = "none"; } $("#bm_num").value = suggestMeetingNo(nc.id); };
    }
    // Pop-up calendar pickers (both new & edit meetings).
    wireDatePicker("bm_date");
    wireDatePicker("bm_notice");
    // Notice signatory: reveal the custom-name box when "Other" is chosen.
    if ($("#bm_signatory")) $("#bm_signatory").onchange = () => { const o = $("#bm_sig_other"); if (o) { o.style.display = $("#bm_signatory").value === "__other__" ? "" : "none"; if (o.style.display === "") o.focus(); } };
    // Venue select toggle: show custom input only when "Other" is chosen.
    if ($("#bm_venue_sel")) {
      const sel = $("#bm_venue_sel"), delBtn = $("#bm_venue_del");
      const curCompany = () => getCompany($("#bm_co") ? $("#bm_co").value : cid);
      const isRemovable = () => {
        const co = curCompany(); const v = sel.value;
        if (!co || v === "__other__" || v === "Registered Office of the Company" || venueCmp(v) === venueCmp(co.regdOffice || "")) return false;
        return venueList(co).some(x => venueCmp(x) === venueCmp(v));
      };
      const toggleVenueInput = () => {
        if ($("#bm_venue")) $("#bm_venue").style.display = sel.value === "__other__" ? "" : "none";
        if (delBtn) delBtn.style.display = isRemovable() ? "" : "none";
      };
      sel.onchange = toggleVenueInput;
      toggleVenueInput();
      delBtn && (delBtn.onclick = () => {
        const co = curCompany(); if (!co) return;
        const v = sel.value;
        co.knownVenues = (co.knownVenues || []).filter(x => venueCmp(x) !== venueCmp(v));
        save();
        [...sel.options].forEach(o => { if (o.value === v) o.remove(); });
        sel.value = "Registered Office of the Company";
        toggleVenueInput();
        toast("Saved address removed", "success");
      });
    }
  }
  function suggestMeetingNo(cid) {
    // Next number within the RELEVANT financial year — the later of today's FY and the latest FY
    // already used — continuing that year's sequence (not the all-time meeting count).
    const ms = companyMeetings(cid);
    const seqOf = (x) => { const mm = String((x && x.number) || "").match(/^\s*(\d+)/); return mm ? parseInt(mm[1], 10) : 0; };
    const fys = ms.map(meetingFY).filter(f => /^\d{4}-\d{2}$/.test(f));
    const latestFY = fys.sort().slice(-1)[0];
    const curFY = fyOf(nowISO());
    const targetFY = (latestFY && latestFY > curFY) ? latestFY : curFY;
    const inFY = ms.filter(x => meetingFY(x) === targetFY);
    const maxSeq = inFY.length ? Math.max(...inFY.map(seqOf)) : 0;
    return String(maxSeq + 1).padStart(2, "0") + "/" + targetFY;
  }

  // Smart drafting: detect contradictions between resolutions in the same meeting.
  function detectResolutionConflicts(m) {
    const issues = [];
    const items = (m.agenda || []).filter(a => a.resolution || !routineKind(a.title));
    // Collect named entities: director names/DINs mentioned in resolutions
    const appointRe = /appoint(?:ment|ed)?\b.{0,80}?\b([A-Z][a-z]+(?: [A-Z][a-z]+)+)/g;
    const removeRe = /(?:remov|resign|cessation|vacation\b|terminat).{0,80}?\b([A-Z][a-z]+(?: [A-Z][a-z]+)+)/g;
    const dinRe = /DIN[:\s]*(\d{8})/gi;
    const appointed = new Map(), removed = new Map();
    items.forEach(a => {
      const txt = (a.title + " " + (a.preamble || "") + " " + (a.resolution || "")).replace(/\n/g, " ");
      let mx;
      while ((mx = appointRe.exec(txt)) !== null) appointed.set(mx[1].toLowerCase(), a.title);
      appointRe.lastIndex = 0;
      while ((mx = removeRe.exec(txt)) !== null) removed.set(mx[1].toLowerCase(), a.title);
      removeRe.lastIndex = 0;
    });
    // Flag names that appear in both appoint and remove
    appointed.forEach((agTitle, name) => {
      if (removed.has(name)) issues.push(`"${name}" appears both as an appointment and a removal/resignation in this meeting`);
    });
    // Flag DIN appearing in multiple resolutions with different contexts
    const dinMap = new Map();
    items.forEach(a => {
      const txt = (a.resolution || "") + " " + (a.preamble || "");
      let m2;
      while ((m2 = dinRe.exec(txt)) !== null) {
        const din = m2[1];
        if (dinMap.has(din) && dinMap.get(din) !== a.id) issues.push(`DIN ${din} is referenced in multiple agenda items — verify there is no conflict`);
        dinMap.set(din, a.id);
      }
      dinRe.lastIndex = 0;
    });
    // Flag duplicate special agenda types (same operative verb + subject pattern)
    const typeKey = (title) => title.toLowerCase().replace(/\bof\b|\bthe\b|\ba\b/g, "").replace(/\W+/g, " ").trim().slice(0, 40);
    const seen = new Map();
    items.forEach(a => {
      if (routineKind(a.title)) return;
      const k = typeKey(a.title);
      if (seen.has(k)) issues.push(`Possible duplicate agenda items: "${a.title}" and "${seen.get(k)}"`);
      else seen.set(k, a.title);
    });
    return issues;
  }

  function openAgendaModal(m, agId) {
    const a = agId ? m.agenda.find(x => x.id === agId) : {};
    const c = getCompany(m.companyId);
    const rk = a.title ? routineKind(a.title) : null;
    // Routine items carry only a standard preamble (no resolution); show that wording pre-filled.
    const preVal = a.preamble || (a.title ? stdPreamble(a.title, "notice", c, m) : "");
    modal(agId ? "Edit Agenda Item" : "Add Agenda Item", `
      <div class="form-grid">
        <div class="field full"><label class="req">Heading</label><input id="ag_title" value="${esc(a.title || "")}" placeholder="e.g. To approve the audited financial statements"></div>
        <div class="field"><label>Type</label><select id="ag_type">${["Routine", "Special", "Pre-AGM"].map(x => `<option ${a.type === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        <div class="field full"><label>Preamble / notes</label><textarea id="ag_pre" placeholder="Background or explanatory note for the agenda / minutes">${esc(preVal)}</textarea>${rk ? `<span class="hint">Standard text for this routine item — edit if needed.</span>` : ""}</div>
        <div class="field full" id="ag_resWrap" ${rk ? "hidden" : ""}><label>Draft resolution (optional)</label><textarea id="ag_res" placeholder='"RESOLVED THAT …"'>${esc(a.resolution || "")}</textarea><span class="hint">Routine items don't carry a resolution — only special business does.</span></div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save", cls: "btn-primary", act: () => {
        const title = $("#ag_title").value.trim();
        if (!title) { toast("Heading is required", "error"); return; }
        const type = $("#ag_type").value;
        const rec = { title, type, preamble: $("#ag_pre").value, resolution: type === "Routine" ? "" : $("#ag_res").value };
        if (agId) Object.assign(a, rec);
        else insertAgendaItem(m, rec);   // keep "Any other matter" last
        const conflicts = detectResolutionConflicts(m);
        if (conflicts.length) toast("⚠ Conflict detected: " + conflicts[0], "warn");
        renumberAgenda(m); audit(agId ? "Agenda item updated" : "Agenda item added", { entity: "Meeting", ref: m.number, newValue: title });
        save(); closeModal(); render(); toast("Agenda item saved", "success");
      } },
    ]);
    // Show the resolution field only for Special business; routine items are preamble-only.
    $("#ag_type") && ($("#ag_type").onchange = () => { const w = $("#ag_resWrap"); if (w) w.hidden = $("#ag_type").value === "Routine"; });
  }

  /* -----------------------------------------------------------------------
     Parse circular resolutions from extracted document text.
     Handles both firm formats seen in practice:
       CIRCULAR RESOLUTION – 05/2025-26 DATED (26th September 2025) – SUBJECT "RESOLVED THAT…"
       CIRCULAR RESOLUTION (07/2025-26) PASSED ON 16th September 2025 : SUBJECT : RESOLVED THAT:-
  ----------------------------------------------------------------------- */
  function parseCRfromText(text) {
    const t = String(text || "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\r/g, " ").replace(/\s+/g, " ").trim();
    const REF_RE = /(\d{1,3})\s*\/\s*(\d{4}\s*-\s*\d{2})/;                       // 10/2025-26
    const grabRef = (s) => { const m = s.match(REF_RE); return m ? m[1] + "/" + m[2].replace(/\s/g, "") : ""; };
    const grabDate = (s) => {
      const m = s.match(/(?:date of circulation|dated|passed on|date)\s*[-:–]?\s*(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s*\d{4}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s*\d{4}|\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4})/i);
      return m ? m[1].replace(/[()]/g, "").replace(/,\s*$/, "").trim() : "";
    };
    // Cut the operative resolution off from the trailing boilerplate (assent/dissent table,
    // Annexure schedules, Notes, the "For <Company>" sign-off, ***** separators).
    const trimRes = (s) => {
      if (!s) return "";
      const cut = s.search(/\bAnnexure\b|Circular resolution No\.|Name of the Director|\bNotes\s*:|For and on behalf of\b|\*Assent|Signature is not required|\*{3,}|\bFor\s+[A-Z][A-Za-z0-9 .,'&()\-]*?(?:PRIVATE LIMITED|PUBLIC LIMITED|LIMITED|LLP)\b/i);
      return (cut > 0 ? s.slice(0, cut) : s).replace(/"+/g, '"').replace(/\s+/g, " ").replace(/[\s"*\-–—]+$/, "").trim();
    };
    const grabRes = (s) => { const i = s.search(/"?\s*\bRESOLVED\s+THAT\b/i); return i >= 0 ? trimRes(s.slice(i)) : ""; };
    // Subject = the heading between the ref and the background/resolution. Cut at a common
    // background opener ("The Board…", "The Company…"), else a trailing colon; cap length.
    const grabSubject = (head) => {
      let s = String(head || "");
      // Cut off the background / preamble narrative — keep ONLY the agenda heading.
      const bg = s.search(/\b(?:The management|The Board|The Company|The Directors|In order to|This proposal|Brief Background|Justification|Accordingly|It is proposed|Pursuant to|Whereas|The Members|As the next meeting|Members of the Board)\b/);
      if (bg > 5) s = s.slice(0, bg);
      return s.replace(/^[\s"'\-–—:,.;()]+/, "").replace(/[\s"'\-–—:,.;()]+$/, "").replace(/\s+/g, " ").slice(0, 240).trim();
    };
    const docDate = grabDate(t);                         // date in the letter header (before the first CR)
    const out = [], seen = new Set();
    const add = (ref, date, subject, resolution) => {
      resolution = trimRes(resolution);
      date = date || docDate;
      if (!resolution && !ref) return;
      const key = (ref || (subject || "").slice(0, 50)).toLowerCase();
      if (key && seen.has(key)) {                        // same CR seen twice (cover + annexure) → merge
        const ex = out.find(r => (r.ref || (r.subject || "").slice(0, 50)).toLowerCase() === key);
        if (ex) { if (!ex.subject && subject) ex.subject = subject; if (!ex.resolution && resolution) ex.resolution = resolution; if (!ex.date && date) ex.date = date; }
        return;
      }
      if (key) seen.add(key);
      out.push({ id: uid("cr"), ref, date: date || "", subject: subject || "", resolution });
    };

    // Format B — "CIRCULAR RESOLUTION – 09/2025-26 - <SUBJECT> … RESOLVED THAT …"
    if (/\bCIRCULAR\s+RESOLUTION\b\s*[–\-]?\s*\(?\s*\d/i.test(t)) {
      t.split(/(?=\bCIRCULAR\s+RESOLUTION\b\s*[–\-]?\s*\(?\s*\d)/gi).forEach(chunk => {
        if (!/\bCIRCULAR\s+RESOLUTION\b\s*[–\-]?\s*\(?\s*\d/i.test(chunk)) return;
        const ref = grabRef(chunk), date = grabDate(chunk);
        const resIdx = chunk.search(/"?\s*\bRESOLVED\s+THAT\b/i);
        const resolution = resIdx >= 0 ? trimRes(chunk.slice(resIdx)) : "";
        let subject = "";
        if (resIdx > 0) { let head = chunk.slice(0, resIdx); const rm = head.match(REF_RE); if (rm) head = head.slice(head.indexOf(rm[0]) + rm[0].length); subject = grabSubject(head); }
        add(ref, date, subject, resolution);
      });
    }
    // Format A — "SL. No. 10/2025-26: <SUBJECT> … (Annexure) … RESOLVED THAT …"
    if (!out.length && /\bSL\.?\s*No\.?\s*\d+\s*\/\s*\d/i.test(t)) {
      t.split(/(?=\bSL\.?\s*No\.?\s*\d+\s*\/\s*\d)/gi).forEach(p => {
        if (!/\bSL\.?\s*No\.?\s*\d+\s*\/\s*\d/i.test(p)) return;
        const ref = grabRef(p), date = grabDate(p), resolution = grabRes(p);
        let head = p.replace(/^[\s\S]*?\bSL\.?\s*No\.?\s*\d+\s*\/\s*\d{4}\s*-\s*\d{2}\s*:?\s*/i, "");
        add(ref, date, grabSubject(head), resolution);
      });
    }
    // Fallback — no headings: split only on a QUOTED "RESOLVED THAT" (start of a resolution),
    // so multi-clause resolutions ("RESOLVED FURTHER THAT…") aren't broken apart.
    if (!out.length) {
      const blocks = t.split(/(?="\s*RESOLVED\s+THAT\b)/i).map(s => s.trim()).filter(s => /^"?\s*RESOLVED\s+THAT\b/i.test(s));
      (blocks.length ? blocks : [t]).forEach(b => add(grabRef(b), grabDate(b), "", grabRes(b) || b));
    }
    return out;
  }

  /* -----------------------------------------------------------------------
     Parse a Certified True Copy (CTC) into agenda items.
     A CTC opens with "CERTIFIED TRUE COPY OF THE RESOLUTION / EXTRACT …
     HELD ON …", then for each resolution carries: a SUBJECT heading, an
     optional background/preamble, and the "RESOLVED THAT …" text, ending at
     the "//Certified True Copy//" sign-off. Returns [{title,preamble,resolution}].
  ----------------------------------------------------------------------- */
  // Parse agenda blocks that carry a resolution — a SUBJECT heading, optional background/preamble,
  // and the "RESOLVED THAT…" text. Works for CTCs, Notice "Detailed Notes to Agenda", and Minutes.
  // ---- Shared resolution-parsing predicates (used by the plain-text and the table-aware
  //      HTML parsers below, so both classify subjects / clauses / signatory lines identically).
  // A subject heading is an agenda-style line (To approve…, Appointment of…), written in heading
  // case (mostly uppercase) — this avoids mistaking a mixed-case clause for a new subject.
  const resUpperish = (l) => {
    const letters = String(l).replace(/[^A-Za-z]/g, "");
    if (letters.length < 6) return false;
    return letters.replace(/[^A-Z]/g, "").length / letters.length >= 0.6;
  };
  // Numbered headings ("5. APPROVAL OF …") are common in Minutes.
  const resHasMarker = (l) => /^\s*(?:\d{1,2}|[ivxlcdm]+)[.\)]\s+/i.test(l);
  // Routine agenda headings that appear WITHOUT a number — each is its own item.
  const resIsRoutineHeading = (s) => /leave of absence|\bquorum\b|any other (?:matter|business)|appoint.*chair|chair.*of the meeting|noting of the minutes|minutes of the (?:previous|last)|circular resolution|disclosure of interest/i.test(s);
  const resIsSubject = (l) => {
    const s = stripMarker(l);
    return s.length >= 8 &&
      !/^certified true copy/i.test(s) &&
      !/^["'“]?\s*(?:further\s+)?resolved\b/i.test(s) &&
      !/^(?:name|designation|mode of presence|location)\b/i.test(s) &&   // skip table-header rows
      resUpperish(s) &&
      (resHasMarker(l) || AGENDA_VERB_RE.test(s) || AGENDA_HEAD_RE.test(s) || resIsRoutineHeading(s));
  };
  const resIsResStart = (l) => /^["'“]?\s*resolved\s+(?:that|further)\b/i.test(l) || /^["'“]?\s*resolved\s*[:,]/i.test(l);
  // Standard "…passed the following resolution:" lead-ins — dropped from the preamble, since the
  // Minutes generator inserts its own lead-in before the resolution.
  const resIsLeadIn = (l) =>
    /(?:passed|adopted|approved|considered)\s+the\s+following\s+resolution/i.test(l) ||
    /following\s+resolution[s]?\s+(?:was|were|be)\b/i.test(l);
  // A signatory / certification line that must NOT be captured into the resolution text.
  const resIsSignatory = (l) =>
    /^\/\/\s*certified true copy/i.test(l) ||
    /^certified true copy\b/i.test(l) ||
    /^for\b.+(private limited|public limited|limited|llp)\b/i.test(l) ||
    /^(name|date|place|signature|designation|for and on behalf)\s*[:\-]/i.test(l) ||
    /^date of (?:entry|signing)\b/i.test(l) ||                                   // minutes sign-off lines
    /there being no other business|vote of thanks/i.test(l) ||                   // conclusion line
    /^din\s*[:\-]?\s*\d/i.test(l) ||
    /^\(?\s*din\s*[:\-]/i.test(l) ||
    /^(managing\s+director|whole-?time\s+director|independent\s+director|nominee\s+director|additional\s+director|designated\s+partner|company\s+secretary|director|chairperson)\b\s*$/i.test(l);

  function parseResolutionBlocks(text) {
    let t = String(text || "").replace(/\r/g, "");
    // Drop the certification sign-off trailer ("//Certified True Copy// For <Co> … Place:").
    t = t.replace(/\/\/\s*certified true copy\s*\/\/[\s\S]*$/i, "\n");
    // Clean to non-empty lines; drop underscore / dash separator rules.
    const lines = t.split("\n")
      .map(l => l.replace(/\s+/g, " ").trim())
      .filter(l => l && !/^[_=]{3,}$/.test(l) && !/^[-–—]{3,}$/.test(l));

    const subj = [];
    lines.forEach((l, i) => { if (resIsSubject(l)) subj.push(i); });
    if (!subj.length) return [];

    // Trim trailing signatory/certification lines from a captured resolution block.
    const stripSignatory = (arr) => {
      const out = arr.slice();
      while (out.length && resIsSignatory(out[out.length - 1])) out.pop();
      // Also cut from the first signatory line onward (handles blocks in the middle).
      const cut = out.findIndex(resIsSignatory);
      return (cut >= 0 ? out.slice(0, cut) : out);
    };

    const items = [];
    subj.forEach((s, k) => {
      const end = (k + 1 < subj.length) ? subj[k + 1] : lines.length;
      const block = lines.slice(s, end);
      const title = stripMarker(block[0]).replace(/[\s:.\-–—]+$/, "").trim();
      const resAt = block.findIndex(resIsResStart);
      let preamble = "", resolution = "";
      if (resAt >= 1) {
        preamble = stripSignatory(block.slice(1, resAt).filter(l => !resIsLeadIn(l))).join("\n").trim();
        resolution = stripSignatory(block.slice(resAt)).join("\n").trim();
      } else {
        preamble = stripSignatory(block.slice(1).filter(l => !resIsLeadIn(l))).join("\n").trim();
      }
      if (title && (resolution || preamble)) items.push({ title, preamble, resolution });
    });
    return items;
  }

  // ---- Table-aware resolution parsing (from a document's HTML, e.g. mammoth.convertToHtml).
  // A CTC / notes-to-agenda often embeds a TABLE inside a resolution (e.g. an authorised-signatory
  // specimen table). extractRawText flattens it to loose lines; parsing the HTML instead lets us
  // KEEP the table markup and attach it to the agenda item so the Notice/Minutes render a real table.
  function htmlDecodeEntities(s) {
    return String(s || "")
      .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/&lsquo;|&rsquo;|&#8216;|&#8217;/gi, "'").replace(/&ldquo;|&rdquo;|&#8220;|&#8221;/gi, '"');
  }
  function htmlToPlain(frag) {
    return htmlDecodeEntities(String(frag || "")
      .replace(/<\/(p|div|tr|li|h[1-6])>/gi, " ").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, ""))
      .replace(/\s+/g, " ").trim();
  }
  // Reduce mammoth's table HTML to a clean, attribute-free whitelist (table borders/fonts are
  // added at export time by wordInline / the doc <style>).
  function sanitizeTableHtml(html) {
    const ok = { table: 1, thead: 1, tbody: 1, tr: 1, td: 1, th: 1, p: 1, br: 1, b: 1, strong: 1, i: 1, em: 1, u: 1, span: 1 };
    return String(html || "").replace(/<(\/?)([a-z0-9]+)[^>]*?(\/?)>/gi, (m, slash, tag, self) =>
      ok[tag.toLowerCase()] ? `<${slash}${tag.toLowerCase()}${self ? " /" : ""}>` : "");
  }
  // Split mammoth HTML into ordered top-level blocks: paragraphs/headings/list-items and tables.
  function htmlBlocks(html) {
    const s = String(html || "");
    const re = /<table\b[\s\S]*?<\/table>|<(p|h[1-6]|li)\b[^>]*>[\s\S]*?<\/\1>/gi;
    const out = []; let m;
    while ((m = re.exec(s))) {
      const chunk = m[0]; const isTable = /^<table/i.test(chunk);
      out.push({ isTable, html: chunk, text: htmlToPlain(chunk) });
    }
    return out;
  }
  function parseResolutionBlocksRich(html) {
    let blocks = htmlBlocks(html);
    if (!blocks.length) return [];
    // Cut the certification sign-off trailer ("//Certified True Copy// …") and everything after it.
    const trailer = blocks.findIndex(b => !b.isTable && /\/\/\s*certified true copy\s*\/\//i.test(b.text));
    if (trailer >= 0) blocks = blocks.slice(0, trailer);
    // Subject headings (text blocks only).
    const subj = [];
    blocks.forEach((b, i) => { if (!b.isTable && resIsSubject(b.text)) subj.push(i); });
    if (!subj.length) return [];
    const items = [];
    subj.forEach((s, k) => {
      const end = (k + 1 < subj.length) ? subj[k + 1] : blocks.length;
      const range = blocks.slice(s, end);
      const title = stripMarker(range[0].text).replace(/[\s:.\-–—]+$/, "").trim();
      const rest = range.slice(1);
      const resAt = rest.findIndex(b => !b.isTable && resIsResStart(b.text));
      const preBlocks = resAt >= 0 ? rest.slice(0, resAt) : rest;
      const resBlocks = resAt >= 0 ? rest.slice(resAt) : [];
      // Preamble = text before the first RESOLVED (drop lead-ins / signatory lines).
      const preamble = preBlocks.filter(b => !b.isTable && !resIsLeadIn(b.text) && !resIsSignatory(b.text))
        .map(b => b.text).join("\n").trim();
      // Resolution text = the RESOLVED prose (tables excluded), stopping at any signatory line.
      const resText = []; const tables = []; let stop = false;
      // Walk the resolution region in order, keeping any table (attached to the item) and dropping
      // signatory/certification lines. When there is no RESOLVED clause, still capture tables.
      (resAt >= 0 ? resBlocks : rest).forEach(b => {
        if (stop) return;
        if (b.isTable) { tables.push(sanitizeTableHtml(b.html)); return; }
        if (resIsSignatory(b.text)) { stop = true; return; }
        if (resAt < 0) return;                     // no RESOLVED found → text belongs to preamble, not here
        if (b.text) resText.push(b.text);
      });
      const resolution = resText.join("\n").trim();
      if (title && (resolution || preamble || tables.length)) items.push({ title, preamble, resolution, tables });
    });
    return items;
  }
  // CTC import stays gated to genuine Certified True Copies.
  // Accept the common CTC headers AND any document that actually contains a "RESOLVED THAT"
  // block — some firms' CTCs say "Certified Copy", "True Copy of the Resolution", or carry no
  // header at all, and were previously rejected outright (import returned nothing).
  function parseCTC(text) {
    const t = String(text || "");
    return (/certified\s+(?:true\s+)?copy|true\s+copy\s+of|extract\s+of\s+the\s+minutes|resolved\s+that\b/i.test(t))
      ? parseResolutionBlocks(text) : [];
  }
  // Table-aware CTC parse from the document's HTML — same gate as parseCTC, but keeps embedded
  // tables (e.g. an authorised-signatory specimen table) attached to each resolution.
  function parseCTCRich(html) {
    const t = htmlToPlain(html);
    return (/certified\s+(?:true\s+)?copy|true\s+copy\s+of|extract\s+of\s+the\s+minutes|resolved\s+that\b/i.test(t))
      ? parseResolutionBlocksRich(html) : [];
  }

  // Import-from-CTC modal: read one or more Certified True Copies, pull each
  // resolution's heading + background + RESOLVED text, review, then add as
  // Special agenda items (drafts straight into the Notice & Minutes).
  function openImportCTCModal(m) {
    if (!can("editMeeting")) { toast("You don't have permission to edit this meeting", "error"); return; }
    let rows = state._ctcRows || [];
    const draw = () => {
      const list = rows.length ? rows.map((r, i) => `<div class="agenda-item special" style="margin-bottom:8px">
        <div class="ai-head">
          <input type="checkbox" data-ctc="${i}" ${r.apply ? "checked" : ""}>
          <input class="imp-title" data-ctctitle="${i}" value="${esc(r.title)}" placeholder="Agenda heading" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12.5px;font-weight:600">
          <select data-ctctype="${i}" style="padding:5px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text)">
            <option ${r.type === "Routine" ? "selected" : ""}>Routine</option><option ${r.type !== "Routine" ? "selected" : ""}>Special</option></select>
        </div>
        <textarea data-ctcpre="${i}" placeholder="Preamble / background (optional)" style="width:100%;margin-top:6px;min-height:48px;font-size:11.5px;border:1px solid var(--border);border-radius:6px;padding:7px;background:var(--surface-2);color:var(--text)">${esc(r.preamble || "")}</textarea>
        <textarea data-ctcres="${i}" placeholder="Resolution (RESOLVED THAT…)" style="width:100%;margin-top:6px;min-height:72px;font-size:11.5px;font-style:italic;border:1px solid var(--border);border-radius:6px;padding:7px;background:var(--surface-2);color:var(--text)">${esc(r.resolution || "")}</textarea>
        ${(r.tables && r.tables.length) ? `<div class="muted" style="margin-top:4px;font-size:11px">📊 ${r.tables.length} table(s) captured — kept in the original format and included in the Notice &amp; Minutes.</div>` : ""}
      </div>`).join("")
        : `<p class="muted">No resolutions extracted yet. Upload one or more CTCs (you can select several at once) or paste the text, then Extract.</p>`;
      modal("Import from Certified True Copy (CTC)", `
        <p class="hint">Upload one or more <b>CTCs</b> (Certified True Copies of board resolutions). The app extracts each resolution's <b>heading, background and the RESOLVED THAT… text</b> for review, then adds them as agenda items — ready for the Notice and Minutes. Word / PDF (scanned PDFs read via OCR).</p>
        <div class="dropzone dz-inline" id="ctcDrop"><span class="dz-ico">⤒</span>Drag &amp; drop CTC file(s), or click to upload
          <div class="dz-sub">.docx · .pdf (incl. scanned, via OCR) · .txt — multiple allowed</div></div>
        <input type="file" id="ctcFile" accept=".txt,.md,.html,.htm,.docx,.pdf" multiple hidden>
        <textarea id="ctcText" placeholder="…or paste CTC text here, then click Extract" style="width:100%;min-height:90px;margin-top:8px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)"></textarea>
        <div class="flex" style="margin-top:8px"><button class="btn btn-ghost btn-sm" id="ctcExtract">⚙ Extract from text</button>
          <button class="btn btn-ghost btn-sm" id="ctcClear">✕ Clear list</button>
          <span class="muted" id="ctcCount">${rows.length ? rows.length + " resolution(s)" : ""}</span></div>
        <div class="divider"></div>
        <div id="ctcList" style="margin-top:6px;max-height:320px;overflow:auto">${list}</div>
      `, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._ctcRows = null; closeModal(); } },
        { label: "Add to meeting", cls: "btn-ghost", act: () => commit(false) },
        { label: "Add & draft Minutes", cls: "btn-primary", act: () => commit(true) },
      ], true);
      const commit = (toMinutes) => {
        syncRows();
        const picked = rows.filter(r => r.apply && r.title.trim() && (r.resolution.trim() || r.preamble.trim()));
        if (!picked.length) { toast("Nothing to add — tick at least one resolution with a heading", "info"); return; }
        let added = 0, skipped = 0;
        picked.forEach(r => {
          if (agendaHasSimilar(m, r.title.trim())) { skipped++; return; }
          insertAgendaItem(m, { title: r.title.trim(), type: r.type === "Routine" ? "Routine" : "Special", preamble: r.preamble.trim(), resolution: r.resolution.trim(), resolutionTables: r.tables || [] });
          added++;
        });
        audit("Agenda imported from CTC", { entity: "Meeting", ref: m.number, newValue: added + " resolution(s)" });
        state._ctcRows = null; save(); closeModal();
        toast(added + " agenda item(s) added from CTC" + (skipped ? `; ${skipped} already present (skipped)` : ""), "success");
        if (toMinutes) go("meetingDetail", { meetingId: m.id, meetingTab: "drafting", docType: "minutes" });
        else render();
      };
      const syncRows = () => {
        $$("[data-ctctitle]").forEach(inp => { if (rows[+inp.dataset.ctctitle]) rows[+inp.dataset.ctctitle].title = inp.value; });
        $$("[data-ctctype]").forEach(sel => { if (rows[+sel.dataset.ctctype]) rows[+sel.dataset.ctctype].type = sel.value; });
        $$("[data-ctcpre]").forEach(ta => { if (rows[+ta.dataset.ctcpre]) rows[+ta.dataset.ctcpre].preamble = ta.value; });
        $$("[data-ctcres]").forEach(ta => { if (rows[+ta.dataset.ctcres]) rows[+ta.dataset.ctcres].resolution = ta.value; });
        $$("[data-ctc]").forEach(cb => { if (rows[+cb.dataset.ctc]) rows[+cb.dataset.ctc].apply = cb.checked; });
      };
      const addParsed = (parsed) => {
        let n = 0;
        parsed.forEach(p => { rows.push({ title: p.title, preamble: p.preamble || "", resolution: p.resolution || "", tables: p.tables || [], type: "Special", apply: true }); n++; });
        state._ctcRows = rows;
        return n;
      };
      const runImport = async (files) => {
        const list = Array.from(files || []);
        if (!list.length) return;
        let total = 0;
        for (const f of list) {
          toast(`Reading ${f.name}…`, "info");
          try {
            const { text, ocr } = await extractDocText(f, (p, tot) => toast(`OCR: page ${p} of ${tot}…`, "info"));
            if (!text || !text.trim()) { toast(`Couldn't read ${f.name}`, "error"); continue; }
            // Prefer the table-aware HTML parse when the .docx carries a table (keeps signatory /
            // specimen tables intact); fall back to the plain-text parse otherwise.
            let parsed = [];
            const rich = await extractDocHtml(f);
            if (rich && /<table/i.test(rich)) parsed = parseCTCRich(rich);
            if (!parsed.length) parsed = parseCTC(text);
            if (!parsed.length) { toast(`No CTC resolution found in ${f.name}`, "info"); continue; }
            total += addParsed(parsed);
            if (ocr) toast("Read via OCR", "info");
          } catch (e) { toast(`${f.name}: ${e.message || "could not read"}`, "error"); }
        }
        toast(total ? `${total} resolution(s) extracted from ${list.length} file(s)` : "No resolutions found", total ? "success" : "info");
        draw();
      };
      // wire
      wireDrop($("#ctcDrop"), $("#ctcFile"), (files) => runImport(files));
      $("#ctcExtract").onclick = () => {
        const txt = $("#ctcText").value;
        if (!txt.trim()) { toast("Paste some CTC text first", "info"); return; }
        const parsed = parseCTC(txt);
        if (!parsed.length) { toast("No CTC resolution detected — is this a Certified True Copy?", "info"); return; }
        const n = addParsed(parsed); toast(n + " resolution(s) extracted", "success"); draw();
      };
      $("#ctcClear").onclick = () => { rows = []; state._ctcRows = rows; draw(); };
      $$("[data-ctc]").forEach(cb => cb.onchange = () => { rows[+cb.dataset.ctc].apply = cb.checked; });
      $$("[data-ctctitle]").forEach(inp => inp.oninput = () => { rows[+inp.dataset.ctctitle].title = inp.value; });
      $$("[data-ctcpre]").forEach(ta => ta.oninput = () => { rows[+ta.dataset.ctcpre].preamble = ta.value; });
      $$("[data-ctcres]").forEach(ta => ta.oninput = () => { rows[+ta.dataset.ctcres].resolution = ta.value; });
      $$("[data-ctctype]").forEach(sel => sel.onchange = () => { rows[+sel.dataset.ctctype].type = sel.value; });
    };
    state._ctcRows = rows; draw();
  }

  // Add a circular resolution to the firm's Resolution Master so it also shows in the
  // Resolutions section (deduped on ref / resolution text).
  function syncCRtoResolutionMaster(cr) {
    if (!cr || !cr.resolution || !cr.resolution.trim()) return;
    DB.resolutions = DB.resolutions || [];
    const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
    const exists = DB.resolutions.some(r => (cr.ref && r.crRef === cr.ref) || norm(r.body) === norm(cr.resolution));
    if (exists) return;
    const title = cr.subject && cr.subject.trim()
      ? cr.subject.trim()
      : (cr.ref ? `Circular Resolution ${cr.ref}` : "Circular Resolution");
    DB.resolutions.push({
      id: uid("res"), title, type: "Resolution", cat: "Circular Resolution",
      preamble: "", body: cr.resolution.trim(), crRef: cr.ref || "", crDate: cr.date || "",
      source: "Circular resolution", importedAt: nowISO(),
    });
  }
  function openCircularResolutionsModal(m, agId) {
    if (!can("editMeeting")) { toast("No permission", "error"); return; }
    const ag = m.agenda.find(a => a.id === agId);
    if (!ag) return;
    ag.circularResolutions = ag.circularResolutions || [];

    const draw = () => {
      const crs = ag.circularResolutions;
      const rows = crs.length ? crs.map((cr, i) => `
        <div class="agenda-item routine" style="margin-bottom:8px">
          <div class="ai-head">
            <span class="ai-no">${i + 1}.</span>
            <span class="ai-title">${esc(cr.ref ? `CR ${cr.ref}` : `Resolution ${i + 1}`)}${cr.date ? ` &middot; ${esc(cr.date)}` : ""}</span>
            <span class="ai-actions">
              <button class="btn btn-ghost btn-sm" data-cr-edit="${cr.id}">Edit</button>
              <button class="btn btn-ghost btn-sm" data-cr-del="${cr.id}">✕</button>
            </span>
          </div>
          ${cr.subject ? `<div class="ai-body"><b>${esc(cr.subject)}</b></div>` : ""}
          ${cr.resolution ? `<div class="ai-body" style="font-style:italic;max-height:72px;overflow:hidden;font-size:11px">${esc(cr.resolution.substring(0, 220))}${cr.resolution.length > 220 ? "…" : ""}</div>` : ""}
        </div>`).join("") : `<p class="muted" style="margin:8px 0">No circular resolutions added yet. Import from a document or add manually.</p>`;

      modal("Circular Resolutions", `
        <p class="hint">Attach the circular resolutions passed since the last Board Meeting. These appear in the minutes under this agenda item in the firm's format, and are added to your Resolution Master.</p>
        <div class="dropzone dz-inline" id="crDrop"><span class="dz-ico">⤒</span>Drag &amp; drop a resolutions document (or click) — <b>imported automatically</b>
          <div class="dz-sub">every circular resolution found is added straight away · .docx · .pdf (incl. scanned, via OCR) · .txt</div></div>
        <input type="file" id="crImportFile" accept=".docx,.pdf,.txt" hidden>
        <div style="margin:10px 0;display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-ghost btn-sm" id="crAddManual">＋ Add manually</button>
        </div>
        <div id="crImportStatus"></div>
        <div id="crList">${rows}</div>
      `, [{ label: "Done", cls: "btn-primary", act: () => { save(); closeModal(); render(); } }]);

      // Import from document (drag-drop OR click)
      const fileInput = $("#crImportFile");
      const handleCrFile = async (file) => {
        if (!file) return;
        const statusEl = $("#crImportStatus");
        if (statusEl) statusEl.innerHTML = `<p class="hint">Reading document…</p>`;
        try {
          const { text } = await extractDocText(file);
          const parsed = parseCRfromText(text);
          if (!parsed.length) {
            if (statusEl) statusEl.innerHTML = `<div class="login-error" style="display:block">No circular resolutions found. The document should contain text like "CIRCULAR RESOLUTION – 05/2025-26 DATED…"</div>`;
            return;
          }
          // Auto-import every resolution found (default: passed unanimously — editable per CR below).
          let added = 0, skipped = 0;
          parsed.forEach((cr) => {
            const dup = cr.ref && ag.circularResolutions.some(x => x.ref === cr.ref);
            if (dup) { skipped++; return; }
            const rec = { ...cr, passing: cr.passing || "unanimous", id: uid("cr") };
            ag.circularResolutions.push(rec); syncCRtoResolutionMaster(rec); added++;
          });
          save();
          audit("Circular resolutions imported", { entity: "Meeting", ref: m.number, newValue: added + " CR(s)" });
          draw();
          toast(`${added} circular resolution(s) imported${skipped ? ` (${skipped} already present)` : ""} — also added to the Resolution Master. Use Edit to set “by majority”.`, "success");
        } catch (e) {
          const statusEl2 = $("#crImportStatus");
          if (statusEl2) statusEl2.innerHTML = `<div class="login-error" style="display:block">${esc(e.message || "Could not read file")}</div>`;
        }
      };
      wireDrop($("#crDrop"), fileInput, (files) => handleCrFile(files[0]));   // handles click + drag-drop

      // Add manually
      const addBtn = $("#crAddManual");
      if (addBtn) addBtn.onclick = () => openCREditModal(m, ag, null);

      // Edit / delete
      $$("[data-cr-edit]").forEach(b => b.onclick = () => {
        const cr = ag.circularResolutions.find(x => x.id === b.dataset.crEdit);
        if (cr) openCREditModal(m, ag, cr);
      });
      $$("[data-cr-del]").forEach(b => b.onclick = () => {
        ag.circularResolutions = ag.circularResolutions.filter(x => x.id !== b.dataset.crDel);
        save(); draw();
      });
    };
    draw();
  }

  function openCREditModal(m, ag, cr) {
    const isNew = !cr;
    const val = cr || { ref: "", date: "", subject: "", resolution: "", passing: "unanimous" };
    modal(isNew ? "Add Circular Resolution" : "Edit Circular Resolution", `
      <div class="form-grid">
        <div class="field"><label>Reference No.</label><input id="cr_ref" value="${esc(val.ref)}" placeholder="e.g. 05/2025-26"></div>
        <div class="field"><label>Date passed</label><input id="cr_date" value="${esc(val.date)}" placeholder="e.g. 26th September 2025"></div>
        <div class="field"><label>Passed by circulation</label><select id="cr_passing"><option value="unanimous" ${val.passing !== "majority" ? "selected" : ""}>Unanimously</option><option value="majority" ${val.passing === "majority" ? "selected" : ""}>By majority</option></select></div>
        <div class="field full"><label>Subject / Heading</label><input id="cr_subject" value="${esc(val.subject)}" placeholder="Brief description of the resolution subject"></div>
        <div class="field full"><label class="req">Resolution text</label>
          <textarea id="cr_res" rows="7" placeholder="RESOLVED THAT…&#10;RESOLVED FURTHER THAT…">${esc(val.resolution)}</textarea>
          <span class="hint">Paste the full RESOLVED THAT… text exactly as it should appear in the minutes.</span>
        </div>
      </div>`, [
      { label: "Cancel", cls: "btn-ghost", act: () => openCircularResolutionsModal(m, ag.id) },
      { label: isNew ? "Add" : "Save", cls: "btn-primary", act: () => {
        const resolution = $("#cr_res").value.trim();
        if (!resolution) { toast("Resolution text is required", "error"); return; }
        const rec = { id: cr ? cr.id : uid("cr"), ref: $("#cr_ref").value.trim(), date: $("#cr_date").value.trim(), passing: $("#cr_passing").value, subject: $("#cr_subject").value.trim(), resolution };
        if (isNew) ag.circularResolutions.push(rec);
        else Object.assign(cr, rec);
        syncCRtoResolutionMaster(rec);
        save();
        audit(isNew ? "Circular resolution added" : "Circular resolution updated", { entity: "Meeting", ref: m.number, newValue: rec.ref || rec.subject });
        openCircularResolutionsModal(m, ag.id);
      } },
    ]);
  }

  function openResolutionPicker(m) {
    const picked = new Set();      // ids chosen across searches (persist while filtering)
    const draw = () => {
      const q = state._pickQ || "";
      const list = searchResolutions(q, 60);
      // Collapsed rows: tick to select; click the heading to preview the preamble + resolution.
      const opts = list.map(r => { const id = r._id || r.id;
        const np = r.noticePreamble || preambleOf(r);
        const mp = r.minutesPreamble || r.preamble || np;
        const bodyHtml = r.body ? resolutionParas(r.body) : `<p class="muted">Noting item — no resolution text.</p>`;
        return `<details class="agenda-item ${r.type === "Noting" ? "routine" : "special"}" style="margin-bottom:6px">
        <summary class="ai-head" style="cursor:pointer"><input type="checkbox" data-respick="${id}" ${picked.has(id) ? "checked" : ""}><span class="ai-title">${esc(r.title)}</span>
        <span class="badge ${r.type === "Noting" ? "blue" : "amber"}">${esc(r.type || "Resolution")}</span><span class="pill">${esc(r.cat || (r.builtin ? "built-in" : "imported"))}</span></summary>
        <div class="ai-body"><b>Notice preamble:</b>${preambleParas(np)}</div>
        ${mp && mp !== np ? `<div class="ai-body"><b>Minutes preamble:</b>${preambleParas(mp)}</div>` : ""}
        <div class="ai-body"><b>Resolution:</b>${bodyHtml}${resTablesHtml(r)}</div></details>`; }).join("")
        || `<div class="empty">No resolutions match “${esc(q)}”.</div>`;
      modal("Add from Resolution Master", `<p class="hint">Search and tick resolutions to add as agenda items; click a heading to preview it. The standard text becomes the draft resolution / preamble — edit afterwards as needed. ${allResolutions().length} resolutions available.</p>
        <div class="filters"><input id="pickSearch" placeholder="🔍 Search by keyword…" value="${esc(q)}" style="min-width:320px;flex:1"></div>
        <div style="max-height:380px;overflow:auto">${opts}</div>`, [
        { label: "Cancel", cls: "btn-ghost", act: closeModal },
        { label: "Add selected", cls: "btn-primary", act: () => {
          syncPicks();
          const chosen = [...picked].map(resById).filter(Boolean);
          if (!chosen.length) { toast("Nothing selected", "info"); return; }
          chosen.forEach(r => insertAgendaItem(m, { title: r.title, type: r.type === "Noting" ? "Routine" : "Special",
            preamble: preambleOf(r),
            noticePreamble: r.noticePreamble || r.preamble || "", minutesPreamble: r.minutesPreamble || r.preamble || "",
            resolution: r.type === "Noting" ? "" : r.body, resolutionTables: r.resolutionTables || [] }));
          renumberAgenda(m); audit("Agenda items added from master", { entity: "Meeting", ref: m.number, newValue: chosen.length + " item(s)" });
          save(); closeModal(); render(); toast(chosen.length + " item(s) added", "success");
        } },
      ], true);
      const syncPicks = () => $$("[data-respick]").forEach(cb => { if (cb.checked) picked.add(cb.dataset.respick); else picked.delete(cb.dataset.respick); });
      $("#pickSearch").oninput = debounce((e) => { syncPicks(); state._pickQ = e.target.value; draw(); const el = $("#pickSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200);
      $$("[data-respick]").forEach(cb => {
        cb.onclick = (e) => e.stopPropagation();      // ticking must not toggle the <details> preview
        cb.onchange = () => { if (cb.checked) picked.add(cb.dataset.respick); else picked.delete(cb.dataset.respick); };
      });
    };
    state._pickQ = ""; draw();
  }

  function openAttendanceModal(c, m) {
    if (!can("editMeeting")) { toast("No permission", "error"); return; }
    const rows = (m.attendance || []).map(a => { const d = director(c, a.directorId); if (!d) return ""; return `<tr>
      <td>${esc(d.name)}</td>
      <td><select data-att-status="${a.directorId}">
        <option value="present" ${a.present && !a.leave ? "selected" : ""}>Present</option>
        <option value="leave" ${a.leave ? "selected" : ""}>Leave of absence</option>
        <option value="absent" ${!a.present && !a.leave ? "selected" : ""}>Absent</option></select></td>
      <td><select data-att-mode="${a.directorId}"><option ${a.mode === "In person" ? "selected" : ""}>In person</option><option ${a.mode === "Through VC" ? "selected" : ""}>Through VC</option></select></td>
    </tr>`; }).join("");
    modal("Mark Attendance", `<div class="table-wrap"><table class="data"><thead><tr><th>Director / KMP</th><th>Status</th><th>Mode</th></tr></thead><tbody>${rows}</tbody></table></div>`, [
      { label: "Cancel", cls: "btn-ghost", act: closeModal },
      { label: "Save attendance", cls: "btn-primary", act: () => {
        $$("[data-att-status]").forEach(s => {
          const a = m.attendance.find(x => x.directorId === s.dataset.attStatus);
          a.present = s.value === "present"; a.leave = s.value === "leave";
        });
        $$("[data-att-mode]").forEach(s => { const a = m.attendance.find(x => x.directorId === s.dataset.attMode); a.mode = s.value; });
        audit("Attendance marked", { entity: "Meeting", ref: m.number }); save(); closeModal(); render(); toast("Attendance saved", "success");
      } },
    ]);
  }

  /* =================================================================
     15. EXPORT HELPERS (tables for PDF)
     ================================================================= */
  function auditTableHTML() {
    const rows = DB.audit.slice().reverse().slice(0, 400).map(a =>
      `<tr><td>${esc(fmtDateTime(a.ts))}</td><td>${esc(a.userName)} (${esc(a.userRole)})</td><td>${esc(a.action)}</td><td>${esc(a.entity)}</td><td>${esc(a.newValue || a.ref || "")}</td></tr>`).join("");
    return `<table><tr><th>When</th><th>User</th><th>Action</th><th>Entity</th><th>Detail</th></tr>${rows}</table>`;
  }
  function compTableHTML(m) {
    const c = getCompany(m.companyId);
    const rows = bmCompliance(m).map(ch => `<tr><td>${ch.status.toUpperCase()}</td><td>${esc(ch.title)}</td><td>${esc(ch.detail)}</td><td>${esc(ch.ref)}</td></tr>`).join("");
    return `<h2>${esc(c ? c.name : "")} — ${esc(m.number || "")} Compliance Check</h2><table><tr><th>Result</th><th>Check</th><th>Detail</th><th>Reference</th></tr>${rows}</table>`;
  }

  /* =================================================================
     15b. DOCUMENT IMPORT & AGENDA EXTRACTION (offline, in-browser)
        Reads .docx / .pdf (incl. scanned via OCR) / .xlsx / .txt with the
        vendored libraries — no network. Ported from the firm's Private
        Placement app, where the same stack is proven in production.
     ================================================================= */
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") throw new Error("nostream");
    const ds = new DecompressionStream("deflate-raw");
    const ab = await new Response(new Response(bytes).body.pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(ab);
  }
  function parseZip(arrayBuffer) {
    const dv = new DataView(arrayBuffer), u8 = new Uint8Array(arrayBuffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error("notzip");
    const cdOff = dv.getUint32(eocd + 16, true), cdCount = dv.getUint16(eocd + 10, true);
    const entries = []; let p = cdOff;
    for (let i = 0; i < cdCount; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), compSize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
      entries.push({ name, method, compSize, localOff });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { dv, u8, entries };
  }
  async function zipRead(zip, name) {
    const e = zip.entries.find(x => x.name === name); if (!e) return null;
    const lo = e.localOff;
    const nameLen = zip.dv.getUint16(lo + 26, true), extraLen = zip.dv.getUint16(lo + 28, true);
    const start = lo + 30 + nameLen + extraLen;
    const data = zip.u8.subarray(start, start + e.compSize);
    if (e.method === 0) return data.slice();
    if (e.method === 8) return await inflateRaw(data);
    throw new Error("zipmethod");
  }
  function xmlText(s) {
    return s.replace(/<\/w:p>/g, "\n").replace(/<\/w:tr>/g, "\n").replace(/<\/w:tc>/g, "\t")
      .replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#\d+;/g, " ");
  }
  // Locate the bundled vendor folder from the already-loaded pdf.min.js tag, so the
  // OCR / PDF-worker paths resolve whether vendor sits in this folder or one level up.
  function vendorBase() {
    const s = document.querySelector('script[src*="pdf.min.js"]');
    if (s && s.src) return s.src.replace(/[^/]*$/, "");
    return new URL("vendor/", location.href).href;
  }
  // Render a PDF page to a high-resolution binarised canvas for accurate OCR.
  // Target ~300 DPI; Otsu thresholding turns the greyscale into clean black-and-white,
  // which Tesseract handles far better than a grey-shaded image.
  async function renderPageForOcr(page, targetW) {
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(4.5, Math.max(3, (targetW || 3000) / v1.width));  // ~250–350 DPI
    const vp = page.getViewport({ scale });
    const cv = document.createElement("canvas"); cv.width = vp.width; cv.height = vp.height;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    try {
      const img = ctx.getImageData(0, 0, cv.width, cv.height), d = img.data;
      // Step 1: Convert to greyscale
      for (let i = 0; i < d.length; i += 4) {
        const g = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0;
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      // Step 2: Otsu thresholding — finds the optimal black/white cut-off from the
      // histogram so faint text and coloured backgrounds are handled automatically.
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) hist[d[i]]++;
      const total = cv.width * cv.height;
      let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
      let sumB = 0, wB = 0, maxVar = 0, thresh = 128;
      for (let t = 0; t < 256; t++) {
        wB += hist[t]; if (!wB) continue;
        const wF = total - wB; if (!wF) break;
        sumB += t * hist[t];
        const mB = sumB / wB, mF = (sum - sumB) / wF;
        const v = wB * wF * (mB - mF) * (mB - mF);
        if (v > maxVar) { maxVar = v; thresh = t; }
      }
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] >= thresh ? 255 : 0;
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
    } catch (e) { /* tainted canvas — leave as-is */ }
    return cv;
  }
  // Extract a PDF page-by-page: use each page's embedded text layer where present,
  // and OCR any page that has little/no extractable text (scanned / image-only).
  // Handles fully-digital, fully-scanned, and mixed PDFs uniformly.
  async function extractPdfSmart(buf, onProgress) {
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    const n = pdf.numPages, CAP = 100, pages = new Array(n + 1).fill("");
    const ocrTargets = [];
    // Phase 1 — extract embedded text layers, preserving line structure
    for (let p = 1; p <= n; p++) {
      try {
        const pg = await pdf.getPage(p);
        const tc = await pg.getTextContent();
        if (tc.items.length) {
          // Use the PDF's logical text-stream order (same approach as the Private Placement
          // app), keeping line breaks via pdf.js's per-item `hasEOL` flag. This avoids the
          // Y-coordinate regrouping that mis-ordered wrapped cells (e.g. a value rendered just
          // above its label) and the empty-string cell join that fused adjacent cells together
          // ("Registered AddressStage…"). Both corrupted MCA master-data imports.
          if (tc.items.some(it => it.hasEOL)) {
            const parts = []; let line = [];
            tc.items.forEach(it => {
              if (it.str) line.push(it.str);
              if (it.hasEOL) { if (line.length) parts.push(line.join(" ")); line = []; }
            });
            if (line.length) parts.push(line.join(" "));
            pages[p] = parts.join("\n").replace(/[ \t]+/g, " ").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{2,}/g, "\n").trim();
          } else {
            // Fallback for streams with no end-of-line markers: group by Y, sort left-to-right,
            // and join cells with a space (never empty, to avoid fusing cells).
            const rows = new Map();
            tc.items.forEach(it => {
              const y = Math.round(it.transform[5]);
              if (!rows.has(y)) rows.set(y, []);
              rows.get(y).push({ x: it.transform[4], str: it.str });
            });
            pages[p] = Array.from(rows.entries())
              .sort(([ya], [yb]) => yb - ya)
              .map(([, cells]) => cells.sort((a, b) => a.x - b.x).map(c => c.str).join(" "))
              .join("\n").replace(/[ \t]+/g, " ").trim();
          }
        }
      } catch (e) { /* ignore */ }
      if (pages[p].replace(/\s/g, "").length < 40) ocrTargets.push(p);
    }
    // Phase 2 — OCR for scanned / image-only pages
    let ocr = false;
    if (ocrTargets.length) {
      // This PDF (or some of its pages) is a scanned image with no embedded text → needs OCR.
      if (location.protocol === "file:") {
        // Chrome/Edge block web workers from loading scripts over file:// URLs.
        if (ocrTargets.length === n) {
          throw new Error(
            "This PDF is a scanned image, so it needs OCR — but OCR cannot run when the page is " +
            "opened directly from a file. Open the app through the Board Meeting Server " +
            "(double-click “Start Board Meeting Server.cmd”), then try the import again."
          );
        }
        // Mixed PDF — fall through and return the text-layer pages we did read.
      } else if (!window.Tesseract) {
        throw new Error(
          "The OCR engine could not load (vendor/tesseract/tesseract.min.js). " +
          "Check that the whole vendor/tesseract folder was copied to the server."
        );
      } else {
        const base = vendorBase() + "tesseract/";
        let worker;
        try {
          worker = window.Tesseract.createWorker({
            workerPath: base + "worker.min.js",
            corePath: base + "tesseract-core.wasm.js",
            langPath: base,
            workerBlobURL: false
          });
          await worker.load();
          await worker.loadLanguage("eng");
          await worker.initialize("eng");
        } catch (e) {
          if (worker) { try { await worker.terminate(); } catch (_) {} }
          throw new Error(
            "Could not start the OCR engine from " + base + " — " + (e && e.message || e) +
            ". Make sure worker.min.js, tesseract-core.wasm.js and eng.traineddata.gz are all " +
            "present in vendor/tesseract and reachable from the server."
          );
        }
        try {
          await worker.setParameters({
            preserve_interword_spaces: "1",
            tessedit_ocr_engine_mode: "1"   // LSTM_ONLY — neural-net engine, better accuracy
          });
        } catch (e) { /* older Tesseract build — continue with defaults */ }
        const todo = ocrTargets.slice(0, CAP);
        let ocrErr = null;
        for (let i = 0; i < todo.length; i++) {
          const p = todo[i];
          if (onProgress) onProgress(i + 1, todo.length);
          try {
            const cv = await renderPageForOcr(await pdf.getPage(p), 3000);
            const res = await worker.recognize(cv);
            if ((res.data.text || "").trim()) { pages[p] = res.data.text.trim(); ocr = true; }
            cv.width = cv.height = 0;
          } catch (e) { ocrErr = e; /* skip this page, remember why */ }
        }
        try { await worker.terminate(); } catch (e) {}
        // If OCR produced nothing at all but did run, surface the underlying reason.
        if (!ocr && ocrErr) {
          throw new Error("OCR ran but could not read any text — " + (ocrErr.message || ocrErr));
        }
        if (ocrTargets.length > todo.length)
          pages[n] += `\n[Note: OCR capped at ${CAP} pages — ${ocrTargets.length - todo.length} scanned page(s) skipped]`;
      }
    }
    return { text: pages.filter(s => s && s.trim()).join("\n").trim(), ocr };
  }
  // Returns { text } from any supported file. onProgress(p,total) fires during OCR.
  async function extractDocText(file, onProgress) {
    const name = (file.name || "").toLowerCase();
    if (/\.(txt|md|html?|csv|json)$/.test(name)) return { text: await file.text() };
    const buf = await file.arrayBuffer();
    if (/\.docx$/.test(name)) {
      if (window.mammoth) {
        try { const res = await window.mammoth.extractRawText({ arrayBuffer: buf }); if ((res.value || "").trim()) return { text: res.value }; }
        catch (e) { /* fall through */ }
      }
      const zip = parseZip(buf);
      return { text: xmlText(new TextDecoder().decode(await zipRead(zip, "word/document.xml") || new Uint8Array())) };
    }
    if (/\.xlsx?$/.test(name) && window.XLSX) {
      const wb = window.XLSX.read(buf, { type: "array" }); const parts = [];
      wb.SheetNames.forEach(sn => { const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, blankrows: false, defval: "" }); parts.push(rows.map(r => r.join(" ")).join("\n")); });
      return { text: parts.join("\n") };
    }
    if (/\.pdf$/.test(name)) {
      if (!window.pdfjsLib) throw new Error("The PDF engine could not load (vendor/pdf.min.js).");
      return await extractPdfSmart(buf, onProgress);   // propagate the real reason if OCR fails
    }
    return { text: await file.text() };
  }
  // Rich-HTML extraction for the "Use as template" flow — preserves the document's FORMAT
  // (bold, headings, tables). Only .docx (via mammoth) and .html carry formatting; PDFs/txt
  // return "" so the caller falls back to plain-text re-pointing.
  async function extractDocHtml(file) {
    const name = (file.name || "").toLowerCase();
    try {
      if (/\.docx$/.test(name) && window.mammoth) {
        // mammoth loses two things the firm's documents rely on: (a) paragraph ALIGNMENT, so a
        // centred letterhead/heading block came back left-aligned and was then justified on
        // export, and (b) EMPTY paragraphs — the blank LINES the firm drafts with (43 of 44 were
        // dropped from the reference document), which left the output with no spacing at all.
        // Tag alignment onto the app's own .doc-center / .doc-right classes, and give an empty
        // paragraph a non-breaking space so it survives as a real blank line.
        const opts = { styleMap: ["p[style-name='AppCenter'] => p.doc-center:fresh", "p[style-name='AppRight'] => p.doc-right:fresh"] };
        try {
          if (window.mammoth.transforms && window.mammoth.transforms.paragraph) {
            const paraText = (pg) => {
              let out = "";
              const walk = (n) => { if (!n) return; if (n.type === "text") out += n.value || ""; (n.children || []).forEach(walk); };
              (pg.children || []).forEach(walk);
              return out;
            };
            const NBSP_RUN = { type: "run", children: [{ type: "text", value: " " }] };
            opts.transformDocument = window.mammoth.transforms.paragraph(pg => {
              let q = pg;
              if (q && !paraText(q).trim()) q = Object.assign({}, q, { children: [NBSP_RUN] });   // keep the blank line
              if (q && q.alignment === "center") q = Object.assign({}, q, { styleId: "AppCenter", styleName: "AppCenter" });
              else if (q && q.alignment === "right") q = Object.assign({}, q, { styleId: "AppRight", styleName: "AppRight" });
              return q;
            });
          }
        } catch (e) { /* formatting fidelity is a nicety — fall through without it */ }
        let res = null;
        try { res = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, opts); }
        catch (e) { res = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }); }
        if ((res.value || "").trim()) return res.value;
      }
      if (/\.html?$/.test(name)) return await file.text();
    } catch (e) { /* fall back to plain text */ }
    return "";
  }

  // Verbs that typically open an agenda item, used as a fallback splitter.
  // Verbs that open an agenda item ("To consider…", "To approve…").
  const AGENDA_VERBS = "consider|approve|adopt|note|grant|confirm|take|transact|appoint|re-?appoint|authori[sz]e|fix|review|ratify|discuss|receive|elect|declare|recommend|allot|issue|open|close|borrow|invest|sanction|accept|convene|regulari[sz]e|read|place|table|ascertain|seek";
  // Noun-phrase heads that also begin agenda items ("Appointment of…", "Convening of…").
  const AGENDA_HEADS = "appointment|re-?appointment|convening|authori[sz]ation|authori[sz]e|approval|adoption|ratification|consideration|opening|closing|allotment|issuance|issue|grant|election|resignation|change|noting|declaration|payment|creation|modification|satisfaction|reconstitution|review";
  const AGENDA_VERB_RE = new RegExp("^to\\s+(?:" + AGENDA_VERBS + ")\\b", "i");
  const AGENDA_HEAD_RE = new RegExp("^(?:" + AGENDA_HEADS + ")\\b", "i");
  // Lines that are NOT agenda items (notice boilerplate, addresses, links, sign-off…).
  const AGENDA_BOILER = /(notice is hereby given|shorter notice|the agenda along with|agenda.*enclosed|draft.*resolutions.*enclosed|kindly make it|requested to make it|unable to attend|for and on behalf|by order of the board|video conferenc|meeting id|passcode|enclosure|deemed venue|registered office of the company (situated|at)|^to,?$|the board of director|^dear |^date\b|^day\b|^time\b|^mode\b|^venue\b|^place\b|\bdin\b|^address|teams\.microsoft|https?:|^sl\.?\s*no|page no|^agenda (number|points?)$|detailed notes|notes? on agenda|board of directors:|special invitees|present:)/i;

  function classifyAgenda(t) {
    return /leave of absence|confirm.*minutes|minutes of the (previous|last)|take note of (the )?minutes|disclosure of interest|\bmbp.?1\b|annual declaration|ascertain quorum|\bquorum\b|appoint.*chair|election of (the )?chair|chairperson of the meeting|circular resolution|any other (matter|business)/i.test(t) ? "Routine" : "Special";
  }
  // Does this line look like an actual agenda item?
  function isAgendaItem(s) {
    s = String(s || "").trim();
    if (s.length < 5 || s.length > 320) return false;
    if (AGENDA_BOILER.test(s)) return false;
    if (/^[\d.\)\(ivxlcdm\s\-–•]+$/i.test(s)) return false;
    if (/^[a-e]\.\s*(routine|special|other)\s+matters/i.test(s)) return false;
    return AGENDA_VERB_RE.test(s) || AGENDA_HEAD_RE.test(s) || /\bany other (matter|business)\b/i.test(s);
  }
  // Strip a leading list marker (1. / 2) / (3) / iv. / a.) and trailing page no / dots.
  function stripMarker(s) {
    return String(s || "")
      .replace(/^[\s\-–•]*(?:\d{1,2}|[ivxlcdm]+|[a-z])[\.\)]\s*/i, "")
      .replace(/^[\s\-–•:.]+/, "").replace(/\s+\d{1,3}$/, "").replace(/\s*\.\s*$/, "")
      .replace(/\s+/g, " ").trim();
  }
  // (Legacy — superseded by the authoritative extractAgendaItems below.)
  function extractAgendaItems_legacy(text) {
    let t = (text || "").replace(/\r/g, "").replace(/ /g, " ").replace(/[ \t]+/g, " ");
    // Focus on the business/agenda section, if present.
    const startM = t.match(/following\s+business[:\-\s]*/i) || t.match(/\bagenda\b[:\-\s]*/i) || t.match(/(ordinary|special)\s+business[:\-\s]*/i);
    let body = startM ? t.slice(startM.index + startM[0].length) : t;
    const endM = body.match(/(by\s+order\s+of\s+the\s+board|for\s+and\s+on\s+behalf|yours\s+faithfully|\bnotes?\s*:|\bplace\s*:|\bdate\s*:\s*\d)/i);
    if (endM && endM.index > 20) body = body.slice(0, endM.index);
    // Segment on numbered markers ("1." / "2)" / "Item No. 3").
    let seg = body
      .replace(/\bItem\s*No\.?\s*(\d{1,2})\s*[:.\-]?/gi, (x, n) => "")
      .replace(/(?:^|[\s;.])(\d{1,2})[\.\)]\s+(?=[A-Z(]|[Tt]o\b)/g, () => "");
    let parts = seg.split("").map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    let items = parts.filter(p => p.length >= 6);
    // Fallback: split on agenda verbs if numbering wasn't detected.
    if (items.length < 2) {
      const vRe = new RegExp("(?=\\b[Tt]o\\s+(?:" + AGENDA_VERBS + ")\\b)");
      items = body.split(vRe).map(s => s.replace(/\s+/g, " ").trim()).filter(s => s.length >= 6);
    }
    const seen = new Set(), out = [];
    items.forEach(raw => {
      let title = raw.replace(/^[\-–•\s]+/, "").replace(/[\s.;:]+$/, "").trim();
      if (title.length > 260) {                       // trim an over-captured blob at a clause boundary
        const cut = title.slice(0, 260); const lastDot = cut.lastIndexOf(". ");
        title = (lastDot > 60 ? cut.slice(0, lastDot) : cut) + "…";
      }
      if (title.length < 6 || /^[\d\W]+$/.test(title)) return;
      const key = title.toLowerCase().replace(/\W+/g, " ").trim().slice(0, 45);
      if (seen.has(key)) return; seen.add(key);
      out.push({ title, type: classifyAgenda(title), apply: true });
    });
    return out;
  }

  // Import-from-document modal: extract agenda headings → review → add to a meeting.
  // Extracts agenda titles AND preamble + resolution from the Detailed Notes section.
  function extractAgendaItems(text) {
    let t = String(text || "").replace(/ /g, " ").replace(/\r/g, "").replace(/[ \t]+/g, " ");
    // 1) Split into agenda-list and detailed-notes sections.
    const notesM = t.match(/detailed notes to agenda|notes on agenda|notes? to agenda/i);
    let listPart = notesM ? t.slice(0, notesM.index) : t;
    let notesPart = notesM ? t.slice(notesM.index + notesM[0].length) : "";
    // 1a) Isolate the business / agenda-list region within listPart.
    const startM = listPart.match(/to transact the following business[^:]*:|following business[^:]*:|to transact the following|\bagenda items\b|\b(ordinary|special)\s+business\b/i);
    let body = startM ? listPart.slice(startM.index + startM[0].length) : listPart;
    const endM = body.match(/the agenda along with|agenda[^.]*?enclosed herewith|for and on behalf|by order of the board|video conferencing may be accessed|kindly make it convenient|yours faithfully|enclosure\s*:/i);
    if (endM && endM.index > 8) body = body.slice(0, endM.index);
    // 2) Prefer the document's own line / paragraph structure (docx & most text).
    let items = body.split(/\n+/).map(stripMarker).filter(isAgendaItem);
    // 3) Flattened text (some PDFs): split on numbered markers, else on capitalised item openings.
    if (items.length < 2) {
      const numbered = (body.match(/\b\d{1,2}[\.\)]\s+[A-Z(]/g) || []).length >= 2;
      const splitRe = numbered
        ? /(?=\b\d{1,2}[\.\)]\s+[A-Z(])/g
        : new RegExp("(?=\\b[Tt]o\\s+(?:" + AGENDA_VERBS + ")\\b|\\b(?:Appointment|Re-?appointment|Convening|Authori[sz]ation|Approval|Adoption|Ratification|Allotment|Opening|Closing|Election|Resignation|Issuance|Noting)\\b|[Aa]ny other (?:matter|business))", "g");
      items = body.split(splitRe).map(stripMarker).filter(isAgendaItem);
    }
    // 4) De-duplicate, cap length, classify.
    const seen = new Set(), out = [];
    items.forEach(title => {
      if (title.length > 300) { const cut = title.slice(0, 300); const d = cut.lastIndexOf(". "); title = (d > 50 ? cut.slice(0, d) : cut) + "…"; }
      const key = title.toLowerCase().replace(/\W+/g, " ").trim().slice(0, 50);
      if (!key || seen.has(key)) return; seen.add(key);
      out.push({ title, type: classifyAgenda(title), apply: true, preamble: "", resolution: "" });
    });
    // 5) Pull each item's preamble + RESOLVED text from the "Notes to Agenda" section using the
    //    robust block parser (same one record-past uses), and match each note block to the closest
    //    agenda title by shared significant words. Handles notes headed by the CAPS subject (not
    //    just "Agenda Point N"), which the old split missed — so preambles/resolutions were lost.
    if (out.length) {
      const notesSrc = (notesPart && notesPart.trim().length > 40) ? notesPart : t;
      const sig = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length > 4);
      let blocks = [];
      try { blocks = parseResolutionBlocks(notesSrc) || []; } catch (e) { blocks = []; }
      blocks.forEach(b => {
        if (!b.preamble && !b.resolution) return;
        const bw = sig(b.title);
        let best = null, bestScore = 0;
        out.forEach(r => { const rw = sig(r.title); const shared = rw.filter(w => bw.includes(w)).length; if (shared > bestScore) { bestScore = shared; best = r; } });
        if (best && bestScore >= 2) {
          if (b.preamble && !best.preamble) best.preamble = b.preamble;
          if (b.resolution && !best.resolution) best.resolution = b.resolution;
        }
      });
    }
    // 6) NOTES-ONLY document (a separate "Notes to Agenda" file with "ITEM NO. N" headings and no
    //    agenda list) → build the items directly from the resolution blocks.
    if (!out.length) {
      const src = t.replace(/ITEM\s+NO\.?\s*\d+\s*:?/gi, " ");
      let blocks = [];
      try { blocks = parseResolutionBlocks(src) || []; } catch (e) { blocks = []; }
      const seen2 = new Set();
      blocks.forEach(b => {
        const title = String(b.title || "").replace(/[\s:.\-–—]+$/, "").trim();
        if (title.length < 6) return;
        const key = title.toLowerCase().replace(/\W+/g, " ").trim().slice(0, 50);
        if (seen2.has(key)) return; seen2.add(key);
        out.push({ title, type: classifyAgenda(title), apply: true, preamble: b.preamble || "", resolution: b.resolution || "" });
      });
    }
    return out;
  }

  // Attach any table found in the uploaded documents' HTML (e.g. a signatory / specimen table inside
  // a resolution) to the matching extracted agenda row, so the general import keeps tables too — like
  // the CTC import. Matched by significant-word overlap between the table's resolution title and the row.
  function attachImportTables(rows, htmls) {
    if (!rows || !rows.length || !htmls || !htmls.length) return;
    const sig = s => new Set(String(s || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 4));
    const rich = [];
    htmls.forEach(h => { try { parseResolutionBlocksRich(h).forEach(it => { if (it.tables && it.tables.length) rich.push(it); }); } catch (e) { /* best-effort */ } });
    rich.forEach(ri => {
      const rw = sig(ri.title); let best = null, bestScore = 0;
      rows.forEach(row => { const rs = sig(row.title); let n = 0; rw.forEach(w => { if (rs.has(w)) n++; }); if (n > bestScore) { bestScore = n; best = row; } });
      if (best && bestScore >= 2) best.resolutionTables = (best.resolutionTables || []).concat(ri.tables);
    });
  }
  function openImportAgendaModal(m) {
    if (!can("editMeeting")) { toast("You don't have permission to edit this meeting", "error"); return; }
    let rows = state._impRows || [];
    let srcAll = "";                                        // combined text of the uploaded/pasted docs (for CR capture)
    const draw = () => {
      const list = rows.length ? rows.map((r, i) => `<div class="agenda-item ${r.type === "Special" ? "special" : "routine"}" style="margin-bottom:6px">
        <div class="ai-head">
          <input type="checkbox" data-imp="${i}" ${r.apply ? "checked" : ""}>
          <input class="imp-title" data-imptitle="${i}" value="${esc(r.title)}" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12.5px">
          <select data-imptype="${i}" style="padding:5px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text)">
            <option ${r.type === "Routine" ? "selected" : ""}>Routine</option><option ${r.type === "Special" ? "selected" : ""}>Special</option></select>
        </div>
        ${r.preamble || r.resolution || (r.resolutionTables || []).length ? `<div class="ai-body" style="font-size:11px;color:var(--text-soft)">${r.preamble ? '<span style="color:var(--green)">✓ preamble</span> ' : ''}${r.resolution ? '<span style="color:var(--green)">✓ resolution</span> ' : ''}${(r.resolutionTables || []).length ? `<span style="color:var(--green)">📊 ${r.resolutionTables.length} table(s)</span>` : ''} extracted</div>` : ""}
        </div>`).join("")
        : `<p class="muted">No agenda items detected yet. Upload or paste a Notice / Agenda above. You can also add rows manually after extraction.</p>`;
      modal("Import agenda from a document", `
        <p class="hint">Upload the <b>Notice &amp; Agenda</b> (Word / PDF — scanned PDFs are read via OCR) or paste its text. If the company keeps the <b>Notice</b> and the <b>Notes to Agenda</b> as separate files, upload <b>both together</b> — they're merged. The agenda headings (with their preamble &amp; draft resolution) are extracted for review; tick the ones to add. Any <b>circular resolution</b> in the notice is captured automatically into the minutes.</p>
        <div class="dropzone dz-inline" id="impDrop"><span class="dz-ico">⤒</span>Drag &amp; drop the Notice and/or Notes to Agenda (or click) — multiple files allowed
          <div class="dz-sub">.docx · .pdf (incl. scanned, via OCR) · .xlsx · .txt</div></div>
        <input type="file" id="impFile" accept=".txt,.md,.html,.htm,.csv,.docx,.pdf,.xlsx,.xls" multiple hidden>
        <textarea id="impText" placeholder="…or paste the Notice / Agenda text here, then click Extract" style="width:100%;min-height:110px;margin-top:8px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)"></textarea>
        <div class="flex" style="margin-top:8px"><button class="btn btn-ghost btn-sm" id="impExtract">⚙ Extract from text</button>
          <button class="btn btn-ghost btn-sm" id="impAddRow">+ Add row</button>
          <span class="muted" id="impCount">${rows.length ? rows.length + " item(s) detected" : ""}</span></div>
        <div class="divider"></div>
        <label class="flex"><input type="checkbox" id="impReplace"> Replace existing agenda (otherwise append)</label>
        <div id="impList" style="margin-top:10px;max-height:300px;overflow:auto">${list}</div>
      `, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._impRows = null; closeModal(); } },
        { label: "Add to meeting", cls: "btn-ghost", act: () => commit(false) },
        { label: "Add & draft Minutes", cls: "btn-primary", act: () => commit(true) },
      ], true);
      const commit = (toMinutes) => {
        syncRows();
        const picked = rows.filter(r => r.apply && r.title.trim());
        if (!picked.length) { toast("Nothing selected to add", "info"); return; }
        if ($("#impReplace").checked) m.agenda = [];
        // Skip any item the agenda already has (same routine kind or same title) — no repeats.
        let added = 0, skipped = 0;
        picked.forEach(r => {
          if (agendaHasSimilar(m, r.title.trim())) { skipped++; return; }
          insertAgendaItem(m, { title: r.title.trim(), type: r.type, preamble: r.preamble || "", resolution: r.resolution || "", resolutionTables: r.resolutionTables || [] }); added++;
        });
        // Capture any CIRCULAR RESOLUTION present in the notice and attach it to the meeting's
        // "circular resolutions" agenda item — so it flows into the minutes without a separate upload.
        let crAdded = 0;
        try {
          const crs = parseCRfromText(srcAll || "");
          if (crs.length) {
            let ci = (m.agenda || []).find(a => routineKind(a.title) === "circular");
            if (!ci) { insertAgendaItem(m, { title: "To take note of the circular resolutions passed since the last Board Meeting", type: "Routine" }); ci = (m.agenda || []).find(a => routineKind(a.title) === "circular"); }
            if (ci) {
              ci.circularResolutions = ci.circularResolutions || [];
              crs.forEach(cr => {
                if (cr.ref && ci.circularResolutions.some(x => x.ref === cr.ref)) return;   // already present — don't duplicate
                const rec = { ...cr, passing: cr.passing || "unanimous", id: uid("cr") };
                ci.circularResolutions.push(rec); syncCRtoResolutionMaster(rec); crAdded++;
              });
            }
          }
        } catch (e) { /* CR capture is best-effort */ }
        audit("Agenda imported from document", { entity: "Meeting", ref: m.number, newValue: added + " item(s)" + (crAdded ? ", " + crAdded + " CR(s)" : "") });
        state._impRows = null; save(); closeModal();
        toast(added + " agenda item(s) added" + (crAdded ? `; ${crAdded} circular resolution(s) captured` : "") + (skipped ? `; ${skipped} already present (skipped)` : ""), "success");
        if (toMinutes) go("meetingDetail", { meetingId: m.id, meetingTab: "drafting", docType: "minutes" });
        else render();
      };
      // wire
      wireDrop($("#impDrop"), $("#impFile"), (files) => runImport(files));
      $("#impExtract").onclick = () => { const txt = $("#impText").value; if (!txt.trim()) { toast("Paste some text first", "info"); return; } srcAll = txt; rows = extractAgendaItems(txt); state._impRows = rows; toast(rows.length + " item(s) detected", rows.length ? "success" : "info"); draw(); };
      $("#impAddRow").onclick = () => { syncRows(); rows.push({ title: "", type: "Routine", apply: true }); state._impRows = rows; draw(); };
      $$("[data-imp]").forEach(cb => cb.onchange = () => { rows[+cb.dataset.imp].apply = cb.checked; });
      $$("[data-imptitle]").forEach(inp => inp.oninput = () => { rows[+inp.dataset.imptitle].title = inp.value; });
      $$("[data-imptype]").forEach(sel => sel.onchange = () => { rows[+sel.dataset.imptype].type = sel.value; });
    };
    const syncRows = () => {
      $$("[data-imptitle]").forEach(inp => { if (rows[+inp.dataset.imptitle]) rows[+inp.dataset.imptitle].title = inp.value; });
      $$("[data-imptype]").forEach(sel => { if (rows[+sel.dataset.imptype]) rows[+sel.dataset.imptype].type = sel.value; });
      $$("[data-imp]").forEach(cb => { if (rows[+cb.dataset.imp]) rows[+cb.dataset.imp].apply = cb.checked; });
    };
    const runImport = async (fileList) => {
      const arr = Array.from(fileList || []); if (!arr.length) return;
      toast(arr.length > 1 ? `Reading ${arr.length} documents…` : "Reading document…", "info");
      try {
        let anyOcr = false; const parts = []; const htmls = [];
        for (const file of arr) {
          const { text, ocr } = await extractDocText(file, (p, total) => toast(`OCR: reading page ${p} of ${total}…`, "info"));
          if (ocr) anyOcr = true;
          if (text && text.trim()) parts.push(text);
          try { const h = await extractDocHtml(file); if (h && /<table/i.test(h)) htmls.push(h); } catch (e) { /* html is best-effort */ }
        }
        if (!parts.length) { toast("Couldn't read any text from those files", "error"); return; }
        srcAll = parts.join("\n\n");                        // merge Notice + Notes-to-Agenda if uploaded together
        rows = extractAgendaItems(srcAll); state._impRows = rows;
        attachImportTables(rows, htmls);                    // keep any table (e.g. signatory/specimen) in the right item
        const withContent = rows.filter(r => r.preamble || r.resolution).length;
        const withTables = rows.filter(r => (r.resolutionTables || []).length).length;
        toast((anyOcr ? "OCR read · " : "") + rows.length + " item(s) detected" + (withContent ? `; ${withContent} with preamble/resolution` : "") + (withTables ? `; ${withTables} with table(s)` : ""), rows.length ? "success" : "info");
        draw();
      } catch (e) { toast(e.message || "Could not read the document", "error"); }
    };
    state._impRows = rows; draw();
  }

  /* =================================================================
     15c. UPDATE A PACK — format-preserving .docx find → replace
        Edits an existing Word pack in place (re-points names / dates /
        numbers) WITHOUT altering its formatting or style: it rewrites the
        text inside the document's own XML and re-zips, so fonts, layout,
        tables, headers and footers are untouched. Fully offline.
     ================================================================= */
  const _dec = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const _enc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const _ensureSpace = (open) => /xml:space=/.test(open) ? open : open.replace(/>$/, ' xml:space="preserve">');

  function replaceDocXml(xml, pairs) {
    let count = 0;
    const sorted = pairs.filter(p => p.old).slice().sort((a, b) => b.old.length - a.old.length);
    // Pass A — replace within a single <w:t> run (preserves all formatting).
    xml = xml.replace(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g, (m, open, inner, close) => {
      let dec = _dec(inner), changed = false;
      sorted.forEach(p => { if (dec.includes(p.old)) { const parts = dec.split(p.old); count += parts.length - 1; dec = parts.join(p.neu); changed = true; } });
      return changed ? `${_ensureSpace(open)}${_enc(dec)}${close}` : m;
    });
    // Pass B — for matches split across runs, merge a paragraph's runs into the first.
    xml = xml.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (para) => {
      const tNodes = [...para.matchAll(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g)];
      if (tNodes.length < 2) return para;
      const full = tNodes.map(m => _dec(m[2])).join("");
      let repl = full, did = false;
      sorted.forEach(p => { if (repl.includes(p.old)) { const parts = repl.split(p.old); count += parts.length - 1; repl = parts.join(p.neu); did = true; } });
      if (!did) return para;
      let i = 0;
      return para.replace(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g, (m, open, inner, close) =>
        i++ === 0 ? `${_ensureSpace(open)}${_enc(repl)}${close}` : `${open}${close}`);
    });
    return { xml, count };
  }
  function crc32(buf) {
    let crc = ~0;
    for (let i = 0; i < buf.length; i++) { crc ^= buf[i]; for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); }
    return (~crc) >>> 0;
  }
  // Minimal ZIP writer (stored / no compression — valid and Office-readable).
  function buildZip(files, mime) {
    const enc = new TextEncoder();
    const u16 = (n) => [n & 0xFF, (n >> 8) & 0xFF];
    const u32 = (n) => [n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF];
    const local = [], central = []; let offset = 0;
    files.forEach(f => {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const lh = [].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      local.push(new Uint8Array(lh), name, data);
      const cd = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset));
      central.push(new Uint8Array(cd), name);
      offset += lh.length + name.length + data.length;
    });
    const cdStart = offset; let cdSize = 0; central.forEach(c => cdSize += c.length);
    const eocd = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(cdStart), u16(0)));
    const all = [...local, ...central, eocd];
    const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
    let p = 0; all.forEach(a => { out.set(a, p); p += a.length; });
    return new Blob([out], { type: mime || "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }
  async function docxReplace(arrayBuffer, pairs) {
    const zip = parseZip(arrayBuffer); const files = []; let count = 0;
    const sorted = pairs.filter(p => p.old).slice().sort((a, b) => b.old.length - a.old.length);
    for (const e of zip.entries) {
      let data = await zipRead(zip, e.name);
      if (!data) continue;
      if (/^word\/(document|header\d*|footer\d*)\.xml$/.test(e.name)) {
        const r = replaceDocXml(new TextDecoder().decode(data), pairs);
        count += r.count; data = new TextEncoder().encode(r.xml);
      } else if (/\.(mht|mhtml|html?)$/i.test(e.name)) {
        // altChunk packs (e.g. exported by this app) keep text as embedded HTML.
        let txt = new TextDecoder().decode(data), changed = false;
        sorted.forEach(p => { if (txt.includes(p.old)) { const parts = txt.split(p.old); count += parts.length - 1; txt = parts.join(p.neu); changed = true; } });
        if (changed) data = new TextEncoder().encode(txt);
      }
      files.push({ name: e.name, data });
    }
    return { blob: buildZip(files), count };
  }

  function meetingValues(m) {
    const c = getCompany(m.companyId) || {};
    const seq = parseInt(String(m.number || "").match(/\d+/) || 0, 10);
    return { company: c.name, cin: c.cin, regd: c.regdOffice, chairman: directorName(c, m.chairmanId),
      number: m.number, ordinal: ordinalMeeting(c, m) + " Meeting", numOrdinal: seq ? ordinal(seq) + " Meeting" : "",
      venue: m.venue, time: m.startTime, fy: m.fy || fyOf(m.date),
      dateLong: fmtDateLong(m.date), dateShort: fmtDate(m.date), dateISO: m.date, day: dayName(m.date), noticeLong: fmtDateLong(m.noticeDate) };
  }
  function buildMeetingPairs(src, tgt) {
    const a = meetingValues(src), b = meetingValues(tgt), pairs = [];
    const P = (o, n) => { if (o && n && String(o).trim() && String(o) !== String(n)) pairs.push({ old: String(o), neu: String(n) }); };
    P(a.company, b.company); P(a.cin, b.cin); P(a.regd, b.regd); P(a.chairman, b.chairman);
    P(a.number, b.number); P(a.numOrdinal, b.numOrdinal); P(a.ordinal, b.ordinal); P(a.venue, b.venue); P(a.time, b.time); P(a.fy, b.fy);
    P(a.dateLong, b.dateLong); P(a.dateShort, b.dateShort); P(a.dateISO, b.dateISO); P(a.day, b.day); P(a.noticeLong, b.noticeLong);
    const seen = new Set();
    return pairs.filter(p => seen.has(p.old) ? false : (seen.add(p.old), true));
  }

  function openUpdatePackModal(tgt) {
    if (!can("draft")) { toast("You don't have drafting rights", "error"); return; }
    const candidates = DB.meetings.filter(x => x.id !== tgt.id);
    let srcId = state._upSrc || (candidates[0] && candidates[0].id) || "";
    let pairs = state._upPairs || (srcId ? buildMeetingPairs(getMeeting(srcId), tgt) : []);
    let fileBuf = null, fileName = "";
    const draw = () => {
      const pairRows = pairs.length ? pairs.map((p, i) => `<div class="flex" data-uprow="${i}" style="gap:6px;margin-bottom:5px">
        <input class="up-old" value="${esc(p.old)}" placeholder="old text in the pack" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12px">
        <span class="muted">→</span>
        <input class="up-new" value="${esc(p.neu)}" placeholder="new value" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface-2);color:var(--text);font-size:12px">
        <button class="icon-btn" data-updel="${i}" title="Remove" style="width:30px;height:30px;font-size:14px">✕</button></div>`).join("")
        : `<p class="muted">Pick a source meeting to auto-build the replacements, or add rows manually.</p>`;
      modal("Update an existing pack (keep its formatting)", `
        <p class="hint">Upload a previous <b>Word (.docx)</b> pack. The text inside its own XML is re-pointed to <b>${esc((getCompany(tgt.companyId)||{}).name || "this client")} — ${esc(tgt.number || "this meeting")}</b>, so fonts, layout, tables, headers and footers are preserved. (PDF can't be edited in place — convert to Word first.)</p>
        <div class="dropzone dz-inline" id="upDrop"><span class="dz-ico">⤒</span>${fileName ? "Loaded: <b>" + esc(fileName) + "</b> — drop another to replace" : "Drag &amp; drop the .docx pack, or click to upload"}
          <div class="dz-sub">.docx only</div></div>
        <input type="file" id="upFile" accept=".docx" hidden>
        <div class="flex" style="margin:10px 0"><label class="muted">Old values from:</label>
          <select id="upSrc" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:12px">
            ${candidates.length ? candidates.map(x => { const c = getCompany(x.companyId); return `<option value="${x.id}" ${x.id === srcId ? "selected" : ""}>${esc(c ? c.name : "")} — ${esc(x.number || "")}</option>`; }).join("") : `<option value="">(no other meeting)</option>`}
          </select>
          <button class="btn btn-ghost btn-sm" id="upAddRow">+ Row</button></div>
        <div style="font-size:12px;font-weight:600;color:var(--text-soft);margin-bottom:6px">Find → Replace <span class="hint">(auto-built; edit freely)</span></div>
        <div id="upPairs" style="max-height:240px;overflow:auto">${pairRows}</div>
      `, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._upSrc = state._upPairs = null; closeModal(); } },
        { label: "Update & download .docx", cls: "btn-primary", act: async () => {
          sync();
          if (!fileBuf) { toast("Upload the .docx pack first", "error"); return; }
          const use = pairs.filter(p => p.old.trim());
          if (!use.length) { toast("Add at least one find → replace pair", "error"); return; }
          try {
            const { blob, count } = await docxReplace(fileBuf, use);
            const base = (fileName || "pack").replace(/\.docx$/i, "");
            downloadBlob(base + "_updated.docx", blob);
            audit("Pack updated (format-preserving)", { entity: "Drafting", ref: tgt.number, newValue: count + " replacement(s)" });
            state._upSrc = state._upPairs = null; closeModal();
            toast(count + " replacement(s) made — downloaded updated .docx", "success");
          } catch (e) { toast("Could not update the pack: " + (e.message || e), "error"); }
        } },
      ], true);
      const sync = () => { $$("[data-uprow]").forEach(r => { const i = +r.dataset.uprow; if (pairs[i]) { pairs[i].old = r.querySelector(".up-old").value; pairs[i].neu = r.querySelector(".up-new").value; } }); };
      wireDrop($("#upDrop"), $("#upFile"), async (files) => {
        const f = files[0]; if (!f) return;
        if (!/\.docx$/i.test(f.name)) { toast("Please upload a .docx file", "error"); return; }
        fileBuf = await f.arrayBuffer(); fileName = f.name; toast("Pack loaded — review the replacements, then update", "success"); draw();
      });
      $("#upSrc").onchange = (e) => { sync(); srcId = e.target.value; pairs = srcId ? buildMeetingPairs(getMeeting(srcId), tgt) : []; state._upPairs = pairs; draw(); };
      $("#upAddRow").onclick = () => { sync(); pairs.push({ old: "", neu: "" }); state._upPairs = pairs; draw(); };
      $$("[data-updel]").forEach(b => b.onclick = () => { sync(); pairs.splice(+b.dataset.updel, 1); state._upPairs = pairs; draw(); });
    };
    state._upPairs = pairs; draw();
  }

  // Plain longest-first string replacement (for re-pointing details in text).
  function applyPairs(text, pairs) {
    (pairs || []).slice().sort((a, b) => (b.old || "").length - (a.old || "").length).forEach(p => { if (p.old) text = text.split(p.old).join(p.neu); });
    return text;
  }
  // Take an uploaded Notice's text, swap its agenda block for THIS meeting's agenda,
  // and re-point the company / dates / details. Returns editable HTML.
  function composeNoticeFromTemplate(noticeText, c, m, pairs) {
    let text = applyPairs(String(noticeText).replace(/ /g, " ").replace(/[ \t]+/g, " "), pairs);
    const items = (m.agenda || []).map((a, i) => `${i + 1}. ${a.title}`).join("\n");
    const startRe = /following\s+business\s*[:\-]?/i;
    const endRe = /(by\s+order\s+of\s+the\s+board|for\s+and\s+on\s+behalf|yours\s+faithfully|\bnotes?\s*:|\bplace\s*:)/i;
    const sm = text.match(startRe);
    let replaced = false;
    if (sm && items) {
      const head = text.slice(0, sm.index + sm[0].length);
      const after = text.slice(sm.index + sm[0].length);
      const em = after.match(endRe);
      const tail = em ? after.slice(em.index) : "";
      text = head + "\n\n" + items + "\n\n" + tail; replaced = true;
    } else if (items) {
      text = text.trimEnd() + "\n\nAgenda:\n" + items;
    }
    return { html: `<div style="white-space:pre-wrap">${esc(text.trim())}</div>`, replacedBlock: replaced };
  }

  function openComposeNoticeModal(c, m) {
    if (!can("draft")) { toast("You don't have drafting rights", "error"); return; }
    if (!(m.agenda || []).length) { toast("Add this meeting's agenda items first (Agenda tab)", "error"); return; }
    const candidates = companyMeetings(m.companyId).filter(x => x.id !== m.id).reverse();
    let srcId = state._cnSrc || (candidates[0] && candidates[0].id) || "";
    let fileText = "", fileName = "";
    const draw = () => {
      modal("Re-use a previous Notice", `
        <p class="hint">Upload (or paste) a <b>previous Board-Meeting Notice</b>. The app keeps its wording but <b>replaces the list of business with this meeting's ${(m.agenda || []).length} agenda item(s)</b> and re-points the company, dates, day, time and meeting number to <b>${esc(m.number || "this meeting")}</b>. The result opens in the editor for review.</p>
        <div class="dropzone dz-inline" id="cnDrop"><span class="dz-ico">⤒</span>${fileName ? "Loaded: <b>" + esc(fileName) + "</b> — drop another to replace" : "Drag &amp; drop the previous Notice, or click to upload"}<div class="dz-sub">.docx · .pdf (incl. scanned) · .txt</div></div>
        <input type="file" id="cnFile" accept=".txt,.md,.html,.htm,.docx,.pdf" hidden>
        <textarea id="cnText" placeholder="…or paste the previous Notice text here" style="width:100%;min-height:130px;margin-top:8px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)">${esc(fileText)}</textarea>
        <div class="flex" style="margin-top:10px"><label class="muted">Old details are from:</label>
          <select id="cnSrc" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-size:12px">
            <option value="">— auto-detect / none —</option>
            ${candidates.map(x => `<option value="${x.id}" ${x.id === srcId ? "selected" : ""}>${esc(x.number || "")} (${fmtDate(x.date)})</option>`).join("")}
          </select></div>
        <p class="hint" style="margin-top:6px">Tip: pick the meeting whose Notice you uploaded so its old dates/number are recognised and updated. Details already current are left as-is.</p>
      `, [
        { label: "Cancel", cls: "btn-ghost", act: () => { state._cnSrc = null; closeModal(); } },
        { label: "Compose Notice", cls: "btn-primary", act: () => {
          const text = ($("#cnText").value || fileText || "").trim();
          if (!text) { toast("Upload or paste the previous Notice first", "error"); return; }
          srcId = $("#cnSrc").value;
          const pairs = srcId ? buildMeetingPairs(getMeeting(srcId), m) : [];
          const { html, replacedBlock } = composeNoticeFromTemplate(text, c, m, pairs);
          audit("Notice composed from a previous one", { entity: "Drafting", ref: m.number });
          state._cnSrc = null; closeModal();
          go("meetingDetail", { meetingId: m.id, meetingTab: "drafting", docType: "notice" });
          const ed = $("#docEditor"); if (ed) ed.innerHTML = html;
          toast(replacedBlock ? "Notice composed — agenda swapped in. Review & save." : "Composed — couldn't locate the business clause, so the agenda was appended. Review & save.", replacedBlock ? "success" : "info");
        } },
      ], true);
      wireDrop($("#cnDrop"), $("#cnFile"), async (files) => {
        const f = files[0]; if (!f) return;
        toast("Reading document…", "info");
        try { const { text } = await extractDocText(f); fileText = text || ""; fileName = f.name; draw(); toast("Loaded — choose the source meeting, then Compose", "success"); }
        catch (e) { toast("Could not read the document", "error"); }
      });
      $("#cnSrc").onchange = (e) => { srcId = e.target.value; };
      $("#cnText").oninput = (e) => { fileText = e.target.value; };
    };
    draw();
  }

  /* =================================================================
     15c-2. USE A DOCUMENT AS A TEMPLATE  (points 23 & 25)
        Upload a sample document: keep its format/wording, replace its
        details with this meeting's. Old values are detected FROM THE
        UPLOADED DOCUMENT (not another meeting), shown for review first.
     ================================================================= */
  function detectDocIdentifiers(text) {
    const out = [], seen = new Set();
    const push = (o, kind) => { o = String(o || "").replace(/\s+/g, " ").trim(); if (o && o.length > 1 && !seen.has(o)) { seen.add(o); out.push({ old: o, kind }); } };
    (text.match(/\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b/g) || []).forEach(s => push(s, "cin"));
    (text.match(/\b\d{1,2}\/\d{4}-\d{2}\b/g) || []).forEach(s => push(s, "number"));        // 01/2026-27
    // Company name — words must stay on one line ([^\S\n] = space/tab, never newline),
    // so a heading or "By order of the Board / For <Co>" above it isn't swept into the match.
    (text.match(/(?:[A-Z][A-Za-z0-9&.'’\-]*[^\S\n]+){1,8}(?:PRIVATE LIMITED|Private Limited|PVT\.?\s*LTD\.?|LIMITED|Limited|LLP)/g) || []).forEach(s => push(s.replace(/^(?:For|By)\s+/i, ""), "company"));
    (text.match(/\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]+\s+\d{4}\b/g) || []).forEach(s => push(s, "date"));   // 25th June 2026
    (text.match(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g) || []).forEach(s => push(s, "weekday"));
    // Time — capture any trailing period so "11:30 A.M." is matched whole (not "11:30 A.M",
    // which would leave a stray "." behind on replacement).
    (text.match(/\b\d{1,2}[:.]\d{2}\s*[AaPp]\.?\s?[Mm]\.?/g) || []).forEach(s => push(s, "time"));
    return out;
  }
  function buildTemplatePairs(text, c, m) {
    const pairs = [], seen = new Set();
    const add = (o, n) => { o = o == null ? "" : String(o); if (o.trim() && !seen.has(o)) { seen.add(o); pairs.push({ old: o, neu: n == null ? "" : String(n) }); } };
    // 1) Structural details parsed from the uploaded document → this meeting's values.
    //    Catches the registered-office / venue address and the meeting number that the
    //    generic identifier scan below can miss — so no old address survives.
    const src = parseMeetingFromDoc(text);
    if (src.venue) add(src.venue, regdOf(c, m));
    if (src.number) add(src.number, m.number || "");
    // 2) Generic identifiers as a safety net. Every detected date maps to this meeting's
    //    date (in the firm's ordinal style), so no past date is left behind or blanked out.
    detectDocIdentifiers(text).forEach(x => {
      if (x.kind === "company") add(x.old, c.name);
      else if (x.kind === "cin") add(x.old, c.cin || "");
      else if (x.kind === "number") add(x.old, m.number || "");
      else if (x.kind === "date") add(x.old, fmtDateOrdinal(m.date));
      else if (x.kind === "weekday") add(x.old, dayName(m.date));
      else if (x.kind === "time") add(x.old, m.startTime || "");
    });
    return pairs;
  }
  // Build a document in the uploaded reference's LAYOUT / WORDING, with every identifiable
  // detail (company, CIN, meeting number, dates, weekday, time, venue) re-pointed to THIS
  // meeting — so the reference's format is reused but no old company/dates/number/venue
  // survive. Works for .docx, .pdf (incl. scanned via OCR) and pasted text alike.
  // Within a NOTICE reproduced in the reference's format, swap the reference's OWN business list
  // for THIS meeting's agenda, and its notes-to-agenda for this meeting's notes. Keeps the
  // reference's intro / closing / signatory layout intact. Operates on the reference's HTML.
  function swapNoticeContentHtml(html, c, m) {
    const box = document.createElement("div"); box.innerHTML = html;
    const items = (m.agenda || []).map(a => `<li>${esc(a.title || BLANK)}</li>`).join("") || `<li>${BLANK}</li>`;
    const kids = () => Array.from(box.children);
    const anchor = kids().find(el => /following business|transact the following/i.test(el.textContent || ""));
    if (anchor) {
      let n = anchor.nextElementSibling;
      while (n && (n.tagName === "OL" || n.tagName === "UL" || (n.tagName === "P" && /^\s*\d+\s*[.\)]/.test(n.textContent || "")))) { const rm = n; n = n.nextElementSibling; rm.remove(); }
      const ol = document.createElement("ol"); ol.innerHTML = items; anchor.after(ol);
    }
    const notesHead = kids().find(el => /notes to agenda/i.test(el.textContent || "") && (el.textContent || "").trim().length < 60);
    if (notesHead) {
      let n = notesHead.nextElementSibling;
      while (n) { const rm = n; n = n.nextElementSibling; rm.remove(); }
      const wrap = document.createElement("div"); wrap.innerHTML = agendaNotesTable(c, m); notesHead.after(wrap);
    }
    return box.innerHTML;
  }
  // Reproduce the uploaded reference's LAYOUT / FORMAT / WORDING, re-pointing every identifiable
  // detail (company, CIN, meeting number, dates, weekday, time, venue) to THIS meeting; and for the
  // NOTICE swapping in this meeting's agenda + notes. A .docx/.html keeps its real formatting via
  // its HTML; a PDF/txt/paste keeps its text layout. Firm generator only when nothing was uploaded.
  function applyTemplate(docType, srcText, c, m, srcHtml) {
    const def = DOC_TYPES.find(x => x.key === docType);
    const text = String(srcText || "").replace(/ /g, " ").replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
    if (!text && !(srcHtml && srcHtml.trim())) return def.gen(c, m);   // nothing uploaded → firm format
    const pairs = buildTemplatePairs(text, c, m);
    if (srcHtml && srcHtml.trim()) {                                   // rich format preserved (.docx / .html)
      let html = applyPairs(srcHtml, pairs);
      if (docType === "notice") html = swapNoticeContentHtml(html, c, m);
      return html;
    }
    // Plain text (PDF / OCR / pasted): keep the reference's text layout, re-point identifiers.
    if (docType === "notice") {
      const sm = text.match(/(?:to\s+)?transact\s+the\s+following\s+business[^:]*:|following\s+business\s+items?[^:]*:|following\s+business[^:]*:/i);
      if (sm) {
        const intro = applyPairs(text.slice(0, sm.index + sm[0].length), pairs).replace(/\n{3,}/g, "\n\n").trim();
        const items = (m.agenda || []).map(a => `<li>${esc(a.title || BLANK)}</li>`).join("") || `<li>${BLANK}</li>`;
        const mail = esc(c.email || "____________");
        return `<div style="white-space:pre-wrap">${esc(intro)}</div>
          <ol>${items}</ol>
          <p>Requesting you all to make it convenient to attend the meeting. Video conference facility is available for the Directors to attend the Board meeting. The Director interested to participate through video conferencing shall communicate their intention to the following mail ID: ${mail}. In case of your inability to attend the meeting, please do inform by emailing us at ${mail} to enable the Board to grant you leave of absence.</p>
          ${noticeSignatory(c, m)}
          <hr><p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>${agendaNotesTable(c, m)}`;
      }
    }
    return `<div style="white-space:pre-wrap">${esc(applyPairs(text, pairs))}</div>`;
  }

  // Detect whether an uploaded reference is a Notice or an Agenda (for the notice template,
  // where firms may keep the two as separate files).
  function detectDocKind(text, name) {
    const t = String(text || ""), n = String(name || "").toLowerCase();
    if (/detailed notes to agenda|notes to agenda|agenda point\b|agenda of the board/i.test(t) || /\bagenda\b/.test(n)) return "Agenda";
    if (/notice is hereby given|convening the|following business|shorter notice is hereby/i.test(t) || /\bnotice\b/.test(n)) return "Notice";
    return "Document";
  }
  function openTemplateModal(c, m, docType) {
    if (!can("draft")) { toast("You don't have drafting rights", "error"); return; }
    const def = DOC_TYPES.find(x => x.key === docType);
    const multi = docType === "notice";                    // notice can take a Notice + an Agenda file
    // Remember the uploaded reference for this meeting + doc type, so reopening shows it again.
    state._tplStore = state._tplStore || {};
    const storeKey = (m.id || "m") + "|" + docType;
    const saved = state._tplStore[storeKey] || {};
    let files = (saved.files || []).slice(), pasted = saved.pasted || "";   // files: {name, text, html, kind}
    const persist = () => { state._tplStore[storeKey] = { files: files.slice(), pasted }; };
    const combined = () => (files.map(f => f.text).join("\n\n") + "\n\n" + pasted).trim();
    // The reference HTML that lends its FORMAT — prefer the Notice file, else the first with HTML.
    const refHtml = () => { const nf = files.find(f => f.kind === "Notice" && f.html) || files.find(f => f.html); return nf ? nf.html : ""; };
    const draw = () => {
      const loaded = files.length
        ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:4px">${files.map((f, i) => `<div class="flex" style="justify-content:space-between;font-size:12px;background:var(--surface-2);border:1px solid var(--border);border-radius:6px;padding:5px 9px"><span>📄 ${esc(f.name)} <span class="badge ${f.kind === "Agenda" ? "amber" : f.kind === "Notice" ? "blue" : "grey"}" style="font-size:10px">${f.kind}</span></span><button class="btn btn-ghost btn-sm" data-tpl-rm="${i}">✕</button></div>`).join("")}</div>`
        : "";
      modal(`Use a document as the ${def.title} template`, `
        <p class="hint">Reproduces the uploaded document's <b>format &amp; layout</b>. Company, CIN, meeting number, dates, day, time &amp; venue are re-pointed to this meeting; for the Notice, the business list &amp; notes-to-agenda are replaced with this meeting's agenda. <b>Upload a Word (.docx) file to keep the exact formatting</b> (PDF/scanned keeps the text layout only).</p>
        ${multi ? `<p class="hint" style="margin-top:0">You can upload <b>two files</b> — a <b>Notice</b> and a separate <b>Agenda</b> — and the app will detect each.</p>` : ""}
        <div class="dropzone dz-inline" id="tplDrop"><span class="dz-ico">⤒</span>Drag &amp; drop ${multi ? "the Notice and/or Agenda" : "a sample " + esc(def.title)} (or click)${multi ? " — up to two files" : ""}
          <div class="dz-sub">Word (.docx) · PDF (incl. scanned, via OCR) · .txt</div></div>
        <input type="file" id="tplFile" accept=".txt,.md,.html,.htm,.docx,.pdf" ${multi ? "multiple" : ""} hidden>
        ${loaded}
        <textarea id="tplText" placeholder="…or paste the reference text here" style="width:100%;min-height:90px;margin-top:8px;font-family:monospace;font-size:12px;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface-2);color:var(--text)">${esc(pasted)}</textarea>
        <p class="hint" style="margin-top:8px">${docType === "notice"
          ? "The reference's opening wording is adopted; the business list, notes-to-agenda, closing and signatory are generated from this meeting."
          : "This document is produced in the firm's standard format with this meeting's content (the reference confirms the layout you expect)."}</p>
      `, [
        { label: "Cancel", cls: "btn-ghost", act: closeModal },
        { label: "Apply to editor", cls: "btn-primary", act: () => {
          const txt = combined();
          const ed = $("#docEditor");
          if (!ed) { toast("Open the document on the Drafting tab first, then use a template", "error"); return; }
          if (!txt && !refHtml()) { toast("Upload or paste the reference document first", "error"); return; }
          const out = applyTemplate(docType, txt, c, m, refHtml());
          if (ed._undoSnap) ed._undoSnap();               // record pre-apply state for Undo
          ed.innerHTML = out;
          closeModal();
          audit("Document built from a reference template (its format, this meeting's details)", { entity: "Drafting", ref: m.number, newValue: def.title });
          toast(refHtml() ? "Applied — your document's format with this meeting's details. Review & save." : "Applied — reference layout with this meeting's details. Review & save.", "success");
        } },
      ], true);
      const readFiles = async (fileList) => {
        const arr = Array.from(fileList || []); if (!arr.length) return;
        toast(arr.length > 1 ? `Reading ${arr.length} documents…` : "Reading document…", "info");
        for (const file of arr) {
          try { const r = await extractDocText(file); const text = r.text || ""; if (!text.trim()) { toast(`Couldn't read text from ${file.name}`, "error"); continue; } const html = await extractDocHtml(file); if (!multi) files = []; files.push({ name: file.name, text, html, kind: detectDocKind(text, file.name) }); }
          catch (e) { toast("Could not read " + file.name + ": " + (e.message || e), "error"); }
        }
        persist(); draw(); toast("Loaded — click Apply to editor", "success");
      };
      $("#tplText").oninput = (e) => { pasted = e.target.value; persist(); };
      $$("[data-tpl-rm]").forEach(b => b.onclick = () => { files.splice(+b.dataset.tplRm, 1); persist(); draw(); });
      wireDrop($("#tplDrop"), $("#tplFile"), (fl) => readFiles(fl));
    };
    draw();
  }

  /* =================================================================
     15d. DOCUMENT REVIEWER / CHECKER  (points 8 & 9)
        Reviews a finished document and flags clerical mistakes, missing
        elements and SS-1 / Companies Act non-compliances.
     ================================================================= */
  function reviewDocument(text, ctx) {
    const t = (text || "").replace(/ /g, " ");
    const low = t.toLowerCase();
    const out = [];
    const F = (level, title, detail, ref) => out.push({ level, title, detail, ref });
    const has = (re) => re.test(t);
    const c = ctx && ctx.company, m = ctx && ctx.meeting;

    // ---- Clerical ----
    const blanks = (t.match(/_{3,}/g) || []).length;
    if (blanks) F("warn", `${blanks} blank${blanks > 1 ? "s" : ""} left to fill`, "Placeholder underscores (____) remain in the document.", "Clerical");
    const ph = t.match(/\bTBD\b|\bTBC\b|\bXXXX?\b|\[[^\]]{2,40}\]|lorem ipsum/i);
    if (ph) F("warn", "Placeholder text found", `Unresolved placeholder: “${esc(ph[0].slice(0, 40))}”.`, "Clerical");
    if (/\b(\w+)\s+\1\b/i.test(t.replace(/\s+/g, " "))) { const d = t.replace(/\s+/g, " ").match(/\b(\w+)\s+\1\b/i); if (d && d[1].length > 2) F("info", "Possible repeated word", `“${esc(d[0])}” — check for an accidental repetition.`, "Clerical"); }

    // ---- Letterhead / identity ----
    if (!/\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b/.test(t)) F("warn", "CIN not found", "A company's CIN should appear on its documents (letterhead particulars).", "Sec 12(3)");
    if (c && c.name) {
      const tokens = c.name.replace(/private|limited|ltd|pvt|llp|\./gi, "").trim().split(/\s+/).filter(w => w.length > 3);
      const hit = tokens.filter(w => low.includes(w.toLowerCase())).length;
      if (tokens.length && hit === 0) F("error", "Company name mismatch", `The selected client “${esc(c.name)}” doesn't appear in the document — verify it's the right company.`, "Consistency");
    }
    if (c && c.cin && !low.includes(c.cin.toLowerCase())) F("info", "CIN differs from client record", `The client's CIN (${esc(c.cin)}) was not found verbatim — check the printed CIN.`, "Consistency");

    // ---- Detect document type ----
    const isMinutes = /minutes of the/i.test(low);
    const isNotice = /notice of (the )?board meeting|to transact the following business/i.test(low);

    if (isNotice) {
      if (!has(/\bA\.?M\.?\b|\bP\.?M\.?\b|\d\s*[:.]\s*\d|\d\s*(hours|hrs)/i)) F("warn", "Meeting time not stated", "State the time at which the meeting will be held.", "SS-1 1.2.1");
      if (!/(mon|tues|wednes|thurs|fri|satur|sun)day/i.test(low)) F("info", "Day of week not stated", "Notices usually state the day (e.g. Monday) as well as the date.", "SS-1 1.2.1");
      if (!has(/to transact the following business|following business/i)) F("warn", "Business clause missing", "A notice should set out the business to be transacted.", "SS-1 1.2.1");
      if (!has(/by order of the board|for and on behalf/i)) F("warn", "Authentication line missing", "Notice should be issued “By Order of the Board”, signed by the Company Secretary or a Director.", "SS-1 1.3.1");
      // 7-day notice (context)
      if (m && m.noticeDate && m.date) { const g = daysBetween(m.noticeDate, m.date); if (g != null && g < 7 && !m.shorterNotice) F("error", "Notice period short", `Only ${g} day(s) between notice and meeting (7 days required).`, "Sec 173(3)"); }
    }

    if (isMinutes) {
      if (!has(/directors?\s+present|present\s*:/i)) F("warn", "‘Directors Present’ missing", "Minutes should record the directors present.", "SS-1 7.1");
      if (!has(/quorum/i)) F("warn", "Quorum not recorded", "Record that the requisite quorum was present.", "Sec 174 · SS-1 4");
      if (!has(/chair(man|person)/i)) F("warn", "Chairperson not recorded", "Minutes should name who chaired the meeting.", "SS-1 3");
      if (!has(/leave of absence/i)) F("info", "Leave of absence not noted", "Where a director is absent, grant of leave of absence is usually recorded.", "SS-1 1.3.6");
      if (!has(/disclosure[s]? of interest|mbp.?1|section 184/i)) F("info", "Disclosure of interest not noted", "Note the directors' disclosures of interest (Form MBP-1) where applicable.", "Sec 184(1)");
      if (!has(/resolved that/i)) F("info", "No resolution language", "Operative decisions are usually recorded as “RESOLVED THAT …”.", "SS-1 7.1");
      if (!has(/vote of thanks|meeting concluded|there being no other business/i)) F("info", "Conclusion missing", "Minutes usually close with a vote of thanks / conclusion.", "SS-1 7.1");
      // quorum count vs context
      if (m && c) { const p = presentCount(m), q = quorum(c); if (p > 0 && p < q) F("error", "Quorum not met (per attendance)", `${p} director(s) recorded present; quorum is ${q}.`, "Sec 174(1)"); }
      // 30-day signing reminder
      if (m && m.date) { const due = addDays(m.date, 30); F("info", "Minutes signing window", `Enter & sign within 30 days — by ${fmtDate(due)}.`, "Sec 118 · SS-1 7.4"); }
    }
    if (!isMinutes && !isNotice) F("info", "Document type not recognised", "Couldn't tell if this is a Notice or Minutes — only generic clerical and identity checks were run.", "—");

    return out;
  }

  /* =================================================================
     15e. MAKER–CHECKER — versions & word-level diff  (point 10)
     ================================================================= */
  function draftRec(m, key) {
    if (!m.drafts[key]) m.drafts[key] = { html: "", versions: [], status: "Draft", reviewNote: "" };
    if (!m.drafts[key].versions) m.drafts[key].versions = [];
    return m.drafts[key];
  }
  function pushVersion(m, key, html) {
    const d = draftRec(m, key); const u = currentUser();
    d.versions.push({ html, savedAt: nowISO(), savedBy: u.id, role: u.role });
    if (d.versions.length > 30) d.versions = d.versions.slice(-30);
  }
  function htmlToText(html) { const d = document.createElement("div"); d.innerHTML = html || ""; return (String(html||"").replace(/<\/(p|div|h[1-6]|tr|li)>/gi,"\n").replace(/<br\s*\/?>/gi,"\n").replace(/<[^>]+>/g,"").replace(/&nbsp;/g," ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,"&").replace(/[ \t]+/g," ").replace(/\n{3,}/g,"\n\n").trim()).replace(/ /g, " "); }
  function wordDiff(oldHtml, newHtml) {
    const A = htmlToText(oldHtml).split(/(\s+)/), B = htmlToText(newHtml).split(/(\s+)/);
    const n = A.length, m = B.length;
    if (n > 4000 || m > 4000) return "<p class='muted'>Documents too large for a word-level diff.</p>";
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0, out = "";
    const del = (s) => `<span style="background:#fceaea;color:#b00;text-decoration:line-through">${esc(s)}</span>`;
    const ins = (s) => `<span style="background:#e6f6ec;color:#137a3a">${esc(s)}</span>`;
    while (i < n && j < m) {
      if (A[i] === B[j]) { out += esc(A[i]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out += A[i].trim() ? del(A[i]) : esc(A[i]); i++; }
      else { out += B[j].trim() ? ins(B[j]) : esc(B[j]); j++; }
    }
    while (i < n) { out += A[i].trim() ? del(A[i]) : esc(A[i]); i++; }
    while (j < m) { out += B[j].trim() ? ins(B[j]) : esc(B[j]); j++; }
    return `<div style="white-space:pre-wrap;line-height:1.6;font-size:13px">${out}</div>`;
  }
  function openVersionCompare(m, key) {
    const d = draftRec(m, key); const vs = d.versions;
    if (vs.length < 2) { toast("Need at least two saved versions to compare", "info"); return; }
    const a = vs[vs.length - 2], b = vs[vs.length - 1];
    modal("Tracked changes — last two versions", `
      <p class="hint">Comparing the previous version (${esc(userName(a.savedBy))}, ${esc(a.role)}, ${fmtDateTime(a.savedAt)}) with the latest (${esc(userName(b.savedBy))}, ${esc(b.role)}, ${fmtDateTime(b.savedAt)}). <span style="background:#e6f6ec;color:#137a3a;padding:0 4px">green = added</span> <span style="background:#fceaea;color:#b00;padding:0 4px">red = removed</span>.</p>
      ${wordDiff(a.html, b.html)}`, [{ label: "Close", cls: "btn-ghost", act: closeModal }], true);
  }

  /* =================================================================
     16. NOTIFICATIONS
     ================================================================= */
  function upcomingDeadlines() {
    const out = [];
    DB.meetings.forEach(m => {
      const c = getCompany(m.companyId); const bd = bmDates(m); const cname = c ? c.name : "";
      const signed = m.docStatus && m.docStatus.minutes && m.docStatus.minutes.state === "Signed";
      if (bd.minutesEntry && !signed) { const d = daysUntil(bd.minutesEntry); if (d != null && d <= 7) out.push({ d, m, text: `${cname}: sign minutes of ${m.number}`, due: bd.minutesEntry }); }
      if (bd.nextDue) { const d = daysUntil(bd.nextDue); if (d != null && d <= 14) out.push({ d, m, text: `${cname}: next board meeting due`, due: bd.nextDue }); }
      const dm = daysUntil(m.date); if (dm != null && dm >= 0 && dm <= 7) out.push({ d: dm, m, text: `${cname}: ${m.number} board meeting`, due: m.date });
    });
    return out.sort((a, b) => a.d - b.d);
  }
  function refreshNotifBadge() {
    const live = upcomingDeadlines().filter(x => x.d <= 3).length;
    const el = $("#notifCount");
    if (live > 0) { el.hidden = false; el.textContent = live > 99 ? "99+" : live; } else el.hidden = true;
  }
  function renderNotifDrawer() {
    const items = upcomingDeadlines();
    const list = items.map(x => `<div class="notif-item" data-ntf="${x.m.id}">
      <span class="ni-dot" style="background:var(--${x.d < 0 ? "red" : x.d <= 3 ? "amber" : "blue"})"></span>
      <div><div>${esc(x.text)}</div><small>${x.d < 0 ? Math.abs(x.d) + "d overdue" : x.d === 0 ? "today" : "in " + x.d + " days"} · ${fmtDate(x.due)}</small></div></div>`).join("");
    $("#notifList").innerHTML = list || `<div class="empty">You're all caught up 🎉</div>`;
    $$("#notifList [data-ntf]").forEach(el => el.onclick = () => { $("#notifDrawer").hidden = true; go("meetingDetail", { meetingId: el.dataset.ntf, meetingTab: "details" }); });
  }

  /* =================================================================
     17. GLOBAL SEARCH
     ================================================================= */
  function globalSearch(q) {
    q = q.trim().toLowerCase(); if (!q) return;
    const co = DB.companies.find(c => [c.name, c.cin].join(" ").toLowerCase().includes(q));
    if (co) { go("companyDetail", { companyId: co.id }); return; }
    const m = DB.meetings.find(m => { const c = getCompany(m.companyId); return [m.number, c ? c.name : "", ...(m.agenda || []).map(a => a.title)].join(" ").toLowerCase().includes(q); });
    if (m) { go("meetingDetail", { meetingId: m.id, meetingTab: "details" }); return; }
    state._audQ = q; go("audit");
  }

  /* =================================================================
     18. MODAL / SHELL PRIMITIVES
     ================================================================= */
  function modal(title, bodyHTML, buttons, big) {
    $("#modalTitle").innerHTML = title;
    $("#modalBody").innerHTML = bodyHTML;
    $("#modal").classList.toggle("lg", !!big);
    const foot = $("#modalFoot"); foot.innerHTML = "";
    (buttons || []).forEach(b => { const btn = document.createElement("button"); btn.className = "btn " + (b.cls || "btn-ghost"); btn.textContent = b.label; btn.onclick = b.act; foot.appendChild(btn); });
    $("#modalOverlay").hidden = false;
  }
  function closeModal() { $("#modalOverlay").hidden = true; }
  function confirmModal(title, text, onYes) {
    modal(title, `<p>${text}</p>`, [{ label: "Cancel", cls: "btn-ghost", act: closeModal }, { label: "Confirm", cls: "btn-danger", act: onYes }]);
  }

  function applyTheme(theme) {
    document.body.dataset.theme = theme;
    localStorage.setItem("bmp_bm_theme", theme);
    $("#themeToggle").textContent = theme === "dark" ? "☀" : "☾";
  }
  function renderLoginChips() { /* demo accounts removed — members self-register with their firm email */ }
  function showApp() {
    const u = currentUser();
    $("#loginScreen").hidden = true; $("#appShell").hidden = false;
    $("#userName").textContent = u.name; $("#userRole").textContent = u.role; $("#userAvatar").textContent = initials(u.name);
    $$("#mainNav .nav-item[data-admin]").forEach(b => b.style.display = can("manageUsers") ? "" : "none");
    $$("#mainNav .nav-item[data-docperm]").forEach(b => b.style.display = can("docSettings") ? "" : "none");
    $$("#mainNav .nav-item[data-audit]").forEach(b => b.style.display = can("viewAudit") ? "" : "none");
    go("companies");
  }
  function showLogin() {
    $("#appShell").hidden = true; $("#loginScreen").hidden = false;
    $("#loginEmail").value = ""; $("#loginPassword").value = "";
  }

  /* =================================================================
     19. BOOT
     ================================================================= */
  async function boot() {
    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      // On file:// (direct open), Chrome/Edge block workers loading from file:// URLs.
      // Leave workerSrc unset so pdf.js uses its built-in FakeWorker (main thread — slower
      // but works). On http:// (server), use the proper worker for performance.
      if (location.protocol !== 'file:') {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = vendorBase() + "pdf.worker.min.js";
      }
    }
    loadSession();
    await initData();
    applyTheme(localStorage.getItem("bmp_bm_theme") || "light");
    renderLoginChips();

    $("#loginForm").onsubmit = (e) => {
      e.preventDefault();
      const r = login($("#loginEmail").value, $("#loginPassword").value, $("#rememberMe").checked);
      const err = $("#loginError");
      if (!r.ok) { err.hidden = false; err.textContent = r.msg; return; }
      err.hidden = true; showApp();
      if (r.created) toast("Welcome! Your account has been created.", "success");
    };
    $$("#mainNav .nav-item").forEach(b => b.onclick = () => go(b.dataset.view, { companyId: null, meetingId: null, docType: null }));
    $("#logoutBtn").onclick = () => { logout(); showLogin(); };
    $("#themeToggle").onclick = () => applyTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
    $("#menuToggle").onclick = () => $("#sidebar").classList.toggle("open");
    $("#settingsBtn").onclick = () => openDocSettingsModal();
    $("#modalClose").onclick = closeModal;
    $("#modalOverlay").onclick = (e) => { if (e.target.id === "modalOverlay") closeModal(); };
    document.addEventListener("keydown", e => { if (e.key === "Escape") { closeModal(); $("#notifDrawer").hidden = true; } });
    $("#notifBtn").onclick = () => { const d = $("#notifDrawer"); d.hidden = !d.hidden; if (!d.hidden) renderNotifDrawer(); };
    $("#notifClose").onclick = () => $("#notifDrawer").hidden = true;
    $("#globalSearch").onkeydown = (e) => { if (e.key === "Enter") globalSearch(e.target.value); };
    $("#seedResetBtn").onclick = () => {
      if (!can("resetData")) { toast("Only an Admin can reset data", "error"); return; }
      confirmModal("Reset ALL data?", "This permanently clears every client, meeting, draft, imported resolution, user account and audit log, returning the app to a clean empty state. This cannot be undone — only do this to start completely fresh.", () => {
        localStorage.removeItem(KEY); DB = seed(); normalizeDB(); save();
        SESSION = null; saveSession();   // users were cleared — force a fresh sign-in
        closeModal(); showLogin(); toast("All data reset — please sign in again", "success");
      });
    };

    // Remember-me: if the stored session opted out of remembering, sign out on a fresh load.
    if (SESSION && SESSION.remember === false) { SESSION = null; saveSession(); }
    if (currentUser()) showApp(); else showLogin();
  }

  document.addEventListener("DOMContentLoaded", boot);

  // Internal helpers exposed for self-tests / power use (offline, no effect on UI).
  window.__bmms = { extractDocHtml, docxReplace, replaceDocXml, buildZip, parseZip, zipRead, extractAgendaItems, reviewDocument, wordDiff, buildMeetingPairs, parseMcaMasterData, extractResolutions, preambleOf, parseMeetingFromDoc, parseCRfromText, parseCTC, buildTemplatePairs, applyTemplate, detectDocIdentifiers, extractDocText, docxBlob, injectDocxLetterhead, readImgSize, dataUriToBytes, extractLetterheadFromDocx, resolutionParas, genMinutes, datePickerHTML, readDatePicker, setDatePicker, wireDatePicker, noticeSignatory, genAttendance, namesMatch, directorByName, nameAppearsIn, genDoc, renderDocTemplate, DEFAULT_DOC_TEMPLATES, templateSampleContext, minutesBody, attendanceTable, isFirstBMofFY, meetingFY, addGeneralAgenda, isBoardDirector, preAgmItems, addPreAgmAgenda, applyTemplate, genNotice, agendaNotesTable, allResolutions, searchResolutions, resById, insertAgendaItem, RESOLUTION_MASTER, parseResolutionBlocks, parseResolutionBlocksRich, parseCTC, parseCTCRich, htmlBlocks, wordInline, docxHtml, resolutionParas, resTablesHtml, docSettings };
})();
