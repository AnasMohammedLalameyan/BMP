/* =====================================================================
   BMP & Co. LLP — RBI FLA Return Dashboard
   Single-file vanilla JS SPA. Offline, no build step, no network calls.
   Stores everything in localStorage (key: bmp_fla_v1).

   The RBI FLA (Foreign Liabilities & Assets) return has 4 sections:
     Section 1 - Identification / company particulars
     Section 2 - Financial details (capital, holdings, P&L, reserves, sales)
     Section 3 - Foreign Liabilities (FDI in India, portfolio, other)
     Section 4 - Foreign Assets (ODI abroad, portfolio, other)

   Every Excel formula from the firm's template is replicated in the
   embedded formula engine (see SCHEMA + resolvers). No dependency on Excel.
   ===================================================================== */
(function () {
"use strict";

/* ------------------------------------------------------------------ *
 * Storage
 * ------------------------------------------------------------------ */
var LS_KEY = "bmp_fla_v1";
var UI_KEY = "bmp_fla_ui";

var DB = { filings: [] };
function load() {
  try {
    var raw = localStorage.getItem(LS_KEY);
    if (raw) DB = JSON.parse(raw);
  } catch (e) { DB = { filings: [] }; }
  if (!DB.filings) DB.filings = [];
  ensureMappings();
}
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(DB)); } catch (e) {}
  pushUndo();
  backupDB();
}

/* ---- in-session undo/redo (Ctrl+Z / Ctrl+Y) --------------------------- *
   Keeps a stack of whole-DB snapshots; each save() records one. Undo/redo
   move a pointer and restore. In-memory only (small; capped). */
var _undo = { stack: [], ptr: -1, applying: false, max: 60 };
function pushUndo() {
  if (_undo.applying) return;
  var str;
  try { str = JSON.stringify(DB); } catch (e) { return; }
  if (_undo.ptr >= 0 && _undo.stack[_undo.ptr] === str) return;   // no change
  _undo.stack = _undo.stack.slice(0, _undo.ptr + 1);              // drop redo tail
  _undo.stack.push(str);
  if (_undo.stack.length > _undo.max) _undo.stack.shift();
  _undo.ptr = _undo.stack.length - 1;
}
function undoRestore(dir) {   // dir = -1 undo, +1 redo
  var np = _undo.ptr + dir;
  if (np < 0 || np >= _undo.stack.length) { toast(dir < 0 ? "Nothing to undo" : "Nothing to redo"); return; }
  _undo.ptr = np; _undo.applying = true;
  try { DB = JSON.parse(_undo.stack[np]); ensureMappings(); localStorage.setItem(LS_KEY, JSON.stringify(DB)); } catch (e) {}
  _undo.applying = false;
  if (current) current = (DB.filings || []).filter(function (x) { return x.id === current.id; })[0] || null;
  if (!current && view !== "list" && view !== "kb") view = "list";
  render();
  toast(dir < 0 ? "↶ Undo" : "↷ Redo");
}

/* ---- lightweight rolling local backups (safety net against data loss) ----
   Keeps the last few whole-DB snapshots in localStorage (the DB is small —
   imported workbook BYTES live separately in IndexedDB, so a snapshot is just
   the filings' data). Throttled + de-duplicated so it costs little storage. */
var BK_IDX = "bmp_fla_bkidx", BK_MAX = 6;
var _lastBkStr = null, _bkOff = false;   // _bkOff: suppress backups during tests/probes
function listBackups() { try { return JSON.parse(localStorage.getItem(BK_IDX) || "[]"); } catch (e) { return []; } }
function backupDB(force) {
  try {
    if (_bkOff || !DB || !DB.filings) return;
    var str = JSON.stringify(DB);
    if (str.length > 3000000) return;                               // too big to snapshot
    if (!force && str === _lastBkStr) return;                       // unchanged
    var idx = listBackups(), now = Date.now();
    if (!force && idx.length) { var last = idx[idx.length - 1]; if (now - last.at < 60000 && last.filings === DB.filings.length) return; } // throttle
    var key = "bmp_fla_bk_" + now;
    try { localStorage.setItem(key, str); }
    catch (e) { while (idx.length) { localStorage.removeItem(idx.shift().key); try { localStorage.setItem(key, str); break; } catch (e2) {} } if (!localStorage.getItem(key)) return; }
    idx.push({ key: key, at: now, filings: DB.filings.length });
    while (idx.length > BK_MAX) localStorage.removeItem(idx.shift().key);
    localStorage.setItem(BK_IDX, JSON.stringify(idx));
    _lastBkStr = str;
  } catch (e) {}
}
function restoreBackup(key) {
  try { var raw = localStorage.getItem(key); if (!raw) return false; var d = JSON.parse(raw); if (!d.filings) return false; DB = d; ensureMappings(); localStorage.setItem(LS_KEY, JSON.stringify(DB)); return true; } catch (e) { return false; }
}
function openBackups() {
  var body = el("div");
  body.appendChild(el("p", { class: "hint", style: "margin-top:0", html: "The app keeps the last " + BK_MAX + " local snapshots of your data automatically (on this device). Restore one if something was lost, or download a copy to keep off-device." }));
  var idx = listBackups().slice().reverse();
  var listEl = el("div", { class: "ver-list", style: "margin-bottom:14px" });
  if (!idx.length) listEl.appendChild(el("p", { class: "hint", text: "No automatic backups yet — they start once you make changes." }));
  idx.forEach(function (b, i) {
    listEl.appendChild(el("div", { class: "ver-row" }, [
      el("div", { class: "ver-main" }, [
        el("div", { class: "ver-name" }, [document.createTextNode(fmtDateTime(b.at)), i === 0 ? el("span", { class: "pill ok", text: "latest", style: "margin-left:8px" }) : null]),
        el("div", { class: "ver-meta", text: b.filings + " filing(s)" })
      ]),
      el("div", { class: "ver-actions" }, [
        el("button", { class: "btn btn-ghost btn-sm", text: "⬇", title: "Download this backup", onclick: function () { var raw = localStorage.getItem(b.key); if (raw) saveBlob(new Blob([raw], { type: "application/json" }), "fla-backup-" + b.at + ".json"); } }),
        el("button", { class: "btn btn-primary btn-sm", text: "Restore", onclick: function () {
          modal({ title: "Restore this backup?", body: "<p>Replace the current data with the snapshot from <strong>" + esc(fmtDateTime(b.at)) + "</strong> (" + b.filings + " filing(s))? Your current data is backed up first.</p>",
            buttons: [{ label: "Cancel", class: "btn-ghost" }, { label: "Restore", class: "btn-primary", onClick: function () { backupDB(true); if (restoreBackup(b.key)) { current = null; view = "list"; render(); toast("Restored backup", "success"); } else toast("Could not restore", "error"); } }] });
        } })
      ])
    ]));
  });
  body.appendChild(listEl);
  var fileInput = el("input", { type: "file", accept: ".json", hidden: true });
  fileInput.addEventListener("change", function () { var file = fileInput.files[0]; if (!file) return; var rd = new FileReader(); rd.onload = function () { try { var d = JSON.parse(rd.result); if (!d.filings) throw 0; backupDB(true); DB = d; ensureMappings(); save(); current = null; view = "list"; render(); closeModal(); toast("Restored from file", "success"); } catch (e) { toast("Not a valid FLA backup file", "error"); } }; rd.readAsText(file); });
  body.appendChild(el("div", { class: "row-actions", style: "flex-wrap:wrap" }, [
    el("button", { class: "btn btn-ghost btn-sm", text: "＋ Back up now", onclick: function () { backupDB(true); openBackups(); } }),
    el("button", { class: "btn btn-ghost btn-sm", html: "⬇ Download current data", onclick: function () { saveBlob(new Blob([JSON.stringify(DB)], { type: "application/json" }), "fla-data-" + Date.now() + ".json"); } }),
    el("button", { class: "btn btn-ghost btn-sm", text: "⬆ Restore from file", onclick: function () { fileInput.click(); } }), fileInput
  ]));
  modal({ title: "Backups", body: body, buttons: [{ label: "Close", class: "btn-ghost" }] });
}
var UI = { theme: "light" };
function loadUI() {
  try { var r = localStorage.getItem(UI_KEY); if (r) UI = JSON.parse(r); } catch (e) {}
}
function saveUI() { try { localStorage.setItem(UI_KEY, JSON.stringify(UI)); } catch (e) {} }

function uid() { return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */
function $(sel, root) { return (root || document).querySelector(sel); }
function el(tag, attrs, kids) {
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    if (k === "class") e.className = attrs[k];
    else if (k === "html") e.innerHTML = attrs[k];
    else if (k === "text") e.textContent = attrs[k];
    else if (k.slice(0, 2) === "on" && typeof attrs[k] === "function") e.addEventListener(k.slice(2), attrs[k]);
    else if (attrs[k] === true) e.setAttribute(k, "");
    else if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
  }
  if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
    if (c == null) return;
    e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  });
  return e;
}
function num(v) { if (v === "" || v == null) return 0; var n = parseFloat(v); return isNaN(n) ? 0 : n; }
function has(v) { return v !== "" && v != null && !isNaN(parseFloat(v)); }
function fmt(v, dec) {
  if (v == null || v === "" || isNaN(v)) return "";
  var n = Number(v);
  return n.toLocaleString("en-IN", { minimumFractionDigits: dec == null ? 2 : dec, maximumFractionDigits: dec == null ? 2 : dec });
}
function pct(a, b) { return b ? (a / b) * 100 : (a ? null : 0); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

function toast(msg, kind) {
  var host = $("#toastHost");
  var t = el("div", { class: "toast " + (kind || ""), text: msg });
  host.appendChild(t);
  setTimeout(function () { t.style.opacity = "0"; t.style.transform = "translateX(20px)"; }, 2600);
  setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3000);
}

/* ------------------------------------------------------------------ *
 * Modal
 * ------------------------------------------------------------------ */
function modal(opts) {
  var ov = $("#modalOverlay");
  $("#modalTitle").textContent = opts.title || "";
  var body = $("#modalBody"); body.innerHTML = "";
  if (typeof opts.body === "string") body.innerHTML = opts.body; else if (opts.body) body.appendChild(opts.body);
  var foot = $("#modalFoot"); foot.innerHTML = "";
  (opts.buttons || [{ label: "Close", close: true }]).forEach(function (b) {
    foot.appendChild(el("button", {
      class: "btn " + (b.class || "btn-ghost"),
      text: b.label,
      onclick: function () { if (b.onClick) { if (b.onClick() === false) return; } if (b.close !== false) closeModal(); }
    }));
  });
  $("#modal").className = "modal" + (opts.lg ? " lg" : "");
  ov.hidden = false;
}
function closeModal() { $("#modalOverlay").hidden = true; }

/* ================================================================== *
 * SCHEMA — Section 1 particulars
 * ================================================================== */
var YESNO = ["Yes", "No"];
var S1_FIELDS = [
  { id: "year", label: "Year (Latest FY)", type: "text", req: true, placeholder: "e.g. 2023-2024",
    kb: { what: "The reporting financial year (April–March) for which the FLA return is filed.", faq: "FLA is filed by 15 July every year for the previous accounting year (April–March)." } },
  { id: "name", label: "Name of the Indian Company", type: "text", req: true },
  { id: "pan", label: "PAN number", type: "text", req: true, up: true, placeholder: "AAAAA0000A",
    kb: { what: "10-character Permanent Account Number of the company.", mistakes: "Entering the PAN of a director instead of the company." } },
  { id: "cin", label: "CIN number", type: "text", req: true, up: true, placeholder: "L00000AA0000AAA000000" },
  { id: "contact", label: "Name of the Contact Person", type: "text", req: true },
  { id: "phone", label: "Telephone No. (with extension)", type: "text" },
  { id: "mobile", label: "Mobile Number", type: "text", req: true },
  { id: "emailHead", label: "E-Mail ID (Head of the institution)", type: "email", req: true },
  { id: "emailContact", label: "E-Mail of Contact person", type: "email", req: true },
  { id: "designation", label: "Designation", type: "text", req: true },
  { id: "website", label: "Website (if any)", type: "text" },
  { id: "closing", label: "Account Closing date", type: "date", req: true,
    kb: { what: "Balance-sheet closing date. Most Indian companies close on 31 March.", faq: "If the company follows a different accounting year, figures are still reported for previous-March and latest-March on internal-assessment basis." } },
  { id: "nic", label: "Nature of Business (NIC 2025 Code)", type: "text" },
  { id: "merged", label: "Merged/amalgamated during year?", type: "select", options: YESNO },
  { id: "listed", label: "Whether the company is listed?", type: "select", req: true, options: YESNO,
    kb: { what: "Whether the company's shares are listed on a recognised stock exchange.", faq: "RBI tip: if the CIN starts with 'L' the company is listed (choose Yes); if it starts with 'U' it is unlisted. Listed companies value equity at market price; unlisted use the OFBV method.", mistakes: "Marking 'listed' when only debt securities are listed." } },
  { id: "identification", label: "Identification (in terms of inward FDI)", type: "select", req: true,
    options: [
      "Associate of Foreign Entity (single foreign investor holds 10%–50% of equity)",
      "Subsidiary of Foreign Entity (single foreign investor holds more than 50% of equity)",
      "Special Purpose Vehicle (SPV)",
      "Others (only outward investment / no inward FDI)",
      "Limited Liability Partnership"
    ] },
  { id: "coType", label: "Type of company", type: "select", req: true,
    options: ["Financial Company", "Other Financial Company", "Others"],
    kb: { what: "The RBI FLA portal's ‘Type of the company’ (item ii) classifies the entity for balance-of-payments purposes as a Financial Company, an Other Financial Company, or Others.", instruction: "Financial Company = a bank / NBFC / entity regulated as a financial institution. Other Financial Company = other financial-sector entities (e.g. a holding company of a financial group, an investment company). Others = any non-financial company (most operating companies). This is NOT the legal form (Pvt/Public/LLP) — the portal asks for the financial classification.", faq: "FAQ 2 · Q28 (activity/NIC)." } },
  { id: "amc", label: "Is the company an Asset Management Company?", type: "select", options: YESNO },
  { id: "techCollab", label: "Has Technical Foreign collaboration?", type: "select", req: true, options: YESNO },
  { id: "anyBusiness", label: "Any business activity during latest FY?", type: "select", req: true, options: YESNO,
    kb: { what: "Whether the company had any operating activity in the year.", faq: "Even a dormant company with foreign investment must file the FLA return; select 'No' here and the activity blocks may remain nil." } }
];

/* ================================================================== *
 * SCHEMA — column sets
 * ================================================================== */
var COLS4 = [
  { key: "shPrev", kind: "sh", pt: "prev" },
  { key: "shCur", kind: "sh", pt: "cur" },
  { key: "amtPrev", kind: "amt", pt: "prev" },
  { key: "amtCur", kind: "amt", pt: "cur" }
];
var COLS2 = [
  { key: "amtPrev", kind: "amt", pt: "prev" },
  { key: "amtCur", kind: "amt", pt: "cur" }
];

var INV12 = ["1. Individuals", "2. Companies", "3. Foreign Institutional Investors (FIIs)",
  "4. Foreign Venture Capital Investors (FVCIs)", "5. Foreign Trusts", "6. Private Equity Funds",
  "7. Pension / Provident Funds", "8. Sovereign Wealth Funds (SWF)", "9. Partnership / Proprietorship firms",
  "10. Financial Institutions", "11. NRIs / PIO", "12. Other non-resident holdings"];

function invRows(prefix) {
  return INV12.map(function (lab, i) { return { id: prefix + (i + 1), label: lab, kind: "input", indent: 1 }; });
}
function sumIds(ids) { return function (g) { var s = 0; ids.forEach(function (id) { s += num(g(id)); }); return s; }; }
function invIds(prefix) { var a = []; for (var i = 1; i <= 12; i++) a.push(prefix + i); return a; }

/* ================================================================== *
 * SCHEMA — Section 2 (single namespace; formulas may cross blocks)
 * ================================================================== */
var S2_BLOCKS = [
  { id: "s2b1", title: "1. Total Paid-Up Capital of Indian Company", cols: COLS4, unit: "INR lakh", rows: [
    { id: "1.0", label: "1.0 Total Paid-up Capital", kind: "calc", formula: function (g, c) { return num(g("1.1", c)) + num(g("1.2", c)); },
      kb: { what: "Total paid-up capital = Equity & Participating Preference + Non-participating Preference.", calc: "1.0 = 1.1 + 1.2" } },
    { id: "1.1", label: "1.1 Total Equity & Participating Preference Share Capital", kind: "calc", formula: function (g, c) { return num(g("1.1a", c)) + num(g("1.1b", c)); },
      kb: { calc: "1.1 = 1.1(a) + 1.1(b)" } },
    { id: "1.1a", label: "(a) Ordinary / Equity Share", kind: "input", indent: 1 },
    { id: "1.1b", label: "(b) Participating Preference Share", kind: "input", indent: 1 },
    { id: "1.2", label: "1.2 Non-Participating Preference Share", kind: "input",
      kb: { what: "Preference shares that do NOT participate in surplus profit. Treated as debt-like, kept separate from equity." } }
  ]},
  { id: "s2b2", title: "2. Non-Resident Holdings", cols: COLS4, unit: "INR lakh",
    note: "Enter this manually. The breakdown of which non-resident shareholders hold equity / participating preference capital (items 1–12) comes from the shareholding note or MGT-7 and is generally NOT auto-imported — auto-import only fills item 2.1.1 “Companies” when a foreign parent is clearly detected. Add each non-resident holder’s figures below.", rows: [
    { id: "2.1", label: "2.1 Equity & Participating Preference share capital", kind: "calc", formula: function (g, c) { return num(g("2.1.1", c)) + num(g("2.1.2", c)); },
      kb: { what: "Portion of equity & participating preference capital held by non-residents.", calc: "2.1 = 2.1.1 (Equity) + 2.1.2 (Participating Preference)" } },
    { id: "2.1.1", label: "2.1.1 Equity share capital (sum of items 1–12)", kind: "calc", formula: sumIds(invIds("eq")) },
    ].concat(invRows("eq")).concat([
    { id: "2.1.2", label: "2.1.2 Participating Preference share capital (sum of items 1–12)", kind: "calc", formula: sumIds(invIds("pps")) },
    ]).concat(invRows("pps")).concat([
    { id: "2.2", label: "2.2 Non-Participating Preference Share (non-resident)", kind: "input" },
    { id: "2.3", label: "2.3 Non-Resident Equity & Participating Preference Share Capital %", kind: "calc", pctRow: true,
      formula: function (g, c) { if (c === "amtPrev" || c === "amtCur") return pct(num(g("2.1", c)), num(g("1.1", c))); return null; },
      kb: { what: "Share of the company's equity held by non-residents.", calc: "2.3 = 2.1 (non-resident equity) ÷ 1.1 (total equity) × 100", mistakes: "Value above 100% means non-resident holding exceeds total capital — recheck entries." } }
  ])},
  { id: "s2b3", title: "3. Profit & Loss Account (from P/L Account)", cols: COLS2, unit: "INR lakh", flow: true, rows: [
    { id: "3.1", label: "3.1 Profit (+) / Loss (−) before tax", kind: "input" },
    { id: "3.2", label: "3.2 Profit (+) / Loss (−) after tax", kind: "input" },
    { id: "3.3", label: "3.3 Dividend (Interim and Final)", kind: "input" },
    { id: "3.4", label: "3.4 Tax on Dividend (if any)", kind: "input" },
    { id: "3.5", label: "3.5 Retained Profit", kind: "calc", formula: function (g, c) { return num(g("3.2", c)) - num(g("3.3", c)) - num(g("3.4", c)); },
      kb: { calc: "3.5 = 3.2 − 3.3 − 3.4" } }
  ]},
  { id: "s2b4", title: "4. Reserves & Surplus (from Balance Sheet)", cols: COLS2, unit: "INR lakh", flow: true, rows: [
    { id: "4.1", label: "4.1 Reserves and Surplus", kind: "input" },
    { id: "4.2", label: "4.2 Of which, Profit(+) / Loss(−) account balance", kind: "input" },
    { id: "4.3", label: "4.3 Net Worth of Company", kind: "calc", formula: function (g, c) { return num(g("1.1", c)) + num(g("4.1", c)); },
      kb: { what: "Net worth as defined for FLA = paid-up equity + reserves & surplus.", calc: "4.3 = 1.1 (Equity & PPS) + 4.1 (Reserves & Surplus)" } }
  ]},
  { id: "s2b5", title: "5. Sales and Purchase during the financial year", cols: COLS2, unit: "INR lakh", flow: true,
    note: "Always cross-verify Exports (5.2) and Imports (5.5) against the financials. Foreign-currency notes (earnings / expenditure in foreign currency, CIF value of imports) vary in layout and units — confirm the figure and the year before filing.", rows: [
    { id: "5.1", label: "5.1 Domestic Sales", kind: "input" },
    { id: "5.2", label: "5.2 Exports", kind: "input" },
    { id: "5.3", label: "5.3 Total Sales", kind: "calc", formula: function (g, c) { return num(g("5.1", c)) + num(g("5.2", c)); }, kb: { what: "Total sales / revenue from operations for the year — the domestic sales plus the exports. This is the figure the dashboard splits into 5.1 Domestic and 5.2 Exports.", calc: "5.3 = 5.1 Domestic Sales + 5.2 Exports  (auto-calculated)", instruction: "Comes from ‘Revenue from operations’ in the Profit & Loss account (goods + services). You don't type it — enter 5.2 Exports and the domestic part is worked out.", faq: "FAQ 2 · Q42." } },
    { id: "5.4", label: "5.4 Domestic Purchase", kind: "input" },
    { id: "5.5", label: "5.5 Imports", kind: "input" },
    { id: "5.6", label: "5.6 Total Purchase", kind: "calc", formula: function (g, c) { return num(g("5.4", c)) + num(g("5.5", c)); }, kb: { what: "Total purchases for the year — the domestic purchases plus the imports. This is the firm's ‘purchases’ figure that the dashboard splits into 5.4 Domestic and 5.5 Imports.", calc: "5.6 = 5.4 Domestic Purchase + 5.5 Imports  (auto-calculated)", instruction: "Purchases = all operating expenses − depreciation + additions to fixed assets (per the firm's working); imports are then split out from it.", faq: "FAQ 2 · Q42." } }
  ]},
  { id: "s2b6", title: "6. Employee Information (in actual numbers)", cols: COLS2, unit: "count", flow: true, integer: true, rows: [
    { id: "6.1", label: "6.1 No. of employees on payroll", kind: "input", integer: true }
  ]}
];

/* capital-block template used by sections 3 & 4 (each block is its own namespace) */
function fdiCapRows(liabLabel, claimLabel) {
  function kbEq(lbl) {
    var claim = /claim/i.test(lbl);
    return {
      what: lbl + " — EQUITY & participating-preference capital. " + (claim
        ? "The reverse-investment / claim side: equity your company holds back in the non-resident counterpart under this relationship (usually nil)."
        : "The entity's equity held by the non-resident direct investor, at OFBV (own funds at book value) for unlisted companies / market value for listed."),
      calc: claim ? null : "1.1 = Net Worth (Section 2 · 4.3) × non-resident holding %   — the OFBV method, auto-filled.",
      instruction: claim
        ? "Take from the shareholding note / MGT-7 — equity held the reverse way round under the same relationship. For most companies this is nil."
        : "Unlisted: OFBV (net worth × the non-resident's %). Listed: market value. The dashboard auto-fills this and the blue dot shows the working — cross-check it.",
      faq: "FAQ 1 · Q27, Q30."
    };
  }
  function kbOc(lbl) {
    var claim = /claim/i.test(lbl);
    return {
      what: lbl + " — OTHER (non-equity) CAPITAL. " + (claim
        ? "Outstanding amounts RECEIVABLE (claims) from the counterpart — loans given, trade & other receivables."
        : "Outstanding amounts PAYABLE (liabilities) to the counterpart — loans taken, trade & other payables."),
      calc: "2.0 Other Capital = 2.1 − 2.2",
      instruction: "Take from the related-party (Ind-AS 24) note — the ‘Balances outstanding at the year end’ with the direct investor. " + (claim
        ? "Sum the amounts RECEIVABLE from the direct investor (loans given, due-from, receivables)."
        : "Sum the amounts PAYABLE to the direct investor (loans taken, due-to, payables)."),
      mistakes: "Only the DIRECT INVESTOR's balances go here — not trade payables/receivables with unrelated foreign parties (those are Other Investment, item 4). Confirm the party is the non-resident investor.",
      faq: "FAQ 1 · Q30; FAQ 2 · Q51."
    };
  }
  return [
    { id: "1.0", label: "1.0 Equity & PPS Capital", kind: "calc", formula: function (g, c) { return num(g("1.1", c)) - num(g("1.2", c)); }, kb: { calc: "1.0 = 1.1 − 1.2", what: "Net equity position under the direct-investment relationship.", faq: "FAQ 1 · Q27." } },
    { id: "1.1", label: "1.1 " + liabLabel, kind: "input", kb: kbEq(liabLabel) },
    { id: "1.2", label: "1.2 " + claimLabel, kind: "input", kb: kbEq(claimLabel) },
    { id: "2.0", label: "2.0 Other Capital", kind: "calc", formula: function (g, c) { return num(g("2.1", c)) - num(g("2.2", c)); }, kb: { calc: "2.0 = 2.1 − 2.2", what: "Net non-equity (debt / other capital) position under the relationship.", faq: "FAQ 1 · Q30." } },
    { id: "2.1", label: "2.1 " + liabLabel, kind: "input", kb: kbOc(liabLabel) },
    { id: "2.2", label: "2.2 " + claimLabel, kind: "input", kb: kbOc(claimLabel) },
    { id: "3.0", label: "3.0 Disinvestments during the year", kind: "input", kb: { what: "Equity sold, redeemed, bought back or otherwise disinvested under this relationship during the year.", instruction: "Report the value disinvested DURING the year — not the closing balance.", faq: "FAQ 1 · Q31." } }
  ];
}
function portfolioRows() {
  return [
    { id: "1.0", label: "1.0 Equity Securities (at market values)", kind: "input" },
    { id: "2.0", label: "2.0 Debt Securities", kind: "calc", formula: function (g, c) { return num(g("2.1", c)) + num(g("2.2", c)); }, kb: { what: "Debt securities held as PORTFOLIO investment (not under the FDI/DI blocks) — money-market instruments plus longer bonds/debentures. A non-resident holding only debentures/CCDs and no equity is reported here.", calc: "2.0 = 2.1 Money-market instruments (maturity ≤ 1 year) + 2.2 Bonds & other instruments (maturity > 1 year)", instruction: "Split by original maturity: ≤ 1 year → 2.1, > 1 year → 2.2. Value at market value.", faq: "FAQ 2 · Q52, Q53, Q64, Q65." } },
    { id: "2.1", label: "2.1 Money Market Instruments (maturity ≤ 1 year)", kind: "input", indent: 1 },
    { id: "2.2", label: "2.2 Bonds & other instruments (maturity > 1 year)", kind: "input", indent: 1 },
    { id: "3.0", label: "3.0 Disinvestments during the year", kind: "input" }
  ];
}
function otherInvRows(lastLabel) {
  var side = /receiv/i.test(lastLabel) ? "claim" : "liab";      // Section 4 = claims (assets), Section 3 = liabilities
  var withWhom = side === "claim" ? "owed TO you BY" : "owed BY you TO";
  var acct = side === "claim" ? "receivable from" : "payable to";
  function oi(what, where) {
    return { what: "Item 4 · Other Investment — outstanding financial " + (side === "claim" ? "CLAIMS on" : "LIABILITIES with") + " foreign UNRELATED parties (parties that are NOT your direct investor / DIE and NOT a group entity). " + what,
      instruction: "Where to find it: " + where + " Report only the balance with a NON-resident party; a DOMESTIC balance is excluded even if it is denominated in foreign currency.",
      mistakes: "Do NOT report balances with your foreign parent / direct investor here — those go in the FDI/ODI 'Other capital' (2.1/2.2). Do NOT include EEFC bank balances (they create no external asset/liability). Only cross-border, unrelated-party balances belong in item 4.",
      faq: side === "claim" ? "FAQ 2 · Q66." : "FAQ 2 · Q54, Q55." };
  }
  return [
    { id: "1.1", label: "1.1 Trade Credit", kind: "input",
      kb: oi("Trade credit = amounts " + acct + " overseas suppliers/customers for goods & services (creditors/debtors on trade account) that are unrelated foreign parties.",
             "the trade payables / trade receivables note — the portion " + withWhom + " non-resident, non-group parties.") },
    { id: "1.2", label: "1.2 Loans", kind: "input",
      kb: oi("Loans " + acct + " unrelated non-residents (borrowings from / lending to foreign parties that are not your direct investor or group).",
             "the borrowings / loans-and-advances notes — the ECB / foreign-loan balances " + withWhom + " unrelated non-residents (a loan from your foreign parent is NOT here — it is Other capital 2.1).") },
    { id: "1.3", label: "1.3 Currency and Deposits", kind: "input",
      kb: oi("Foreign-currency holdings and deposits held abroad / with non-residents (e.g. a bank account or deposit held OUTSIDE India with a foreign bank).",
             "the cash & bank / deposits note. NOTE: an EEFC account with a bank IN India is a DOMESTIC balance and is EXCLUDED (FAQ 2 · Q55).") },
    { id: "1.4", label: "1.4 " + lastLabel, kind: "input",
      kb: oi("Any other outstanding " + acct + " / from unrelated non-residents not covered above — other receivable & payable accounts. Also: share application money received from a foreign investor who does NOT hold your equity as on the reference date is reported here.",
             "the other-current-assets / other-payables / share-application-money notes.") },
    { id: "T", label: "Total", kind: "calc", formula: function (g, c) { return num(g("1.1", c)) + num(g("1.2", c)) + num(g("1.3", c)) + num(g("1.4", c)); }, kb: { calc: "Total = 1.1 + 1.2 + 1.3 + 1.4", what: "Total Other Investment (item 4) with foreign unrelated parties." } }
  ];
}

/* ================================================================== *
 * SCHEMA — Section 3 (Foreign Liabilities) & 4 (Foreign Assets)
 *   Parts described declaratively; rendered by renderParts().
 * ================================================================== */
var S3_PARTS = [
  { type: "note", text: "Foreign Liabilities — investment made in your company by non-residents." },
  { type: "scalars", title: "1. Investment in India under FDI Scheme (10% or more Equity)", gate: "fdiCount", fields: [
    { id: "fdiCount", label: "1.a No. of foreign direct investors (10% or more) at year-end", type: "number", kbKey: "s3:count" },
    { id: "fdiFirst", label: "1.a.1 Month & Year of receiving FDI first time", type: "month", kbKey: "fdi:first" }
  ]},
  { type: "entities", listKey: "fdiInvestors", gateOf: "fdiCount", title: "1.b FDI — Non-resident investors (≥ 10%)" },
  { type: "capital", block: { id: "fdi10cap", kbKey: "fdi:cap", title: "FDI ≥10% — Capital (INR lakh)", cols: COLS2, unit: "INR lakh", gateOf: "fdiCount",
      note: "Always cross-verify Liabilities to Direct Investor (2.1) and Claims on Direct Investor (2.2) against the related-party (Ind-AS 24) note — these are the payables to / receivables from the foreign direct investor, and related-party layouts vary.",
      rows: fdiCapRows("Liabilities to Direct Investor", "Claims on Direct Investor (Reverse Investment)") } },
  { type: "scalars", title: "2. Investment in India under FDI Scheme (Less than 10% Equity)", gate: "fdiLtCount", fields: [
    { id: "fdiLtCount", label: "2.a No. of countries with aggregate foreign equity < 10%", type: "number", kbKey: "s3:lt10" }
  ]},
  { type: "entities", listKey: "fdiLtInvestors", gateOf: "fdiLtCount", title: "2.b Direct Investment (< 10%)" },
  { type: "capital", block: { id: "fdiLtCap", kbKey: "fdi:cap", title: "FDI <10% — Capital (INR lakh)", cols: COLS2, unit: "INR lakh", gateOf: "fdiLtCount",
      rows: fdiCapRows("Liabilities to Direct Investor", "Claims on Direct Investor (Reverse Investment)") } },
  { type: "scalars", title: "3. Portfolio Investment in India", fields: [
    { id: "pfInPctPrev", label: "% Equity & PPS holding — previous year", type: "pct", kbKey: "portfolio" },
    { id: "pfInPctCur", label: "% Equity & PPS holding — current year", type: "pct", kbKey: "portfolio" }
  ]},
  { type: "capital", block: { id: "pfIn", kbKey: "portfolio", title: "Portfolio Investment in India (INR lakh)", cols: COLS2, unit: "INR lakh", rows: portfolioRows() } },
  { type: "capital", block: { id: "otherLiab", kbKey: "otherinv", title: "4. Other Investment — Outstanding Liabilities with Foreign Unrelated Parties (INR lakh)", cols: COLS2, unit: "INR lakh", rows: otherInvRows("Other payable accounts") } }
];

var S4_PARTS = [
  { type: "note", text: "Foreign Assets — investment made by your company abroad." },
  { type: "scalars", title: "1. Equity, Reserves & Surplus of Direct Investment Enterprise (DIE) Abroad (10% or more)", gate: "odiCount", fields: [
    { id: "odiCount", label: "1.a No. of Direct Investment Enterprises (DIE) abroad at year-end", type: "number", kbKey: "s4:overview" },
    { id: "odiFirst", label: "1.a.1 Month & Year ODI made first time", type: "month", kbKey: "s4:overview" }
  ]},
  { type: "entities", listKey: "dieList", gateOf: "odiCount", title: "DIE Abroad (≥ 10%)", die: true },
  { type: "capital", block: { id: "dieFin", kbKey: "die:fin", dieSrc: true, title: "Financial details of DIE (Amount in Foreign Currency — actual)", cols: COLS2, unit: "Foreign currency (actual)", gateOf: "odiCount", rows: [
    { id: "3.1", label: "3.1 Reported Foreign currency (code)", kind: "text" },
    { id: "3.2", label: "3.2 Total Equity of DIE (Paid-up Capital)", kind: "input" },
    { id: "3.3", label: "3.3 Equity of DIE held by you (at face value)", kind: "input" },
    { id: "3.4", label: "3.4 Reserves and Surplus", kind: "input" },
    { id: "3.4.1", label: "3.4.1 Of which, Profit(+)/Loss(−) balance", kind: "input", indent: 1 },
    { id: "3.5", label: "3.5 Net Worth of DIE", kind: "calc", formula: function (g, c) { return num(g("3.2", c)) + num(g("3.4", c)); }, kb: { what: "Net worth of the overseas Direct Investment Enterprise (the company abroad you invested in), in the DIE's OWN foreign currency — its total paid-up equity plus reserves & surplus. Used with your % holding to value the investment.", calc: "3.5 = 3.2 Total Equity (paid-up capital) + 3.4 Reserves & Surplus  (auto-calculated)", instruction: "Taken from the DIE's own financial statements (kept in foreign currency, no conversion). It fills automatically when you import the overseas entity's financials.", faq: "FAQ 2 · Q58, Q61." } },
    { id: "3.6", label: "3.6 Exchange rate (Rs per unit foreign currency)", kind: "input" },
    { id: "3.7", label: "3.7 Total Sales", kind: "input" },
    { id: "3.7.1", label: "3.7.1 Of which, Exports", kind: "input", indent: 1 },
    { id: "3.8", label: "3.8 Total Purchase", kind: "input" },
    { id: "3.8.1", label: "3.8.1 Of which, Imports", kind: "input", indent: 1 },
    { id: "3.9", label: "3.9 No. of Employees on Payroll", kind: "input", integer: true }
  ] } },
  { type: "capital", block: { id: "odi10cap", kbKey: "fdi:cap", title: "ODI ≥10% — Capital (INR lakh)", cols: COLS2, unit: "INR lakh", gateOf: "odiCount",
      rows: fdiCapRows("Claims on Direct Investment Enterprise", "Liabilities to Direct Investment Enterprise (Reverse investment)") } },
  { type: "scalars", title: "2. Direct Investment Abroad (Less than 10% equity)", gate: "odiLtCount", fields: [
    { id: "odiLtCount", label: "2.a No. of countries with < 10% equity holding", type: "number", kbKey: "s4:overview" }
  ]},
  { type: "entities", listKey: "diAbroadList", gateOf: "odiLtCount", title: "2.b Direct Investment Abroad (< 10%)", die: true },
  { type: "capital", block: { id: "odiLtCap", kbKey: "fdi:cap", title: "DI Abroad <10% — Capital (INR lakh)", cols: COLS2, unit: "INR lakh", gateOf: "odiLtCount",
      rows: fdiCapRows("Claims on Direct Investment Enterprise", "Liabilities to Direct Investment Enterprise (Reverse investment)") } },
  { type: "scalars", title: "3. Portfolio Investments Abroad", fields: [
    { id: "piCountries", label: "3.a No. of countries with portfolio investment", type: "number", kbKey: "s4:overview" }
  ]},
  { type: "capital", block: { id: "pfAbroad", kbKey: "portfolio", title: "Portfolio Investments Abroad (INR lakh)", cols: COLS2, unit: "INR lakh", rows: portfolioRows() } },
  { type: "capital", block: { id: "otherAsset", kbKey: "otherinv", title: "4. Other Investment — Outstanding Claims on Foreign Unrelated Parties (INR lakh)", cols: COLS2, unit: "INR lakh", rows: otherInvRows("Other receivable accounts") } }
];

/* index every schema row by id for KB lookup + search */
var ROW_INDEX = {};
(function indexRows() {
  S2_BLOCKS.forEach(function (b) { b._byId = {}; b.rows.forEach(function (r) { b._byId[r.id] = r; ROW_INDEX["s2:" + r.id] = { row: r, block: b, section: "s2" }; }); });
  [["s3", S3_PARTS], ["s4", S4_PARTS]].forEach(function (pair) {
    pair[1].forEach(function (part) {
      if (part.type === "capital") {
        part.block._byId = {};
        part.block.rows.forEach(function (r) { part.block._byId[r.id] = r; ROW_INDEX[pair[0] + ":" + part.block.id + ":" + r.id] = { row: r, block: part.block, section: pair[0] }; });
      }
    });
  });
})();

/* ================================================================== *
 * Formula engine — resolvers
 * ================================================================== */
// section 2: one flat namespace, cross-block formulas allowed
function s2Resolver(store) {
  var byId = {}; S2_BLOCKS.forEach(function (b) { for (var k in b._byId) byId[k] = b._byId[k]; });
  var cache = {};
  function resolve(rowId, col) {
    var key = rowId + "|" + col;
    if (key in cache) return cache[key];
    var row = byId[rowId];
    var v;
    if (row && row.kind === "calc" && row.formula) {
      cache[key] = 0; // recursion guard
      v = row.formula(function (rid, c) { return resolve(rid, c === undefined ? col : c); }, col);
    } else { v = store[rowId + "." + col]; v = (v === "" || v == null) ? null : v; }
    cache[key] = (v == null || isNaN(v)) ? (row && row.kind === "calc" ? 0 : null) : Number(v);
    return cache[key];
  }
  return resolve;
}
// section 3/4 capital block: block-scoped namespace, key = blockId.rowId.col
function blockResolver(store, block) {
  var cache = {};
  function resolve(rowId, col) {
    var key = rowId + "|" + col;
    if (key in cache) return cache[key];
    var row = block._byId[rowId];
    var v;
    if (row && row.kind === "calc" && row.formula) {
      cache[key] = 0;
      v = row.formula(function (rid, c) { return resolve(rid, c === undefined ? col : c); }, col);
    } else { v = store[block.id + "." + rowId + "." + col]; v = (v === "" || v == null) ? null : v; }
    cache[key] = (v == null || isNaN(v)) ? (row && row.kind === "calc" ? 0 : null) : Number(v);
    return cache[key];
  }
  return resolve;
}

/* ================================================================== *
 * App state
 * ================================================================== */
var current = null;   // active filing
var view = "list";    // list | overview | s1 | s2 | s3 | s4 | validate

function newFiling() {
  return { id: uid(), createdAt: Date.now(), currentYearEnd: new Date().getFullYear(),
    s1: {}, s2: {}, s3: { fdiInvestors: [], fdiLtInvestors: [] }, s4: { dieList: [], diAbroadList: [] }, notes: {} };
}
function yearLabels(f) {
  var y = f.currentYearEnd || new Date().getFullYear();
  return {
    curPoint: "End-Mar " + y, prevPoint: "End-Mar " + (y - 1),
    curFlow: "Apr–Mar " + (y - 1) + "/" + String(y).slice(2), prevFlow: "Apr–Mar " + (y - 2) + "/" + String(y - 1).slice(2)
  };
}
function colLabel(f, block, col) {
  var yl = yearLabels(f);
  var when = block.flow ? (col.pt === "cur" ? yl.curFlow : yl.prevFlow) : (col.pt === "cur" ? yl.curPoint : yl.prevPoint);
  if (block.integer || col.kind === undefined) return when;
  return (col.kind === "sh" ? "No. of shares" : "Amount") + " — " + when;
}

/* ================================================================== *
 * RENDER — navigation
 * ================================================================== */
function renderNav() {
  var nav = $("#mainNav"); nav.innerHTML = "";
  $("#backToListBtn").hidden = !current;
  if (!current) {
    [["list", "▤", "All Filings"], ["kb", "❔", "Knowledge Base"], ["manual", "📖", "User Manual"]].forEach(function (it) {
      nav.appendChild(el("button", { class: "nav-item" + (view === it[0] ? " active" : ""), "data-view": it[0], onclick: function () { go(it[0]); },
        html: '<span class="nav-ico">' + it[1] + "</span> " + it[2] }));
    });
    return;
  }
  var v = validateAll(current);
  var counts = { s1: cnt(v, "s1"), s2: cnt(v, "s2"), s3: cnt(v, "s3"), s4: cnt(v, "s4") };
  var items = [
    ["overview", "◈", "Overview", null],
    ["s1", "①", "Section 1 · Identification", counts.s1],
    ["s2", "②", "Section 2 · Financials", counts.s2],
    ["s3", "③", "Section 3 · Foreign Liabilities", counts.s3],
    ["s4", "④", "Section 4 · Foreign Assets", counts.s4],
    ["validate", "✓", "Validation & Export", { e: v.filter(function (x) { return x.level === "error"; }).length, w: v.filter(function (x) { return x.level === "warn"; }).length }],
    ["flair", "✉", "FLAIR Documents", null],
    ["kb", "❔", "Knowledge Base", null],
    ["manual", "📖", "User Manual", null]
  ];
  items.forEach(function (it) {
    var badge = "";
    var c = it[3];
    if (c) {
      if (c.e > 0) badge = '<span class="nav-badge err">' + c.e + "</span>";
      else if (c.w > 0) badge = '<span class="nav-badge warn">' + c.w + "</span>";
      else if (it[0] === "validate") badge = '<span class="nav-badge ok">✓</span>';
    }
    nav.appendChild(el("button", { class: "nav-item" + (view === it[0] ? " active" : ""), onclick: function () { go(it[0]); },
      html: '<span class="nav-ico">' + it[1] + "</span> " + it[2] + badge }));
  });
}
function cnt(v, sec) { var e = 0, w = 0; v.forEach(function (x) { if (x.section === sec) { if (x.level === "error") e++; else if (x.level === "warn") w++; } }); return { e: e, w: w }; }

function go(v) { view = v; render(); }

/* Navigate to a validation issue's exact field and flash it, so a user can
   see *where* the problem is instead of just landing on the section.
   target = { view, field }  (Section 1 input id)  OR  { view, cell }  (a
   Section 2/3/4 cell key, e.g. "2.3.amtCur" / "fdi10cap.1.1.amtCur"). */
function goToField(target) {
  if (!target || !target.view) return;
  view = target.view; render();
  focusField(target);
}
function focusField(target) {
  if (!target) return;
  var run = function () {
    var elm = null;
    if (target.view === "s1" && target.field) elm = document.getElementById("s1_" + target.field);
    else if (target.cell) elm = document.querySelector('[data-cell="' + target.cell + '"]');
    if (!elm) return;
    var host = (elm.closest && (elm.closest(".field") || elm.closest(".f-row"))) || elm;
    try { elm.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { try { elm.scrollIntoView(); } catch (e2) {} }
    host.classList.remove("field-flash"); void host.offsetWidth; host.classList.add("field-flash"); // restart the animation
    setTimeout(function () { host.classList.remove("field-flash"); }, 2400);
    if (elm.focus) { try { elm.focus({ preventScroll: true }); } catch (e3) { try { elm.focus(); } catch (e4) {} } }
  };
  // render() has already built the DOM synchronously, so a short timeout is
  // enough (and reliable even when the tab isn't actively painting — a bare
  // requestAnimationFrame can stall in a backgrounded tab).
  setTimeout(run, 30);
}

/* ================================================================== *
 * RENDER — root
 * ================================================================== */
function render() {
  renderNav();
  var c = $("#viewContainer"); c.innerHTML = "";
  var title = { list: "Filings", overview: "Overview", s1: "Section 1 · Identification", s2: "Section 2 · Financials", s3: "Section 3 · Foreign Liabilities", s4: "Section 4 · Foreign Assets", validate: "Validation & Export", flair: "FLAIR Documents", kb: "Knowledge Base", manual: "User Manual" }[view] || "FLA";
  $("#viewTitle").textContent = title;
  // The top company-search is irrelevant on the KB / manual views — hide it there.
  var gsWrap = document.querySelector(".global-search");
  if (gsWrap) { gsWrap.hidden = (view === "kb" || view === "manual"); if (gsWrap.hidden) { var sr = $("#searchResults"); if (sr) sr.hidden = true; } }
  if (view === "manual") return renderManual(c);
  if (view === "kb") return renderKB(c);
  if (!current || view === "list") { renderList(c); return; }
  if (view === "overview") return renderOverview(c);
  if (view === "s1") return renderS1(c);
  if (view === "s2") return renderSection(c, "s2", S2_BLOCKS);
  if (view === "s3") return renderParts(c, "s3", S3_PARTS);
  if (view === "s4") return renderParts(c, "s4", S4_PARTS);
  if (view === "validate") return renderValidate(c);
  if (view === "flair") return renderFlair(c);
}

/* ---------------- User Manual ---------------- */
function renderManual(c) {
  c.appendChild(el("div", { class: "page-head" }, [el("div", null, [
    el("h2", { text: "User Manual" }),
    el("p", { text: "How to prepare an RBI FLA return with this dashboard, step by step." })
  ])]));
  function card(title, kids) { return el("div", { class: "card card-pad", style: "margin-bottom:16px" }, [el("h3", { text: title, style: "margin:0 0 8px" })].concat(kids)); }
  function p(html) { return el("p", { class: "man-p", html: html }); }
  function visual(html, caption) { return el("div", null, [el("div", { class: "man-visual", html: html }), caption ? el("div", { class: "man-cap", html: caption }) : null]); }
  function steps(arr) { var ol = el("ol", { class: "man-list" }); arr.forEach(function (t) { ol.appendChild(el("li", { html: t })); }); return ol; }
  var wrap = el("div");

  // little UI mock-ups drawn with the app's own styles (theme-aware)
  var flow = ["Create filing", "Import financials", "Review &amp; Apply", "Fill sections", "Validate", "Export"];
  var flowHtml = '<div class="man-flow">' + flow.map(function (t, i) {
    return (i ? '<span class="man-arrow">→</span>' : "") + '<span class="man-step"><span class="man-step-n">' + (i + 1) + "</span>" + t + "</span>";
  }).join("") + "</div>";
  // import-review mock-up (HTML — reflows, never clips) + annotation legend
  var reviewMock = '<div class="man-mock">' +
      '<div class="man-mrow man-mhead"><span>FLA field</span><span>Comes from (line)</span><span>Prev</span><span>Cur</span></div>' +
      '<div class="man-mrow"><span>4.1 Reserves &amp; Surplus</span><span class="man-sel">Other equity · BS·C6&nbsp; <b>▾</b></span><span>200.10</span><span class="man-cur">236.59</span></div>' +
      '<div class="man-mrow"><span>5.2 Exports</span><span class="man-sel man-sel-red">— choose line —&nbsp; <b>▾</b></span><span>—</span><span class="man-cur man-muted">—</span></div>' +
    '</div>' +
    '<ul class="man-legend">' +
      '<li><span class="man-tag">▾ Comes&nbsp;from</span> Change the source line here.</li>' +
      '<li><span class="man-tag man-tag-red">— choose line —</span> Nothing matched — pick the source yourself.</li>' +
    '</ul>';
  // field anatomy mock-up (HTML) + legend
  var fieldMock = '<div class="man-mock man-mock-pad">' +
      '<div class="man-frow"><span class="man-flabel">4.1 Reserves and Surplus <span class="man-i">i</span></span><span class="man-fin">53,361.34 <span class="man-dot"></span></span></div>' +
    '</div>' +
    '<ul class="man-legend">' +
      '<li><span class="man-dot"></span> <strong>Blue dot</strong> — the value was imported; click it for the exact sheet &amp; cell.</li>' +
      '<li><span class="man-i">i</span> <strong>Info</strong> — opens guidance for that field.</li>' +
    '</ul>';

  wrap.appendChild(card("What this dashboard does", [
    p("It helps you prepare the RBI <strong>Foreign Liabilities &amp; Assets (FLA)</strong> annual return. It runs entirely in your browser — nothing is uploaded anywhere, and it works offline. You import a company’s financial statements, review the auto-filled figures, fix anything needed, and export a ready-reference Excel that mirrors the firm’s FLA format for filing on the RBI FLAIR portal."),
    visual(flowHtml, "The overall flow, start to finish.")
  ]));

  wrap.appendChild(card("Step-by-step", [
    steps([
      "<strong>Create a filing</strong> — on <em>Filings</em>, click <strong>+ New Filing</strong>. Enter the company name, PAN, CIN and the reporting year (FY ending 31 March). The CIN auto-fills listed status and company type.",
      "<strong>Import financials</strong> — open the filing → <em>Overview</em> → <strong>Import from financial statements</strong> (or drag the .xlsx anywhere). The Balance Sheet, P&amp;L and Notes are recognised automatically.",
      "<strong>Review before Apply</strong> — every value shows the exact line it came from and the units. Change a source with the dropdown, confirm the scale (Rupees / Lakh / Crore…), then click <strong>Apply</strong>.",
      "<strong>Fill the sections</strong> — Section 1 (identification), Section 2 (financials), Section 3 (foreign liabilities / FDI), Section 4 (foreign assets / ODI). Blue dots mark imported values — click one to see its source.",
      "<strong>Carry Section 1 forward</strong> — in Section 1, <em>Import from previous FLA Excel</em> pulls last year’s identification details (the account-closing date rolls to the current year automatically).",
      "<strong>Validate &amp; export</strong> — the <em>Validation &amp; Export</em> tab lists anything to fix (click <strong>Fix →</strong> to jump to the field) and exports the return as Excel.",
      "<strong>FLAIR Documents</strong> — generate the Authority / Verification / Change-request letters, store the acknowledgement PDF, and keep FLAIR login credentials."
    ]),
    visual(reviewMock, "The <strong>import review</strong> — each FLA field, the financial line it came from, and both years. Review, then click <strong>Apply</strong>.")
  ]));

  wrap.appendChild(card("Reading the screen", [
    visual(fieldMock, "What the markers on a field mean.")
  ]));

  wrap.appendChild(card("Fixing a value the import missed", [
    p("On the <em>Overview</em> there is an <strong>“Imported values &amp; their source”</strong> panel. For any field, click <strong>source</strong> to pick the exact financial line it should come from (with a units selector — e.g. set a note that is in crores to <em>Crore</em>). Your choice is remembered for that company next year."),
    p("For <strong>ODI</strong> (Section 4), use the <strong>“⬆ Import overseas financials”</strong> button (top-right of the DIE card, or drag the .xlsx onto it). The overseas entity’s figures (equity, reserves, sales, purchases…) fill the DIE fields automatically, <em>as reported</em> in the foreign currency — no conversion.")
  ]));

  wrap.appendChild(card("Always cross-verify these", [
    p("Auto-import is a strong first draft, not the final word. A few figures depend on judgement and vary by how each company presents its accounts — <strong>always verify</strong>:"),
    el("ul", { class: "man-list" }, [
      el("li", { html: "<strong>Section 2 · Exports (5.2) &amp; Imports (5.5)</strong> — foreign-currency notes (earnings / expenditure in foreign currency, CIF value of imports, export sales) differ in layout and units." }),
      el("li", { html: "<strong>Section 3 · Liabilities (2.1) &amp; Claims (2.2) to the direct investor</strong> — taken from the related-party (Ind-AS 24) note; confirm the party is the non-resident investor." }),
      el("li", { html: "The <strong>year</strong> of each figure — some working drafts have notes dated a year behind the balance sheet." })
    ])
  ]));

  wrap.appendChild(card("Handy features", [
    el("ul", { class: "man-list" }, [
      el("li", { html: "<strong>Undo / redo</strong> — press <kbd>Ctrl</kbd>+<kbd>Z</kbd> to undo a change, <kbd>Ctrl</kbd>+<kbd>Y</kbd> to redo." }),
      el("li", { html: "<strong>Info bubbles</strong> — the small <em>i</em> next to a field explains what it is and its formula." }),
      el("li", { html: "<strong>Knowledge Base</strong> — searchable guidance for every field; you can add your own notes or import a circular / FAQ PDF." }),
      el("li", { html: "Your data is saved in this browser and backed up automatically as you work." })
    ])
  ]));

  wrap.appendChild(el("div", { class: "card card-pad", style: "margin-bottom:16px;text-align:center;background:var(--grey-100)" }, [
    el("p", { class: "hint", style: "margin:0", html: "Created by <strong>Varsha Chopra</strong>" })
  ]));

  c.appendChild(wrap);
}

/* ---------------- List of filings ---------------- */
function renderList(c) {
  var head = el("div", { class: "page-head" }, [
    el("div", null, [el("h2", { text: "FLA Return Filings" }), el("p", { text: "Prepare, validate and export RBI Foreign Liabilities & Assets returns." })]),
    el("div", { class: "row-actions" }, [
      el("button", { class: "btn btn-primary", html: "+ New Filing", onclick: function () { createFilingFlow(); } })
    ])
  ]);
  c.appendChild(head);

  if (!DB.filings.length) {
    c.appendChild(el("div", { class: "empty-state" }, [
      el("div", { class: "es-ico", text: "▤" }),
      el("h3", { text: "No filings yet" }),
      el("p", { text: "Use “+ New Filing” at the top right to create your first FLA return, or upload a financials workbook to pre-fill it." })
    ]));
    return;
  }
  var grid = el("div", { class: "filing-grid" });
  DB.filings.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).forEach(function (f) {
    var v = validateAll(f); var errs = v.filter(function (x) { return x.level === "error"; }).length;
    var comp = completeness(f);
    var pill = errs ? el("span", { class: "pill err", text: errs + " to fix" }) : (comp >= 99 ? el("span", { class: "pill ok", text: "Ready" }) : el("span", { class: "pill info", text: comp + "% done" }));
    var card = el("div", { class: "filing-card", onclick: function () { openFiling(f); } }, [
      el("div", { style: "display:flex;justify-content:space-between;gap:8px;align-items:flex-start" }, [
        el("div", null, [el("h3", { text: f.s1.name || "(Unnamed company)" }), el("div", { class: "fc-fy", text: f.s1.year || ("FY ending Mar " + f.currentYearEnd) })]),
        pill
      ]),
      el("div", { class: "fc-meta" }, [
        el("span", { text: "CIN: " + (f.s1.cin || "—") }),
        el("span", { text: "PAN: " + (f.s1.pan || "—") })
      ]),
      el("div", { class: "fc-foot" }, [
        el("span", { class: "hint", text: "Updated " + new Date(f.updatedAt || f.createdAt).toLocaleDateString("en-IN") }),
        el("div", { class: "row-actions" }, [
          el("button", { class: "btn btn-ghost btn-sm", text: "Roll forward", onclick: function (e) { e.stopPropagation(); rollForward(f); } }),
          el("button", { class: "btn btn-ghost btn-sm", text: "Delete", onclick: function (e) { e.stopPropagation(); delFiling(f); } })
        ])
      ])
    ]);
    grid.appendChild(card);
  });
  c.appendChild(grid);
}

function openFiling(f) { current = f; view = "overview"; render(); }

function createFilingFlow() {
  var f = newFiling();
  var body = el("div", null, [
    el("div", { class: "field", style: "margin-bottom:12px" }, [
      el("label", { html: "Company name <span class='req'>*</span>" }),
      el("input", { id: "nf_name", placeholder: "e.g. Acme Technologies Pvt Ltd" })
    ]),
    el("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px" }, [
      el("div", { class: "field" }, [el("label", { text: "PAN" }), el("input", { id: "nf_pan", placeholder: "AAAAA0000A", style: "text-transform:uppercase" })]),
      el("div", { class: "field" }, [el("label", { html: "Reporting year — FY ending 31 March <span class='req'>*</span>" }), el("input", { id: "nf_year", type: "text", inputmode: "numeric", value: new Date().getFullYear() })])
    ]),
    el("div", { class: "field", style: "margin-bottom:8px" }, [
      el("label", { text: "CIN (auto-fills listed status & company type)" }),
      el("input", { id: "nf_cin", placeholder: "U00000AA0000AAA000000", style: "text-transform:uppercase" })
    ]),
    el("p", { class: "hint", text: "Two columns are captured for every figure — the reporting year and the immediately preceding year." }),
    el("div", { class: "dropzone", id: "nf_dz", html: '<div class="dz-ico">⬆</div><strong>Optional: upload financials workbook</strong><div class="hint">.xlsx — we\'ll try to pre-fill P&L, reserves and sales figures. You can also do this later.</div>' }),
    el("input", { id: "nf_file", type: "file", accept: ".xlsx,.xls", hidden: true })
  ]);
  modal({
    title: "New FLA Filing", body: body,
    buttons: [
      { label: "Cancel", class: "btn-ghost" },
      { label: "Create", class: "btn-primary", close: false, onClick: function () {
        var name = $("#nf_name").value.trim();
        if (!name) { toast("Enter a company name", "error"); return; }
        f.s1.name = name;
        var pan = $("#nf_pan").value.trim().toUpperCase(); if (pan) f.s1.pan = pan;
        var cin = $("#nf_cin").value.trim().toUpperCase(); if (cin) f.s1.cin = cin;
        f.currentYearEnd = parseInt($("#nf_year").value, 10) || new Date().getFullYear();
        f.s1.closing = f.currentYearEnd + "-03-31";
        f.s1.year = (f.currentYearEnd - 1) + "-" + f.currentYearEnd;
        deriveFromCIN(f, f.s1.cin);
        f.updatedAt = Date.now();
        DB.filings.push(f); save();
        closeModal();
        openFiling(f);
        toast("Filing created", "success");
        if (pendingImport) { runImport(f, pendingImport.wb, pendingImport.name, pendingImport.bytes); pendingImport = null; }
      } }
    ]
  });
  // wire optional upload (click or drag-drop)
  var dz = $("#nf_dz"), fileInput = $("#nf_file");
  function takeFile(file) {
    readWorkbook(file, function (wb, name, bytes) { pendingImport = { wb: wb, name: name, bytes: bytes }; dz.querySelector("strong").textContent = "✓ " + name + " loaded — review after create"; });
  }
  dz.addEventListener("click", function () { fileInput.click(); });
  fileInput.addEventListener("change", function () { if (fileInput.files[0]) takeFile(fileInput.files[0]); });
  wireDropTarget(dz, takeFile);
}

var pendingImport = null;

function delFiling(f) {
  modal({ title: "Delete filing?", body: "<p>This permanently removes the FLA return for <strong>" + esc(f.s1.name || "this company") + "</strong> from this browser.</p>",
    buttons: [{ label: "Cancel", class: "btn-ghost" }, { label: "Delete", class: "btn-danger", onClick: function () {
      DB.filings = DB.filings.filter(function (x) { return x.id !== f.id; }); save(); if (current && current.id === f.id) current = null; render(); toast("Filing deleted");
    } }] });
}

/* Consolidated "each imported value & its source" panel for the Overview —
   the same field → source line → value view as the pre-Apply import review,
   with a per-field picker to set or change where any value comes from. */
var SOURCE_PANEL_FIELDS = [
  { id: "1.1a", label: "1.1(a) Equity Share Capital" },
  { id: "1.2", label: "1.2 Non-Participating Preference Share" },
  { id: "4.1", label: "4.1 Reserves & Surplus" },
  { id: "3.1", label: "3.1 Profit / Loss before tax" },
  { id: "3.2", label: "3.2 Profit / Loss after tax" },
  { id: "3.3", label: "3.3 Dividend" },
  { id: "3.4", label: "3.4 Tax on Dividend" },
  { id: "5.2", label: "5.2 Exports" },
  { id: "5.5", label: "5.5 Imports" }
];
function renderSourcePanel(f) {
  var hasWb = (f.imports || []).some(function (v) { return v.hasFile; });
  if (!hasWb && !Object.keys(f.src || {}).length) return null;   // nothing imported yet
  var tbl = el("div", { class: "srcpanel" });
  tbl.appendChild(el("div", { class: "srcp-row head" }, [
    el("div", { class: "srcp-f", text: "FLA field" }), el("div", { class: "srcp-src", text: "Comes from (financial line)" }),
    el("div", { class: "srcp-v", text: "Previous" }), el("div", { class: "srcp-v", text: "Current" }), el("div", { class: "srcp-act" })
  ]));
  SOURCE_PANEL_FIELDS.forEach(function (fl) {
    var src = (f.src || {})[fl.id + ".amtCur"] || (f.src || {})[fl.id + ".amtPrev"];
    var cur = f.s2[fl.id + ".amtCur"], prev = f.s2[fl.id + ".amtPrev"];
    var srcTxt = src ? (src.derived ? "Calculated" : ((src.label || "line") + (src.sheet ? " · " + src.sheet : "") + (src.cell ? " · " + src.cell : ""))) : "— not set —";
    tbl.appendChild(el("div", { class: "srcp-row" + (src ? "" : " unset") }, [
      el("div", { class: "srcp-f", text: fl.label }),
      el("div", { class: "srcp-src", text: srcTxt, title: srcTxt }),
      el("div", { class: "srcp-v", text: has(prev) ? fmt(prev, 2) : "—" }),
      el("div", { class: "srcp-v", text: has(cur) ? fmt(cur, 2) : "—" }),
      el("div", { class: "srcp-act" }, [el("button", { class: "btn btn-ghost btn-sm", html: src ? "change" : "＋ source", onclick: function () { openFieldSourcePicker(f, "s2", "", fl); } })])
    ]));
  });
  return el("div", { class: "card card-pad", style: "margin-bottom:18px" }, [
    el("h3", { text: "Imported values & their source", style: "margin-bottom:4px" }),
    el("p", { class: "hint", style: "margin:0 0 12px", html: hasWb ? "Each figure and the exact financial line it came from. Click <strong>“source”</strong> to pick or change where any value is taken from — the same choice you get before Apply, including the units (e.g. set a note that is in crores to Crore)." : "Values below were imported earlier. Re-import the workbook (above) to change a source line." }),
    tbl
  ]);
}

/* ---------------- Overview ---------------- */
function renderOverview(c) {
  var f = current, v = validateAll(f);
  var errs = v.filter(function (x) { return x.level === "error"; }).length;
  var warns = v.filter(function (x) { return x.level === "warn"; }).length;
  var comp = completeness(f);
  var r = s2Resolver(f.s2 || {});
  c.appendChild(wsHead(f, "Overview"));

  // Sections status — at the top for quick navigation
  var secGrid = el("div", { class: "stat-grid" });
  [["s1", "Section 1 · Identification"], ["s2", "Section 2 · Financials"], ["s3", "Section 3 · Foreign Liabilities"], ["s4", "Section 4 · Foreign Assets"]].forEach(function (s) {
    var cc = cnt(v, s[0]);
    secGrid.appendChild(el("div", { class: "stat", style: "cursor:pointer", onclick: function () { go(s[0]); } }, [
      el("div", { class: "st-label", text: s[1] }),
      el("div", { style: "margin-top:8px" }, [
        cc.e ? el("span", { class: "pill err", text: cc.e + " errors" }) : el("span", { class: "pill ok", text: "OK" }),
        cc.w ? el("span", { class: "pill warn", text: " " + cc.w + " warnings", style: "margin-left:6px" }) : null
      ])
    ]));
  });
  c.appendChild(el("h3", { text: "Sections", style: "margin:2px 0 12px" }));
  c.appendChild(secGrid);

  // clear separation so the summary figures don't read as more sections
  c.appendChild(el("hr", { class: "ov-divider" }));
  c.appendChild(el("h3", { text: "Summary", style: "margin:2px 0 12px" }));
  var stats = el("div", { class: "stat-grid" }, [
    stat("Completion", comp + "%", "of mandatory fields", comp),
    stat("Total Paid-up Capital", fmt(r("1.0", "amtCur")) || "0.00", "INR lakh · " + yearLabels(f).curPoint),
    stat("Non-resident holding", (function () { var p = r("2.3", "amtCur"); return p == null ? "—" : fmt(p, 1) + "%"; })(), "of equity capital"),
    stat("Net Worth", fmt(r("4.3", "amtCur")) || "0.00", "INR lakh")
  ]);
  c.appendChild(stats);

  // financials import card (click or drag-drop) — kept above the wizard
  var dz = el("div", { class: "dropzone", html: '<div class="dz-ico">⬆</div><strong>' +
    (f.lastImport ? "Re-import financials (last: " + esc(f.lastImport.file) + ")" : "Upload / drop financials workbook") +
    '</strong><div class="hint">.xlsx — Balance Sheet, P&amp;L and Notes are recognised automatically; you review every value before it is applied. You can also drop a file anywhere in this window.</div>' });
  var fileInput = el("input", { type: "file", accept: ".xlsx,.xls,.xlsm", hidden: true });
  function takeFile(file) { var fRef = f; toast("Reading " + file.name + "…"); readWorkbook(file, function (wb, name, bytes) { runImport(fRef, wb, name, bytes); }); }
  dz.addEventListener("click", function () { fileInput.click(); });
  fileInput.addEventListener("change", function () { if (fileInput.files[0]) { takeFile(fileInput.files[0]); fileInput.value = ""; } });
  wireDropTarget(dz, takeFile);
  c.appendChild(el("div", { class: "card card-pad", style: "margin-bottom:18px" }, [
    el("h3", { text: "Import from financial statements", style: "margin-bottom:10px" }), dz, fileInput
  ]));

  // Imported values & their source — the consolidated "where each figure comes
  // from" panel (like the pre-Apply import review), with a per-field picker.
  var sp = renderSourcePanel(f); if (sp) c.appendChild(sp);

  var miss = missingItems(f);
  var wizCard = el("div", { class: "card card-pad suggest-card", style: "margin-bottom:18px" }, [
    el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap" }, [
      el("div", null, [
        el("h3", { text: "🧭 Missing Information wizard" }),
        el("p", { class: "hint", style: "margin:4px 0 0", text: miss.length ? ("Skip the 100-field hunt — " + miss.length + " item(s) still need your input; everything else is auto-filled.") : "Nothing outstanding — all mandatory fields and key figures are filled." })
      ]),
      el("div", { class: "row-actions" }, [
        miss.length ? el("span", { class: "pill warn", text: miss.length + " to answer" }) : el("span", { class: "pill ok", text: "Complete" }),
        el("button", { class: "btn btn-accent btn-sm", text: miss.length ? "Fill missing info" : "Review", onclick: function () { openMissingWizard(f); } })
      ])
    ])
  ]);
  c.appendChild(wizCard);

  var vcard = el("div", { class: "card card-pad", style: "margin-bottom:18px" }, [
    el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap" }, [
      el("div", null, [
        el("h3", { text: "Pre-submission status" }),
        el("p", { class: "hint", style: "margin:4px 0 0", text: errs ? (errs + " issue(s) must be fixed before filing") : (warns ? (warns + " warning(s) to review") : "All validation checks pass — ready to export") })
      ]),
      el("div", { class: "row-actions" }, [
        errs ? el("span", { class: "pill err", text: errs + " errors" }) : el("span", { class: "pill ok", text: "No errors" }),
        warns ? el("span", { class: "pill warn", text: warns + " warnings" }) : null,
        el("button", { class: "btn btn-primary btn-sm", text: "Open validation", onclick: function () { go("validate"); } })
      ])
    ])
  ]);
  c.appendChild(vcard);

  // financials version history — every imported workbook is tracked
  if (f.imports && f.imports.length) {
    var vlist = el("div", { class: "ver-list" });
    f.imports.slice().reverse().forEach(function (v, i) {
      vlist.appendChild(el("div", { class: "ver-row" }, [
        el("div", { class: "ver-main" }, [
          el("div", { class: "ver-name" }, [document.createTextNode(v.name), i === 0 ? el("span", { class: "pill ok", text: "current", style: "margin-left:8px" }) : null]),
          el("div", { class: "ver-meta", text: fmtDateTime(v.at) + " · applied " + v.applied + " value(s)" + (v.size ? " · " + Math.round(v.size / 1024) + " KB" : "") + (v.hasFile ? "" : " · file not stored") })
        ]),
        el("div", { class: "ver-actions" }, [
          v.hasFile ? el("button", { class: "btn btn-ghost btn-sm", title: "Download this version", text: "⬇", onclick: function () { idbGet(v.id).then(function (b) { if (b) saveBlob(b, v.name); else toast("File no longer stored", "warn"); }); } }) : null,
          v.hasFile ? el("button", { class: "btn btn-ghost btn-sm", title: "Re-import this version", text: "↺ Re-import", onclick: function () { idbGet(v.id).then(function (b) { if (!b) return toast("File no longer stored", "warn"); b.arrayBuffer().then(function (buf) { var u = new Uint8Array(buf); runImport(f, XLSX.read(u, { type: "array" }), v.name, u); }); }); } }) : null,
          el("button", { class: "btn btn-ghost btn-sm", title: "Remove from history", text: "✕", onclick: function () { idbDel(v.id); f.imports = f.imports.filter(function (e) { return e.id !== v.id; }); save(); render(); } })
        ])
      ]));
    });
    c.appendChild(el("div", { class: "card card-pad", style: "margin-bottom:18px" }, [
      el("h3", { text: "Financials versions", style: "margin-bottom:4px" }),
      el("p", { class: "hint", style: "margin:0 0 12px", text: "Every financials workbook you import is stored and tracked here (latest applied = current). Re-import or download any earlier version." }),
      vlist
    ]));
  }
}
/* ================================================================== *
 * Missing Information wizard
 *   Rather than 100 fields, surface ONLY the genuinely-missing
 *   mandatory items and let the user fill them in one place.
 * ================================================================== */
function missingItems(f) {
  var items = [];
  // Section 1 mandatory
  S1_FIELDS.forEach(function (fld) {
    if (fld.req && !(f.s1[fld.id] && String(f.s1[fld.id]).trim()))
      items.push({ scope: "s1", id: fld.id, label: fld.label, kind: fld.type === "select" ? "select" : "text", options: fld.options, view: "s1" });
  });
  // key Section 2 financial inputs (current year) when the company had activity
  var keyFin = [
    { k: "1.1a", label: "Equity share capital (1.1a) — current year" },
    { k: "4.1", label: "Reserves & Surplus (4.1) — current year" },
    { k: "3.2", label: "Profit/Loss after tax (3.2) — current year" }
  ];
  if (f.s1.anyBusiness !== "No") keyFin.push({ k: "5.1", label: "Domestic Sales (5.1) — current year" });
  keyFin.forEach(function (o) {
    if (!has(f.s2[o.k + ".amtCur"])) items.push({ scope: "s2", id: o.k + ".amtCur", label: o.label, kind: "number", view: "s2" });
  });
  // Section 3/4: if an FDI/ODI count is set, ensure at least the equity liability is present
  if (num((f.s3 || {}).fdiCount) > 0 && !has((f.s3 || {})["fdi10cap.1.1.amtCur"]))
    items.push({ scope: "s3", id: "fdi10cap.1.1.amtCur", label: "FDI ≥10% — Liabilities to Direct Investor (1.1), current year", kind: "number", view: "s3" });
  if (num((f.s4 || {}).odiCount) > 0 && !has((f.s4 || {})["odi10cap.1.1.amtCur"]))
    items.push({ scope: "s4", id: "odi10cap.1.1.amtCur", label: "ODI ≥10% — Claims on DIE (1.1), current year", kind: "number", view: "s4" });
  return items;
}
function openMissingWizard(f) {
  var items = missingItems(f);
  var body = el("div");
  if (!items.length) {
    body.appendChild(el("p", { text: "Nothing outstanding — every mandatory field and key financial figure is filled. 🎉" }));
    modal({ title: "Missing information", body: body });
    return;
  }
  body.appendChild(el("p", { class: "hint", style: "margin-top:0", text: "Everything the dashboard could derive is already filled. Only the " + items.length + " item(s) below still need your input — complete them here and the rest is done." }));
  var inputs = {};
  items.forEach(function (it) {
    var input;
    if (it.kind === "select") {
      input = el("select", { class: "f-select" });
      input.appendChild(el("option", { value: "", text: "— select —" }));
      (it.options || []).forEach(function (o) { input.appendChild(el("option", { value: o, text: o })); });
    } else {
      input = el("input", { class: "f-input " + (it.kind === "number" ? "" : "text"), type: it.kind === "number" ? "number" : "text", style: it.kind === "number" ? "" : "text-align:left", placeholder: it.kind === "number" ? "INR lakh" : "" });
    }
    inputs[it.scope + "|" + it.id] = { it: it, input: input };
    body.appendChild(el("div", { class: "field", style: "margin-bottom:12px" }, [el("label", { text: it.label }), input]));
  });
  modal({
    title: "Missing information (" + items.length + ")", body: body, lg: true,
    buttons: [
      { label: "Close", class: "btn-ghost" },
      { label: "Save answers", class: "btn-primary", onClick: function () {
        var n = 0;
        Object.keys(inputs).forEach(function (key) {
          var o = inputs[key]; var val = o.input.value.trim(); if (!val) return;
          if (o.it.scope === "s1") f.s1[o.it.id] = val;
          else if (o.it.scope === "s2") f.s2[o.it.id] = val;
          else if (o.it.scope === "s3") f.s3[o.it.id] = val;
          else if (o.it.scope === "s4") f.s4[o.it.id] = val;
          n++;
        });
        touch(); save(); render();
        toast(n ? ("Saved " + n + " answer(s)") : "No answers entered", n ? "success" : "warn");
      } }
    ]
  });
}

function stat(label, value, sub, prog) {
  var kids = [el("div", { class: "st-label", text: label }), el("div", { class: "st-value", text: value }), el("div", { class: "st-sub", text: sub })];
  if (prog != null) kids.push(el("div", { class: "progress-track" }, [el("div", { class: "progress-fill", style: "width:" + prog + "%" })]));
  return el("div", { class: "stat" }, kids);
}
function wsHead(f, title, sub, action) {
  return el("div", { class: "ws-head" }, [
    el("button", { class: "crumb crumb-link", title: "Back to all filings", onclick: function () { current = null; view = "list"; render(); },
      html: "&larr; " + esc(f.s1.name || "Unnamed company") + "  ·  " + esc(f.s1.year || "FY " + f.currentYearEnd) }),
    el("div", { style: action ? "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap" : "" }, [
      el("div", null, [el("h2", { text: title }), sub ? el("div", { class: "ws-sub", text: sub }) : null]),
      action || null
    ])
  ]);
}

/* ================================================================== *
 * RENDER — Section 1 (particulars)
 * ================================================================== */
function renderS1(c) {
  var f = current;
  // persistent per-field issue map, so the exact missing/invalid fields are
  // marked in the section itself (not only flagged as a count on the nav).
  var s1issues = {};
  validateAll(f).forEach(function (i) { if (i.target && i.target.view === "s1" && i.target.field && !s1issues[i.target.field]) s1issues[i.target.field] = i; });
  c.appendChild(wsHead(f, "Section 1 · Identification", "Company particulars. Fields marked * are mandatory in the RBI FLA portal."));
  if (Object.keys(s1issues).length) c.appendChild(el("div", { class: "sec-issue-note", html: "⚠ " + Object.keys(s1issues).length + " field(s) need attention — highlighted in red below." }));
  var block = el("div", { class: "block" });
  var bh = el("div", { class: "block-head", style: "display:flex;align-items:center;gap:12px" }, [el("h3", { text: "Company Particulars" })]);
  var s1file = el("input", { type: "file", accept: ".xlsx,.xls,.xlsm", hidden: true });
  s1file.addEventListener("change", function () { var file = s1file.files[0]; if (!file) return; toast("Reading " + file.name + "…"); readWorkbook(file, function (wb, name) { importSection1(f, wb, name); }); s1file.value = ""; });
  bh.appendChild(el("button", { class: "btn btn-ghost btn-sm", style: "margin-left:auto", title: "Carry Section 1 forward from last year's FLA workbook — or drag the file anywhere on this page", html: "⬆ Import from previous FLA Excel", onclick: function () { s1file.click(); } }));
  bh.appendChild(s1file);
  block.appendChild(bh);
  block.appendChild(el("p", { class: "hint", style: "margin:0 18px 4px", text: "Tip: you can also drag last year’s FLA workbook onto this page to carry the details forward." }));
  var grid = el("div", { class: "particulars", style: "padding:16px 18px" });
  S1_FIELDS.forEach(function (fld) {
    var val = f.s1[fld.id] || "";
    var input;
    if (fld.type === "select") {
      input = el("select", { class: "f-select", id: "s1_" + fld.id });
      input.appendChild(el("option", { value: "", text: "— select —" }));
      fld.options.forEach(function (o) { input.appendChild(el("option", { value: o, text: o, selected: o === val })); });
    } else {
      input = el("input", { id: "s1_" + fld.id, type: fld.type === "email" ? "email" : (fld.type === "date" ? "date" : "text"), value: val, placeholder: fld.placeholder || "" });
    }
    input.addEventListener("input", function () {
      var vv = input.value; if (fld.up) vv = vv.toUpperCase();
      if (fld.up) input.value = vv;
      f.s1[fld.id] = vv; touch();
      if (fld.id === "cin" && deriveFromCIN(f, vv)) render(); // auto-fill listed / type
    });
    input.addEventListener("change", function () {
      f.s1[fld.id] = input.value; touch(); renderNav();
      // live-clear this field's note once it has a value (avoids a full
      // re-render, which would steal focus when tabbing between fields)
      if (fieldEl && String(input.value).trim()) { var m = fieldEl.querySelector(".field-msg"); if (m) m.remove(); }
    });
    var lab = el("label", null, [document.createTextNode(fld.label + " "), fld.req ? el("span", { class: "req", text: "*" }) : null]);
    if (kbHas(fld.id, fld)) lab.appendChild(kbDot(fld.id, fld));
    var iss = s1issues[fld.id];
    // Heading stays normal (black); only the note below is coloured (red).
    var fieldEl = el("div", { class: "field" }, [lab, input]);
    if (iss) fieldEl.appendChild(el("div", { class: "field-msg", text: (iss.level === "error" ? "⛔ " : "⚠ ") + iss.msg }));
    grid.appendChild(fieldEl);
  });
  block.appendChild(grid);
  c.appendChild(block);
  // note box
  c.appendChild(notesCard(f, "s1", "Internal notes for Section 1 (not filed with RBI)"));
}

/* Derive Section-1 fields from a 21-char CIN (only fills EMPTY fields).
   CIN = [L/U] + 5 industry + 2 state + 4 year + 3 ownership + 6 number.
   Returns true if anything was filled (caller re-renders). */
function deriveFromCIN(f, cin) {
  cin = (cin || "").replace(/\s/g, "").toUpperCase();
  if (cin.length !== 21) return false;
  var changed = false;
  var first = cin.charAt(0);
  if (!f.s1.listed && (first === "L" || first === "U")) { f.s1.listed = first === "L" ? "Yes" : "No"; changed = true; }
  // NOTE: the RBI portal's "Type of company" is a FINANCIAL classification
  // (Financial / Other Financial / Others), which the CIN cannot determine — so
  // coType is no longer auto-derived from the CIN (only the listed flag is).
  if (changed) touch();
  return changed;
}

/* ---- carry-forward Section 1 from last year's FLA Excel -----------
   Identification particulars barely change year to year, so let the user
   upload the previous year's FLA workbook (the RBI/firm "Section 1" sheet:
   col A = item #, col B = label, col C = value) and pull them across. */
var S1_FLA_MATCH = {
  year: /^\s*year\b|reporting.*year/i,
  name: /name of the .*compan/i,
  pan: /\bpan\b/i,
  cin: /\bcin\b/i,
  contact: /name of the contact/i,
  phone: /telephone/i,
  mobile: /mobile/i,
  emailHead: /e.?mail.*(head|institution)/i,
  emailContact: /e.?mail.*contact/i,
  designation: /designation/i,
  website: /website/i,
  closing: /account closing date/i,
  nic: /nature of business|nic\b/i,
  merged: /merg|amalgamat/i,
  listed: /is\s+listed|company is listed/i,
  identification: /identification/i,
  coType: /type of company/i,
  amc: /asset management/i,
  techCollab: /technical foreign collaborat/i,
  anyBusiness: /business activity/i
};
function p2(n) { return (n < 10 ? "0" : "") + n; }
function s1ExcelToISO(v) {
  if (typeof v === "number" && isFinite(v) && XLSX.SSF && XLSX.SSF.parse_date_code) {
    var d = XLSX.SSF.parse_date_code(v); if (d && d.y) return d.y + "-" + p2(d.m) + "-" + p2(d.d);
  }
  var s = ("" + v).trim();
  var m = s.match(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})\b/);        // 31/03/2025
  if (m) return m[3] + "-" + p2(+m[2]) + "-" + p2(+m[1]);
  m = s.match(/\b(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})\b/);            // 2025-03-31
  if (m) return m[1] + "-" + p2(+m[2]) + "-" + p2(+m[3]);
  return s;
}
function s1PickOption(fld, re) { for (var i = 0; i < fld.options.length; i++) if (re.test(fld.options[i])) return fld.options[i]; return ""; }
function mapS1Value(fld, raw) {
  if (raw == null || raw === "") return "";
  var s = ("" + raw).replace(/\s+/g, " ").trim();
  if (fld.id === "year") { var ys = s.match(/20\d\d/g); return (ys && ys.length >= 2 && ys[0] !== ys[ys.length - 1]) ? ys[0] + "-" + ys[ys.length - 1] : s; }
  if (fld.type === "date") return s1ExcelToISO(raw);
  if (fld.type === "select") {
    var low = s.toLowerCase();
    if (fld.options === YESNO) return /^y/.test(low) ? "Yes" : (/^n/.test(low) ? "No" : "");
    if (fld.id === "identification") {
      if (/subsidiar/.test(low)) return s1PickOption(fld, /subsidiary/i);
      if (/associate/.test(low)) return s1PickOption(fld, /associate/i);
      if (/spv|special purpose/.test(low)) return s1PickOption(fld, /spv|special purpose/i);
      if (/limited liability|\bllp\b/.test(low)) return s1PickOption(fld, /limited liability/i);
      if (/other/.test(low)) return s1PickOption(fld, /others/i);
    }
    if (fld.id === "coType") {
      if (/public limited/.test(low)) return s1PickOption(fld, /public limited/i);
      if (/private limited/.test(low)) return s1PickOption(fld, /private limited/i);
      if (/public sector|\bpsu\b/.test(low)) return s1PickOption(fld, /public sector/i);
      if (/limited liability|\bllp\b/.test(low)) return s1PickOption(fld, /limited liability/i);
      if (/other/.test(low)) return s1PickOption(fld, /others/i);
    }
    for (var i = 0; i < fld.options.length; i++) if (fld.options[i].toLowerCase() === low) return fld.options[i];
    for (var j = 0; j < fld.options.length; j++) if (low.length >= 4 && fld.options[j].toLowerCase().indexOf(low.slice(0, 14)) === 0) return fld.options[j];
    return s;
  }
  return fld.up ? s.toUpperCase() : s;
}
/* Read the Section-1 sheet of an FLA workbook → [{fld, raw, val}] */
function extractSection1(wb) {
  var sn = wb.SheetNames.filter(function (n) { return /section\s*1/i.test(n); })[0];
  var rows = sn ? sheetRows(wb.Sheets[sn]) : null;
  if (!rows) {
    for (var i = 0; i < wb.SheetNames.length; i++) {
      var rr = sheetRows(wb.Sheets[wb.SheetNames[i]]); if (!rr) continue;
      var joined = rr.slice(0, 30).map(function (r) { return (r || []).join(" "); }).join(" ").toLowerCase();
      if (/name of the .*compan/.test(joined) && /\bcin\b/.test(joined) && /\bpan\b/.test(joined)) { rows = rr; break; }
    }
  }
  if (!rows) return null;
  var out = [], usedRow = {};
  S1_FIELDS.forEach(function (fld) {
    var re = S1_FLA_MATCH[fld.id]; if (!re) return;
    for (var r = 0; r < rows.length && r < 80; r++) {
      if (usedRow[r]) continue;
      var row = rows[r]; if (!row) continue;
      for (var c = 0; c < Math.min(row.length, 4); c++) {
        var cell = row[c]; if (typeof cell !== "string") continue;
        if (!re.test(cell.replace(/\s+/g, " ").trim())) continue;   // tolerate irregular spacing in firm labels
        var raw = null; for (var cc = c + 1; cc < row.length; cc++) { if (row[cc] != null && row[cc] !== "") { raw = row[cc]; break; } }
        usedRow[r] = true;
        if (raw != null) out.push({ id: fld.id, label: fld.label, raw: raw, val: mapS1Value(fld, raw) });
        return;
      }
    }
  });
  return out;
}
function importSection1(f, wb, fileName) {
  var mapped = extractSection1(wb);
  if (!mapped) { modal({ title: "Import Section 1", body: "<p>No <strong>Section 1</strong> / identification sheet was found in <strong>" + esc(fileName) + "</strong>.</p><p class='hint'>Upload last year's FLA workbook — the one with a ‘Section 1’ sheet listing Name, PAN, CIN, contact details, etc.</p>" }); return; }
  mapped = mapped.filter(function (m) { return m.val !== ""; });
  if (!mapped.length) { modal({ title: "Import Section 1", body: "<p>Found a Section 1 sheet in <strong>" + esc(fileName) + "</strong> but couldn’t read any values from it.</p>" }); return; }
  // The account-closing date rolls forward to THIS filing's year (keep day/month).
  mapped.forEach(function (m) { if (m.id === "closing" && f.currentYearEnd) { var mm = String(m.val || "").match(/^\d{4}(-\d{2}-\d{2})$/); if (mm) m.val = f.currentYearEnd + mm[1]; } });
  var picks = {};   // id -> apply?
  mapped.forEach(function (m) { picks[m.id] = (m.id !== "year"); }); // year is period-specific → off by default
  var body = el("div");
  body.appendChild(el("p", { class: "hint", style: "margin-top:0", html: "Carry these identification particulars forward from <strong>" + esc(fileName) + "</strong>. <strong>Year</strong> is unticked (it changes each filing) — tick it only if you want last year’s value. Review the <strong>Account Closing date</strong>, which usually rolls forward a year." }));
  var tbl = el("div", { class: "s1imp" });
  tbl.appendChild(el("div", { class: "s1imp-row head" }, [el("span"), el("span", { text: "Field" }), el("span", { text: "Value from Excel" })]));
  mapped.forEach(function (m) {
    var cb = el("input", { type: "checkbox", checked: picks[m.id] ? true : undefined });
    cb.addEventListener("change", function () { picks[m.id] = cb.checked; });
    tbl.appendChild(el("div", { class: "s1imp-row" }, [cb, el("span", { class: "s1imp-lbl", text: m.label }), el("span", { class: "s1imp-val", text: m.val })]));
  });
  body.appendChild(tbl);
  modal({
    title: "Import Section 1 from previous FLA Excel", body: body, lg: true,
    buttons: [
      { label: "Cancel", class: "btn-ghost" },
      { label: "Apply", class: "btn-primary", onClick: function () {
        var n = 0;
        mapped.forEach(function (m) { if (picks[m.id]) { f.s1[m.id] = m.val; n++; } });
        touch(); save(); render();
        toast(n ? ("Imported " + n + " Section 1 field(s)") : "Nothing selected", n ? "success" : "warn");
      } }
    ]
  });
}

/* ================================================================== *
 * RENDER — generic numeric block (used by Section 2 and capital blocks)
 * ================================================================== */
function renderNumericBlock(f, sectionKey, block, opts) {
  opts = opts || {};
  var store = f[sectionKey];
  var prefix = opts.prefix || ""; // for s3/s4: blockId + "."
  var disabled = !!opts.disabled;
  var wrap = el("div", { class: "block" + (disabled ? " disabled" : "") });
  var head = el("div", { class: "block-head" }, [el("h3", { text: block.title })]);
  if (disabled) head.appendChild(el("span", { class: "pill neutral bh-tag", text: "Not applicable" }));
  else if (block.unit) head.appendChild(el("span", { class: "pill info bh-tag", text: block.unit }));
  wrap.appendChild(head);
  if (block.note && !disabled) wrap.appendChild(el("div", { class: "block-note", html: "✎ " + esc(block.note) }));
  var bodyEl = el("div", { class: "block-body" });

  // Show every column (incl. "number of shares"), exactly like the FLA form / Excel.
  var cols = block.cols;
  var wide = cols.length >= 4 ? " wide4" : "";
  // header row
  var hrow = el("div", { class: "f-row head" + wide, style: "--cols:" + cols.length });
  hrow.appendChild(el("div", { class: "f-label", text: "Item" }));
  cols.forEach(function (col) { hrow.appendChild(el("div", { class: "col-h", text: colLabel(f, block, col) })); });
  bodyEl.appendChild(hrow);

  block.rows.forEach(function (row) {
    var rr = el("div", { class: "f-row " + (row.kind === "calc" ? "calc" : "") + (row.kind === "subhead" ? " subhead" : "") + wide, style: "--cols:" + cols.length });
    var lab = el("div", { class: "f-label", style: row.indent ? "padding-left:" + (row.indent * 16) + "px" : "" }, [document.createTextNode(row.label)]);
    // KB key: a capital-block row with its OWN guidance gets a unique key
    // (blockId:rowId) so its info is field-specific AND a bare numeric row id
    // (e.g. "2.1") never collides with a same-numbered field in another
    // section. A capital row without its own guidance falls back to the block
    // concept; Section-2 blocks (no kbKey) keep their own row-id keys.
    var kbKey = block.kbKey ? (row.kb ? (block.id + ":" + row.id) : block.kbKey) : row.id;
    if (kbHas(kbKey, row)) lab.appendChild(kbDot(kbKey, row));
    rr.appendChild(lab);
    cols.forEach(function (col) {
      if (row.kind === "calc") {
        var span = el("input", { class: "f-input calc", readonly: true, tabindex: "-1", "data-calc": prefix + row.id + "." + col.key, "data-cell": prefix + row.id + "." + col.key, value: "" });
        rr.appendChild(span);
      } else if (row.kind === "text") {
        var ti = el("input", { class: "f-input text", type: "text", "data-cell": prefix + row.id + "." + col.key, value: store[prefix + row.id + "." + col.key] || "", disabled: disabled });
        ti.addEventListener("input", function () { store[prefix + row.id + "." + col.key] = ti.value; touch(); });
        rr.appendChild(ti);
      } else {
        var skey = prefix + row.id + "." + col.key;
        var inp = el("input", { class: "f-input", type: "text", inputmode: "decimal", "data-cell": skey, value: store[skey] != null ? store[skey] : "", disabled: disabled });
        inp.addEventListener("input", function () {
          var val = inp.value;
          if (val === "") delete store[skey]; else store[skey] = val;
          if (f.src && f.src[skey]) { delete f.src[skey]; var d = rr.querySelector('[data-src="' + skey + '"]'); if (d) d.remove(); }
          recomputeSection(sectionKey);
          touch(true);
        });
        if (f.src && f.src[skey]) {
          rr.appendChild(el("div", { class: "cellwrap" }, [inp,
            el("button", { class: "src-dot", "data-src": skey, title: "Imported from financials — click for source", onclick: function (e) { e.preventDefault(); showSource(f, skey); } })]));
        } else rr.appendChild(inp);
      }
    });
    bodyEl.appendChild(rr);
  });
  wrap.appendChild(bodyEl);
  return wrap;
}

/* ---- per-field source picker (post-import manual mapping) ----------
   The import review lets you choose which financial line feeds each FLA
   field BEFORE applying. This gives the same choice AFTER import, per
   field, from the section itself — for anything the auto-import missed or
   mapped wrongly (e.g. an exports figure buried in a foreign-currency note
   with an unusual layout). Reads the latest workbook stored in IndexedDB. */
var _impWbCache = {};
function loadLatestImportWb(f, cb) {
  if (_impWbCache[f.id]) { cb(_impWbCache[f.id]); return; }
  var withFile = (f.imports || []).filter(function (v) { return v.hasFile; });
  if (!withFile.length) { cb(null); return; }
  var v = withFile[withFile.length - 1];
  idbGet(v.id).then(function (b) {
    if (!b) { cb(null); return; }
    b.arrayBuffer().then(function (buf) {
      var u = new Uint8Array(buf), wb;
      try { wb = XLSX.read(u, { type: "array" }); }
      catch (e) { try { wb = XLSX.read(repairZip(u), { type: "array" }); } catch (e2) { cb(null); return; } }
      _impWbCache[f.id] = wb; cb(wb);
    });
  }).catch(function () { cb(null); });
}
/* Overseas-entity (DIE) financials — kept SEPARATE from the Indian company's
   import, in its own IndexedDB slot, so Section 4 can pull the DIE's equity,
   reserves, sales etc. from the foreign company's statements. */
function loadOdiWb(f, cb) {
  var ck = f.id + "::odi";
  if (_impWbCache[ck]) { cb(_impWbCache[ck]); return; }
  var withFile = (f.odiImports || []).filter(function (v) { return v.hasFile; });
  if (!withFile.length) { cb(null); return; }
  var v = withFile[withFile.length - 1];
  idbGet(v.id).then(function (b) {
    if (!b) { cb(null); return; }
    b.arrayBuffer().then(function (buf) {
      var u = new Uint8Array(buf), wb;
      try { wb = XLSX.read(u, { type: "array" }); }
      catch (e) { try { wb = XLSX.read(repairZip(u), { type: "array" }); } catch (e2) { cb(null); return; } }
      _impWbCache[ck] = wb; cb(wb);
    });
  }).catch(function () { cb(null); });
}
function recordOdiImport(f, name, bytes) {
  if (!f.odiImports) f.odiImports = [];
  delete _impWbCache[f.id + "::odi"];
  var id = f.id + "_odi" + Date.now();
  var entry = { id: id, name: name, at: Date.now(), hasFile: false, size: bytes ? bytes.length : 0 };
  f.odiImports.push(entry);
  if (bytes && bytes.length) idbPut(id, new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).then(function () { entry.hasFile = true; save(); }).catch(function () {});
  save();
}
function openFieldSourcePicker(f, sectionKey, prefix, row, opts) {
  opts = opts || {};
  var noScale = !!opts.noScale;
  (opts.odi ? loadOdiWb : loadLatestImportWb)(f, function (wb) {
    if (!wb) { toast(opts.odi ? "No overseas-entity workbook stored yet — upload it in the ‘Overseas entity (DIE) financials’ card at the top of Section 4." : "No imported workbook is stored for this filing — import financials first (Overview → Import from financial statements).", "warn"); return; }
    var _sheets = classifySheets(wb);
    var lines = gatherLines(wb, _sheets, true);
    // Also offer the foreign-currency SECTION TOTALS + related-party balances.
    // These are section headers with no single value cell (or a sum across
    // lines), so the plain line-scan skips them — but they're exactly what a
    // user maps 5.2 Exports / 5.5 Imports / Other-Capital 2.1/2.2 to.
    function addLine(x, label) { if (!x || (x.cur == null && x.prev == null)) return; lines.unshift({ label: label, nl: normLabel(label), sheet: x.sheet || "(notes)", scale: x.scale, derived: true, cur: x.cur != null ? { v: x.cur, cell: "" } : null, prev: x.prev != null ? { v: x.prev, cell: "" } : null }); }
    addLine(extractForeignEarnings(wb, _sheets), "Earnings / income in foreign currency (exports — total)");
    addLine(extractForeignOutflow(wb, _sheets), "Expenditure in foreign currency + CIF imports (total)");
    var _rpt = extractRelatedPartyBalances(wb, _sheets);
    if (_rpt) { addLine(_rpt.claims, "Related-party receivables (Claims on direct investor 2.2)"); addLine(_rpt.liab, "Related-party payables (Liabilities to direct investor 2.1)"); }
    if (!lines.length) { toast("No financial lines could be read from the stored workbook.", "warn"); return; }
    var store = f[sectionKey] || (f[sectionKey] = {});
    var keyCur = prefix + row.id + ".amtCur", keyPrev = prefix + row.id + ".amtPrev";
    var chosen = -1;

    var scaleSel = el("select", { class: "f-select", style: "max-width:230px" });
    SCALES.forEach(function (s) { scaleSel.appendChild(el("option", { value: s.id, text: s.label })); });
    scaleSel.value = "lakh";
    function mul() { return noScale ? 1 : scaleById(scaleSel.value).mul; }

    var preview = el("div", { class: "fp-preview" });
    function refresh() {
      if (chosen < 0) { preview.innerHTML = "<span class='hint'>Search and click a line above" + (noScale ? "." : ", then confirm the units.") + "</span>"; return; }
      var L = lines[chosen];
      var cur = L.cur ? round4(L.cur.v * mul()) : null, prev = L.prev ? round4(L.prev.v * mul()) : null;
      preview.innerHTML = "Set <strong>" + esc(row.label) + "</strong> → previous <strong>" + (prev != null ? fmt(prev, 2) : "—") + "</strong> · current <strong>" + (cur != null ? fmt(cur, 2) : "—") + "</strong> " + (noScale ? "(as reported)" : "(INR lakh)");
    }
    scaleSel.addEventListener("change", refresh);

    var search = el("input", { class: "f-input", style: "text-align:left", placeholder: "Search financial lines… (e.g. export, royalty, reserves)" });
    var list = el("div", { class: "fp-list" });
    function draw(q) {
      list.innerHTML = ""; q = (q || "").toLowerCase().trim(); var n = 0;
      lines.forEach(function (L, i) {
        if (q && L.label.toLowerCase().indexOf(q) === -1 && L.sheet.toLowerCase().indexOf(q) === -1) return;
        if (++n > 150) return;
        var b = el("button", { class: "fp-item" + (i === chosen ? " sel" : "") }, [
          el("span", { class: "fp-lab", text: L.label }),
          el("span", { class: "fp-meta", text: (L.cur ? fmt(L.cur.v, 2) : "—") + "  ·  " + L.sheet })
        ]);
        b.addEventListener("click", function () {
          chosen = i;
          if (!noScale && L.scale && scaleById(L.scale)) scaleSel.value = L.scale; // suggest the line's sheet scale
          [].slice.call(list.querySelectorAll(".fp-item")).forEach(function (x) { x.classList.remove("sel"); });
          b.classList.add("sel"); refresh();
        });
        list.appendChild(b);
      });
      if (!n) list.appendChild(el("div", { class: "hint", style: "padding:10px", text: "No lines match your search." }));
    }
    search.addEventListener("input", function () { draw(search.value); });
    draw("");

    var hasVal = has(store[keyCur]) || has(store[keyPrev]);
    var bodyKids = [
      el("p", { class: "hint", style: "margin-top:0", text: opts.odi
        ? "Choose the line from the OVERSEAS entity’s financials that this DIE field should come from. Values are entered as reported (foreign-currency actual — no conversion)."
        : "Choose the exact line in your imported financials this field should come from — the same picker as the import review, now available per field for anything auto-import missed or got wrong." }),
      search, list
    ];
    if (!noScale) bodyKids.push(el("div", { class: "field", style: "margin:12px 0 4px" }, [el("label", { text: "Units of the picked line (converted to INR lakh):" }), scaleSel]));
    bodyKids.push(preview);
    refresh();
    modal({
      title: "Fill “" + row.label + "” from " + (opts.odi ? "overseas financials" : "financials"), body: el("div", null, bodyKids), lg: true,
      buttons: [
        { label: "Cancel", class: "btn-ghost" },
        hasVal ? { label: "Clear this field", class: "btn-ghost", onClick: function () { delete store[keyCur]; delete store[keyPrev]; if (f.src) { delete f.src[keyCur]; delete f.src[keyPrev]; } touch(); save(); render(); toast("Cleared " + row.label); } } : null,
        { label: "Set value", class: "btn-primary", close: false, onClick: function () {
          if (chosen < 0) { toast("Pick a line first", "warn"); return; }
          var L = lines[chosen], m = mul(); f.src = f.src || {};
          var srcFile = opts.odi ? "(overseas entity workbook)" : "(imported workbook)", srcScale = noScale ? "actual" : scaleSel.value;
          if (L.cur) { store[keyCur] = round4(L.cur.v * m); f.src[keyCur] = { file: srcFile, sheet: L.sheet, cell: L.cur.cell, label: L.label, raw: L.cur.v, scale: srcScale, manual: true }; }
          if (L.prev) { store[keyPrev] = round4(L.prev.v * m); f.src[keyPrev] = { file: srcFile, sheet: L.sheet, cell: L.prev.cell, label: L.label, raw: L.prev.v, scale: srcScale, manual: true }; }
          // LEARN this correction (Section-2 amounts only) so next import
          // auto-recognises the wording + units for THIS company.
          var learned = false;
          if (!noScale && sectionKey === "s2" && ASSIGN_TARGETS.indexOf(row.id) !== -1) { learnMapping(f, L.label, row.id, L.sheet, "(manual pick)"); learnScaleHint(f, scaleSel.value); learned = true; }
          touch(); save(); closeModal(); render();
          toast("Set “" + row.label + "” from “" + L.label + "”" + (learned ? " · learned for next time" : ""), "success");
        } }
      ].filter(Boolean)
    });
  });
}

// recompute all [data-calc] cells currently on screen for a section
function recomputeSection(sectionKey) {
  var f = current;
  if (sectionKey === "s2") {
    var r = s2Resolver(f.s2 || {});
    document.querySelectorAll('[data-calc]').forEach(function (elm) {
      var parts = elm.getAttribute("data-calc").split(".");
      var col = parts.pop(); var rid = parts.join(".");
      var block = findS2Block(rid);
      if (!block) return;
      var row = block._byId[rid]; if (!row) return;
      var val = r(rid, col);
      elm.value = fmtCalc(val, row);
    });
  } else {
    // s3/s4: each block resolves independently, prefix = blockId + "."
    document.querySelectorAll('[data-calc]').forEach(function (elm) {
      var raw = elm.getAttribute("data-calc"); // blockId.rowId.col
      var col = raw.substring(raw.lastIndexOf(".") + 1);
      var rest = raw.substring(0, raw.lastIndexOf("."));
      var blockId = rest.substring(0, rest.indexOf("."));
      var rowId = rest.substring(rest.indexOf(".") + 1);
      var block = findCapBlock(sectionKey, blockId); if (!block) return;
      var row = block._byId[rowId]; if (!row) return;
      var rr = blockResolver(f[sectionKey] || {}, block);
      elm.value = fmtCalc(rr(rowId, col), row);
    });
  }
  updateNavBadges();
}
function fmtCalc(val, row) {
  if (val == null || isNaN(val)) return "";
  if (row && row.pctRow) return fmt(val, 2) + " %";
  if (row && row.integer) return fmt(val, 0);
  return fmt(val, 2);
}
function findS2Block(rid) { for (var i = 0; i < S2_BLOCKS.length; i++) if (S2_BLOCKS[i]._byId[rid]) return S2_BLOCKS[i]; return null; }
function findCapBlock(sectionKey, blockId) {
  var parts = sectionKey === "s3" ? S3_PARTS : S4_PARTS;
  for (var i = 0; i < parts.length; i++) if (parts[i].type === "capital" && parts[i].block.id === blockId) return parts[i].block;
  return null;
}

function renderSection(c, sectionKey, blocks) {
  var f = current;
  c.appendChild(wsHead(f, "Section 2 · Financial Details", "Shares in actual, amounts in INR lakh — mirrors the FLA form. Blue dashed cells are auto-calculated by the formula engine."));
  blocks.forEach(function (b) {
    c.appendChild(renderNumericBlock(f, sectionKey, b));
    if (b.id === "s2b4") { var sc = retainedProfitSuggestion(f); if (sc) c.appendChild(sc); }
  });
  c.appendChild(notesCard(f, "s2", "Internal notes for Section 2"));
  recomputeSection(sectionKey);
}

/* Firm practice: 4.2 (P&L account balance in reserves) is set to 3.5
   (retained profit) when preparing from the current-year statements. */
function retainedProfitSuggestion(f) {
  var r = s2Resolver(f.s2 || {});
  var rows = [];
  ["amtPrev", "amtCur"].forEach(function (col) {
    var rp = r("3.5", col);
    var cur42 = f.s2["4.2." + col];
    if (rp != null && rp !== 0 && !has(cur42)) rows.push({ col: col, value: rp });
  });
  if (!rows.length) return null;
  return suggestionCard("Suggestion — 4.2 “Of which P&L account balance”",
    "Firm working formula: 4.2 = 3.5 (Retained Profit). Review before accepting — if the balance sheet carries an accumulated P&L balance, use that figure instead.",
    rows.map(function (x) { return { label: "4.2 " + (x.col === "amtCur" ? "(current yr)" : "(previous yr)"), value: fmt(x.value) }; }),
    function () {
      rows.forEach(function (x) { f.s2["4.2." + x.col] = round4(x.value); });
      touch(); render(); toast("Applied to 4.2", "success");
    });
}

/* OFBV — Own Funds at Book Value (RBI method for unlisted companies):
   FDI equity liability (1.1) = Net worth (S2 4.3) × non-resident holding %.
   This is auto-calculated: 1.1 fills itself whenever Net Worth and the
   non-resident % are known, and the blue source dot shows the working so it
   can be cross-checked (per firm request: auto-fill AND show the calc). */
function ofbvCompute(f) {
  var store = f.s3 || {};
  if (!num(store.fdiCount)) return [];
  var list = store.fdiInvestors || [];
  var r = s2Resolver(f.s2 || {});
  var out = [];
  [["amtPrev", "pctPrev"], ["amtCur", "pctCur"]].forEach(function (pair) {
    var nw = r("4.3", pair[0]);
    var p = 0; list.forEach(function (e) { p += num(e[pair[1]]); });
    if (nw == null || !p) return;
    out.push({ col: pair[0], value: round4(nw * p / 100), nw: nw, p: p });
  });
  return out;
}
function ofbvSrc(f, x) {
  if (!f.src) f.src = {};
  f.src["fdi10cap.1.1." + x.col] = { derived: true, file: "Auto-calculated (OFBV)",
    note: "OFBV — RBI method for unlisted companies. 1.1 Liabilities to Direct Investor = Net Worth × non-resident holding %.",
    parts: [{ label: "Net Worth (Section 2 · 4.3)", sign: 1, value: x.nw, cells: [], srcLabel: "Section 2 · 4.3" },
            { label: "× Non-resident holding %", sign: 1, value: x.p, cells: [], srcLabel: "Section 3 · FDI investors" }],
    result: x.value };
}
/* fill empty 1.1 cells from the OFBV calc; returns number of cells written */
function ofbvAutoFill(f) {
  var store = f.s3 || (f.s3 = {}), wrote = 0;
  ofbvCompute(f).forEach(function (x) {
    if (!has(store["fdi10cap.1.1." + x.col])) { store["fdi10cap.1.1." + x.col] = x.value; ofbvSrc(f, x); wrote++; }
  });
  return wrote;
}
/* Render helper: auto-fill 1.1 (if empty), else offer a card to update a
   manually-entered value that differs from the OFBV figure. */
function ofbvAutoOrSuggest(f) {
  var store = f.s3 || {};
  var comp = ofbvCompute(f); if (!comp.length) return null;
  var wrote = ofbvAutoFill(f); if (wrote) { touch(); save(); }
  var toUpdate = comp.filter(function (x) { var e = store["fdi10cap.1.1." + x.col]; return has(e) && Math.abs(num(e) - x.value) >= 0.01; });
  if (toUpdate.length) {
    return suggestionCard("Update — OFBV valuation of FDI equity (1.1)",
      "1.1 currently differs from the OFBV calc (Net Worth × non-resident %). Apply to overwrite with the calculated figure.",
      toUpdate.map(function (x) { return { label: "1.1 " + (x.col === "amtCur" ? "(current yr)" : "(previous yr)") + " = " + fmt(x.nw) + " × " + fmt(x.p, 2) + "%", value: fmt(x.value) }; }),
      function () { toUpdate.forEach(function (x) { store["fdi10cap.1.1." + x.col] = x.value; ofbvSrc(f, x); }); touch(); save(); render(); toast("OFBV values applied to 1.1", "success"); });
  }
  if (wrote) return el("div", { class: "card card-pad", style: "margin-bottom:18px;border-left:3px solid var(--accent)" }, [
    el("div", { class: "hint", html: "✓ <strong>1.1 Liabilities to Direct Investor auto-filled</strong> by OFBV (Net Worth × non-resident holding %). Click the blue dot on 1.1 to see the calculation and cross-check." })]);
  return null;
}

function suggestionCard(title, explain, rows, onApply) {
  return el("div", { class: "card card-pad suggest-card", style: "margin-bottom:18px" }, [
    el("div", { style: "display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap" }, [
      el("div", { style: "flex:1;min-width:260px" }, [
        el("h3", { text: "💡 " + title, style: "font-size:14px" }),
        el("p", { class: "hint", style: "margin:6px 0 8px", text: explain }),
        el("div", null, rows.map(function (x) { return el("div", { class: "hint", style: "font-weight:600;color:var(--text)", text: x.label + "  →  " + x.value }); }))
      ]),
      el("button", { class: "btn btn-accent btn-sm", text: "Apply", onclick: onApply })
    ])
  ]);
}

/* Section 4 (ODI): upload & keep the OVERSEAS entity's financials, so the DIE
   fields can be filled from them (equity, reserves, sales, purchases…). */
function renderOdiFinancialsCard(f) {
  var stored = (f.odiImports || []).filter(function (v) { return v.hasFile; });
  var latest = stored.length ? stored[stored.length - 1] : null;
  function takeFile(file) { toast("Reading " + file.name + "…"); readWorkbook(file, function (wb, name, bytes) { runOdiImport(f, wb, name, bytes); }); }
  var kids = [
    el("h3", { text: "Overseas entity (DIE) financials", style: "margin:0 0 6px" }),
    el("p", { class: "hint", style: "margin:0", html: (latest ? "Loaded: <strong>" + esc(latest.name) + "</strong>. " : "") + "For ODI you check the foreign company’s own financials — import its statements using <strong>“⬆ Import overseas (DIE) financials”</strong> at the top of this section (or drag a .xlsx onto this card). The DIE fields above fill automatically, <strong>as reported</strong> in the foreign currency. Kept separately from your company’s financials." })
  ];
  if (stored.length) {
    var vl = el("div", { class: "ver-list", style: "margin-top:8px" });
    stored.slice().reverse().forEach(function (v, i) {
      vl.appendChild(el("div", { class: "ver-row" }, [
        el("div", { class: "ver-main" }, [
          el("div", { class: "ver-name" }, [document.createTextNode(v.name), i === 0 ? el("span", { class: "pill ok", text: "current", style: "margin-left:8px" }) : null]),
          el("div", { class: "ver-meta", text: fmtDateTime(v.at) + (v.size ? " · " + Math.round(v.size / 1024) + " KB" : "") })
        ]),
        el("div", { class: "ver-actions" }, [
          el("button", { class: "btn btn-ghost btn-sm", title: "Re-import this version", text: "↺", onclick: function () { idbGet(v.id).then(function (b) { if (!b) return toast("File no longer stored", "warn"); b.arrayBuffer().then(function (buf) { var uu = new Uint8Array(buf); runOdiImport(f, XLSX.read(uu, { type: "array" }), v.name, uu); }); }); } }),
          el("button", { class: "btn btn-ghost btn-sm", title: "Download", text: "⬇", onclick: function () { idbGet(v.id).then(function (b) { if (b) saveBlob(b, v.name); else toast("File no longer stored", "warn"); }); } }),
          el("button", { class: "btn btn-ghost btn-sm", title: "Remove", text: "✕", onclick: function () { idbDel(v.id); f.odiImports = f.odiImports.filter(function (e) { return e.id !== v.id; }); delete _impWbCache[f.id + "::odi"]; save(); render(); } })
        ])
      ]));
    });
    kids.push(el("div", { style: "margin-top:14px" }, [el("h4", { text: "Version history", style: "margin:0 0 8px;font-size:13px;color:var(--text-soft)" }), vl]));
  }
  var card = el("div", { class: "card card-pad", style: "margin-bottom:18px" }, kids);
  wireDropTarget(card, takeFile);   // drag-and-drop the workbook onto the card
  return card;
}

/* Which DIE field each auto-detected candidate feeds. DIE figures are the
   overseas entity's OWN currency (actual) — no INR-lakh scaling. */
var ODI_MODEL = [
  { t: "3.2", label: "3.2 Total Equity of DIE (Paid-up Capital)", cand: "1.1a" },
  { t: "3.4", label: "3.4 Reserves and Surplus", cand: "4.1" },
  { t: "3.4.1", label: "3.4.1 Of which, Profit(+)/Loss(−) balance", cand: "3.2" },
  { t: "3.7", label: "3.7 Total Sales", cand: "totalRevenue" },
  { t: "3.7.1", label: "3.7.1 Of which, Exports", cand: "exports", nilable: true },
  { t: "3.8", label: "3.8 Total Purchase", cand: "totalExpenses" },
  { t: "3.8.1", label: "3.8.1 Of which, Imports", cand: "imports", nilable: true },
  { t: "3.9", label: "3.9 No. of Employees on Payroll", cand: "6.1", count: true }
];
/* Auto-fill the DIE financial-details block from the overseas entity's
   workbook — same idea as the main import, but written as reported (foreign
   currency, no scaling) and reviewed before Apply. */
/* Read the overseas entity's equity block from its Balance Sheet. IFRS /
   foreign statements split equity into share capital, accumulated
   losses/retained earnings and (often) a parent capital contribution rather
   than one "Reserves and Surplus" line — so we return Total Equity, Paid-up
   and the accumulated P/L separately, letting runOdiImport derive the FLA
   figures. Values are AS REPORTED (foreign currency, no scaling); the BS's
   own period columns (date-serial headers supported) fix current vs previous. */
function extractDieEquity(wb, sheets) {
  var bs = null;
  (sheets || []).forEach(function (s) { if (s.kind === "bs" && !bs) bs = s; });
  if (!bs) return null;
  var ws = wb.Sheets[bs.name]; if (!ws || !ws["!ref"]) return null;
  var rows = sheetRows(ws); if (!rows) return null;
  var pcols = findPeriodColumns(rows);
  var reTot  = /^total (shareholders'?|stockholders'?|owners'?)?\s*equity\b|^total equity\b|^net worth\b|^shareholders'? funds\b|^total equity attributable/i;
  var rePaid = /^(issued (and|&) )?paid.?up (share )?capital\b|^share capital\b|^ordinary share capital\b|^equity share capital\b|^called.?up (share )?capital\b/i;
  var rePL   = /^\(?accumulated (loss(es)?|deficit|profit)\)?\b|^retained earnings\b|^(profit|loss) (and|&) loss( account| balance)?\b|^reserves? (and|&) surplus\b/i;
  var res = { totalEquity: null, paidUp: null, pl: null };
  for (var r = 0; r < rows.length && r < 400; r++) {
    var row = rows[r]; if (!row) continue;
    var lab = null, lc = 0;
    for (var c = 0; c < Math.min(row.length, 3); c++) { if (typeof row[c] === "string" && row[c].trim()) { lab = stripMarker(row[c].replace(/\s+/g, " ").trim()); lc = c; break; } }
    if (!lab) continue;
    var amt = rowAmounts(row, r, lc, pcols); if (!amt) continue;
    var cur = amt.cur ? amt.cur.v : null, prev = amt.prev ? amt.prev.v : null;
    if (cur == null && prev == null) continue;
    var pick = { cur: cur, prev: prev, sheet: bs.name, cell: amt.cur ? XLSX.utils.encode_col(amt.cur.c) + (r + 1) : "" };
    if (!res.totalEquity && reTot.test(lab)) res.totalEquity = pick;
    else if (!res.paidUp && rePaid.test(lab)) res.paidUp = pick;
    else if (!res.pl && rePL.test(lab)) { pick.label = lab; res.pl = pick; }
  }
  return res;
}
function runOdiImport(f, wb, fileName, bytes) {
  recordOdiImport(f, fileName, bytes);           // keep the workbook for the pickers
  if (!f.s4) f.s4 = { dieList: [], diAbroadList: [] };
  var sheets = classifySheets(wb);
  var cands = extractCandidates(wb, sheets, fileName, f) || {};
  var rows = ODI_MODEL.map(function (m) {
    var c = cands[m.cand];
    return { m: m, cur: c && c.cur ? c.cur.v : null, prev: c && c.prev ? c.prev.v : null,
      srcLabel: c && c.srcLabel ? c.srcLabel : null, sheet: c && c.sheet, cell: c && c.cur ? c.cur.cell : "",
      apply: !!(c && c.cur != null) };
  });
  // IFRS / overseas balance sheets rarely carry a single "Reserves and Surplus"
  // line — so derive 3.4 (Reserves = Total Equity − Paid-up) and 3.4.1 (the
  // accumulated P/L balance) straight from the equity block when the generic
  // rules missed them. Also back-fill Paid-up (3.2) from the BS if needed.
  var eq = extractDieEquity(wb, sheets);
  function odiRow(t) { for (var i = 0; i < rows.length; i++) if (rows[i].m.t === t) return rows[i]; return null; }
  if (eq) {
    var rPaid = odiRow("3.2"), rRS = odiRow("3.4"), rPL = odiRow("3.4.1");
    if (rPaid && rPaid.cur == null && rPaid.prev == null && eq.paidUp) {
      rPaid.cur = eq.paidUp.cur; rPaid.prev = eq.paidUp.prev; rPaid.srcLabel = "Share capital"; rPaid.sheet = eq.paidUp.sheet; rPaid.cell = eq.paidUp.cell; rPaid.apply = rPaid.cur != null;
    }
    if (rRS && rRS.cur == null && rRS.prev == null && eq.totalEquity && eq.paidUp) {
      var rsCur = (eq.totalEquity.cur != null && eq.paidUp.cur != null) ? round4(eq.totalEquity.cur - eq.paidUp.cur) : null;
      var rsPrev = (eq.totalEquity.prev != null && eq.paidUp.prev != null) ? round4(eq.totalEquity.prev - eq.paidUp.prev) : null;
      if (rsCur != null || rsPrev != null) { rRS.cur = rsCur; rRS.prev = rsPrev; rRS.srcLabel = "Total equity − paid-up (derived)"; rRS.sheet = eq.totalEquity.sheet; rRS.cell = eq.totalEquity.cell; rRS.apply = rsCur != null; }
    }
    if (rPL && rPL.cur == null && rPL.prev == null && eq.pl) {
      rPL.cur = eq.pl.cur; rPL.prev = eq.pl.prev; rPL.srcLabel = (eq.pl.label || "Accumulated profit/(loss)"); rPL.sheet = eq.pl.sheet; rPL.cell = eq.pl.cell; rPL.apply = rPL.cur != null;
    }
  }
  var anyFound = rows.some(function (r) { return r.cur != null || r.prev != null; });

  var body = el("div");
  body.appendChild(el("p", { class: "hint", style: "margin-top:0", html: "Auto-read from the overseas entity’s financials — values are entered <strong>as reported</strong> (the DIE’s own currency, no conversion). Review and Apply; use the “⊕ from DIE financials” button on any field later to change a source." }));
  if (!anyFound) body.appendChild(el("div", { class: "import-warn" }, [el("strong", { text: "Couldn’t auto-read the usual lines from this workbook." }), el("div", { html: "The file is stored — fill each DIE field manually with the “⊕ from DIE financials” button." })]));
  var host = el("div", { class: "srcpanel" });
  host.appendChild(el("div", { class: "srcp-row head" }, [el("div", { class: "srcp-f", text: "DIE field" }), el("div", { class: "srcp-src", text: "Comes from" }), el("div", { class: "srcp-v", text: "Previous" }), el("div", { class: "srcp-v", text: "Current" }), el("div", { class: "srcp-act" })]));
  rows.forEach(function (r) {
    var cb = el("input", { type: "checkbox", checked: r.apply ? true : undefined });
    cb.addEventListener("change", function () { r.apply = cb.checked; });
    var f1 = el("div", { class: "srcp-f" }, [cb, document.createTextNode(" " + r.m.label)]);
    host.appendChild(el("div", { class: "srcp-row" + (r.srcLabel ? "" : " unset") }, [
      f1,
      el("div", { class: "srcp-src", text: r.srcLabel ? (r.srcLabel + (r.sheet ? " · " + r.sheet : "")) : (r.m.nilable ? "nil (not found)" : "— not found —") }),
      el("div", { class: "srcp-v", text: r.prev != null ? fmt(r.prev, r.m.count ? 0 : 2) : "—" }),
      el("div", { class: "srcp-v", text: r.cur != null ? fmt(r.cur, r.m.count ? 0 : 2) : "—" }),
      el("div", { class: "srcp-act" })
    ]));
  });
  body.appendChild(host);
  modal({
    title: "Import DIE financials — " + fileName, body: body, lg: true,
    buttons: [
      { label: "Cancel", class: "btn-ghost" },
      { label: "Apply", class: "btn-primary", onClick: function () {
        var n = 0; if (!f.src) f.src = {};
        rows.forEach(function (r) {
          if (!r.apply) return;
          var kc = "dieFin." + r.m.t + ".amtCur", kp = "dieFin." + r.m.t + ".amtPrev";
          if (r.cur != null) { f.s4[kc] = r.m.count ? Math.round(r.cur) : round4(r.cur); f.src[kc] = { file: "(overseas entity workbook)", sheet: r.sheet, cell: r.cell, label: r.srcLabel, raw: r.cur, scale: "actual" }; n++; }
          if (r.prev != null) { f.s4[kp] = r.m.count ? Math.round(r.prev) : round4(r.prev); f.src[kp] = { file: "(overseas entity workbook)", sheet: r.sheet, label: r.srcLabel, raw: r.prev, scale: "actual" }; }
        });
        // Make sure the DIE block is visible so the filled values show.
        if (n && !num(f.s4.odiCount)) f.s4.odiCount = "1";
        touch(); save(); render();
        toast(n ? ("Filled " + n + " DIE field(s) from overseas financials — blue dots show the source") : "Nothing applied — fill manually with ⊕", n ? "success" : "warn");
      } }
    ]
  });
}

/* ================================================================== *
 * RENDER — Sections 3 & 4 (parts: notes, scalars, entities, capital)
 * ================================================================== */
function renderParts(c, sectionKey, parts) {
  var f = current;
  var meta = sectionKey === "s3"
    ? ["Section 3 · Foreign Liabilities", "Investment received by your company from non-residents. All amounts in INR lakh."]
    : ["Section 4 · Foreign Assets", "Investment made by your company abroad. Capital in INR lakh; DIE financials in foreign currency."];
  // Section 4 (ODI): the "import overseas financials" action sits top-right of
  // the section header (like Section 1's carry-forward button).
  var odiAction = null;
  if (sectionKey === "s4") {
    var odiIn = el("input", { type: "file", accept: ".xlsx,.xls,.xlsm", hidden: true });
    odiIn.addEventListener("change", function () { var file = odiIn.files[0]; if (file) { toast("Reading " + file.name + "…"); readWorkbook(file, function (wb, name, bytes) { runOdiImport(f, wb, name, bytes); }); odiIn.value = ""; } });
    odiAction = el("div", { class: "row-actions" }, [
      el("button", { class: "btn btn-ghost btn-sm", title: "Import the overseas entity's Balance Sheet & P&L — the DIE fields fill from it", html: "⬆ Import overseas (DIE) financials", onclick: function () { odiIn.click(); } }), odiIn
    ]);
  }
  c.appendChild(wsHead(f, meta[0], meta[1], odiAction));
  var store = f[sectionKey];

  parts.forEach(function (part) {
    if (part.type === "note") { c.appendChild(el("p", { class: "hint", style: "margin:-6px 0 14px", text: part.text })); return; }
    if (part.type === "scalars") {
      var blk = el("div", { class: "block" }, [el("div", { class: "block-head" }, [el("h3", { text: part.title })])]);
      var grid = el("div", { class: "particulars", style: "padding:16px 18px" });
      part.fields.forEach(function (fld) {
        var isMonth = fld.type === "month";
        var input = el("input", { type: isMonth ? "month" : "text", inputmode: isMonth ? undefined : (fld.type === "pct" ? "decimal" : "numeric"),
          value: store[fld.id] != null ? store[fld.id] : "", placeholder: fld.type === "pct" ? "%" : "" });
        input.addEventListener("input", function () { if (input.value === "") delete store[fld.id]; else store[fld.id] = input.value; touch(true); if (part.gate === fld.id) render(); });
        var slab = el("label", null, [document.createTextNode(fld.label + " ")]);
        if (fld.kbKey && kbFor(fld.kbKey)) slab.appendChild(kbDot(fld.kbKey));
        grid.appendChild(el("div", { class: "field" }, [slab, input]));
      });
      blk.appendChild(grid); c.appendChild(blk); return;
    }
    if (part.type === "entities") {
      var gated = part.gateOf ? !num(store[part.gateOf]) : false;
      c.appendChild(renderEntities(f, sectionKey, part, gated));
      return;
    }
    if (part.type === "capital") {
      var disabled = part.block.gateOf ? !num(store[part.block.gateOf]) : false;
      if (sectionKey === "s3" && part.block.id === "fdi10cap" && !disabled) {
        var sug = ofbvAutoOrSuggest(f); if (sug) c.appendChild(sug);
      }
      c.appendChild(renderNumericBlock(f, sectionKey, part.block, { prefix: part.block.id + ".", disabled: disabled }));
      return;
    }
  });
  // Section 4 (ODI): the overseas-entity financials card sits at the BOTTOM.
  if (sectionKey === "s4") c.appendChild(renderOdiFinancialsCard(f));
  c.appendChild(notesCard(f, sectionKey, "Internal notes for this section"));
  recomputeSection(sectionKey);
}

function renderEntities(f, sectionKey, part, disabled) {
  var store = f[sectionKey];
  if (!store[part.listKey]) store[part.listKey] = [];
  var list = store[part.listKey];
  var yl = yearLabels(f);
  var wrap = el("div", { class: "block" + (disabled ? " disabled" : "") });
  var head = el("div", { class: "block-head" }, [el("h3", { text: part.title })]);
  if (disabled) head.appendChild(el("span", { class: "pill neutral bh-tag", text: "Not applicable" }));
  wrap.appendChild(head);
  var body = el("div", { class: "block-body" });
  var table = el("table", { class: "entity-table" });
  var nameLabel = part.die ? "Name of DIE" : "Name of Non-Resident Investor";
  table.appendChild(el("thead", null, [el("tr", null, [
    el("th", { text: nameLabel }), el("th", { text: "Country" }),
    el("th", { text: "% holding — " + yl.prevPoint }), el("th", { text: "% holding — " + yl.curPoint }), el("th", { text: "" })
  ])]));
  var tb = el("tbody");
  list.forEach(function (row, idx) {
    var tr = el("tr");
    ["name", "country", "pctPrev", "pctCur"].forEach(function (key) {
      var td = el("td");
      var inp = el("input", { type: "text", inputmode: (key === "pctPrev" || key === "pctCur") ? "decimal" : "text", value: row[key] != null ? row[key] : "", disabled: disabled });
      inp.addEventListener("input", function () { row[key] = inp.value; touch(true); });
      td.appendChild(inp); tr.appendChild(td);
    });
    tr.appendChild(el("td", null, [el("button", { class: "rm-btn", text: "✕", title: "Remove", disabled: disabled, onclick: function () { list.splice(idx, 1); touch(); render(); } })]));
    tb.appendChild(tr);
  });
  table.appendChild(tb);
  body.appendChild(table);
  if (!list.length) body.appendChild(el("p", { class: "hint", text: "No entries yet." }));
  body.appendChild(el("button", { class: "btn btn-ghost btn-sm", text: "+ Add row", disabled: disabled, style: "margin-top:8px", onclick: function () { list.push({ name: "", country: "", pctPrev: "", pctCur: "" }); touch(); render(); } }));
  wrap.appendChild(body);
  return wrap;
}

/* ================================================================== *
 * Internal notes card
 * ================================================================== */
function notesCard(f, key, label) {
  if (!f.notes) f.notes = {};
  var ta = el("textarea", { class: "f-input text", style: "width:100%;min-height:70px;text-align:left;resize:vertical", placeholder: "Assumptions, adjustments, sources… (internal only)" });
  ta.value = f.notes[key] || "";
  ta.addEventListener("input", function () { f.notes[key] = ta.value; touch(); });
  return el("div", { class: "block" }, [
    el("div", { class: "block-head" }, [el("h3", { text: "📝 " + label }), el("span", { class: "pill neutral bh-tag", text: "Not filed" })]),
    el("div", { class: "block-body", style: "padding-top:14px" }, [ta])
  ]);
}

/* ================================================================== *
 * Knowledge base — embedded RBI guidance (kb.js) + schema calc notes
 * ================================================================== */
/* Knowledge base = built-in (kb.js) overlaid with the user's own edits and
   custom entries (persisted in localStorage), so firms can tailor it. */
var KB_KEY = "bmp_fla_kb";
var KBUser = { edits: {}, custom: {}, deleted: [] };
function loadKBUser() { try { var r = localStorage.getItem(KB_KEY); if (r) KBUser = JSON.parse(r); } catch (e) {} KBUser.edits = KBUser.edits || {}; KBUser.custom = KBUser.custom || {}; KBUser.deleted = KBUser.deleted || []; }
function saveKBUser() { try { localStorage.setItem(KB_KEY, JSON.stringify(KBUser)); } catch (e) {} }
function effectiveKB() {
  var out = {}, base = window.FLA_KB || {};
  for (var k in base) { if (KBUser.deleted.indexOf(k) === -1) out[k] = KBUser.edits[k] ? Object.assign({}, base[k], KBUser.edits[k]) : base[k]; }
  for (var c in KBUser.custom) out[c] = KBUser.custom[c];
  return out;
}
function kbFor(key) { if (!key) return null; return effectiveKB()[key] || null; }
function kbHas(key, def) { return !!(kbFor(key) || (def && def.kb && (def.kb.what || def.kb.calc || def.kb.faq || def.kb.mistakes))); }
function kbDot(kbKey, inlineDef) {
  return el("span", { class: "info-dot", text: "i", title: "What is this? — RBI guidance", onclick: function (e) { e.stopPropagation(); openKB(kbKey, inlineDef); } });
}
function openKB(kbKey, inlineDef) {
  var e = kbFor(kbKey) || (!inlineDef && schemaKbCards().map[kbKey]) || {};
  var s = (inlineDef && inlineDef.kb) || {};
  var body = el("div");
  if (e.what || s.what) body.appendChild(kbBlock("What is this?", e.what || s.what));
  if (e.calc || s.calc) { var cb = kbBlock("Calculation / formula", e.calc || s.calc); cb.className = "kb-block calc"; body.appendChild(cb); }
  if (e.instruction || s.instruction) body.appendChild(kbBlock("Where to find it / instruction", e.instruction || s.instruction));
  if (e.faq || s.faq) body.appendChild(kbBlock("RBI FAQ reference", e.faq || s.faq));
  if (e.example || s.example) body.appendChild(kbBlock("Example", e.example || s.example));
  if (e.mistakes || s.mistakes) { var b = kbBlock("Common mistake", e.mistakes || s.mistakes); b.className = "kb-block mistakes"; body.appendChild(b); }
  if (e._pdfName) body.appendChild(el("div", { class: "kb-block" }, [el("h4", { text: "Source document" }),
    el("button", { class: "btn btn-ghost btn-sm", html: "⬇ " + esc(e._pdfName), onclick: function () { idbGet("kbpdf:" + kbKey).then(function (b) { if (b) saveBlob(b, e._pdfName); else toast("Source PDF not stored", "warn"); }); } })]));
  if (!body.childNodes.length) body.appendChild(el("p", { class: "hint", text: "Guidance for this field will be added from the RBI FAQ and User Manual." }));
  var links = (window.FLA_KB_LINK && FLA_KB_LINK[kbKey]) || [];
  if (links.length) {
    var rel = el("div", { class: "kb-block" }, [el("h4", { text: "Related" })]);
    links.forEach(function (lk) { var t = kbFor(lk); if (t) rel.appendChild(el("button", { class: "btn btn-ghost btn-sm", style: "margin:2px 6px 2px 0", text: t.title, onclick: function () { openKB(lk); } })); });
    body.appendChild(rel);
  }
  modal({ title: ((inlineDef && inlineDef.label) || (e.title ? ((e.kicker ? e.kicker + " · " : "") + e.title) : "") || "Field guidance"), body: body,
    buttons: [{ label: "Edit", class: "btn-ghost", close: false, onClick: function () { editKB(kbKey); } }, { label: "Close", class: "btn-primary" }] });
}
function kbBlock(h, p) { return el("div", { class: "kb-block" }, [el("h4", { text: h }), el("p", { style: "white-space:pre-line", text: p })]); }

/* Pull likely COMPLIANCE points (obligation sentences) out of a notification /
   circular / FAQ PDF's text. Offline heuristic — the user reviews/edits before
   anything is saved to the knowledge base. */
function extractCompliances(text) {
  var t = String(text || "").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n");
  var parts = t.replace(/\n+/g, ". ").split(/([.;])\s+/); // keep delimiters, no lookbehind (broad browser support)
  var sentences = [];
  for (var i = 0; i < parts.length; i += 2) { var s = ((parts[i] || "") + (parts[i + 1] || "")).trim(); if (s) sentences.push(s); }
  var oblRe = /\b(shall|must|is required to|are required to|required to|has to|have to|needs? to|to be (filed|submitted|reported|furnished|paid)|due date|on or before|within \d+ (working )?days?|not later than|by (the )?15th|mandator|penalt|late (fee|submission|filing)|compound|exempt|applicab|threshold|report(ed|ing)?|submit|furnish|declaration|nil return|first time|revised return|₹|crore|lakh)\b/i;
  var out = [], seen = {};
  sentences.forEach(function (s) {
    if (s.length < 25 || s.length > 450) return;
    if (/^\d+\.?$|^page \d/i.test(s)) return;
    if (!oblRe.test(s)) return;
    var k = s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 70);
    if (seen[k]) return; seen[k] = true;
    out.push(s);
  });
  return out;
}
/* Review extracted compliance points, then save them as a KB entry (+ store PDF). */
function reviewKbPdf(name, text, bytes) {
  var points = extractCompliances(text);
  var body = el("div");
  var titleInp = el("input", { class: "f-input text", style: "width:100%;text-align:left", value: "FLA update — " + name.replace(/\.pdf$/i, "").slice(0, 60) });
  body.appendChild(el("div", { class: "field", style: "margin-bottom:12px" }, [el("label", { text: "Title" }), titleInp]));
  body.appendChild(el("p", { class: "hint", style: "margin:0 0 10px", html: "Pulled <strong>" + points.length + "</strong> likely compliance point(s) from <strong>" + esc(name) + "</strong>. Untick anything irrelevant, edit the wording, or add your own — then save to the knowledge base. The source PDF is stored with the entry." }));
  var list = el("div"); var rows = [];
  function addRow(txt) {
    var cb = el("input", { type: "checkbox", checked: txt ? true : undefined });
    var ta = el("textarea", { rows: "2", style: "width:100%;resize:vertical" }); ta.value = txt || "";
    var rec = { cb: cb, ta: ta };
    var row = el("div", { class: "kbpdf-row" }, [cb, ta, el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "✕", onclick: function () { list.removeChild(row); rows = rows.filter(function (r) { return r !== rec; }); } })]);
    rows.push(rec); list.appendChild(row);
  }
  (points.length ? points : [""]).forEach(addRow);
  body.appendChild(list);
  body.appendChild(el("button", { class: "btn btn-ghost btn-sm", style: "margin-top:6px", type: "button", text: "+ Add point", onclick: function () { addRow(""); } }));
  var det = el("details", { style: "margin-top:14px" });
  det.appendChild(el("summary", { style: "cursor:pointer;font-size:12.5px;color:var(--text-soft)", text: "View full extracted text" }));
  var full = el("textarea", { readonly: "readonly", rows: "8", style: "width:100%;margin-top:6px" }); full.value = String(text).replace(/[ \t]+/g, " ").slice(0, 20000);
  det.appendChild(full); body.appendChild(det);
  modal({
    title: "Add FLA update to Knowledge Base", body: body, lg: true,
    buttons: [
      { label: "Cancel", class: "btn-ghost" },
      { label: "Add to Knowledge Base", class: "btn-primary", close: false, onClick: function () {
        var title = titleInp.value.trim(); if (!title) { toast("Give it a title", "error"); return; }
        var chosen = rows.filter(function (r) { return r.cb.checked && r.ta.value.trim(); }).map(function (r) { return "• " + r.ta.value.trim(); });
        if (!chosen.length) { toast("Tick at least one compliance point", "warn"); return; }
        var slug = "custom:" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) + "-" + Math.random().toString(36).slice(2, 5);
        KBUser.custom[slug] = { title: title, what: "Added from an uploaded FLA notification / circular / FAQ on " + fmtDateTime(Date.now()) + ".", instruction: chosen.join("\n"), faq: "Source: " + name, _pdfName: name };
        saveKBUser();
        if (bytes && bytes.length) idbPut("kbpdf:" + slug, new Blob([bytes], { type: "application/pdf" })).catch(function () {});
        closeModal(); render(); toast("Added " + chosen.length + " compliance point(s) to the Knowledge Base", "success");
      } }
    ]
  });
}
function addKbFromPdfFlow() {
  if (!pdfLib()) { toast("PDF reader not loaded", "error"); return; }
  var file = el("input", { type: "file", accept: ".pdf", hidden: true }); document.body.appendChild(file);
  file.addEventListener("change", function () {
    var fl = file.files[0]; if (!fl) { file.remove(); return; }
    toast("Reading " + fl.name + "…");
    var rdr = new FileReader();
    rdr.onload = function (e) {
      var buf = e.target.result, bytes = new Uint8Array(buf.slice(0));
      readPdfText(buf.slice(0)).then(function (txt) {
        file.remove();
        if (!txt || txt.replace(/\s/g, "").length < 20) { toast("No readable text found (a scanned image PDF?) — add the entry manually.", "warn"); editKB(null); return; }
        reviewKbPdf(fl.name, txt, bytes);
      }).catch(function (err) { file.remove(); toast("Couldn’t read the PDF: " + err.message, "error"); });
    };
    rdr.readAsArrayBuffer(fl);
  });
  file.click();
}

/* Edit an existing KB entry or add a new one (persists to localStorage). */
function editKB(kbKey) {
  var isNew = !kbKey;
  var eff = effectiveKB();
  var e = kbKey ? (eff[kbKey] || {}) : {};
  var isCustom = kbKey && KBUser.custom[kbKey];
  var isEdited = kbKey && KBUser.edits[kbKey];
  var flds = [["title", "Title", false], ["what", "What is this?", true], ["calc", "Calculation / formula", true],
    ["instruction", "RBI instruction / how to fill", true], ["faq", "RBI FAQ reference", false], ["example", "Example", true], ["mistakes", "Common mistake", true]];
  var inputs = {};
  var body = el("div");
  flds.forEach(function (fd) {
    var input = fd[2] ? el("textarea", { class: "f-input text", style: "width:100%;min-height:52px;text-align:left;resize:vertical" }) : el("input", { class: "f-input text", style: "width:100%;text-align:left" });
    input.value = e[fd[0]] || "";
    inputs[fd[0]] = input;
    body.appendChild(el("div", { class: "field", style: "margin-bottom:10px" }, [el("label", { text: fd[1] }), input]));
  });
  var btns = [{ label: "Cancel", class: "btn-ghost" }];
  if (isCustom) btns.push({ label: "Delete", class: "btn-danger", onClick: function () { idbDel("kbpdf:" + kbKey); delete KBUser.custom[kbKey]; saveKBUser(); render(); } });
  else if (isEdited) btns.push({ label: "Reset to default", class: "btn-ghost", onClick: function () { delete KBUser.edits[kbKey]; saveKBUser(); render(); } });
  btns.push({ label: "Save", class: "btn-primary", close: false, onClick: function () {
    var obj = {}; flds.forEach(function (fd) { var v = inputs[fd[0]].value.trim(); if (v) obj[fd[0]] = v; });
    if (isCustom && e._pdfName) obj._pdfName = e._pdfName; // keep the source-PDF link across edits
    if (!obj.title) { toast("Give it a title", "error"); return; }
    if (isNew) { var slug = "custom:" + obj.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) + "-" + Math.random().toString(36).slice(2, 5); KBUser.custom[slug] = obj; }
    else if (isCustom) KBUser.custom[kbKey] = obj;
    else KBUser.edits[kbKey] = obj;
    saveKBUser(); closeModal(); render(); toast("Knowledge base updated", "success");
  } });
  modal({ title: isNew ? "Add knowledge-base entry" : "Edit entry", body: body, lg: true, buttons: btns });
}

/* Every FIELD that carries its own inline guidance on the form (an ⓘ dot) but
   isn't a named kb.js entry — surfaced as browsable cards in the Knowledge Base
   so the library is complete. Deduped by guidance CONTENT (the capital blocks
   repeat the same rows for ≥10% / <10% and India / abroad), and skips fields a
   named entry already covers. Returns { sections:{s2,s3,s4}, map:{key→entry} }. */
function schemaKbCards() {
  var sections = { s2: [], s3: [], s4: [] }, map = {}, seen = {};
  function blockTag(t) {
    t = t || "";
    // The ≥10% and <10% capital blocks share identical rows (deduped to one
    // card), so tag them by the relationship, not the threshold.
    if (/FDI ≥10%|FDI <10%/i.test(t)) return "FDI";
    if (/ODI ≥10%|DI Abroad <10%|<10% — Capital/i.test(t)) return "ODI";
    if (/Portfolio Investment in India/i.test(t)) return "Portfolio (India)"; if (/Portfolio Investments Abroad/i.test(t)) return "Portfolio (abroad)";
    if (/Financial details of DIE/i.test(t)) return "DIE financials";
    return (t.split("—")[0] || "").trim().slice(0, 22);
  }
  function add(section, key, kicker, title, kb) {
    if (!kb || !(kb.what || kb.calc || kb.instruction || kb.faq || kb.mistakes)) return;
    if (kbFor(key) || map[key]) return;                            // a named entry / duplicate key already covers it
    var dk = section + "|" + ((kb.what || "") + (kb.instruction || "") + (kb.calc || "")).replace(/\s+/g, " ").slice(0, 140);
    if (seen[dk]) return; seen[dk] = 1;                            // same guidance already shown (repeated block rows)
    var e = { title: title, kicker: kicker, what: kb.what, calc: kb.calc, instruction: kb.instruction, faq: kb.faq, mistakes: kb.mistakes, _schema: true };
    map[key] = e; sections[section].push({ key: key, e: e });
  }
  (S2_BLOCKS || []).forEach(function (b) { (b.rows || []).forEach(function (r) { if (r.kb) add("s2", r.id, "Section 2 · Financials", (r.label || r.id), r.kb); }); });
  [["s3", S3_PARTS], ["s4", S4_PARTS]].forEach(function (pr) {
    (pr[1] || []).forEach(function (part) {
      if (part.type !== "capital") return;
      var b = part.block;
      if (b.kbKey === "otherinv") return;                          // Other Investment already has the oi:* cards
      (b.rows || []).forEach(function (r) {
        if (!r.kb) return;
        var key = b.kbKey ? (r.kb ? b.id + ":" + r.id : b.kbKey) : r.id;
        add(pr[0], key, blockTag(b.title), (r.label || r.id), r.kb);
      });
    });
  });
  return { sections: sections, map: map };
}

/* ---------------- Knowledge Base browse view ---------------- */
function renderKB(c) {
  // (topbar already shows "Knowledge Base" — no duplicate heading here)
  c.appendChild(el("div", { class: "page-head", style: "margin-bottom:14px; justify-content:flex-end" }, [
    el("div", { class: "row-actions" }, [
      el("button", { class: "btn btn-ghost", html: "⬆ Add from circular / FAQ PDF", title: "Upload a new FLA notification / circular / FAQ — its compliance points are extracted for your review", onclick: function () { addKbFromPdfFlow(); } }),
      el("button", { class: "btn btn-primary", html: "+ Add entry", onclick: function () { editKB(null); } })
    ])
  ]));
  var search = el("input", { class: "f-select", style: "max-width:420px;margin-bottom:16px;text-align:left", type: "search", placeholder: "Search the knowledge base…" });
  c.appendChild(search);
  var listHost = el("div");
  c.appendChild(listHost);
  var schemaCards = schemaKbCards();   // field-level guidance auto-surfaced as cards
  var groups = [
    ["General topics", function (k) { return k.indexOf("topic:") === 0; }, null],
    ["Section 1 · Identification", function (k) { return S1_FIELDS.some(function (f) { return f.id === k; }); }, null],
    ["Section 2 · Financials", function (k) { return /^[0-9]/.test(k); }, "s2"],
    ["Section 3 · Foreign Liabilities (FDI in India)", function (k) { return k.indexOf("s3:") === 0 || k.indexOf("oi:") === 0 || k === "fdi:first" || k === "fdi:cap" || k === "portfolio" || k === "otherinv"; }, "s3"],
    ["Section 4 · Foreign Assets (ODI abroad)", function (k) { return k.indexOf("s4:") === 0 || k === "die:fin"; }, "s4"],
    ["Your entries", function (k) { return k.indexOf("custom:") === 0; }, null]
  ];
  function draw(q) {
    listHost.innerHTML = "";
    var kb = effectiveKB();
    var keys = Object.keys(kb);
    groups.forEach(function (g) {
      var items = keys.filter(g[1]).map(function (k) { return { k: k, e: kb[k] }; });
      if (g[2] && schemaCards.sections[g[2]]) schemaCards.sections[g[2]].forEach(function (sc) { items.push({ k: sc.key, e: sc.e, schema: true }); });
      items = items.filter(function (o) { return !q || ((o.e.kicker || "") + " " + o.e.title + " " + (o.e.what || "") + " " + (o.e.calc || "") + " " + (o.e.instruction || "") + " " + (o.e.faq || "")).toLowerCase().indexOf(q) !== -1; });
      if (!items.length) return;
      listHost.appendChild(el("h3", { text: g[0], style: "margin:16px 0 10px;font-size:14px;color:var(--text-soft)" }));
      var grid = el("div", { class: "stat-grid" });
      items.forEach(function (o) {
        var edited = !o.schema && (KBUser.edits[o.k] || KBUser.custom[o.k]);
        grid.appendChild(el("div", { class: "stat kb-card", style: "cursor:pointer;position:relative", onclick: function () { openKB(o.k); } }, [
          o.schema ? null : el("button", { class: "kb-edit", title: "Edit", text: "✎", onclick: function (ev) { ev.stopPropagation(); editKB(o.k); } }),
          o.e.kicker ? el("div", { style: "font-size:10.5px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--text-soft);margin-bottom:3px;padding-right:22px", text: o.e.kicker }) : null,
          el("div", { style: "font-weight:700;font-size:15px;margin-bottom:4px;padding-right:22px", text: o.e.title + (edited ? " ·" : "") }),
          o.e.calc ? el("div", { class: "kb-calc-snip", text: "ƒ " + o.e.calc.split("\n")[0] }) : null,
          el("div", { class: "hint", style: "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:4px", text: o.e.what || o.e.instruction || "" })
        ]));
      });
      listHost.appendChild(grid);
    });
    if (!listHost.childNodes.length) listHost.appendChild(el("p", { class: "hint", text: "No matches." }));
  }
  search.addEventListener("input", function () { draw(search.value.trim().toLowerCase()); });
  draw("");
  // (The "Learned mappings" panel was removed — the dashboard still silently
  //  remembers line-item wording across imports; it just isn't shown here.)
  c.appendChild(el("div", { class: "card card-pad", style: "margin-top:20px;text-align:center;background:var(--grey-100)" }, [
    el("p", { class: "hint", style: "margin:0", html: "Created by <strong>Varsha Chopra</strong>" })
  ]));
}

/* ================================================================== *
 * VALIDATION ENGINE
 * ================================================================== */
function validateAll(f) {
  var out = [];
  function add(level, section, msg, where, target) { out.push({ level: level, section: section, msg: msg, where: where || "", target: target }); }

  // Section 1 mandatory
  S1_FIELDS.forEach(function (fld) {
    if (fld.req && !(f.s1[fld.id] && String(f.s1[fld.id]).trim())) add("error", "s1", "Missing: " + fld.label, "Section 1 · " + fld.label, { view: "s1", field: fld.id });
  });
  if (f.s1.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(f.s1.pan)) add("warn", "s1", "PAN format looks invalid (expected AAAAA0000A)", "Section 1 · PAN", { view: "s1", field: "pan" });
  if (f.s1.cin && f.s1.cin.replace(/\s/g, "").length !== 21) add("warn", "s1", "CIN should be 21 characters", "Section 1 · CIN", { view: "s1", field: "cin" });
  // RBI tip: CIN first letter indicates listing status
  var cin0 = (f.s1.cin || "").charAt(0).toUpperCase();
  if (cin0 === "L" && f.s1.listed === "No") add("warn", "s1", "CIN starts with 'L' (listed) but 'listed' is set to No", "Section 1 · Listed", { view: "s1", field: "listed" });
  if (cin0 === "U" && f.s1.listed === "Yes") add("warn", "s1", "CIN starts with 'U' (unlisted) but 'listed' is set to Yes", "Section 1 · Listed", { view: "s1", field: "listed" });
  ["emailHead", "emailContact"].forEach(function (k) { if (f.s1[k] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.s1[k])) add("warn", "s1", "Email looks invalid", "Section 1", { view: "s1", field: k }); });

  // Section 2 checks
  var r = s2Resolver(f.s2 || {});
  ["amtPrev", "amtCur"].forEach(function (col) {
    var totEq = r("1.1", col), nrEq = r("2.1", col);
    if (nrEq != null && totEq != null && nrEq > totEq + 0.005) add("error", "s2", "Non-resident equity (2.1) exceeds total equity (1.1)", "Section 2 · " + col, { view: "s2", cell: "2.1." + col });
    var p = r("2.3", col);
    if (p != null && (p < 0 || p > 100.001)) add("warn", "s2", "Non-resident holding % (2.3) is outside 0–100% (" + fmt(p, 1) + "%)", "Section 2 · 2.3", { view: "s2", cell: "2.3." + col });
    var nw = r("4.3", col);
    if (nw != null && nw < 0) add("info", "s2", "Net worth is negative (" + fmt(nw) + ") — allowed, but confirm against balance sheet", "Section 2 · 4.3", { view: "s2", cell: "4.3." + col });
  });
  // large-number / currency sanity (values likely in rupees not lakh)
  bigValueScan(f).forEach(function (w) { add("warn", w.section, w.msg, w.where, { view: w.section, cell: w.cell }); });
  // business activity vs sales
  if (f.s1.anyBusiness === "Yes" && !has(f.s2["5.1.amtCur"]) && !has(f.s2["5.2.amtCur"]))
    add("info", "s2", "Business activity is 'Yes' but total sales for the year are nil", "Section 2 · 5", { view: "s2", cell: "5.1.amtCur" });
  if (f.s1.anyBusiness === "No" && (has(f.s2["5.1.amtCur"]) || has(f.s2["5.2.amtCur"])))
    add("warn", "s2", "Sales entered though 'Any business activity' is set to No", "Section 2 · 5", { view: "s2", cell: "5.1.amtCur" });
  // Foreign-owned company with revenue but nil exports — a common miss:
  // revenue from the foreign holding company / foreign customers is Exports.
  var foreignOwned = /foreign entity/i.test(f.s1.identification || "") || num((f.s3 || {}).fdiCount) > 0 || (((f.s3 || {}).fdiInvestors || []).length > 0);
  if (foreignOwned && r("5.3", "amtCur") > 0 && !has(f.s2["5.2.amtCur"]))
    add("warn", "s2", "Foreign ownership present but Exports (5.2) are nil — confirm no revenue comes from the foreign holding company or foreign customers (that would be Exports, not Domestic Sales)", "Section 2 · 5.2", { view: "s2", cell: "5.2.amtCur" });

  // Section 3 checks
  s3s4Checks(f, "s3", out, add);
  s3s4Checks(f, "s4", out, add);

  // Section 3 must reconcile with Section 2 · 2.3 (RBI FAQ 2 · Q51)
  ["Prev", "Cur"].forEach(function (suf) {
    var col = "amt" + suf;
    var s2pct = r("2.3", col);
    if (s2pct == null || s2pct === 0) return;
    var s3 = f.s3 || {};
    var sum = 0, any = false;
    (s3.fdiInvestors || []).concat(s3.fdiLtInvestors || []).forEach(function (e) { var v = e["pct" + suf]; if (has(v)) { sum += num(v); any = true; } });
    var pf = s3["pfInPct" + suf]; if (has(pf)) { sum += num(pf); any = true; }
    if (any && Math.abs(sum - s2pct) > 0.5)
      add("warn", "s3", "Non-resident holding % in Section 3 (" + fmt(sum, 2) + "%) does not match Section 2 · 2.3 (" + fmt(s2pct, 2) + "%) for the " + (suf === "Cur" ? "current" : "previous") + " year", "Section 3 ↔ Section 2 · 2.3", { view: "s3" });
  });
  return out;
}
function s3s4Checks(f, sk, out, add) {
  var store = f[sk] || {};
  var isL = sk === "s3";
  var countKey = isL ? "fdiCount" : "odiCount", listKey = isL ? "fdiInvestors" : "dieList";
  var capId = isL ? "fdi10cap" : "odi10cap";
  var n = num(store[countKey]);
  var list = store[listKey] || [];
  if (n > 0 && list.length === 0) add("warn", sk, (isL ? "FDI investors" : "DIEs abroad") + " count is " + n + " but no entities are listed", (isL ? "Section 3" : "Section 4") + " · 1.b", { view: sk });
  if (list.length > 0 && !has(store[capId + ".1.1.amtCur"]) && !has(store[capId + ".1.2.amtCur"]))
    add("warn", sk, "Entities listed but no equity capital amounts entered", (isL ? "Section 3" : "Section 4") + " capital", { view: sk, cell: capId + ".1.1.amtCur" });
  list.forEach(function (e, i) {
    ["pctPrev", "pctCur"].forEach(function (k) { if (has(e[k]) && (num(e[k]) < 0 || num(e[k]) > 100)) add("warn", sk, "Holding % out of range for entity " + (i + 1) + " (" + esc(e.name || "") + ")", (isL ? "Section 3" : "Section 4"), { view: sk }); });
  });
}
function bigValueScan(f) {
  var res = [];
  var flagged = { s2: false };
  // any single amount over 1,00,000 lakh (= 10 billion) is plausible but > 1e7 lakh is suspicious
  Object.keys(f.s2 || {}).forEach(function (k) {
    if (/amt/.test(k) && Math.abs(num(f.s2[k])) > 5e7 && !flagged.s2) { flagged.s2 = true; res.push({ section: "s2", msg: "Some amounts are very large — confirm figures are in INR lakh, not rupees", where: "Section 2", cell: k }); }
  });
  return res;
}

function completeness(f) {
  var total = 0, done = 0;
  S1_FIELDS.forEach(function (fld) { if (fld.req) { total++; if (f.s1[fld.id] && String(f.s1[fld.id]).trim()) done++; } });
  // a handful of key financial inputs
  var keyInputs = ["1.1a.amtCur", "3.2.amtCur", "4.1.amtCur", "5.1.amtCur"];
  keyInputs.forEach(function (k) { total++; if (has(f.s2[k])) done++; });
  return total ? Math.round((done / total) * 100) : 0;
}

/* ================================================================== *
 * RENDER — Validation & Export
 * ================================================================== */
function renderValidate(c) {
  var f = current, v = validateAll(f);
  c.appendChild(wsHead(f, "Validation & Export", "RBI-style pre-submission checks. Resolve errors before filing in the FLAIR portal."));
  var errs = v.filter(function (x) { return x.level === "error"; });
  var warns = v.filter(function (x) { return x.level === "warn"; });
  var infos = v.filter(function (x) { return x.level === "info"; });

  c.appendChild(el("div", { class: "val-summary" }, [
    el("div", { class: "stat", style: "flex:1;min-width:150px" }, [el("div", { class: "st-label", text: "Errors (must fix)" }), el("div", { class: "st-value", style: "color:var(--red)", text: errs.length })]),
    el("div", { class: "stat", style: "flex:1;min-width:150px" }, [el("div", { class: "st-label", text: "Warnings (review)" }), el("div", { class: "st-value", style: "color:var(--amber)", text: warns.length })]),
    el("div", { class: "stat", style: "flex:1;min-width:150px" }, [el("div", { class: "st-label", text: "Info" }), el("div", { class: "st-value", style: "color:var(--blue)", text: infos.length })])
  ]));

  var exportCard = el("div", { class: "card card-pad", style: "margin-bottom:18px" }, [
    el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap" }, [
      el("div", null, [el("h3", { text: "Export" }), el("p", { class: "hint", style: "margin:4px 0 0", text: "Download the computed return as Excel (mirrors the firm template) for reference while filing on FLAIR." })]),
      el("div", { class: "row-actions" }, [
        el("button", { class: "btn btn-success", text: "⬇ Export to Excel", onclick: function () { exportExcel(f); } }),
        el("button", { class: "btn btn-ghost", text: "🖨 Print", onclick: function () { window.print(); } })
      ])
    ])
  ]);
  c.appendChild(exportCard);

  if (!v.length) {
    c.appendChild(el("div", { class: "card card-pad", style: "text-align:center" }, [el("h3", { style: "color:var(--green)", text: "✓ All checks pass" }), el("p", { class: "hint", text: "No missing mandatory fields, totals, or formula issues detected." })]));
    return;
  }
  var listEl = el("div", { class: "val-list" });
  [["error", errs], ["warn", warns], ["info", infos]].forEach(function (grp) {
    grp[1].forEach(function (it) {
      listEl.appendChild(el("div", { class: "val-item " + grp[0] }, [
        el("div", { class: "vi-ico", text: grp[0] === "error" ? "⛔" : grp[0] === "warn" ? "⚠" : "ℹ" }),
        el("div", { class: "vi-body" }, [el("div", { class: "vi-msg", text: it.msg }), el("div", { class: "vi-where", text: it.where })]),
        it.target ? el("button", { class: "btn btn-ghost btn-sm vi-go", text: (it.target.field || it.target.cell) ? "Fix →" : "Go →", onclick: function () { goToField(it.target); } }) : null
      ]));
    });
  });
  c.appendChild(listEl);
}

/* ================================================================== *
 * FLAIR Documents — on-letterhead letters + acknowledgement + nil mails.
 *   Letters auto-fill from Section 1; wording is fully editable so the exact
 *   RBI FLAIR format can be pasted in. Word (.docx) export is offline via the
 *   bundled html-docx; Print uses the browser.
 * ================================================================== */
function ensureFlair(f) {
  if (!f.flair) f.flair = {};
  var x = f.flair;
  if (!x.changes) x.changes = [];
  if (!x.nilMails) x.nilMails = [];
  if (!x.edits) x.edits = {};
  return x;
}
function flairToday() { var d = new Date(), m = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]; return d.getDate() + " " + m[d.getMonth()] + " " + d.getFullYear(); }
function flairAuthPerson(f) { var s = f.s1 || {}, x = ensureFlair(f); return { name: x.signName || s.contact || "", desig: x.signDesig || s.designation || "", email: s.emailContact || s.emailHead || "", mobile: s.mobile || s.phone || "" }; }
function flairMap(f) {
  var s = f.s1 || {}, x = ensureFlair(f), ap = flairAuthPerson(f);
  return {
    COMPANY: (s.name ? s.name.toUpperCase() : "") || "[COMPANY NAME]", CIN: s.cin || "[CIN]", PAN: s.pan || "[PAN]",
    ADDRESS: x.regAddress || "[Registered office address]", YEAR: s.year || ("FY " + f.currentYearEnd),
    SIGN_NAME: ap.name || "[Authorised person]", SIGN_DESIG: ap.desig || "[Designation]", SIGN_PAN: x.signPan || "____________",
    EMAIL: ap.email || "[E-mail]", MOBILE: ap.mobile || "[Mobile]", PLACE: x.place || "[Place]", DATE: x.date || flairToday()
  };
}
function flairChangeLines(f) {
  var ch = ensureFlair(f).changes || [];
  if (!ch.length) return "[Add the changed field(s) using ‘+ Add change’ below]";
  return ch.map(function (c, i) { return (i + 1) + ". " + (c.field || "[field]") + ": from “" + (c.from || "") + "” to “" + (c.to || "") + "”"; }).join("\n");
}
var FLAIR_ADDRESSEE = "The Director\nInternational Investment Position Division (IIPD)\nDepartment of Statistics and Information Management (DSIM)\nReserve Bank of India\nBandra Kurla Complex, Bandra (E), Mumbai";
var FLAIR_TEMPLATES = {
  authority: "[To be printed on the entity’s letterhead]\n\nAUTHORITY LETTER\n\nDate: {DATE}\n\n" + FLAIR_ADDRESSEE + "\n\nDear Sir / Madam\n\nSub: Letter of Authorization for filing of annual return on FLA\n\nWe hereby authorize Shri. / Smt. / Ms.\nName and Designation: {SIGN_NAME}, {SIGN_DESIG}\nPermanent Account Number (PAN): {SIGN_PAN}\nto register as Business user for submission of annual return on Foreign Liabilities and Assets (FLA) on behalf of our company/ LLP/ Others named {COMPANY}\nCIN/ LLPIN/ Others-UIN: {CIN}\nRegistered office at: {ADDRESS}\nand having PAN: {PAN}\n\n2. We further confirm that we are liable for and bound by all acts of commission and omission by the authorized representative. All acts committed by the above authorized representative shall be treated as if these were committed by the company/ LLP/ Others.\n\nYours faithfully\n\n(* Signature of Managing Director / Director / Head of Institution / Designated Partner in case of LLP)\nName:                              Designation:                              Date:\n\n*Seal of the signing authority:\n\n*The requirement of physical signing/seal of this authority letter has been waived, however digital/scan signature (of any person mentioned as above or authorised user/business user him/herself) may be pasted on authority letter\n\nPlease note: After furnishing all details, scan the authority letter (or mobile photo image is also permitted), convert it to PDF, and then upload the same in FLA user registration form.",
  verification: "[To be printed on {COMPANY} letterhead — Corporate Office / Central Office]\n\nVERIFICATION LETTER\n\nDate: {DATE}\n\n" + FLAIR_ADDRESSEE + "\n\nDear Sir / Madam\n\nSub: Verification Letter for CIN / LLPIN / Others UIN (in case of Alternative Investment Fund / Partnership Firm / Public Private Partnership) and PAN of authorised person filing annual FLA form\n\nWe hereby authorize Shri. / Smt. / Ms.\nName and Designation: {SIGN_NAME}, {SIGN_DESIG}\nHaving Permanent Account Number (PAN): {SIGN_PAN}\nto register as Business user for submission of annual return on Foreign Liabilities and Assets (FLA) on behalf of our company named {COMPANY}\nHaving CIN / LLPIN / Others UIN: {CIN}\n\nWe further confirm that the information provided herein in respect of Name and CIN / LLPIN / Others UIN of entity and PAN of authorised person is correct and the same can be treated as verified by us as per the attached authority letter.\n\nName and Designation of Signatory on the Entity’s attached authority letter: (Signature not required) {SIGN_NAME}, {SIGN_DESIG}\n\nEntity’s Corporate Office Address: {ADDRESS}\n\nNote: After furnishing all details, save this word file of Verification Letter as PDF and then attach the same in FLA user registration form",
  change: "[To be printed on the letterhead of {COMPANY}]\n\nDate: {DATE}\n\n" + FLAIR_ADDRESSEE + "\n\nDear Sir / Madam\n\nSub: Request for change in registered details on the RBI FLAIR portal\n\nWe, {COMPANY} (CIN/ LLPIN/ Others-UIN: {CIN}), request you to update the following detail(s) registered on the RBI FLAIR portal for our company:\n\n{CHANGES}\n\nKindly effect the above change(s) at the earliest and confirm.\n\nYours faithfully\nFor {COMPANY}\n\n\n_____________________________\n{SIGN_NAME}\n{SIGN_DESIG}\nDate: {DATE}"
};
var FLAIR_DOCS = [
  { id: "authority", name: "Authority Letter", tpl: "authority", hint: "Authorises a person to register & file FLA on FLAIR (needed at first registration).",
    upload: "Print on the company letter-head, get it signed by the appropriate authority, then upload the scan copy (PDF/JPG)." },
  { id: "verification", name: "Verification Letter", tpl: "verification", hint: "Confirms company & authorised-person details for FLAIR user creation.",
    upload: "Simple typed letter — NO signature. Save as PDF (do not scan) and upload. Shows only the signatory’s name & designation." },
  { id: "change", name: "Change Request Letter", hint: "Ask RBI to update a changed detail (name, e-mail, authorised person, address…).",
    detail: "Not part of first registration. Use this after registration to request RBI (IIPD, DSIM) to update a changed detail — fill the changed field(s) in “Changed details” above, then download/print on the company letter-head." }
];
function fillTpl(tpl, map) { return tpl.replace(/\{(\w+)\}/g, function (_, k) { return map[k] != null ? map[k] : "{" + k + "}"; }); }
function flairLetterText(f, id) {
  var x = ensureFlair(f);
  if (x.edits[id] != null && x.edits[id] !== "") return x.edits[id];
  var map = flairMap(f); map.CHANGES = flairChangeLines(f);
  return fillTpl(FLAIR_TEMPLATES[id] || "", map);
}
function flairFileName(f, doc, ext) { var nm = ((f.s1 && f.s1.name) || "Company").replace(/[^\w \-]/g, "").trim() || "Company"; return nm + " - " + doc + " - FLAIR." + ext; }
function letterDocHtml(bodyText) {
  // Match the reference letters' look: Arial 12pt body, Times-New-Roman
  // bold-underline centred title, bold "Sub:" line, faint italic instructions.
  var html = String(bodyText).split(/\n/).map(function (l) {
    var t = l.replace(/\s+$/, ""), tt = t.trim();
    if (tt === "") return "<p style=\"margin:0;font-size:6pt\">&nbsp;</p>";
    var e = esc(t);
    if (/^(AUTHORITY LETTER|VERIFICATION LETTER)$/i.test(tt)) return "<p style=\"margin:6px 0;text-align:center;font-family:'Times New Roman',serif;font-weight:bold;text-decoration:underline\">" + e + "</p>";
    if (/^\[.*\]$/.test(tt)) return "<p style=\"margin:0 0 4px;color:#555;font-style:italic;font-size:10pt\">" + e + "</p>";
    if (/^Sub:/i.test(tt)) return "<p style=\"margin:6px 0;font-weight:bold\">" + e + "</p>";
    return "<p style=\"margin:0 0 3px;white-space:pre-wrap\">" + e + "</p>";
  }).join("");
  return "<div style=\"font-family:Arial,Helvetica,sans-serif;font-size:12pt;line-height:1.4;color:#000;max-width:720px\">" + html + "</div>";
}
function saveBlob(blob, name) { var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
function abToBase64(buf) { var b = new Uint8Array(buf), s = "", CH = 0x8000; for (var i = 0; i < b.length; i += CH) s += String.fromCharCode.apply(null, b.subarray(i, i + CH)); return btoa(s); }
function base64ToBlob(b64, mime) { var bin = atob(b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime || "application/octet-stream" }); }
function downloadOfficialTemplate(f, id, name) {
  var b64 = window.FLAIR_TEMPLATE_DOCX && window.FLAIR_TEMPLATE_DOCX[id];
  if (!b64) { toast("Official template not bundled", "error"); return; }
  saveBlob(base64ToBlob(b64, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), flairFileName(f, name + " (official blank format)", "docx"));
}
function pdfLib() { return window.pdfjsLib || window["pdfjs-dist/build/pdf"] || null; }
function readPdfText(arrayBuf) {
  var lib = pdfLib(); if (!lib) return Promise.reject(new Error("pdf.js not loaded"));
  try { lib.GlobalWorkerOptions.workerSrc = "supporting files/vendor/pdf.worker.min.js"; } catch (e) {}
  return lib.getDocument({ data: arrayBuf }).promise.then(function (pdf) {
    var ns = []; for (var i = 1; i <= pdf.numPages; i++) ns.push(i);
    return Promise.all(ns.map(function (n) { return pdf.getPage(n).then(function (p) { return p.getTextContent(); }).then(function (tc) { return tc.items.map(function (it) { return it.str; }).join(" "); }); })).then(function (a) { return a.join("\n"); });
  });
}
/* Pull the filing year + printing date out of an FLA acknowledgement PDF. */
function parseAckPdf(text) {
  var out = {}, s = String(text || "");
  var fy = s.match(/for\s+((?:19|20)\d\d\s*[-\/]\s*(?:19|20)?\d\d)/i); if (fy) out.fy = fy[1].replace(/\s+/g, "");
  var dt = s.match(/Date and Time of Printing\s*:?\s*(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})/i) || s.match(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-]((?:19|20)\d\d)\b/);
  if (dt) out.dateISO = dt[3] + "-" + p2(+dt[2]) + "-" + p2(+dt[1]);
  return out;
}
function downloadLetterDocx(f, docName, bodyText) {
  if (!window.htmlDocx) { toast("Word export not available", "error"); return; }
  var html = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body>" + letterDocHtml(bodyText) + "</body></html>";
  saveBlob(window.htmlDocx.asBlob(html), flairFileName(f, docName, "docx"));
  toast("Downloaded " + docName + " (Word)", "success");
}
function printLetter(bodyText) {
  var ifr = el("iframe", { style: "position:fixed;right:0;bottom:0;width:0;height:0;border:0" });
  document.body.appendChild(ifr);
  var d = ifr.contentWindow.document; d.open();
  d.write("<html><head><title>FLAIR letter</title></head><body>" + letterDocHtml(bodyText) + "</body></html>"); d.close();
  ifr.contentWindow.focus(); ifr.contentWindow.print();
  setTimeout(function () { ifr.remove(); }, 1200);
}
function updatePasswordFlow(f) {
  var x = ensureFlair(f); if (!x.login) x.login = {};
  var np = el("input", { type: "password", placeholder: "new password", autocomplete: "new-password", style: "width:100%" });
  var showCb = el("input", { type: "checkbox" });
  showCb.addEventListener("change", function () { np.type = showCb.checked ? "text" : "password"; });
  var body = el("div", null, [
    el("p", { class: "hint", style: "margin-top:0", text: "The current password is moved to history (with today's date), then replaced." }),
    el("div", { class: "field" }, [el("label", { text: "New password" }), np]),
    el("label", { style: "display:flex;gap:6px;align-items:center;font-size:12.5px;margin-top:6px" }, [showCb, document.createTextNode("Show password")])
  ]);
  modal({ title: "Update FLAIR password", body: body, buttons: [
    { label: "Cancel", class: "btn-ghost" },
    { label: "Save", class: "btn-primary", onClick: function () {
      var v = np.value; if (!v) { toast("Enter the new password", "warn"); return false; }
      if (x.login.password) { if (!x.login.pwHistory) x.login.pwHistory = []; x.login.pwHistory.push({ password: x.login.password, replacedAt: Date.now() }); }
      x.login.password = v; x.login.pwUpdatedAt = Date.now();
      touch(); save(); render(); toast("Password updated — previous one saved to history", "success");
    } }
  ] });
}
var flairTab = "login", flairLetterTab = "authority";
function renderFlair(c) {
  var f = current, x = ensureFlair(f);
  if (!x.login) x.login = {};
  c.appendChild(wsHead(f, "FLAIR Documents", "Letters and records for the RBI FLAIR portal. Letters auto-fill from Section 1; download the official fixed-format template or a filled Word copy."));
  c.appendChild(el("p", { class: "hint", style: "margin:-4px 0 12px" }, [
    document.createTextNode("New to FLAIR registration (login e-mail/OTP, how the two letters are used)? "),
    el("a", { href: "#", style: "color:var(--accent);font-weight:600;text-decoration:none", text: "See Knowledge Base → FLAIR portal ↗", onclick: function (e) { e.preventDefault(); openKB("topic:flair"); } })
  ]));

  // ---- clickable tabs (avoid long scrolling) ----
  var TABS = [["login", "Login credentials"], ["ack", "Acknowledgement"], ["nil", "Client nil return"], ["letters", "Letters"]];
  if (!TABS.some(function (t) { return t[0] === flairTab; })) flairTab = "login";
  var groups = {}, host = el("div"), tabBar = el("div", { class: "flair-tabs" });
  TABS.forEach(function (t) {
    tabBar.appendChild(el("button", { class: "flair-tab" + (t[0] === flairTab ? " active" : ""), text: t[1], "data-tab": t[0], onclick: function () {
      flairTab = t[0];
      Object.keys(groups).forEach(function (k) { groups[k].hidden = (k !== flairTab); });
      [].forEach.call(tabBar.children, function (b) { b.classList.toggle("active", b.getAttribute("data-tab") === flairTab); });
    } }));
  });
  c.appendChild(tabBar); c.appendChild(host);
  function group(k) { var g = el("div"); g.hidden = (k !== flairTab); groups[k] = g; host.appendChild(g); return g; }
  var gLogin = group("login"), gAck = group("ack"), gNil = group("nil"), gLetters = group("letters");

  // ---- LOGIN CREDENTIALS (kept with the company, local only) ----
  var cred = el("div", { class: "block" }, [el("div", { class: "block-head" }, [el("h3", { text: "FLAIR login credentials" })])]);
  var cg = el("div", { class: "particulars", style: "padding:16px 18px" });
  function credFld(label, key, ph) {
    var inp = el("input", { type: "text", value: x.login[key] || "", placeholder: ph || "", autocomplete: "off" });
    inp.addEventListener("input", function () { x.login[key] = inp.value; touch(); });
    return el("div", { class: "field" }, [el("label", { text: label }), inp]);
  }
  cg.appendChild(credFld("FLAIR User ID / Username", "userId", "registered user ID / username"));
  var pwField = el("div", { class: "field" }, [el("label", { text: "Password" })]);
  if (x.login.password) {
    var pwText = el("span", { class: "cred-pw", text: "••••••••" });
    pwField.appendChild(el("div", { style: "display:flex;gap:6px;align-items:center;flex-wrap:wrap" }, [
      pwText,
      el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Show", onclick: function (e) { var sh = pwText.textContent === "••••••••"; pwText.textContent = sh ? x.login.password : "••••••••"; e.target.textContent = sh ? "Hide" : "Show"; } }),
      el("button", { class: "btn btn-accent btn-sm", type: "button", text: "Update password", onclick: function () { updatePasswordFlow(f); } })
    ]));
    if (x.login.pwUpdatedAt) pwField.appendChild(el("div", { class: "hint", style: "margin-top:4px", text: "Last changed " + fmtDateTime(x.login.pwUpdatedAt) }));
  } else {
    var pwSet = el("input", { type: "password", placeholder: "set FLAIR password", autocomplete: "new-password", style: "flex:1;min-width:0" });
    pwSet.addEventListener("input", function () { x.login.password = pwSet.value; x.login.pwUpdatedAt = Date.now(); touch(); });
    var pwSetTog = el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Show", onclick: function () { var h = pwSet.type === "password"; pwSet.type = h ? "text" : "password"; pwSetTog.textContent = h ? "Hide" : "Show"; } });
    pwField.appendChild(el("div", { style: "display:flex;gap:6px" }, [pwSet, pwSetTog]));
  }
  cg.appendChild(pwField);
  cg.appendChild(credFld("Registered login e-mail (gets the OTP)", "email", "e-mail that receives the login OTP"));
  cg.appendChild(credFld("Notes (security questions, etc.)", "notes", "optional"));
  cred.appendChild(cg);
  if (x.login.pwHistory && x.login.pwHistory.length) {
    var histBox = el("details", { class: "cred-history", style: "padding:0 18px 8px" });
    histBox.appendChild(el("summary", { text: "Previous passwords (" + x.login.pwHistory.length + ")" }));
    x.login.pwHistory.slice().reverse().forEach(function (h) {
      var val = el("span", { class: "cred-pw", text: "••••••••" });
      histBox.appendChild(el("div", { class: "cred-hrow" }, [
        el("span", { class: "hint", text: "changed " + fmtDateTime(h.replacedAt) }),
        val,
        el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Show", onclick: function (e) { var sh = val.textContent === "••••••••"; val.textContent = sh ? h.password : "••••••••"; e.target.textContent = sh ? "Hide" : "Show"; } })
      ]));
    });
    cred.appendChild(histBox);
  }
  gLogin.appendChild(cred);

  // ---- FLAIR acknowledgement (upload PDF → store + auto-read date) ----
  var ack = el("div", { class: "block" }, [el("div", { class: "block-head" }, [el("h3", { text: "FLAIR acknowledgement" })])]);
  var ab = el("div", { style: "padding:14px 18px" });
  var afile = el("input", { type: "file", accept: ".pdf", hidden: true });
  afile.addEventListener("change", function () {
    var fl = afile.files[0]; if (!fl) return; afile.value = "";
    var rdr = new FileReader();
    rdr.onload = function (e) {
      var buf = e.target.result;
      try { x.ackPdf = abToBase64(buf); x.ackPdfName = fl.name; touch(); } catch (er) { toast("Could not store PDF: " + er.message, "error"); return; }
      toast("Stored " + fl.name + " — reading…");
      readPdfText(buf.slice(0)).then(function (txt) {
        var p = parseAckPdf(txt);
        if (p.dateISO) x.ackDate = p.dateISO;
        if (p.fy) x.ackFY = p.fy;
        touch(); save(); render();
        toast(p.dateISO ? ("Read acknowledgement — date " + p.dateISO) : "Stored PDF (couldn’t auto-read the date — enter it below)", p.dateISO ? "success" : "warn");
      }).catch(function (err) { save(); render(); toast("Stored PDF (couldn’t read text: " + err.message + ")", "warn"); });
    };
    rdr.readAsArrayBuffer(fl);
  });
  var arow = el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px" }, [
    el("button", { class: "btn btn-primary btn-sm", html: x.ackPdf ? "⬆ Replace acknowledgement PDF" : "⬆ Upload acknowledgement PDF", onclick: function () { afile.click(); } }), afile
  ]);
  if (x.ackPdf) {
    arow.appendChild(el("button", { class: "btn btn-ghost btn-sm", html: "⬇ " + esc(x.ackPdfName || "acknowledgement.pdf"), onclick: function () { saveBlob(base64ToBlob(x.ackPdf, "application/pdf"), x.ackPdfName || "FLAIR-acknowledgement.pdf"); } }));
    arow.appendChild(el("button", { class: "btn btn-ghost btn-sm", text: "✕ Remove", onclick: function () { delete x.ackPdf; delete x.ackPdfName; touch(); render(); } }));
  }
  ab.appendChild(arow);
  var agrid = el("div", { class: "particulars" });
  var afy = el("input", { type: "text", value: x.ackFY || "", placeholder: "e.g. 2025-2026" });
  afy.addEventListener("input", function () { x.ackFY = afy.value; touch(); });
  var ad = el("input", { type: "date" }); ad.value = x.ackDate || "";
  ad.addEventListener("input", function () { x.ackDate = ad.value; touch(); });
  agrid.appendChild(el("div", { class: "field" }, [el("label", { text: "Filing year (read from PDF)" }), afy]));
  agrid.appendChild(el("div", { class: "field" }, [el("label", { text: "Date of acknowledgement (read from PDF)" }), ad]));
  ab.appendChild(agrid);
  ab.appendChild(el("p", { class: "hint", style: "margin:10px 0 0", text: x.ackPdf ? ("Stored: " + (x.ackPdfName || "acknowledgement.pdf") + " — the date is read from the PDF and saved above (editable).") : "Upload the FLAIR acknowledgement PDF — it is stored with the filing and its date is read automatically." }));
  ack.appendChild(ab);
  gAck.appendChild(ack);

  // ---- Client nil-return confirmation ----
  var nil = el("div", { class: "block" }, [el("div", { class: "block-head" }, [el("h3", { text: "Client confirmation — nil return (e-mails)" })])]);
  var nb = el("div", { style: "padding:12px 18px" });
  nb.appendChild(el("p", { class: "hint", style: "margin-top:0", text: "Keep a record of the client’s e-mail confirming that no FLA return is due (a nil return)." }));
  (x.nilMails || []).forEach(function (mail, i) {
    var md = el("input", { type: "date" }); md.value = mail.date || "";
    var ms = el("input", { type: "text", value: mail.subject || "", placeholder: "Subject", style: "flex:1;min-width:200px" });
    var mbb = el("textarea", { rows: "3", placeholder: "Paste the client’s e-mail confirming the nil return" }); mbb.value = mail.body || "";
    md.addEventListener("input", function () { mail.date = md.value; touch(); });
    ms.addEventListener("input", function () { mail.subject = ms.value; touch(); });
    mbb.addEventListener("input", function () { mail.body = mbb.value; touch(); });
    nb.appendChild(el("div", { class: "card card-pad", style: "margin-bottom:10px" }, [
      el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px" }, [md, ms,
        el("button", { class: "btn btn-ghost btn-sm", text: "✕ Remove", onclick: function () { x.nilMails.splice(i, 1); touch(); render(); } })]),
      mbb
    ]));
  });
  nb.appendChild(el("button", { class: "btn btn-ghost btn-sm", text: "+ Add e-mail", onclick: function () { x.nilMails.push({ date: "", subject: "", body: "" }); touch(); render(); } }));
  nil.appendChild(nb);
  gNil.appendChild(nil);

  // Shared letter details
  var det = el("div", { class: "block" }, [el("div", { class: "block-head" }, [el("h3", { text: "Letter details" })])]);
  var grid = el("div", { class: "particulars", style: "padding:16px 18px" });
  function fld(label, key, opts) {
    opts = opts || {};
    var input = opts.area ? el("textarea", { rows: "2" }) : el("input", { type: opts.type || "text" });
    input.value = x[key] || ""; if (opts.ph) input.setAttribute("placeholder", opts.ph);
    input.addEventListener("input", function () { var v = input.value; if (opts.up) { v = v.toUpperCase(); input.value = v; } x[key] = v; touch(); });
    grid.appendChild(el("div", { class: "field" }, [el("label", { text: label }), input]));
  }
  fld("Registered office address", "regAddress", { area: true });
  fld("Authorised person (signatory)", "signName", { ph: (f.s1 && f.s1.contact) || "from Section 1 contact" });
  fld("Designation", "signDesig", { ph: (f.s1 && f.s1.designation) || "from Section 1" });
  fld("Authorised person PAN", "signPan", { up: true, ph: "PAN of the person filing (their own)" });
  fld("Place of signing", "place");
  fld("Letter date", "date", { ph: flairToday() });
  det.appendChild(grid);
  det.appendChild(el("p", { class: "hint", style: "padding:0 18px 14px", html: "Company name, CIN, PAN, e-mail and mobile come from <strong>Section 1</strong>. Leave the signatory / date blank to use the Section-1 contact and today’s date." }));
  gLetters.appendChild(det);

  // per-letter sub-tabs (avoid scrolling through all three)
  var LTABS = [["authority", "Authority Letter"], ["verification", "Verification Letter"], ["change", "Change request"]];
  if (!LTABS.some(function (t) { return t[0] === flairLetterTab; })) flairLetterTab = "authority";
  var lGroups = {}, lHost = el("div"), lTabBar = el("div", { class: "flair-tabs sub" });
  LTABS.forEach(function (t) {
    lTabBar.appendChild(el("button", { class: "flair-tab" + (t[0] === flairLetterTab ? " active" : ""), text: t[1], "data-ltab": t[0], onclick: function () {
      flairLetterTab = t[0];
      Object.keys(lGroups).forEach(function (k) { lGroups[k].hidden = (k !== flairLetterTab); });
      [].forEach.call(lTabBar.children, function (b) { b.classList.toggle("active", b.getAttribute("data-ltab") === flairLetterTab); });
    } }));
  });
  gLetters.appendChild(lTabBar); gLetters.appendChild(lHost);
  function lGroup(k) { var g = el("div"); g.hidden = (k !== flairLetterTab); lGroups[k] = g; lHost.appendChild(g); return g; }
  lGroup("authority"); lGroup("verification"); lGroup("change");

  // Changed-details editor (feeds the Change Request Letter) — lives in the Change tab
  var chWrap = el("div", { class: "block" }, [el("div", { class: "block-head" }, [el("h3", { text: "Changed details (for the Change Request Letter)" })])]);
  var chBody = el("div", { style: "padding:12px 18px" });
  (x.changes || []).forEach(function (ch, i) {
    var f1 = el("input", { type: "text", value: ch.field || "", placeholder: "Field (e.g. E-mail ID)" });
    var f2 = el("input", { type: "text", value: ch.from || "", placeholder: "From (old)" });
    var f3 = el("input", { type: "text", value: ch.to || "", placeholder: "To (new)" });
    f1.addEventListener("input", function () { ch.field = f1.value; touch(); });
    f2.addEventListener("input", function () { ch.from = f2.value; touch(); });
    f3.addEventListener("input", function () { ch.to = f3.value; touch(); });
    f3.addEventListener("change", function () { render(); }); // refresh the letter after editing
    chBody.appendChild(el("div", { style: "display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;margin-bottom:8px" }, [f1, f2, f3,
      el("button", { class: "btn btn-ghost btn-sm", text: "✕", onclick: function () { x.changes.splice(i, 1); touch(); render(); } })]));
  });
  chBody.appendChild(el("button", { class: "btn btn-ghost btn-sm", text: "+ Add change", onclick: function () { x.changes.push({ field: "", from: "", to: "" }); touch(); render(); } }));
  chWrap.appendChild(chBody);
  lGroups.change.appendChild(chWrap);

  // Letters — each into its own sub-tab group
  FLAIR_DOCS.forEach(function (doc) {
    var ta = el("textarea", { class: "flair-letter", rows: "16", spellcheck: "false" });
    ta.value = flairLetterText(f, doc.id);
    ta.addEventListener("input", function () { x.edits[doc.id] = ta.value; touch(); });
    var headKids = [el("h3", { text: doc.name }), el("span", { class: "hint", style: "flex:1;min-width:160px", text: doc.hint })];
    if (doc.tpl && window.FLAIR_TEMPLATE_DOCX && window.FLAIR_TEMPLATE_DOCX[doc.tpl])
      headKids.push(el("button", { class: "btn btn-accent btn-sm", title: "The exact RBI fixed-format Word file (blank) — fill it on your letterhead", text: "⬇ Official template", onclick: function () { downloadOfficialTemplate(f, doc.tpl, doc.name); } }));
    headKids.push(el("button", { class: "btn btn-success btn-sm", title: "Filled Word copy (matched to the official format)", text: "⬇ Filled Word", onclick: function () { downloadLetterDocx(f, doc.name, ta.value); } }));
    headKids.push(el("button", { class: "btn btn-ghost btn-sm", text: "🖨 Print", onclick: function () { printLetter(ta.value); } }));
    headKids.push(el("button", { class: "btn btn-ghost btn-sm", text: "↺ Reset", title: "Regenerate from Section 1 (discards edits)", onclick: function () { delete x.edits[doc.id]; touch(); render(); } }));
    var card = el("div", { class: "block" }, [el("div", { class: "block-head", style: "display:flex;align-items:center;gap:10px;flex-wrap:wrap" }, headKids)]);
    var wrap = el("div", { style: "padding:12px 18px" });
    wrap.appendChild(ta);
    if (doc.upload) wrap.appendChild(el("div", { class: "flair-detail" }, [el("strong", { text: "Upload to FLAIR — " }), document.createTextNode(doc.upload)]));
    else if (doc.detail) wrap.appendChild(el("div", { class: "flair-detail" }, [document.createTextNode(doc.detail)]));
    card.appendChild(wrap);
    (lGroups[doc.id] || gLetters).appendChild(card);
  });
}

/* ================================================================== *
 * Roll forward (previous year carry-over)
 * ================================================================== */
function rollForward(f) {
  modal({ title: "Roll forward to next year", body:
    "<p>Create a new filing for <strong>" + esc(f.s1.name || "this company") + "</strong> for FY ending March " + (f.currentYearEnd + 1) + ".</p>" +
    "<p class='hint'>Company particulars carry over unchanged. Every figure's <strong>current-year</strong> column becomes the new <strong>previous-year</strong> column; current-year cells are cleared for fresh entry.</p>",
    buttons: [{ label: "Cancel", class: "btn-ghost" }, { label: "Roll forward", class: "btn-primary", onClick: function () {
      var nf = JSON.parse(JSON.stringify(f));
      nf.id = uid(); nf.createdAt = Date.now(); nf.updatedAt = Date.now();
      nf.currentYearEnd = f.currentYearEnd + 1;
      nf.s1.year = f.currentYearEnd + "-" + (f.currentYearEnd + 1);
      shiftYear(nf.s2); shiftYear(nf.s3); shiftYear(nf.s4);
      shiftEntities(nf.s3); shiftEntities(nf.s4);
      DB.filings.push(nf); save();
      openFiling(nf); toast("Rolled forward — review the new year's figures", "success");
    } }] });
}
function shiftYear(store) {
  if (!store) return;
  Object.keys(store).forEach(function (k) {
    if (/\.amtCur$/.test(k)) { var base = k.replace(/amtCur$/, ""); store[base + "amtPrev"] = store[k]; delete store[k]; }
    else if (/\.shCur$/.test(k)) { var b2 = k.replace(/shCur$/, ""); store[b2 + "shPrev"] = store[k]; delete store[k]; }
  });
  // portfolio % scalars
  if (store.pfInPctCur != null) { store.pfInPctPrev = store.pfInPctCur; delete store.pfInPctCur; }
}
function shiftEntities(store) {
  ["fdiInvestors", "fdiLtInvestors", "dieList", "diAbroadList"].forEach(function (lk) {
    if (Array.isArray(store[lk])) store[lk].forEach(function (e) { e.pctPrev = e.pctCur || ""; e.pctCur = ""; });
  });
}

/* ================================================================== *
 * Financials workbook import engine
 *   Upload / drag-drop audited financials (.xlsx) → classify sheets →
 *   recognise line items (synonyms) → detect scale (₹ / thousand /
 *   lakh / crore → INR lakh) → review wizard → apply with source
 *   traceability (file, sheet, cell, original label).
 * ================================================================== */
/* Combine two workbooks' sheets into one (for clients whose Balance Sheet
   and P&L come as separate files). Duplicate names are suffixed. */
function mergeWorkbooks(a, b) {
  var out = XLSX.utils.book_new();
  function addAll(wb) {
    wb.SheetNames.forEach(function (sn) {
      var nm = sn, i = 2;
      while (out.SheetNames.indexOf(nm) !== -1) { nm = sn.slice(0, 28) + " " + i; i++; }
      XLSX.utils.book_append_sheet(out, wb.Sheets[sn], nm);
    });
  }
  addAll(a); addAll(b);
  return out;
}

function readWorkbook(file, cb) {
  var reader = new FileReader();
  reader.onload = function (e) {
    var u8 = new Uint8Array(e.target.result);
    var wb = null, err1 = null;
    try { wb = XLSX.read(u8, { type: "array" }); }
    catch (err) { err1 = err; }
    if (!wb) {
      // Diagnose: no end-of-central-directory ⇒ truncated file (OneDrive
      // placeholder still downloading). Otherwise try zip repair for
      // streamed zips (sizes only in trailing data descriptors).
      if (!findEOCD(u8)) {
        toast("“" + file.name + "” looks incomplete — if it lives in OneDrive, wait for sync to finish (or open it once in Excel), then retry.", "error");
        return;
      }
      try { wb = XLSX.read(repairZip(u8), { type: "array" }); }
      catch (err) { toast("Could not read workbook: " + (err1 ? err1.message : err.message), "error"); return; }
    }
    cb(wb, file.name, u8);
  };
  reader.readAsArrayBuffer(file);
}
/* ---- imported-file version history --------------------------------
   Big workbooks are kept in IndexedDB (out of localStorage); the per-filing
   f.imports[] list holds the lightweight metadata. Offline, no network. */
var _idbP = null;
function idb() {
  if (_idbP) return _idbP;
  _idbP = new Promise(function (res, rej) {
    try {
      var rq = indexedDB.open("bmp_fla_files", 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore("files"); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error); };
    } catch (e) { rej(e); }
  });
  return _idbP;
}
function idbPut(key, blob) { return idb().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction("files", "readwrite"); tx.objectStore("files").put(blob, key); tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); }; }); }); }
function idbGet(key) { return idb().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction("files", "readonly"); var rq = tx.objectStore("files").get(key); rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); }; }); }); }
function idbDel(key) { return idb().then(function (db) { return new Promise(function (res) { var tx = db.transaction("files", "readwrite"); tx.objectStore("files").delete(key); tx.oncomplete = function () { res(); }; tx.onerror = function () { res(); }; }); }).catch(function () {}); }
function fmtDateTime(ts) { if (!ts) return ""; var d = new Date(ts); function p(n) { return (n < 10 ? "0" : "") + n; } return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes()); }
/* Record an imported workbook as a version (metadata + file bytes in IDB). */
function recordImportVersion(f, name, applied, bytes) {
  if (!f.imports) f.imports = [];
  if (_impWbCache) delete _impWbCache[f.id];   // a newer workbook supersedes the picker's cache
  var id = f.id + "_v" + Date.now();
  var entry = { id: id, name: name, at: Date.now(), applied: applied || 0, hasFile: false, size: bytes ? bytes.length : 0 };
  f.imports.push(entry);
  if (bytes && bytes.length) {
    idbPut(id, new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      .then(function () { entry.hasFile = true; save(); })
      .catch(function () { /* quota / unsupported — metadata still kept */ });
  }
  save();
}
function findEOCD(b) {
  for (var i = b.length - 22; i >= Math.max(0, b.length - 22 - 65557); i--)
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) return i;
  return 0;
}
/* Patch local zip headers from the central directory so SheetJS can read
   streamed zips (flag bit 3: sizes deferred to data descriptors). */
function repairZip(b) {
  function u16(o) { return b[o] | b[o + 1] << 8; }
  function u32(o) { return (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0; }
  function w16(o, v) { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; }
  function w32(o, v) { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; b[o + 2] = (v >> 16) & 255; b[o + 3] = (v >> 24) & 255; }
  var e = findEOCD(b); if (!e) return b;
  var count = u16(e + 10), p = u32(e + 16);
  for (var i = 0; i < count; i++) {
    if (u32(p) !== 0x02014b50) break;
    var flag = u16(p + 8), lo = u32(p + 42);
    if ((flag & 8) !== 0 || u32(lo + 18) === 0) {
      w16(lo + 6, u16(lo + 6) & ~8);
      w32(lo + 14, u32(p + 16)); w32(lo + 18, u32(p + 20)); w32(lo + 22, u32(p + 24));
      w16(p + 8, flag & ~8);
    }
    p += 46 + u16(p + 28) + u16(p + 30) + u16(p + 32);
  }
  return b;
}

/* ---- sheet classification -------------------------------------- */
function sheetTopRows(ws, n) {
  if (!ws || !ws["!ref"]) return [];
  var rng = XLSX.utils.decode_range(ws["!ref"]);
  var end = Math.min(rng.e.r, (n || 40) - 1);
  var lim = XLSX.utils.encode_range({ s: { r: rng.s.r, c: rng.s.c }, e: { r: end, c: Math.min(rng.e.c, 25) } });
  try { return XLSX.utils.sheet_to_json(ws, { header: 1, range: lim, defval: null }); } catch (e) { return []; }
}
/* Real audit workbooks carry dozens of working sheets (trial balances,
   groupings, audit entries, comment copies). Score candidates and keep
   only the single best Balance Sheet and P&L, verified by content. */
var JUNK_SHEET = /comment|bridge|\bold\b|raw|trial|\btb\b|grouping|pivot|carve\s*-?out|entries|entry|original|reversal|duplicate|change log|movement|control|reference|working|sheet\d+$|rollup|roll up|w\d+|bal\s*sheet\s*mapping/;
function classifySheets(wb) {
  var cands = { bs: [], pl: [] };
  var out = [];
  wb.SheetNames.forEach(function (sn) {
    var name = sn.toLowerCase().replace(/&amp;/g, "&").trim();
    var junk = JUNK_SHEET.test(name);
    var rec = { name: sn, kind: "other", scale: null, _nameScore: { bs: 0, pl: 0 } };
    if (!junk) {
      if (/^(bs|balance sheet)$/.test(name)) rec._nameScore.bs = 10;
      else if (/balance\s*sheet|statement of assets and liabilities/.test(name)) rec._nameScore.bs = 7;
      if (/^(pl|p\s*&\s*l|sopl|is|soci|soi|profit (and|&) loss|income statement)$/.test(name)) rec._nameScore.pl = 10;
      else if (/statement of profit|profit (and|&) loss|income statement|statement of (comprehensive income|operations)|p\s*&\s*l/.test(name)) rec._nameScore.pl = 7;
      // weak token match for names like "1_BS", "2_PL", "BS(1)" — a "bs"/"pl"
      // token bounded by non-alphanumerics (but not a note/schedule sheet).
      if (!rec._nameScore.bs && !/note|ntfs|nts|schedul/.test(name) && /(^|[^a-z0-9])bs([^a-z0-9]|$)/.test(name)) rec._nameScore.bs = 6;
      if (!rec._nameScore.pl && !/note|ntfs|nts|schedul/.test(name) && /(^|[^a-z0-9])(pl|p&l|sopl)([^a-z0-9]|$)/.test(name)) rec._nameScore.pl = 6;
      if (/^(note|nts|ntfs|schedule|annex)/.test(name) || /notes? to/.test(name) || /^notes?\b/.test(name)) rec.kind = "notes";
    }
    if (/cash\s*flow|socf/.test(name)) rec.kind = "cf";
    if (rec._nameScore.bs) cands.bs.push(rec);
    if (rec._nameScore.pl) cands.pl.push(rec);
    out.push(rec);
  });
  // content-verify candidates (higher name score first), pick one winner per kind
  ["bs", "pl"].forEach(function (kind) {
    cands[kind].sort(function (a, b) { return b._nameScore[kind] - a._nameScore[kind]; });
    var winner = null;
    for (var i = 0; i < cands[kind].length; i++) {
      var rec = cands[kind][i];
      // Scan deep enough to reach the equity section — a Zoho/Tally balance
      // sheet lists assets first, so "Share Capital" can sit past row 150.
      var txt = flatText(sheetTopRows(wb.Sheets[rec.name], 400));
      var looksRight = kind === "bs"
        ? /equity and liabilities|total assets|share capital|total equity|liabilities (and|&) equit|total for (assets|equit|liabilit)/.test(txt)
        : /revenue from operations|total (income|expenses)|profit before|gross profit|cost of (revenue|sales|goods sold)|comprehensive (income|loss)|(profit|loss) from operations|income statement|operating (income|profit)|net profit/.test(txt);
      if (looksRight) { winner = rec; break; }
      if (!winner && rec._nameScore[kind] >= 10) winner = rec; // exact name, content scan inconclusive
    }
    if (winner) winner.kind = kind;
  });
  // content fallback when nothing matched by name
  if (!out.some(function (r) { return r.kind === "bs"; }) || !out.some(function (r) { return r.kind === "pl"; })) {
    out.forEach(function (rec) {
      // Content match is specific (needs statement markers), so don't skip a
      // generic name like "Sheet1" here — in a single-sheet Tally export that
      // IS the statement. Only skip obvious working sheets (trial balance etc.).
      if (rec.kind !== "other" || /trial|grouping|audit|entries|pivot|comment|adjustment|casting|(^|[^a-z0-9])(tb|gl|ledger)([^a-z0-9]|$)/.test(rec.name.toLowerCase())) return;
      var txt = flatText(sheetTopRows(wb.Sheets[rec.name], 400));
      if (!out.some(function (r) { return r.kind === "bs"; }) && (/equity and liabilities/.test(txt) && /total assets|non-?current assets/.test(txt) || /balance sheet/.test(txt) && /(capital account|current liabilities)/.test(txt) && /(fixed assets|current assets)/.test(txt))) rec.kind = "bs";
      else if (!out.some(function (r) { return r.kind === "pl"; }) && (/revenue from operations/.test(txt) && /total expenses|profit before/.test(txt) || /profit\s*&?\s*loss a\/c|trading (and|&) profit/.test(txt))) rec.kind = "pl";
    });
  }
  // Content-based notes detection: schedules are often named numerically
  // ("12-18", "7") or generically, so the name rules above miss them. Any
  // non-junk, still-"other" sheet whose top says "Notes to … financial
  // statements" is a notes schedule (share-capital, shareholders, imports…).
  out.forEach(function (rec) {
    if (rec.kind !== "other") return;
    if (JUNK_SHEET.test(rec.name.toLowerCase().replace(/&amp;/g, "&").trim())) return;
    var txt = flatText(sheetTopRows(wb.Sheets[rec.name], 8));
    if (/notes?\s+to\b[^.]*\b(financial statements?|accounts?)\b/.test(txt) || /notes?\s+forming part\b/.test(txt)) rec.kind = "notes";
  });
  out.forEach(function (rec) {
    if (rec.kind !== "other" && rec.kind !== "cf") {
      var sc = detectScale(sheetTopRows(wb.Sheets[rec.name], 25));
      // A "crore/lakh/million" header is frequently WRONG on a sheet that
      // actually holds raw-rupee (actual) figures. If most material numbers on
      // the sheet are ≥ ₹1 crore in magnitude, the sheet is in actual rupees —
      // override to "rupees". Genuinely-summarised notes (small numbers) keep
      // their declared unit. This is what makes MIXED-UNIT workbooks (statements
      // in actuals, a note genuinely in crores) each read with the right scale.
      if ((sc === "crore" || sc === "million" || sc === "lakh") && sheetFracBig(wb.Sheets[rec.name]) > 0.5) sc = "rupees";
      rec.scale = sc;
    }
  });
  return out;
}
/* Fraction of a sheet's material numbers (|v| ≥ 1000) that are ≥ ₹1 crore
   (1e7) in magnitude. High ⇒ the sheet is in actual rupees, whatever a
   "crore/lakh" header claims (a genuine crore/lakh figure is never that big). */
function sheetFracBig(ws) {
  if (!ws || !ws["!ref"]) return 0;
  var rng = XLSX.utils.decode_range(ws["!ref"]);
  var maxR = Math.min(rng.e.r, rng.s.r + 250), maxC = Math.min(rng.e.c, rng.s.c + 25), big = 0, tot = 0;
  for (var R = rng.s.r; R <= maxR; R++) {
    var rowRef = R + 1;
    for (var C = rng.s.c; C <= maxC; C++) {
      var cell = ws[XLSX.utils.encode_col(C) + rowRef];
      if (cell && typeof cell.v === "number" && isFinite(cell.v)) { var a = Math.abs(cell.v); if (a >= 1000) { tot++; if (a >= 1e7) big++; } }
    }
    if (tot >= 400) break;   // enough of a sample
  }
  return tot >= 4 ? big / tot : 0;
}
function flatText(rows) {
  var s = "";
  (rows || []).forEach(function (r) { (r || []).forEach(function (c) { if (typeof c === "string") s += " " + c.toLowerCase(); }); });
  return s;
}
/* scale = multiplier that converts the sheet's figures INTO INR lakh */
var SCALES = [
  { id: "rupees", label: "Rupees (÷ 1,00,000)", mul: 1 / 100000 },
  { id: "thousands", label: "Thousands (÷ 100)", mul: 1 / 100 },
  { id: "lakh", label: "Lakh (as-is)", mul: 1 },
  { id: "million", label: "Million (× 10)", mul: 10 },
  { id: "crore", label: "Crore (× 100)", mul: 100 }
];
function scaleById(id) { for (var i = 0; i < SCALES.length; i++) if (SCALES[i].id === id) return SCALES[i]; return null; }
function detectScale(rows) {
  var txt = flatText(rows);
  if (/in\s*(inr\s*|rs\.?\s*|₹\s*)?crores?\b/.test(txt)) return "crore";
  if (/in\s*(inr\s*|rs\.?\s*|₹\s*)?millions?\b/.test(txt)) return "million";
  if (/in\s*(inr\s*|rs\.?\s*|₹\s*)?(lakhs?|lacs?)\b/.test(txt)) return "lakh";
  if (/in\s*(inr\s*|rs\.?\s*|₹\s*)?thousands?\b|'000/.test(txt)) return "thousands";
  if (/(amount|amounts|figures|rs\.?|₹)\s*(in|are in)?\s*(₹|rs\.?|rupees|inr)\s*(?!\s*(lakhs?|lacs?|crores?|millions?|thousands?))([),.]|$|\s)/.test(txt)) return "rupees";
  return null; // unknown — user picks in review
}

/* ---- line-item recognition -------------------------------------- */
/* Direct rules write straight to Section 2 cells; helper rules feed
   derived suggestions (revenue split, purchases working, OFBV). */
var FIN_RULES = [
  { target: "1.1a", label: "1.1(a) Ordinary / Equity Share capital", kinds: ["bs", "notes"],
    pats: [/^equity share capital\b/i, /^issued,?\s*subscribed.*paid.?up/i, /^issued (and|&)? ?(fully )?paid.?up/i, /^paid.?up (equity )?(share )?capital/i, /^called.?up (and|&)? ?paid.?up/i, /^ordinary share capital\b/i, /^equity shares? of (rs|₹|inr)/i, /^share capital\b/i] },
  { target: "1.2", label: "1.2 Non-Participating Preference Share", kinds: ["bs", "notes"],
    pats: [/^non-?participating preference share/i, /^(cumulative |optionally |non-?)?(redeemable )?preference share capital/i, /redeemable preference share/i, /^\d[\d,.]* .*(non-?participating|redeemable|cumulative) preference shares? of/i] },
  { target: "4.1", label: "4.1 Reserves and Surplus", kinds: ["bs"],
    pats: [/^other equity\b/i, /^reserves? (and|&|,) ?surplus/i, /^total (other equity|reserves)/i, /^reserves? (and|&) ?other surplus/i] },
  { target: "3.1", label: "3.1 Profit / Loss before tax", kinds: ["pl"],
    pats: [/^(net )?profit\s*(\/?\s*\(?loss\)?)?\s*before (income )?tax/i, /^\(?loss\)?\s*before (income )?tax/i, /^(profit|earnings)\s*(\/?\s*\(?loss\)?)?\s*before (income )?tax/i, /before (income )?tax(ation)?\s*(expense)?\s*(\(pbt\))?\s*$/i] },
  { target: "3.2", label: "3.2 Profit / Loss after tax", kinds: ["pl"],
    pats: [/^(net )?profit\s*(\/?\s*\(?loss\)?)?\s*(for the (year|period)|after tax)/i, /^\(?loss\)?\s*(for the (year|period)|after tax)/i, /^(net )?(profit|earnings)\s*(\/?\s*\(?loss\)?)?\s*after (income )?tax/i, /^profit\s*(\/?\s*\(?loss\)?)?\s*(from|for) (the )?(continuing operations|year|period)/i] },
  { target: "3.3", label: "3.3 Dividend (Interim and Final)", kinds: ["pl", "notes", "bs"],
    pats: [/^dividends? (paid|declared|distributed)/i, /^(interim|final|proposed) dividend/i, /dividend on equity shares/i, /^equity dividend\b/i] },
  { target: "3.4", label: "3.4 Tax on Dividend", kinds: ["pl", "notes"],
    pats: [/^tax on dividend/i, /dividend distribution tax/i, /^dividend tax/i, /^(ddt|tax on (proposed |equity )?dividend)/i] },
  { target: "6.1", label: "6.1 No. of employees on payroll", kinds: ["notes", "pl"],
    pats: [/^(number|no\.?) of employees/i, /employees on payroll/i, /^head\s*count/i, /number of persons employed/i, /^(number|no\.?) of persons on (the )?payroll/i] },
  { helper: "totalRevenue", label: "Revenue from operations", kinds: ["pl"],
    pats: [/^revenue from operations/i, /^total (revenue|income) from operations/i, /^(net )?income from operations/i, /^operating (revenue|income)\b/i, /^revenue\s*(\(net\))?\s*$/i, /^revenue,?\s*net\b/i, /^sale of (products|services|goods)\b/i, /^(net |gross )?sales\b(?!.*(cost|expense|marketing|distribution|promotion|commission|incentive|return|discount))/i, /^sales accounts?\b/i, /^total sales\b/i, /^(gross )?turnover\b/i, /^total turnover\b/i] },
  // Exports (5.2) = sales to non-residents / foreign sources. Kept DISTINCT
  // from total revenue so the two are never conflated.
  { helper: "exports", label: "Exports / foreign-currency earnings", kinds: ["pl", "notes"],
    pats: [/^export(s)?\b/i, /export (sales|turnover|revenue|of (goods|services|products))/i, /revenue from export/i, /^f\.?o\.?b\.? value of (goods )?export/i,
      /earnings? in foreign (currency|exchange)/i, /foreign exchange earnings/i, /revenue.*\b(outside india|overseas|foreign countr)/i] },
  // Revenue from the foreign holding / related party — treated as foreign (export) revenue when the company is foreign-owned.
  { helper: "relatedRev", label: "Revenue from related (foreign) party", kinds: ["pl", "notes"],
    pats: [/revenue from related part/i, /revenue.*from.*(holding|parent|ultimate holding|group) (compan|entit)/i, /(sales?|services?).*(rendered )?to.*(holding|parent|group|related) (compan|part|entit)/i] },
  { helper: "totalIncome", label: "Total income", kinds: ["pl"],
    pats: [/^total income\b/i, /^total revenue\b/i] },
  { helper: "totalExpenses", label: "Total expenses", kinds: ["pl"],
    pats: [/^total expenses\b/i, /^total expenditure\b/i, /^total (operating )?(expenses|cost)/i, /^purchase accounts?\b/i] },
  { helper: "depreciation", label: "Depreciation & amortisation", kinds: ["pl"],
    pats: [/^depreciation,? (and|&)? ?amorti[sz]ation/i, /^depreciation (expense|charge)/i, /^depreciation,? ?amorti[sz]ation (and|&) impairment/i, /^depreciation\b/i, /depreciation (and|&) amorti[sz]ation expense/i],
    // An EBITDA-style P&L has subtotal lines like "Expenses/Earnings before …
    // depreciation and amortisation expense" — they MENTION depreciation but are
    // NOT the depreciation charge. Never match a line that says "before".
    bad: /\bbefore\b/i },
  { helper: "imports", label: "Imports (CIF / foreign-currency expenditure)", kinds: ["notes", "pl"],
    pats: [/total.*(cif|imports)/i, /(cif )?value of imports/i, /^imports?\b/i, /import of (goods|services|raw)/i, /expenditure in foreign (currency|exchange)/i, /foreign (currency|exchange) (outgo|expenditure)/i] },
  { helper: "assetAdditions", label: "Additions to tangible / intangible assets", kinds: ["notes"],
    pats: [/additions.*(tangible|intangible|fixed assets|property, plant)/i, /^additions during the (year|period)/i] }
];

/* ---- intelligent mapping memory --------------------------------- *
   Remembers which financial-statement line item mapped to which FLA
   field, so next year's import recognises the same wording even when
   it isn't in the built-in rules. Mappings are stored both GLOBALLY
   (reused for any client) and PER-COMPANY (by CIN/name, which takes
   precedence — a firm may label the same concept differently). */
function normLabel(s) { return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function ensureMappings() {
  if (!DB.mappings) DB.mappings = { global: {}, companies: {} };
  // migrate legacy { labelMap:{} } shape
  if (DB.mappings.labelMap) { DB.mappings = { global: DB.mappings.labelMap, companies: {} }; }
  if (!DB.mappings.global) DB.mappings.global = {};
  if (!DB.mappings.companies) DB.mappings.companies = {};
  return DB.mappings;
}
function companyKey(f) { return normLabel((f && f.s1 && (f.s1.cin || f.s1.name)) || ""); }
function globalMap() { return ensureMappings().global; }
function companyMap(key) { var m = ensureMappings(); if (!key) return null; if (!m.companies[key]) m.companies[key] = {}; return m.companies[key]; }
/* merged view for lookups: company-specific entries override global */
function effectiveMap(f) {
  var g = globalMap(), out = {};
  for (var k in g) out[k] = g[k];
  var key = companyKey(f), cm = key && ensureMappings().companies[key];
  if (cm) for (var k2 in cm) out[k2] = cm[k2];
  return out;
}
function learnMapping(f, label, target, sheet, file) {
  var k = normLabel(label); if (!k || !target) return;
  var buckets = [globalMap()]; var cm = companyMap(companyKey(f)); if (cm) buckets.push(cm);
  buckets.forEach(function (m) {
    var cur = m[k];
    m[k] = { target: target, hits: (cur && cur.target === target ? (cur.hits || 1) + 1 : 1), lastSheet: sheet || (cur && cur.lastSheet), lastFile: file || (cur && cur.lastFile), at: (f ? f.updatedAt : 0) };
  });
}
function forgetMapping(k) {
  var m = ensureMappings(); delete m.global[k];
  Object.keys(m.companies).forEach(function (c) { delete m.companies[c][k]; });
}
/* Remember the units a company presents its figures in (learned when the user
   picks a source via the per-field picker), so the next import defaults to the
   same scale instead of re-guessing. */
function learnScaleHint(f, scaleId) { if (!scaleId || !scaleById(scaleId)) return; var cm = companyMap(companyKey(f)); if (cm) cm._scale = scaleId; }
function scaleHintFor(f) { var key = companyKey(f); if (!key) return null; var cm = ensureMappings().companies[key]; return cm && cm._scale && scaleById(cm._scale) ? cm._scale : null; }
var TARGET_LABEL = {
  "1.1a": "1.1(a) Ordinary / Equity Share capital", "1.2": "1.2 Non-Participating Preference Share",
  "4.1": "4.1 Reserves and Surplus", "3.1": "3.1 Profit / Loss before tax", "3.2": "3.2 Profit / Loss after tax",
  "3.3": "3.3 Dividend", "3.4": "3.4 Tax on Dividend", "5.1": "5.1 Domestic Sales", "5.2": "5.2 Exports", "5.4": "5.4 Domestic Purchase", "5.5": "5.5 Imports", "6.1": "6.1 No. of employees"
};
FIN_RULES.forEach(function (r) { if (r.target && !TARGET_LABEL[r.target]) TARGET_LABEL[r.target] = r.label; });
function targetLabel(t) { return TARGET_LABEL[t] || ("FLA field " + t); }
/* all directly-assignable FLA targets (for the reassignment dropdown) */
var ASSIGN_TARGETS = ["1.1a", "1.2", "4.1", "3.1", "3.2", "3.3", "3.4", "5.1", "5.2", "5.4", "5.5", "6.1"];
/* targets that are counts, not INR-lakh amounts — never scale these */
var NO_SCALE_TARGETS = { "6.1": true };

/* Conservative fuzzy label→field fallback. Fires ONLY for a field that no
   built-in rule and no learned mapping matched — a safety net for statements
   that word a line differently ("Issued and paid up equity share capital of
   the Company", "Turnover", "Profit for the period from continuing
   operations"). Each field needs a DISTINCTIVE anchor phrase, which is matched
   UNANCHORED so it also catches the phrase mid-label; known confusers are
   rejected via `bad`; remaining candidates are ranked by keyword overlap
   (shorter, more-specific label wins a tie). Any hit is surfaced in the review
   as a "suggested — verify" pick left UNCHECKED, so it is never silently
   applied. Returns the best line index, or -1. */
var FIELD_FUZZY = {
  "1.1a":         { anchor: /(share capital|paid.?up capital|equity shares? of (rs|₹|inr|\d)|ordinary shares?\b)/i, bad: /(reserve|surplus|premium|preference|total equity|other equity|forfeit|deposit)/i, kw: ["equity", "share", "capital", "paid", "ordinary", "subscribed", "issued", "called"] },
  "1.2":          { anchor: /preference share (capital|\d|of)/i, bad: /(equity|ordinary|reserve|surplus|dividend|tax|premium)/i, kw: ["preference", "share", "capital", "redeemable", "cumulative"] },
  "4.1":          { anchor: /(reserves?\b|other equity|surplus in the statement|retained earnings)/i, bad: /(share capital|revaluation reserve|^total equity\b|premium account only)/i, kw: ["reserves", "surplus", "other", "equity", "retained", "general"] },
  "3.1":          { anchor: /before (income )?tax(ation)?\b/i, bad: /(after tax|deferred tax|current tax|before interest|before exceptional)/i, kw: ["profit", "loss", "before", "tax", "earnings"] },
  "3.2":          { anchor: /(after (income )?tax\b|for the (year|period)\b|continuing operations)/i, bad: /(before tax|other comprehensive|total comprehensive|per share)/i, kw: ["profit", "loss", "after", "tax", "year", "period", "earnings"] },
  "3.3":          { anchor: /dividend/i, bad: /(tax on|distribution tax|ddt|receivable|income from|proposed but)/i, kw: ["dividend", "paid", "interim", "final", "proposed", "equity"] },
  "totalRevenue": { anchor: /(revenue from operations|^turnover|sale of (products|services|goods)|income from operations|operating (revenue|income))/i, bad: /(other income|deferred|export|^total income\b|interest income)/i, kw: ["revenue", "operations", "sale", "sales", "turnover", "operating", "income"] },
  "exports":      { anchor: /(export|earnings in foreign|foreign exchange earnings|fob value)/i, bad: /import/i, kw: ["export", "exports", "foreign", "earnings", "overseas", "fob"] },
  "totalExpenses":{ anchor: /total (expenses|expenditure|cost)/i, bad: /(finance cost|^other expenses\b|revenue|income)/i, kw: ["total", "expenses", "expenditure", "cost"] },
  "depreciation": { anchor: /(depreciation|amortis|amortiz)/i, bad: /accumulated depreciation/i, kw: ["depreciation", "amortisation", "amortization", "impairment"] },
  "imports":      { anchor: /(value of imports|\bcif\b|import of|expenditure in foreign)/i, bad: /export/i, kw: ["imports", "import", "cif", "foreign", "expenditure"] },
  "6.1":          { anchor: /(employees|persons employed|head\s*count|on (the )?payroll)/i, bad: /(cost|benefit|expense|remuneration|welfare)/i, kw: ["employees", "payroll", "headcount", "persons", "employed"] }
};
function fuzzyGuess(fieldKey, allLines) {
  var cfg = FIELD_FUZZY[fieldKey]; if (!cfg) return -1;
  var best = -1, bestScore = -1, bestLen = 1e9;
  for (var i = 0; i < allLines.length; i++) {
    var L = allLines[i]; if (!L || L.derived) continue;
    var lab = stripMarker(L.label || "");
    if (!lab || !cfg.anchor.test(lab)) continue;
    if (cfg.bad && cfg.bad.test(lab)) continue;
    // Only suggest a line that carries a NON-ZERO figure for at least one year.
    // A heading (no value) or an all-nil line adds no signal — nilable fields
    // already default to 0, so suggesting a 0-line would just be noise.
    if (!(L.cur && L.cur.v) && !(L.prev && L.prev.v)) continue;
    var toks = normLabel(lab).split(" ");
    var score = 0; cfg.kw.forEach(function (k) { if (toks.indexOf(k) !== -1) score++; });
    if (score > bestScore || (score === bestScore && lab.length < bestLen)) { bestScore = score; best = i; bestLen = lab.length; }
  }
  return bestScore >= 1 ? best : -1;
}

/* Rows of a sheet as arrays, with the origin FORCED to A1 so every array
   index equals the absolute column (A=0, B=1, …). Without this, sheets
   whose data starts past column A would yield off-by-N cell references. */
function sheetRows(ws) {
  if (!ws || !ws["!ref"]) return null;
  var rng = XLSX.utils.decode_range(ws["!ref"]);
  // Some workbooks carry a phantom used-range that runs to the sheet's last row
  // (e.g. a related-party sheet reported as A1:T1048576). Reading a million
  // mostly-empty rows would hang the import — and no real statement or note is
  // that long — so cap the rows we materialise. (Columns are already bounded by
  // the actual used range.)
  var endR = Math.min(rng.e.r, 8000);
  var full = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: endR, c: rng.e.c } });
  try { return XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, range: full }); } catch (e) { return null; }
}

/* Combined text of a row's leading cells (so a heading in column C isn't
   missed just because column B holds a marker like "b)" or "27."). */
function rowText(row, maxc) { var s = ""; for (var c = 0; c < Math.min(row.length, maxc || 6); c++) { if (typeof row[c] === "string") s += " " + row[c]; } return s.replace(/\s+/g, " ").trim(); }
/* The most substantial text cell of a row (e.g. a shareholder name), skipping
   short markers like "b)" / "1." */
function rowLongestString(row, maxc) { var best = null, bc = -1; for (var c = 0; c < Math.min(row.length, maxc || 6); c++) { if (typeof row[c] === "string") { var t = row[c].replace(/\s+/g, " ").trim(); if (t && (!best || t.length > best.length)) { best = t; bc = c; } } } return { t: best, c: bc }; }
/* A cell that is only an enumeration marker: "(a)", "b)", "27.", "(iv)". */
function isMarkerOnly(s) { return /^\(?[a-z0-9ivx]{1,4}\)?[.)]?$/i.test(s.trim()); }
/* Strip a leading enumeration marker so "(a) Share Capital" matches ^share. */
/* Strip a leading enumeration marker: "(a) ", "b) ", "27. ", "(iv) ", and
   roman-numeral markers with a period OR paren — "I. ", "V. ", "X. ", "XII. "
   (Ind-AS P&L numbers its lines "X. Profit before tax", "XII. Profit for the
   year"; without stripping these the profit rules never match → PBT/PAT blank). */
function stripMarker(s) { return String(s).replace(/^\s*[-–—•·*]\s*/, "").replace(/^\s*(\([a-z0-9ivx]{1,4}\)|[a-z]\)|[ivxlcdm]{1,6}[.)]|\d{1,2}[.)])\s+/i, "").trim(); }

/* parse a cell into a number — handles plain numbers AND text-formatted
   figures ("1,23,456.78", "(769.75)" for negatives, "-", "1 234"). */
function toNum(v) {
  if (typeof v === "number") return isFinite(v) ? v : null;
  if (typeof v === "string") {
    var s = v.replace(/[,\s ]/g, "").trim();
    if (s === "" || s === "-" || s === "–" || s === "—") return null;
    var neg = /^\(.*\)$/.test(s); if (neg) s = s.replace(/[()]/g, "");
    if (!/^[-+]?\d*\.?\d+$/.test(s)) return null;
    var n = parseFloat(s); if (!isFinite(n)) return null;
    return neg ? -n : n;
  }
  return null;
}

/* Detect the reporting-period columns from a statement's header rows.
   A clean statutory statement heads its two amount columns with a year
   ("As at 31 March 2025" / "2024-25" / "31.03.2025"). Returns the
   current-year (latest) and previous-year column indices, or null when
   no clean 2–4-column period header is found (e.g. a monthly/entity
   consolidation working sheet — which we then flag, not silently misread). */
/* Excel stores a formatted date as a serial number (days since 1899-12-30).
   A statement whose period columns are real dates (common in IFRS / overseas
   workbooks — e.g. "31 Dec 2026" saved as 46112) therefore carries NUMBERS in
   its header row, not text. Convert a plausible statement-date serial to its
   {year, month}. Bounded to ~2005-2045 so a genuine money amount is never
   mistaken for a date. */
function excelSerialYM(n) {
  if (typeof n !== "number" || !isFinite(n)) return null;
  if (n < 38353 || n > 53357) return null;            // 2005-01-01 .. 2046-01-01
  var d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 };
}
function parsePeriodYear(s) {
  if (s == null) return null;
  if (typeof s === "number") { var ym = excelSerialYM(s); return ym ? ym.y : null; }
  s = ("" + s).toLowerCase();
  var m = s.match(/(?:fy\s*)?(20\d\d)\s*[-\/]\s*(\d{2,4})/); // 2024-25 / FY 2024-25
  if (m) { var end = m[2].length === 2 ? "20" + m[2] : m[2]; return parseInt(end, 10); }
  m = s.match(/\b\d{1,2}[.\/-]\d{1,2}[.\/-](20\d\d)\b/);      // 31.03.2025
  if (m) return parseInt(m[1], 10);
  m = s.match(/\b(20\d\d)\b/);                                // "…March 2025", "as at 2025"
  if (m && /(as at|as on|year|ended|month|march|mar\b|period|31|30|20\d\d)/.test(s)) return parseInt(m[1], 10);
  return null;
}
/* month of a period header ("31st March 2025" → 3, "31/08/2025" → 8, "2024-25" → 3). */
function parsePeriodMonth(s) {
  if (s == null) return null;
  if (typeof s === "number") { var ym = excelSerialYM(s); return ym ? ym.m : null; }
  s = ("" + s).toLowerCase();
  var mo = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  for (var i = 0; i < 12; i++) if (new RegExp("\\b" + mo[i]).test(s)) return i + 1;
  var m = s.match(/\b\d{1,2}[.\/-](\d{1,2})[.\/-](?:19|20)\d\d\b/); if (m) return parseInt(m[1], 10);   // dd/mm/yyyy
  if (/(?:fy\s*)?(?:19|20)\d\d\s*[-\/]\s*\d{2,4}/.test(s)) return 3;                                     // "2024-25" fiscal → March
  return null;
}
/* No dated period header? A newly-incorporated company's FIRST statement has
   only ONE amount column and no comparative, and management/Zoho/Tally exports
   head that column "Total"/"Amount"/"Balance" (often beside an "Account Code"
   column full of numeric codes). Find the single labelled amount column so we
   read IT (current year) and never mistake the account-code column for a value.
   Only used when no year-based columns were found, so multi-year statements are
   untouched. */
function singleAmountColumn(rows) {
  var AMOUNT_HDR = /^(total|amount|balance|closing(\s*balance)?|value|net|debit|credit|inr|rs\.?|₹)\b/i;
  var LABEL_HDR = /(account|particular|description|ledger|head|narration|name)/i;
  var CODE_HDR = /(account\s*code|ledger\s*code|gl\s*code|a\/c\s*code|^code\b)/i;
  var SUBTOTAL = /^total\s+(for|of)\b/i;
  for (var r = 0; r < Math.min(rows.length, 16); r++) {
    var row = rows[r]; if (!row) continue;
    var amtC = -1, labelC = -1;
    for (var c = 0; c < Math.min(row.length, 30); c++) {
      var t = row[c]; if (typeof t !== "string") continue;
      var s = t.replace(/\s+/g, " ").trim(); if (!s) continue;
      if (CODE_HDR.test(s)) continue;                 // an account-code column is never the amount
      if (labelC < 0 && LABEL_HDR.test(s)) labelC = c;
      if (amtC < 0 && !SUBTOTAL.test(s) && AMOUNT_HDR.test(s)) amtC = c;
    }
    if (amtC >= 0 && labelC >= 0 && amtC !== labelC) return { headerRow: r, curCol: amtC, prevCol: null, curYear: null, single: true };
  }
  return null;
}
function findPeriodColumns(rows) {
  var best = null;
  for (var r = 0; r < Math.min(rows.length, 16); r++) {
    var row = rows[r]; if (!row) continue;
    var ps = [], yset = {};
    for (var c = 0; c < Math.min(row.length, 60); c++) { var y = parsePeriodYear(row[c]); if (y) { ps.push({ c: c, year: y, month: parsePeriodMonth(row[c]) }); yset[y] = 1; } }
    var distinct = Object.keys(yset).length;
    // A real statement header carries ≥2 DISTINCT year-ends (current + one or
    // more comparatives). A monthly/consolidation working sheet repeats a
    // single year across many columns (or uses date serials we don't parse),
    // so it has <2 distinct years and is correctly rejected. Pick the header
    // row with the MOST distinct years.
    if (distinct >= 2 && (!best || distinct > best.distinct)) best = { row: r, ps: ps, distinct: distinct };
  }
  if (!best) return singleAmountColumn(rows);
  // Current year = the latest; for that year prefer a MARCH (fiscal year-end)
  // column over an interim one (e.g. an "August 2025" draft column), else the
  // leftmost. This avoids reading an interim column that has no line values.
  var byYear = {};
  best.ps.forEach(function (p) {
    var cur = byYear[p.year];
    if (!cur) { byYear[p.year] = p; return; }
    var pMar = p.month === 3, cMar = cur.month === 3;
    if (pMar && !cMar) byYear[p.year] = p;
    else if (pMar === cMar && p.c < cur.c) byYear[p.year] = p;
  });
  var years = Object.keys(byYear).map(Number).sort(function (a, b) { return b - a; });
  var curCol = byYear[years[0]].c, prevCol = null;
  // Previous year's column: prefer March, then the one CLOSEST to the current
  // column — so current & previous come from the SAME block (never mix, e.g., a
  // ₹-crore column with an actual-rupee column that repeats the same periods).
  if (years[1] != null) {
    var cands = best.ps.filter(function (p) { return p.year === years[1]; });
    cands.sort(function (a, b) { var am = a.month === 3 ? 0 : 1, bm = b.month === 3 ? 0 : 1; if (am !== bm) return am - bm; return Math.abs(a.c - curCol) - Math.abs(b.c - curCol); });
    prevCol = cands[0].c;
  }
  return { headerRow: best.row, curCol: curCol, prevCol: prevCol, curYear: years[0] };
}

/* pull the two year-amounts out of a label row.
   If period columns are known, read exactly those; otherwise fall back to
   "first meaningful numbers after the label" (skipping a note-no. column). */
function rowAmounts(row, rowIdx, labelCol, pcols) {
  if (pcols) {
    var cv = pcols.curCol < row.length ? toNum(row[pcols.curCol]) : null;
    var pv = (pcols.prevCol != null && pcols.prevCol < row.length) ? toNum(row[pcols.prevCol]) : null;
    if (cv != null || pv != null) return { cur: cv != null ? { v: cv, c: pcols.curCol } : null, prev: pv != null ? { v: pv, c: pcols.prevCol } : null };
    // Period columns were reliably detected but are BLANK on this row → it's a
    // section header / spacer (e.g. "Other equity" above "Reserves and surplus").
    // Do NOT fall through to the heuristic, which would grab a stray value from
    // a far-off check/rounding column. No amount belongs to this row.
    return null;
  }
  var nums = [];
  for (var c = labelCol + 1; c < row.length; c++) {
    var v = toNum(row[c]);
    if (v != null) nums.push({ v: v, c: c });
  }
  if (!nums.length) return null;
  // leading small integer with more numbers after it = note reference
  if (nums.length >= 2 && Number.isInteger(nums[0].v) && Math.abs(nums[0].v) < 100 &&
      (Math.abs(nums[1].v) >= 100 || nums.length >= 3)) nums.shift();
  return { cur: nums[0] || null, prev: nums[1] || null };
}

/* Management / Zoho / Tally exports list account-level LEAVES with the value
   and leave every group + "Total for X" row at 0 or blank (the roll-up formulas
   aren't calculated in the file). Fill those zero/blank group rows in-place with
   the sum of their indented leaf descendants, so the totals the rules and the
   source-picker need actually carry a number. Only meaningful for single-amount-
   column exports (dated statutory statements already carry real subtotals).
   Capital/equity groups are deliberately skipped: these exports lump share
   premium & reserves in with paid-up share capital, so paid-up stays a manual
   pick rather than a confidently-wrong sum. Idempotent guard: never overwrites a
   cell that already holds a non-zero value. */
function enhanceGroupTotals(rows, amtCol) {
  if (!rows || amtCol == null) return;
  var CAPITAL_GRP = /share capital|capital account|paid.?up|^equit|shareholders?.?\s*fund|preference share|other equity|securities premium|share premium/i;
  var depth = [], raw = [], leaf = [], lab = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i] || [], L = null;
    for (var c = 0; c < Math.min(row.length, 4); c++) { if (typeof row[c] === "string" && row[c].trim()) { L = row[c]; break; } }
    lab[i] = L || "";
    depth[i] = L == null ? -1 : (L.match(/^\s*/)[0] || "").length;
    var v = amtCol < row.length ? toNum(row[amtCol]) : null;
    raw[i] = v;
    leaf[i] = (v != null && v !== 0);            // only leaves carry a value in these exports
  }
  function sumRange(from, to) { var s = 0, any = false; for (var j = from; j <= to; j++) { if (leaf[j]) { s += raw[j]; any = true; } } return any ? s : null; }
  for (var i = 0; i < rows.length; i++) {
    if (depth[i] < 0) continue;
    if (raw[i] != null && raw[i] !== 0) continue;         // never overwrite a real value
    if (CAPITAL_GRP.test(lab[i])) continue;                // equity split stays a manual pick
    var d = depth[i], sum = null;
    // group HEADER: descendants are the following rows indented deeper than d
    var j = i + 1; while (j < rows.length && (depth[j] < 0 || depth[j] > d)) j++;
    if (j > i + 1) sum = sumRange(i + 1, j - 1);
    // "Total for X" row: its children sit BEFORE it, at a deeper indent
    if (sum == null && /^\s*total\s+(for|of)\b/i.test(lab[i])) {
      var k = i - 1; while (k >= 0 && (depth[k] < 0 || depth[k] > d)) k--;
      if (k < i - 1) sum = sumRange(k + 1, i - 1);
    }
    if (sum != null) { if (rows[i].length <= amtCol) rows[i].length = amtCol + 1; rows[i][amtCol] = sum; }
  }
}

/* scan classified sheets, return candidate matches with provenance.
   Each sheet is parsed once; a rule's earlier `kinds` entry wins. */
function extractCandidates(wb, sheets, fileName, f, diag) {
  var found = {}; // ruleKey -> candidate  (plus rank of the kind that found it)
  var parsed = {}; // sheetName -> rows
  var periodCache = {}; // sheetName -> period columns (or null)
  var enhanced = {};
  function periodOf(s) { if (!(s.name in periodCache)) { var rr = rowsOf(s); periodCache[s.name] = rr ? findPeriodColumns(rr) : null; } return periodCache[s.name]; }
  if (diag) { diag.periodBySheet = periodCache; diag.noPeriodSheets = []; }
  function rowsOf(s) {
    if (parsed[s.name] !== undefined) return parsed[s.name];
    var ws = wb.Sheets[s.name];
    if (!ws || !ws["!ref"]) { parsed[s.name] = null; return null; }
    parsed[s.name] = sheetRows(ws);
    return parsed[s.name];
  }
  // Fill zero/blank group subtotals from their leaf children on management /
  // Zoho / Tally exports (single labelled amount column), once per sheet.
  function enhanceOnce(s) {
    if (enhanced[s.name]) return;
    var pc = periodOf(s), rr = rowsOf(s);
    if (pc && pc.single && rr) enhanceGroupTotals(rr, pc.curCol);
    enhanced[s.name] = true;
  }
  sheets.forEach(function (s) {
    if (s.kind !== "bs" && s.kind !== "pl" && s.kind !== "notes") return;
    var rules = FIN_RULES.filter(function (rule) { return rule.kinds.indexOf(s.kind) !== -1; });
    if (!rules.length) return;
    var rows = rowsOf(s); if (!rows) return;
    var pcols = periodOf(s);
    enhanceOnce(s);
    if (diag && (s.kind === "bs" || s.kind === "pl") && !pcols) diag.noPeriodSheets.push(s.name);
    for (var r = 0; r < rows.length && r < 3000; r++) {
      var row = rows[r]; if (!row) continue;
      for (var lc = 0; lc < Math.min(row.length, 4); lc++) {
        var cell = row[lc];
        if (typeof cell !== "string") continue;
        var label = cell.replace(/\s+/g, " ").trim();
        if (!label || label.length > 120) continue;
        if (isMarkerOnly(label)) continue;          // skip a bare "(a)" / "27." cell
        var labelM = stripMarker(label);             // also try without a leading "(a) " / "1. "
        for (var ri = 0; ri < rules.length; ri++) {
          var rule = rules[ri];
          var key = rule.target || rule.helper;
          var rank = rule.kinds.indexOf(s.kind);
          if (found[key] && found[key]._rank <= rank) continue; // better/equal source already found
          if (!rule.pats.some(function (p) { return p.test(label) || p.test(labelM); })) continue;
          if (rule.bad && (rule.bad.test(label) || rule.bad.test(labelM))) continue;   // reject a look-alike (e.g. an EBITDA subtotal for depreciation)
          var amts = rowAmounts(row, r, lc, pcols);
          if (!amts || !amts.cur) continue;
          found[key] = {
            rule: rule, key: key, target: rule.target || null, label: rule.label, srcLabel: label, _rank: rank,
            sheet: s.name, scale: s.scale, file: fileName,
            cur: amts.cur ? { v: amts.cur.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.cur.c }) } : null,
            prev: amts.prev ? { v: amts.prev.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.prev.c }) } : null
          };
        }
      }
    }
  });
  // ---- learned-mapping pass: recognise remembered line items the
  //      built-in rules missed (target not already found) ----
  var learned = effectiveMap(f);
  if (Object.keys(learned).length) {
    sheets.forEach(function (s) {
      if (s.kind !== "bs" && s.kind !== "pl" && s.kind !== "notes") return;
      var rows = rowsOf(s); if (!rows) return;
      var pcols = periodOf(s);
      enhanceOnce(s);
      for (var r = 0; r < rows.length && r < 3000; r++) {
        var row = rows[r]; if (!row) continue;
        for (var lc = 0; lc < Math.min(row.length, 4); lc++) {
          var cell = row[lc]; if (typeof cell !== "string") continue;
          var label = cell.replace(/\s+/g, " ").trim(); if (!label || label.length > 120) continue;
          var lm = learned[normLabel(label)]; if (!lm || !lm.target) continue;
          if (found[lm.target]) continue;
          var amts = rowAmounts(row, r, lc, pcols); if (!amts || !amts.cur) continue;
          found[lm.target] = {
            rule: { target: lm.target }, key: lm.target, target: lm.target, label: targetLabel(lm.target) + " (learned)", srcLabel: label, _rank: 0, learned: true,
            sheet: s.name, scale: s.scale, file: fileName,
            cur: amts.cur ? { v: amts.cur.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.cur.c }) } : null,
            prev: amts.prev ? { v: amts.prev.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.prev.c }) } : null
          };
        }
      }
    });
  }
  return found;
}

/* Share-count extractor for Section 2 · 1.1(a) shares columns.
   Looks for an equity-share-capital note line ("… equity shares of ₹10
   each …") and identifies the number-of-shares cells by cross-checking
   count × face value ≈ amount. Conservative: only emits when the
   cross-check succeeds, so it never guesses wrongly. */
function extractShares(wb, sheets) {
  var out = null;
  var searchKinds = ["notes", "bs"];
  searchKinds.forEach(function (kind) {
    if (out) return;
    sheets.filter(function (s) { return s.kind === kind; }).forEach(function (s) {
      if (out) return;
      var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
      var rows = sheetRows(ws); if (!rows) return;
      for (var r = 0; r < rows.length && r < 1200; r++) {
        var row = rows[r]; if (!row) continue;
        for (var lc = 0; lc < Math.min(row.length, 4); lc++) {
          var cell = row[lc]; if (typeof cell !== "string") continue;
          var label = cell.replace(/\s+/g, " ").trim();
          var fm = label.match(/equity shares? of\s*(?:rs\.?|₹|inr|re\.?)?\s*([\d.,]+)\s*(?:\/-)?\s*each/i);
          if (!fm) continue;
          var face = parseFloat(fm[1].replace(/,/g, "")); if (!face) continue;
          // gather numbers in this row (+ the next, in case counts are on a sub-line)
          var nums = [];
          [r, r + 1].forEach(function (rr) { var rw = rows[rr]; if (!rw) return; for (var c = lc + 1; c < rw.length; c++) { var v = rw[c]; if (typeof v === "number" && isFinite(v) && v !== 0) nums.push({ v: v, c: c, r: rr }); } });
          // a count is an integer whose value × face ≈ some other number in the row
          var counts = nums.filter(function (n) { return Number.isInteger(n.v) && nums.some(function (m) { return m !== n && Math.abs(m.v - n.v * face) / Math.max(1, Math.abs(m.v)) < 0.01; }); });
          if (!counts.length) continue;
          out = { label: label, sheet: s.name, face: face,
            cur: { v: counts[0].v, cell: XLSX.utils.encode_cell({ r: counts[0].r, c: counts[0].c }) },
            prev: counts[1] ? { v: counts[1].v, cell: XLSX.utils.encode_cell({ r: counts[1].r, c: counts[1].c }) } : null };
          return;
        }
      }
    });
  });
  return out;
}

/* Unrecognised numeric rows on the BS/PL sheets — offered so the user
   can assign (and thereby teach) a mapping the built-in rules missed. */
function extractUnmapped(wb, sheets, usedLabels) {
  var out = [], seen = {};
  sheets.forEach(function (s) {
    if (s.kind !== "bs" && s.kind !== "pl") return;
    var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
    var rows = sheetRows(ws); if (!rows) return;
    var pcols = findPeriodColumns(rows);
    for (var r = 0; r < rows.length && r < 800 && out.length < 60; r++) {
      var row = rows[r]; if (!row) continue;
      for (var lc = 0; lc < Math.min(row.length, 3); lc++) {
        var cell = row[lc]; if (typeof cell !== "string") continue;
        var label = cell.replace(/\s+/g, " ").trim();
        if (!label || label.length < 4 || label.length > 90) continue;
        var nl = normLabel(label);
        if (seen[nl] || usedLabels[nl]) continue;
        // skip obvious section headers / totals lines with no clear single item
        if (/^(particulars|total|notes?|as at|for the year|statement of|equity and liabilities|assets|liabilities)\b/.test(nl)) continue;
        var amts = rowAmounts(row, r, lc, pcols); if (!amts || !amts.cur) continue;
        if (Math.abs(amts.cur.v) < 1) continue;
        seen[nl] = true;
        out.push({ sheet: s.name, scale: s.scale, srcLabel: label,
          cur: { v: amts.cur.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.cur.c }) },
          prev: amts.prev ? { v: amts.prev.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.prev.c }) } : null });
        break;
      }
    }
  });
  return out;
}

/* 4.2 "Of which, P&L account balance" — the accumulated surplus/(deficit)
   in the Statement of P&L. In Ind-AS reserves notes this sits under a
   "Surplus in the Statement of Profit and Loss" / "Retained earnings"
   header, with the figure on a "Balance as at the end of the year" sub-
   line. Walk that sub-table to grab the closing balance. */
function extractRetainedEarnings(wb, sheets) {
  var hdrRe = /^retained earnings\b|surplus in (the )?statement of profit (and|&) loss|\(?deficit\)? in (the )?statement of profit (and|&) loss|profit (and|&) loss (account )?balance|balance in statement of profit/i;
  var closeRe = /balance (as )?at the end|at the end of the (year|period)|closing balance|balance.*end of/i;
  var res = null;
  function mk(s, label, rowIdx, a) {
    return { label: label, sheet: s.name, scale: s.scale,
      cur: { v: a.cur.v, cell: XLSX.utils.encode_cell({ r: rowIdx, c: a.cur.c }) },
      prev: a.prev ? { v: a.prev.v, cell: XLSX.utils.encode_cell({ r: rowIdx, c: a.prev.c }) } : null };
  }
  ["notes", "bs"].forEach(function (kind) {
    if (res) return;
    sheets.filter(function (s) { return s.kind === kind; }).forEach(function (s) {
      if (res) return;
      var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
      var rows = sheetRows(ws); if (!rows) return;
      var pcols = findPeriodColumns(rows);
      function labelOf(row) { for (var c = 0; c < Math.min(row.length, 4); c++) { if (typeof row[c] === "string") { var t = row[c].replace(/\s+/g, " ").trim(); if (t) return { c: c, t: t }; } } return null; }
      for (var r = 0; r < rows.length && r < 1500; r++) {
        var row = rows[r]; if (!row) continue;
        var lab = labelOf(row); if (!lab || !hdrRe.test(lab.t)) continue;
        var a = rowAmounts(row, r, lab.c, pcols);
        if (a && a.cur && Math.abs(a.cur.v) >= 1) { res = mk(s, lab.t, r, a); return; }
        for (var k = r + 1; k < Math.min(rows.length, r + 9); k++) {
          var rw = rows[k]; if (!rw) continue;
          var kl = labelOf(rw); if (!kl) continue;
          if (closeRe.test(kl.t)) { var a2 = rowAmounts(rw, k, kl.c, pcols); if (a2 && a2.cur) { res = mk(s, lab.t + " — " + kl.t, k, a2); return; } break; }
        }
      }
    });
  });
  return res;
}

/* Face value of an equity share (₹10 etc.) — from the share-capital note
   ("… equity shares of ₹10 each") or the EPS note ("Nominal value … Rs."). */
function extractFaceValue(wb, sheets) {
  // "…shares of ₹10 each", "…shares of Rs.10/-", "Rs. 10 par value", "face value ₹10"
  var reEach = /shares? of\s*(?:rs\.?|₹|inr|re\.?)?\s*([\d.,]+)\s*(?:\/-)?\s*each/i;
  var rePar = /(?:rs\.?|₹|inr|re\.?)\s*([\d.,]+)\s*(?:\/-)?\s*(?:par value|face value)/i;
  var reFace = /(?:par value|face value)\D{0,12}(?:rs\.?|₹|inr|re\.?)?\s*([\d.,]+)/i;
  var re2 = /nominal value of (equity )?shares?|face value (per|of).*shares?/i;
  var face = null;
  function tryText(t) {
    var m = t.match(reEach) || t.match(rePar) || t.match(reFace);
    if (m) { var fv = parseFloat(m[1].replace(/,/g, "")); if (fv > 0 && fv <= 10000) return fv; }
    return null;
  }
  ["notes", "bs"].forEach(function (kind) {
    if (face) return;
    sheets.filter(function (s) { return s.kind === kind; }).forEach(function (s) {
      if (face) return;
      var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
      var rows = sheetRows(ws); if (!rows) return;
      for (var r = 0; r < rows.length && r < 1500 && !face; r++) {
        var row = rows[r]; if (!row) continue;
        var line = rowText(row, 6);              // combine cells so "Rs. 10" + "par value" across cols still matches
        var fv = tryText(line); if (fv != null) { face = fv; break; }
        for (var c = 0; c < Math.min(row.length, 4); c++) {
          if (typeof row[c] !== "string") continue;
          if (re2.test(row[c])) { for (var cc = c + 1; cc < row.length; cc++) { var v = toNum(row[cc]); if (v != null && v > 0 && v <= 10000) { face = v; break; } } if (face) break; }
        }
      }
    });
  });
  return face;
}

/* FLA equity split (1.1a vs 1.1b) — the paid-up-capital note lists the capital
   under "Equity shares" and "Instruments entirely equity in nature" /
   participating-preference shares, often across BOTH an "Issued, subscribed &
   fully paid-up" AND an "Issued, subscribed but not fully paid-up" section.
   For FLA:
     1.1(a) = equity shares — ALL paid-up amounts (fully + partly paid)
     1.1(b) = participating preference / equity-instruments (fully + partly)
   and Net Worth (4.3) must include BOTH (FAQ 1 · Q29). We sum the LEAF share
   lines per category from the issued/subscribed sections only (never the
   Authorised section, never the reconciliation table), so partly-paid lines are
   counted and the two components are separated. Emitted ONLY when the note has
   BOTH an equity component AND a participating-preference/equity-instrument
   component — a plain equity-only note needs no split (the 1.1a rule handles it). */
function extractShareCapitalBreakdown(wb, sheets) {
  var out = null;
  ["notes", "bs"].forEach(function (kind) {
    if (out) return;
    sheets.filter(function (s) { return s.kind === kind; }).forEach(function (s) {
      if (out) return;
      var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
      var rows = sheetRows(ws); if (!rows) return;
      var start = -1;
      for (var r0 = 0; r0 < rows.length && r0 < 2500; r0++) {
        var t = rowText(rows[r0], 6).toLowerCase();
        if (/equity share capital/.test(t) && !/other equity|total equity\b/.test(t)) { start = r0; break; }
      }
      if (start < 0) return;
      var pcols = findPeriodColumns(rows); if (!pcols) return;
      var inIssued = false, cat = null;
      var eqC = 0, eqP = 0, ppsC = 0, ppsP = 0, anyEq = false, anyPps = false, faceEq = null, eqCell = "", ppsCell = "", eqShares = 0, eqSharesOk = false;
      for (var i = start; i < rows.length && i < start + 140; i++) {
        var row = rows[i]; if (!row) continue;
        var lab = "";
        for (var c = 0; c < Math.min(row.length, 6); c++) { if (typeof row[c] === "string" && row[c].replace(/\s+/g, " ").trim()) { lab = row[c].replace(/\s+/g, " ").trim(); break; } }
        var ll = lab.toLowerCase();
        if (i > start + 2 && /^(reserves? and surplus|other equity\b|borrowing|trade payable|provision|deferred tax|note\s*\d)/.test(ll)) break;
        if (/reconciliation|rights attached|terms\s*\/\s*rights|shareholders? holding|shares held by/.test(ll)) break;   // past the paid-up table
        if (/authoris(ed|ation)/.test(ll)) { inIssued = false; continue; }
        if (/issued.*subscribed|subscribed.*paid|paid.?up/.test(ll)) inIssued = true;
        if (/^equity shares?$/.test(ll)) { cat = "eq"; continue; }
        if (/instruments? entirely equity in nature|participating preference|^preference shares?$/.test(ll)) { cat = "pps"; continue; }
        if (!inIssued) continue;
        if (!/\bshares?\b|series\s+[a-z]|convertible|preference/i.test(ll)) continue;    // a share LEAF line, not a blank subtotal
        var cv = pcols.curCol < row.length ? toNum(row[pcols.curCol]) : null;
        var pv = (pcols.prevCol != null && pcols.prevCol < row.length) ? toNum(row[pcols.prevCol]) : null;
        if (cv == null && pv == null) continue;
        var isPps = /preference|convertible|cumulative|series\s+[a-z]|instruments? entirely equity/i.test(ll);
        var kindCat = isPps ? "pps" : (/equity shares?/i.test(ll) ? "eq" : cat);
        if (kindCat === "eq") {
          if (cv != null) { eqC += cv; anyEq = true; if (!eqCell) eqCell = XLSX.utils.encode_cell({ r: i, c: pcols.curCol }); }
          if (pv != null) eqP += pv;
          var fm = ll.match(/of\s*(?:rs\.?|₹|inr|re\.?)?\s*([\d.,]+)\s*(?:\/-)?\s*each/);
          if (fm && faceEq == null) { var fe = parseFloat(fm[1].replace(/,/g, "")); if (fe > 0 && fe <= 10000) faceEq = fe; }
          // Exact current-year share count from the leaf label ("1,26,26,664
          // equity shares …"). Sums fully- AND partly-paid, so the count is
          // right for partly-paid shares (amount÷face would under-count them).
          if (cv != null) { var cm = lab.match(/^\s*([\d][\d,]{2,})\s+.*equity shares?/i); if (cm) { var nsh = parseInt(cm[1].replace(/,/g, ""), 10); if (nsh > 0) { eqShares += nsh; eqSharesOk = true; } } }
        } else if (kindCat === "pps") {
          if (cv != null) { ppsC += cv; anyPps = true; if (!ppsCell) ppsCell = XLSX.utils.encode_cell({ r: i, c: pcols.curCol }); }
          if (pv != null) ppsP += pv;
        }
      }
      if (anyEq && anyPps) {
        out = { sheet: s.name, scale: s.scale, faceEq: faceEq,
          equityShares: eqSharesOk ? eqShares : null,
          equity: { cur: round4(eqC), prev: round4(eqP), cell: eqCell },
          pps: { cur: round4(ppsC), prev: round4(ppsP), cell: ppsCell } };
      }
    });
  });
  return out;
}

/* ACTUAL number of equity shares from the share-capital note — read verbatim
   from the leaf label ("1,72,57,570 (March 31, 2025 - 3,76,290) equity shares
   of Rs 10 each") rather than DERIVED from amount÷face (which rounds off — e.g.
   a paid-up value rounded to ₹ lakh no longer divides back to the exact count).
   Current year = the leading number; previous year = the number after the dash
   inside the parenthetical, when present. Sums fully- + partly-paid equity
   lines from the issued/subscribed section only (never Authorised). */
function extractEquityShareCount(wb, sheets) {
  var out = null;
  ["notes", "bs"].forEach(function (kind) {
    if (out) return;
    sheets.filter(function (s) { return s.kind === kind; }).forEach(function (s) {
      if (out) return;
      var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
      var rows = sheetRows(ws); if (!rows) return;
      var start = -1;
      for (var r0 = 0; r0 < rows.length && r0 < 3000; r0++) { var t = rowText(rows[r0], 6).toLowerCase(); if (/\bshare capital\b/.test(t) && !/other equity|preference share/.test(t)) { start = r0; break; } }
      if (start < 0) return;
      var inIssued = false, curSum = 0, prevSum = 0, anyCur = false, anyPrev = false;
      for (var i = start; i < rows.length && i < start + 120; i++) {
        var row = rows[i] || [], lab = "";
        for (var c = 0; c < Math.min(row.length, 6); c++) { if (typeof row[c] === "string" && row[c].replace(/\s+/g, " ").trim()) { lab = row[c].replace(/\s+/g, " ").trim(); break; } }
        var ll = lab.toLowerCase();
        if (/reconciliation|rights attached|shareholders? holding|shares held by/.test(ll)) break;
        if (/authoris(ed|ation)/.test(ll)) { inIssued = false; continue; }
        if (/issued.*subscribed|subscribed.*paid|paid.?up/.test(ll)) inIssued = true;
        if (!inIssued) continue;
        var m = lab.match(/^\s*([\d][\d,]{2,})\b([\s\S]*?)equity shares?/i); if (!m) continue;
        var cy = parseInt(m[1].replace(/,/g, ""), 10); if (cy > 0) { curSum += cy; anyCur = true; }
        var pm = m[2].match(/[-–]\s*([\d][\d,]{2,})\s*\)/);
        if (pm) { var py = parseInt(pm[1].replace(/,/g, ""), 10); if (py >= 0) { prevSum += py; anyPrev = true; } }
      }
      if (anyCur) out = { sheet: s.name, cur: curSum, prev: anyPrev ? prevSum : null };
    });
  });
  return out;
}

/* Additions to fixed assets (feeds the firm's 5.4 purchases working), read from
   the PPE / intangibles note. That note is usually a MATRIX — asset categories
   across the columns, movements ("Additions", "Disposals", "Depreciation for the
   year") down the rows, with a "Total" column. The current-year additions is the
   LAST "Additions" row in the GROSS block (before the accumulated-depreciation
   section), taken from the Total column; PPE + intangibles are summed. This is
   preferred over a stray generic "Additions during the year" match on an
   unrelated note (e.g. a right-of-use / lease-asset schedule). */
function extractAssetAdditions(wb, sheets) {
  var curSum = 0, prevSum = 0, any = false, sheetName = null, curCell = "";
  (sheets || []).forEach(function (s) {
    if (s.kind !== "notes" && !/\bppe\b|property|fixed asset|intangible|tangible/i.test(s.name)) return;
    var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
    var rows = sheetRows(ws); if (!rows) return;
    var head = rows.slice(0, 20).map(function (r) { return rowText(r, 16); }).join(" ").toLowerCase();
    // Must be a PPE / intangible movement schedule — NOT a right-of-use / lease note.
    if (!/(property,? plant|intangible asset|tangible asset|fixed asset)/.test(head)) return;
    if (/right.?of.?use|\brou\b|lease (asset|liabilit)/.test(head)) return;
    if (!/reconciliation|gross carrying|carrying amount|gross block/.test(head)) return;
    var totalCol = -1, hdrRow = -1;
    for (var r = 0; r < rows.length && r < 40; r++) {
      var row = rows[r] || [], tc = -1;
      // The grand-total column may be headed "Total" or "Total other Intangible
      // Assets" etc.; take the LAST such column in the header row.
      for (var c = 0; c < row.length; c++) { if (typeof row[c] === "string" && /^total\b/i.test(row[c].replace(/\s+/g, " ").trim())) tc = c; }
      if (tc >= 0) { totalCol = tc; hdrRow = r; break; }
    }
    if (totalCol < 0) return;
    var adds = [], addCells = [];
    for (var r2 = hdrRow + 1; r2 < rows.length && r2 < hdrRow + 80; r2++) {
      var row2 = rows[r2] || [], lab = "";
      for (var c2 = 0; c2 < Math.min(row2.length, 5); c2++) { if (typeof row2[c2] === "string" && row2[c2].replace(/\s+/g, " ").trim()) { lab = row2[c2].replace(/\s+/g, " ").trim(); break; } }
      var ll = lab.toLowerCase();
      if (/accumulated (depreciation|amorti)|net carrying|net block/.test(ll)) break;   // end of the gross block
      if (/^additions?\b/.test(ll)) { var v = totalCol < row2.length ? toNum(row2[totalCol]) : null; if (v != null) { adds.push(v); addCells.push(XLSX.utils.encode_cell({ r: r2, c: totalCol })); } }
    }
    if (adds.length) {
      curSum += adds[adds.length - 1]; if (adds.length >= 2) prevSum += adds[adds.length - 2];
      any = true; if (!sheetName) { sheetName = s.name; curCell = addCells[addCells.length - 1]; }
    }
  });
  return any ? { cur: round4(curSum), prev: round4(prevSum), sheet: sheetName, cell: curCell } : null;
}

/* 5.5 Imports for FLA = all foreign-currency OUTFLOW = CIF value of imports +
   expenditure in foreign currency. Sum the totals of those note sections. */
function extractForeignOutflow(wb, sheets) {
  // FLA 5.5 Imports = CIF value of imports of goods. Prefer the CIF section;
  // fall back to "expenditure in foreign currency" only when there is no CIF
  // section (verified vs the firm's completed C11 FLA: imports = CIF only, NOT
  // CIF + FX-expenditure, which over-counted).
  var cif = sumForeignSection(wb, sheets, /value of imports|imports? on c\.?\s?i\.?\s?f|c\.?\s?i\.?\s?f\.? (value|basis)|import of (goods|raw|materials)/i);
  if (cif && (Math.abs(cif.cur || 0) > 0.5 || Math.abs(cif.prev || 0) > 0.5)) return cif;
  return sumForeignSection(wb, sheets, /expenditure in foreign (currency|exchange)|foreign (currency|exchange) (outgo|expenditure)/i);
}
/* Foreign-currency EARNINGS (export of goods/services etc.) — for 5.2 hint. */
function extractForeignEarnings(wb, sheets) {
  return sumForeignSection(wb, sheets, /earnings in foreign (currency|exchange)|export of (goods|services)|foreign (currency|exchange) earnings|revenue from export/i);
}
/* Walk a note section (header matches `hdrRe`), summing its numeric line
   items until a blank/next-header, per year. Returns {cur,prev} in raw. */
function sumForeignSection(wb, sheets, hdrRe) {
  var tot = null;
  // A new note section begins (stop): "NN. HEADING" or a known next-note title.
  var nextSectionRe = /^\d+\.\s*[a-z]|earnings (in foreign|per share)|expenditure in foreign|cif value of imports|employee benefit|related part|segment (information|report)|contingent|commitment|^note\s*\d/i;
  var totalRe = /\b(total|outflow|aggregate|sub-?total|net (outflow|expenditure))\b/i;
  sheets.filter(function (s) { return s.kind === "notes" || s.kind === "pl"; }).forEach(function (s) {
    var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
    var rows = sheetRows(ws); if (!rows) return;
    var pcols = findPeriodColumns(rows);
    for (var r = 0; r < rows.length && r < 1500; r++) {
      var row = rows[r]; if (!row) continue;
      if (!hdrRe.test(rowText(row, 6))) continue;
      var cur = 0, prev = 0, any = false, lastK = r;
      for (var k = r + 1; k < Math.min(rows.length, r + 16); k++) {
        var rw = rows[k]; if (!rw) continue;
        var kl = rowText(rw, 6);
        if (kl && nextSectionRe.test(kl)) break;         // reached the next note
        if (totalRe.test(kl)) { lastK = k; continue; }   // skip a subtotal/total line
        var a = rowAmounts(rw, k, 0, pcols); if (!a) continue;
        if (a.cur && a.cur.v != null) { cur += a.cur.v; any = true; }
        if (a.prev && a.prev.v != null) { prev += a.prev.v; any = true; }
        lastK = k;
      }
      if (any) { if (!tot) tot = { cur: 0, prev: 0, sheet: s.name, scale: s.scale }; tot.cur += cur; tot.prev += prev; r = lastK; } // don't re-scan consumed line items as new headers
    }
  });
  return tot;
}

/* Shareholding pattern from the share-capital note ("Details of shares held
   by shareholders holding more than 5%" / "held by holding company"): names,
   share counts and holding %. Used for FDI investors (Section 3) and the
   non-resident "Companies" holding (Section 2 · 2.1.1). */
function extractShareholders(wb, sheets) {
  var hdrRe = /shares held by shareholders holding|held by shareholders holding more than|shares held by holding company|shareholders holding more than 5|details of shareholders/i;
  var out = [];
  var stopRe = /^\s*[a-z]\)|^\d+\.|reserves|there are no|rights|reconciliation|shares reserved|promoter/i;
  sheets.filter(function (s) { return s.kind === "notes" || s.kind === "bs"; }).forEach(function (s) {
    if (out.length) return;
    var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
    var rows = sheetRows(ws); if (!rows) return;
    var pctColRe = /%\s*(of\s*)?(holding|shares|shareholding|equity|total)|holding\s*%|shareholding\s*%|%\s*held|percentage\s*(of\s*)?(holding|share)/i;
    for (var r = 0; r < rows.length && r < 1500; r++) {
      var row = rows[r]; if (!row) continue;
      if (!hdrRe.test(rowText(row, 6))) continue;
      // Identify this table's value columns from its header rows. A "% of
      // holding" column tells us exactly where the holding % is; an "Amount"
      // column (with NO % column) means this is a shares+amount table — e.g.
      // "(c) Shares held by holding company" — NOT the ">5% %" table, so skip
      // it and keep scanning (else its small Amount is misread as a %).
      var pctCols = [], amtCols = [], hdrEnd = r;
      for (var h = r + 1; h < Math.min(rows.length, r + 6); h++) {
        var hr = rows[h] || [];
        for (var hc = 0; hc < hr.length; hc++) { var hcell = hr[hc]; if (typeof hcell !== "string") continue;
          if (pctColRe.test(hcell)) pctCols.push(hc);
          else if (/^\s*amount\b/i.test(hcell)) amtCols.push(hc); }
        if (pctCols.length || amtCols.length) { hdrEnd = h; break; }
      }
      if (!pctCols.length && amtCols.length) continue;   // shares+Amount table, not the % table
      var seen = {};
      // read the table rows that follow: a name + a %-holding (0..1 or 0..100)
      for (var k = hdrEnd + 1; k < Math.min(rows.length, hdrEnd + 20); k++) {
        var rw = rows[k]; if (!rw) continue;
        var nm = rowLongestString(rw, 4); var name = nm.t, nc = nm.c;
        if (name && stopRe.test(name) && out.length) break;
        if (!name || name.length < 4 || /number of shares|% of holding|equity shares|as at|particulars|promoter name|there are no|rights,? preferen/i.test(name)) continue;
        var pct = null, shares = null;
        if (pctCols.length) {
          // read the holding % from the identified column(s); first non-blank
          // = the latest year (columns run latest→earliest left to right).
          for (var pi = 0; pi < pctCols.length; pi++) { var pv = toNum(rw[pctCols[pi]]); if (pv != null) { pct = pv <= 1 ? round4(pv * 100) : round4(pv); break; } }
          for (var sc = nc + 1; sc < rw.length; sc++) { var sv = toNum(rw[sc]); if (sv != null && Number.isInteger(sv) && sv > 100) { shares = sv; break; } }
        } else {
          // no explicit columns — fall back to the old value heuristic
          var nums = [];
          for (var c4 = nc + 1; c4 < rw.length; c4++) { var v = toNum(rw[c4]); if (v != null) nums.push(v); }
          if (!nums.length) continue;
          nums.forEach(function (v) {
            if (v > 0 && v <= 1 && pct == null) pct = round4(v * 100);        // fraction 0.9999 → 99.99
            else if (v > 1 && v <= 100 && pct == null && !Number.isInteger(v)) pct = v; // 99.99
            else if (Number.isInteger(v) && v > 100 && shares == null) shares = v;      // share count
          });
        }
        if (pct == null) continue;   // need a holding % to be a useful shareholder row
        // strip a trailing "(2018: …)" and note markers from the name
        var clean = name.replace(/\(20\d\d[^)]*\)/g, "").replace(/,?\s*the holding company.*/i, "").replace(/\s{2,}/g, " ").trim();
        var ck = normLabel(clean); if (seen[ck]) continue; seen[ck] = true;
        out.push({ name: clean, pct: pct, shares: shares, sheet: s.name });
      }
      if (out.length) return;
    }
  });
  return out;
}
/* Compulsorily Convertible Preference Shares (CCPS): start-ups issue these
   as a distinct instrument, so they never appear as "preference share
   capital" and the 1.2 rule misses them. The share-capital note carries a
   "Reconciliation of compulsorily convertible preference shares" table whose
   "At the end of the year" line gives the closing count + amount for both
   years. The firm maps CCPS to FLA 1.2 (Non-Participating Preference Share). */
function extractCCPS(wb, sheets) {
  var reconRe = /reconciliation of.*compulsor\w*\s+convertible\s+preference/i;
  var endRe = /at the end of the (year|period)|closing balance|balance (as )?at the end/i;
  var res = null;
  sheets.filter(function (s) { return s.kind === "notes" || s.kind === "bs"; }).forEach(function (s) {
    if (res) return;
    var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
    var rows = sheetRows(ws); if (!rows) return;
    for (var r = 0; r < rows.length && r < 2500; r++) {
      var row = rows[r]; if (!row) continue;
      if (!reconRe.test(rowText(row, 8))) continue;
      // header row of the table: which columns hold shares vs amount
      var shareCols = [], amtCols = [];
      for (var h = r + 1; h < Math.min(rows.length, r + 6); h++) {
        var hr = rows[h]; if (!hr) continue;
        for (var c = 0; c < hr.length; c++) {
          var cv = hr[c]; if (typeof cv !== "string") continue;
          if (/number of shares/i.test(cv)) shareCols.push(c);
          else if (/^\s*amount\b/i.test(cv)) amtCols.push(c);
        }
        if (shareCols.length) break;
      }
      if (!shareCols.length) continue;
      function amtRightOf(sc) { var best = null; for (var i = 0; i < amtCols.length; i++) if (amtCols[i] > sc && (best == null || amtCols[i] < best)) best = amtCols[i]; return best; }
      for (var k = r + 1; k < Math.min(rows.length, r + 18); k++) {
        var rw = rows[k]; if (!rw) continue;
        var lab = rowLongestString(rw, 4).t; if (!lab || !endRe.test(lab)) continue;
        var sc = shareCols[0], sa = amtRightOf(sc), pc = shareCols.length > 1 ? shareCols[1] : null, pa = pc != null ? amtRightOf(pc) : null;
        var curAmt = sa != null ? toNum(rw[sa]) : null, prevAmt = pa != null ? toNum(rw[pa]) : null;
        var curSh = toNum(rw[sc]), prevSh = pc != null ? toNum(rw[pc]) : null;
        if (curAmt == null && curSh == null) continue;
        res = {
          sheet: s.name, scale: s.scale, srcLabel: "Compulsorily convertible preference shares (reconciliation — " + lab + ")",
          cur: curAmt != null ? { v: curAmt, cell: XLSX.utils.encode_cell({ r: k, c: sa }) } : null,
          prev: prevAmt != null ? { v: prevAmt, cell: XLSX.utils.encode_cell({ r: k, c: pa }) } : null,
          curShares: curSh, curSharesCell: XLSX.utils.encode_cell({ r: k, c: sc }),
          prevShares: prevSh, prevSharesCell: pc != null ? XLSX.utils.encode_cell({ r: k, c: pc }) : null
        };
        return;
      }
    }
  });
  return res;
}
/* Related-party (Ind-AS 24) balances → Section 3 · Other Capital (Item 2).
   Firm method: 2.1 Liabilities to Direct Investor = amounts PAYABLE to the
   holding company; 2.2 Claims on Direct Investor (reverse) = amounts
   RECEIVABLE from the holding company — taken from the "Balances as at the
   year end" part of the related-party disclosure, DIRECT-investor column only
   (the immediate "Holding company", not ultimate/intermediate/fellow subs).
   Conservative: returns null unless it can locate that column + a balances
   block. The direct-investor column is a best guess → flagged "verify". */
function findHoldingColumns(rows, startRow) {
  // Scan for the immediate "Holding company" column header of the TRANSACTIONS
  // table. The related-party note also lists "Holding company" as a row LABEL in
  // its parties-list (with the party name beside it) — that must be skipped. We
  // do so by only accepting a match that has year sub-headers under its column
  // (the table header); otherwise keep looking.
  for (var r = startRow; r < Math.min(rows.length, startRow + 120); r++) {
    var row = rows[r]; if (!row) continue;
    var hdrCol = -1, label = "Holding company";
    for (var c = 1; c < row.length; c++) {
      var v = row[c]; if (typeof v !== "string") continue;
      var t = v.replace(/\s+/g, " ").trim();
      if (/\bholding compan/i.test(t) && !/ultimate|intermediate|fellow|subsidiar|associate/i.test(t)) { hdrCol = c; label = t; break; }
    }
    if (hdrCol < 0) continue;
    // column span = up to the next relationship-group header on the right
    var spanEnd = Infinity;
    for (var c2 = hdrCol + 1; c2 < row.length; c2++) { if (typeof row[c2] === "string" && row[c2].replace(/\s+/g, " ").trim().length > 2) { spanEnd = c2; break; } }
    // year sub-headers under this column confirm it's the table header; pick the
    // two latest years → cur (latest) / prev (robust to merged-cell offsets).
    for (var h = r; h <= r + 3 && h < rows.length; h++) {
      var hr = rows[h]; if (!hr) continue;
      var yc = [];
      for (var cc = hdrCol; cc < Math.min(hr.length, spanEnd); cc++) { var y = parsePeriodYear(hr[cc]); if (y) yc.push({ c: cc, y: y }); }
      if (yc.length >= 2) { yc.sort(function (a, b) { return b.y - a.y; }); return { cur: yc[0].c, prev: yc[1].c, label: label }; }
    }
  }
  return null;
}
function extractRelatedPartyBalances(wb, sheets) {
  var noteRe = /related part|disclosure in respect of transactions/i;
  var balRe = /balances? (as )?at (the )?(year|period).?\s*end|balances? outstanding|closing balances?|amounts? (receivable|payable)/i;
  var txnRe = /transactions? (during|for)/i;
  var recvRe = /receivable|due from|recoverable from|loan(s)? (to|given)|advance(s)? (to|recoverable)/i;
  var payRe = /payable|due to|loan(s)? (from|taken)|borrowing|advance(s)? (from|received)/i;
  // Transaction-major layout: balances listed BY TYPE with the total on the
  // line, e.g. "- Amount payable as on balance sheet date  347.05  239.21".
  var payLineRe = /amount(s)? payable|payable as (on|at)|(closing|outstanding|net) payable|balance(s)? payable|due to (holding|related|group)/i;
  var recvLineRe = /amount(s)? receivable|other receivable|receivable as (on|at)|(closing|outstanding|net) receivable|balance(s)? receivable|due from (holding|related|group)/i;
  var nextNoteRe = /employee benefit|segment (info|report)|contingent|commitment|earnings per share|deferred tax|fair value|financial instrument|^\s*note\s*\d|capital management/i;
  var res = null;
  sheets.filter(function (s) { return s.kind === "notes" || s.kind === "bs"; }).forEach(function (s) {
    if (res) return;
    var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
    var rows = sheetRows(ws); if (!rows) return;
    for (var r = 0; r < rows.length && r < 3000; r++) {
      var row = rows[r]; if (!row) continue;
      if (!noteRe.test(rowText(row, 6))) continue;
      var claims = { cur: 0, prev: 0, cells: [], has: false }, liab = { cur: 0, prev: 0, cells: [], has: false };
      var investor = "related party";

      // ---- Path A: a grouped "Holding company" COLUMN with year sub-headers ----
      var inv = findHoldingColumns(rows, r);
      if (inv) {
        investor = inv.label;
        var balRow = -1;
        for (var b = r; b < Math.min(rows.length, r + 200); b++) { var bt = rowLongestString(rows[b] || [], 6).t; if (bt && balRe.test(bt) && !txnRe.test(bt)) { balRow = b; break; } }
        if (balRow >= 0) for (var k = balRow + 1; k < Math.min(rows.length, balRow + 40); k++) {
          var rw = rows[k]; if (!rw) continue;
          var lbl = rowLongestString(rw, 4).t; if (!lbl) continue;
          if (txnRe.test(lbl)) break;
          var cv = toNum(rw[inv.cur]), pv = toNum(rw[inv.prev]);
          if (cv == null && pv == null) continue;
          var isRecv = recvRe.test(lbl), isPay = payRe.test(lbl);
          if (isRecv === isPay) continue;
          var bk = isRecv ? claims : liab;
          if (cv != null) { bk.cur += cv; bk.has = true; bk.cells.push(XLSX.utils.encode_cell({ r: k, c: inv.cur })); }
          if (pv != null) { bk.prev += pv; bk.has = true; }
        }
      }

      // ---- Path B: transaction-major (balances named by type; total on the row) ----
      if (!claims.has && !liab.has) {
        // The two value columns = the most-used numeric columns in this note.
        var colCount = {};
        for (var d = r + 1; d < Math.min(rows.length, r + 80); d++) { var dr = rows[d] || []; for (var dc = 0; dc < dr.length; dc++) { if (typeof dr[dc] === "number" && isFinite(dr[dc])) colCount[dc] = (colCount[dc] || 0) + 1; } }
        var vc = Object.keys(colCount).map(Number).sort(function (a, b) { return colCount[b] - colCount[a] || a - b; }).slice(0, 2).sort(function (a, b) { return a - b; });
        if (vc.length) {
          var curCol = vc[0], prevCol = vc.length > 1 ? vc[1] : null;
          for (var k2 = r + 1; k2 < Math.min(rows.length, r + 130); k2++) {
            var rw2 = rows[k2]; if (!rw2) continue;
            var lbl2 = rowText(rw2, 6);
            if (k2 > r + 4 && nextNoteRe.test(lbl2)) break;    // reached the next note
            var isPay2 = payLineRe.test(lbl2), isRecv2 = recvLineRe.test(lbl2);
            if (!isPay2 && !isRecv2) continue;
            var cv2 = toNum(rw2[curCol]), pv2 = prevCol != null ? toNum(rw2[prevCol]) : null;
            if (cv2 == null && pv2 == null) continue;
            var bk2 = isRecv2 ? claims : liab;
            if (cv2 != null) { bk2.cur += cv2; bk2.has = true; bk2.cells.push(XLSX.utils.encode_cell({ r: k2, c: curCol })); }
            if (pv2 != null) bk2.prev += pv2;
          }
          if (claims.has || liab.has) investor = "related parties (group)";
        }
      }

      if (claims.has || liab.has) {
        res = { sheet: s.name, scale: s.scale, investor: investor,
          claims: claims.has ? { cur: claims.cur, prev: claims.prev, cells: claims.cells } : null,
          liab: liab.has ? { cur: liab.cur, prev: liab.prev, cells: liab.cells } : null };
        return;
      }
    }
  });
  return res;
}
/* Infer a country of residence from a name. Abbreviations (UK, USA, UAE, S.A.S)
   are matched as STANDALONE tokens — bounded by a non-letter or the string ends
   — so "uk" inside "M-uk-ul" / "M-uk-herjee" is NOT read as the United Kingdom
   (that mis-tagging added a resident individual to the FDI list). */
function guessCountry(name) {
  var n = (name || "").toLowerCase();
  function tok(re) { return "(^|[^a-z])(" + re + ")([^a-z]|$)"; }
  var map = [["singapore|\\bpte\\b", "Singapore"], ["mauritius", "Mauritius"], ["netherlands|" + tok("b\\.?v\\.?"), "Netherlands"],
    ["united states|" + tok("u\\.?s\\.?a\\.?|usa") + "|\\binc\\b|\\bllc\\b", "United States"],
    ["united kingdom|" + tok("u\\.?k\\.?") + "|\\bltd\\b.*\\blondon\\b", "United Kingdom"],
    ["germany|\\bgmbh\\b", "Germany"], ["japan|kabushiki|\\bk\\.?k\\.?\\b", "Japan"], ["hong kong", "Hong Kong"], ["france|" + tok("s\\.?a\\.?s\\.?"), "France"],
    ["\\bchina\\b", "China"], ["switzerland|\\bag\\b", "Switzerland"], ["luxembourg", "Luxembourg"], ["cayman", "Cayman Islands"],
    ["dubai|emirates|" + tok("u\\.?a\\.?e\\.?|uae"), "United Arab Emirates"], ["australia|\\bpty\\b", "Australia"], ["\\bkorea\\b", "South Korea"]];
  for (var i = 0; i < map.length; i++) { if (new RegExp(map[i][0]).test(n)) return map[i][1]; }
  return "";
}
/* Does a >5% shareholder look like a NON-RESIDENT investor? FLA Section 3 lists
   ONLY foreign holders, and a shareholding note doesn't state residency — so be
   CONSERVATIVE and only flag a clearly-foreign name (over-adding a resident to
   the FDI list is worse than missing one, which the user can add by hand):
     • an explicit foreign country / foreign corporate suffix (LLC, GmbH, Pte,
       BV, Inc, S.A., K.K., SdnBhd, FZE, S.p.A.), OR
   Indian markers (India / Private Limited / Pvt / LLP) force resident, and a
   plain personal name with no foreign signal is resident. Generic words like
   "company / fund / ventures / capital / trust / limited" are NOT foreign
   signals (most Indian entities carry them) and no longer trigger a match. */
function looksForeign(name) {
  var n = name || "";
  if (/\b(india|indian|private limited|pvt\.? ?ltd|\bllp\b)\b/i.test(n)) return false;   // resident markers win
  if (guessCountry(n)) return true;
  return /\b(llc|gmbh|pte|inc|fze|sdn\s*bhd)\b/i.test(n)
    || /\bb\.?v\.?\b|\bs\.?a\.?\b|\bs\.?p\.?a\.?\b|\bk\.?k\.?\b/i.test(n);
}

/* Every numeric line on the BS/PL/notes — the pool a user picks from when
   telling the dashboard which line(s) feed an FLA field. */
function gatherLines(wb, sheets, perSheet) {
  var out = [], seen = {};
  ["bs", "pl", "notes"].forEach(function (kind) {
    sheets.filter(function (s) { return s.kind === kind; }).forEach(function (s) {
      var ws = wb.Sheets[s.name]; if (!ws || !ws["!ref"]) return;
      var rows = sheetRows(ws); if (!rows) return;
      var pcols = findPeriodColumns(rows);
      if (pcols && pcols.single) enhanceGroupTotals(rows, pcols.curCol);
      for (var r = 0; r < rows.length && r < 1500 && out.length < 400; r++) {
        var row = rows[r]; if (!row) continue;
        for (var lc = 0; lc < Math.min(row.length, 4); lc++) {
          var cell = row[lc]; if (typeof cell !== "string") continue;
          var label = cell.replace(/\s+/g, " ").trim();
          if (!label || label.length < 3 || label.length > 90) continue;
          if (/^(particulars|note|notes|as at|for the year|statement of)\b/i.test(label)) continue;
          if (/^\d[\d.\-\/]*$/.test(label)) continue;   // a bare account/GL code, not a line name
          var nl = normLabel(label);
          // Global dedup for the import review; per-sheet for the manual picker
          // (so a same-named line on two sheets — e.g. CIF imports in a note vs
          // COGS in the P&L — are both offered).
          var seenKey = perSheet ? (s.name + "|" + nl) : nl; if (seen[seenKey]) continue;
          var amts = rowAmounts(row, r, lc, pcols); if (!amts || !amts.cur) continue;
          seen[seenKey] = true;
          out.push({ label: label, nl: nl, sheet: s.name, scale: s.scale,
            cur: { v: amts.cur.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.cur.c }) },
            prev: amts.prev ? { v: amts.prev.v, cell: XLSX.utils.encode_cell({ r: r, c: amts.prev.c }) } : null });
          break;
        }
      }
    });
  });
  return out;
}

/* The FLA-field recipe: for each importable field, WHERE it comes from in
   the financials (a line, a sum of lines, or a calculation). Drives the
   field-oriented import review. `cand` links to the auto-detected source. */
/* Field flags:
     nilable  → if no matching line, default to 0 (concept is nil for most
                companies: preference shares, dividend, exports, imports…).
     optional → if not found, leave blank & unchecked (informational — the
                dashboard won't guess: 4.2 accumulated P&L, 6.1 head-count).
   Everything else is auto-detected or computed, so no manual step remains. */
var IMPORT_MODEL = [
  { group: "Balance Sheet — Capital & Reserves", rows: [
    { kind: "simple", t: "1.1a", label: "1.1(a) Ordinary / Equity Share Capital", hint: "Equity / ordinary share capital", cand: "1.1a" },
    { kind: "shares" },
    { kind: "simple", t: "1.1b", label: "1.1(b) Participating Preference Share Capital", hint: "Participating preference / ‘instruments entirely equity in nature’ (nil for most companies)", cand: "1.1b", nilable: true },
    { kind: "simple", t: "1.2", label: "1.2 Non-Participating Preference Share", hint: "Preference share capital (nil for most companies)", cand: "1.2", nilable: true },
    { kind: "simple", t: "4.1", label: "4.1 Reserves & Surplus", hint: "‘Other equity’ / total reserves & surplus", cand: "4.1" },
    { kind: "calc", t: "4.2", label: "4.2 Of which, P&L account balance", formulaText: "Profit after tax − Dividend − Tax on Dividend (= retained profit, firm practice)",
      parts: [{ key: "3.2", label: "Profit after tax", sign: 1 }, { key: "3.3", label: "Dividend", sign: -1 }, { key: "3.4", label: "Tax on dividend", sign: -1 }],
      compute: function (V) { return V["3.2"] == null ? null : V["3.2"] - (V["3.3"] || 0) - (V["3.4"] || 0); } }
  ]},
  { group: "Profit & Loss", rows: [
    { kind: "simple", t: "3.1", label: "3.1 Profit / Loss before tax", hint: "Profit/(loss) before tax", cand: "3.1" },
    { kind: "simple", t: "3.2", label: "3.2 Profit / Loss after tax", hint: "Profit/(loss) for the year", cand: "3.2" },
    { kind: "simple", t: "3.3", label: "3.3 Dividend", hint: "Dividend paid (nil if none declared)", cand: "3.3", nilable: true },
    { kind: "simple", t: "3.4", label: "3.4 Tax on Dividend", hint: "Dividend distribution tax (nil since FY 2020-21)", cand: "3.4", nilable: true }
  ]},
  { group: "Sales & Purchase — 5.1 and 5.4 are calculated from the inputs below", rows: [
    { kind: "input", input: "totalRevenue", label: "Revenue from operations", hint: "Total operating revenue (feeds 5.1)", cand: "totalRevenue" },
    { kind: "simple", t: "5.2", input: "exports", label: "5.2 Exports", hint: "Export sales / earnings in foreign exchange (nil if none)", cand: "exports", nilable: true },
    { kind: "calc", t: "5.1", label: "5.1 Domestic Sales", formulaText: "Revenue from operations − Exports",
      parts: [{ key: "totalRevenue", label: "Revenue from operations", sign: 1 }, { key: "exports", label: "Exports", sign: -1 }],
      compute: function (V) { return V.totalRevenue == null ? null : V.totalRevenue - (V.exports || 0); } },
    { kind: "input", input: "totalExpenses", label: "Total expenses", hint: "Total expenses per P&L (feeds 5.4)", cand: "totalExpenses" },
    { kind: "input", input: "depreciation", label: "Depreciation & amortisation", hint: "(feeds 5.4)", cand: "depreciation", nilable: true },
    { kind: "input", input: "assetAdditions", label: "Additions to fixed assets", hint: "Additions from the PPE note (nil if none)", cand: "assetAdditions", nilable: true },
    { kind: "simple", t: "5.5", input: "imports", label: "5.5 Imports", hint: "CIF value of imports / foreign-currency expenditure (nil if none)", cand: "imports", nilable: true },
    { kind: "calc", t: "5.4", label: "5.4 Domestic Purchase", formulaText: "(All expenses − Depreciation + Additions to PPE) − Imports",
      parts: [{ key: "totalExpenses", label: "Total expenses", sign: 1 }, { key: "depreciation", label: "Depreciation", sign: -1 }, { key: "assetAdditions", label: "Additions to PPE", sign: 1 }, { key: "imports", label: "Imports", sign: -1 }],
      compute: function (V) { return V.totalExpenses == null ? null : V.totalExpenses - (V.depreciation || 0) + (V.assetAdditions || 0) - (V.imports || 0); } }
  ]},
  { group: "Employees", rows: [
    { kind: "simple", t: "6.1", label: "6.1 No. of employees on payroll", hint: "Head-count (from a note, if disclosed)", cand: "6.1", noScale: true, optional: true }
  ]}
];

/* derived rows computed from helper candidates (per year) */
function derivedRows(cands, mul) {
  function gv(key, yr) { var c = cands[key]; return c && c[yr] ? c[yr].v * (c._mul != null ? c._mul : mul) : null; }
  var out = [];
  var rev = { cur: gv("totalRevenue", "cur"), prev: gv("totalRevenue", "prev") };
  var exp = { cur: gv("exports", "cur"), prev: gv("exports", "prev") };
  var rpr = { cur: gv("relatedRev", "cur"), prev: gv("relatedRev", "prev") };
  var ex = { cur: gv("totalExpenses", "cur"), prev: gv("totalExpenses", "prev") };
  var dep = { cur: gv("depreciation", "cur"), prev: gv("depreciation", "prev") };
  var imp = { cur: gv("imports", "cur"), prev: gv("imports", "prev") };
  var add = { cur: gv("assetAdditions", "cur"), prev: gv("assetAdditions", "prev") };
  function mk(target, label, calcFn, srcText) {
    var cur = calcFn("cur"), prev = calcFn("prev");
    if (cur == null && prev == null) return;
    out.push({ derived: true, key: target, target: target, label: label, cur: cur != null ? { v: cur } : null, prev: prev != null ? { v: prev } : null, srcText: srcText });
  }
  // Foreign (export) revenue: explicit exports if present, otherwise
  // revenue from the foreign holding/related party (needs confirmation).
  var hasExp = exp.cur != null || exp.prev != null;
  var hasRpr = rpr.cur != null || rpr.prev != null;
  if (rev.cur != null || rev.prev != null) {
    if (hasExp) {
      mk("5.1", "5.1 Domestic Sales (Revenue − Exports)", function (y) { return rev[y] != null ? rev[y] - (exp[y] || 0) : null; }, "Derived: revenue from operations − exports");
      mk("5.2", "5.2 Exports", function (y) { return exp[y]; }, "From financials: " + (cands.exports ? cands.exports.srcLabel : "exports"));
    } else if (hasRpr) {
      mk("5.1", "5.1 Domestic Sales (Revenue − related-party foreign revenue)", function (y) { return rev[y] != null ? rev[y] - (rpr[y] || 0) : null; }, "Derived — VERIFY: revenue − revenue from the foreign holding/related party");
      mk("5.2", "5.2 Exports (revenue from foreign holding/related party — VERIFY)", function (y) { return rpr[y]; }, "From “" + (cands.relatedRev ? cands.relatedRev.srcLabel : "related party") + "” — treated as foreign/export sales; confirm the party is non-resident");
    } else {
      // Do NOT assume exports are nil — put the total in as domestic but flag it.
      mk("5.1", "5.1 Sales — total revenue (split domestic vs exports manually)", function (y) { return rev[y]; }, "Revenue from operations. Exports not auto-detected: if any sales are to foreign customers or the foreign holding company, move that portion to 5.2 Exports.");
    }
  }
  if (imp.cur != null || imp.prev != null) mk("5.5", "5.5 Imports", function (y) { return imp[y]; }, "From financials: " + (cands.imports ? cands.imports.srcLabel : ""));
  if (ex.cur != null || ex.prev != null) {
    mk("5.4", "5.4 Domestic purchase (Expenses − Depreciation + Asset additions − Imports)", function (y) {
      if (ex[y] == null) return null;
      return ex[y] - (dep[y] || 0) + (add[y] || 0) - (imp[y] || 0);
    }, "Firm working: Total expenses − depreciation + additions to assets − imports" + (add.cur == null ? " (additions not found — add manually if any)" : ""));
  }
  return out;
}

/* ---- import review wizard --------------------------------------- */
function runImport(f, wb, fileName, rawBytes) {
  var sheets, cands, diag = {};
  try { sheets = classifySheets(wb); cands = extractCandidates(wb, sheets, fileName, f, diag); }
  catch (e) { toast("Import failed: " + e.message, "error"); return; }
  // Confidence: warn when the statement columns couldn't be identified
  // (monthly/consolidation working sheet) or most values came out ~0.
  var vals = Object.keys(cands).map(function (k) { return cands[k].cur ? Math.abs(cands[k].cur.v) : null; }).filter(function (x) { return x != null; });
  var zeroFrac = vals.length ? vals.filter(function (x) { return x < 0.005; }).length / vals.length : 0;
  var lowConfidence = (diag.noPeriodSheets && diag.noPeriodSheets.length > 0) || (vals.length >= 3 && zeroFrac >= 0.6);
  var lowConfMsg = (diag.noPeriodSheets && diag.noPeriodSheets.length)
    ? "Couldn’t clearly identify the current / previous-year columns on " + esc(diag.noPeriodSheets.join(", ")) + ", so values were read using a best-guess column. This happens with single-year statements (no comparative) or monthly/consolidation working sheets — please double-check the figures."
    : "Most extracted values are ~0 — the wrong columns may have been read (e.g. an eliminations or working column).";
  var faceValue = extractFaceValue(wb, sheets);
  var eqCount = extractEquityShareCount(wb, sheets);    // ACTUAL issued-share count (verbatim, not amount÷face)
  var rpt = extractRelatedPartyBalances(wb, sheets);   // Section 3 Other Capital (2.1/2.2)
  var shareholders = extractShareholders(wb, sheets);
  // Section 3 lists only NON-RESIDENT holders — keep resident individual
  // promoters (plain personal names, no country/institutional marker) out.
  var foreignSh = shareholders.filter(function (h) { return h.pct != null && looksForeign(h.name); });
  // Foreign subsidiary? a corporate shareholder holds > 50%.
  var foreignSub = shareholders.some(function (h) { return h.pct != null && h.pct > 50 && /ltd|limited|pte|\binc\b|llc|gmbh|\bb\.?v\.?\b|s\.?a\.?|corp|company|holdings?|\bplc\b/i.test(h.name); });
  var kindsFound = sheets.filter(function (s) { return s.kind === "bs" || s.kind === "pl"; }).map(function (s) { return s.name + " (" + (s.kind === "bs" ? "Balance Sheet" : "P&L") + ")"; });
  var defaultScale = null;
  sheets.forEach(function (s) { if (!defaultScale && s.scale) defaultScale = s.scale; });
  // No explicit unit in the headers? Guess from magnitude: a real company's
  // equity/revenue in RUPEES is large (≥ ~1 lakh); small figures mean the
  // statement is already in ₹ lakh (a common firm presentation).
  var magOf = function () { var m = 0; ["1.1a", "4.1", "totalRevenue", "totalExpenses", "totalIncome", "3.1", "3.2"].forEach(function (k) { if (cands[k] && cands[k].cur && Math.abs(cands[k].cur.v) > m) m = Math.abs(cands[k].cur.v); }); return m; };
  if (!defaultScale) {
    // No explicit unit → guess: figures ≥ ~1 lakh are raw rupees, else already ₹ lakh.
    var mag = magOf();
    defaultScale = (mag > 0 && mag < 100000) ? "lakh" : "rupees";
  } else if (defaultScale !== "rupees" && magOf() >= 1e9) {
    // Header says crore/million/lakh but the figures are in the billions → the
    // wrong (actual-rupee) column was read; a genuine crore/lakh figure can't be
    // that large. Treat as raw rupees so the conversion to ₹ lakh is right.
    defaultScale = "rupees";
  }
  // If the user previously corrected this company's units via the picker,
  // default to that (they can still change it in the review below).
  var _scaleHint = scaleHintFor(f); if (_scaleHint) defaultScale = _scaleHint;

  // Option pool + default source per field (from auto-detection)
  var allLines = gatherLines(wb, sheets);
  // Mixed-unit workbook? Different sheets carry different confident scales
  // (e.g. statements in actual rupees but a note genuinely in crores). Only
  // then does the review scale each source line by ITS OWN sheet scale; a
  // uniform workbook keeps the single global scale (no behaviour change).
  var _scaleSet = {}; sheets.forEach(function (s) { if (s.scale) _scaleSet[s.scale] = 1; });
  var mixedUnit = Object.keys(_scaleSet).length >= 2;
  // Many P&Ls list expense lines individually with no "Total expenses" row.
  // Derive it: Total Expenses = Total Income − Profit before tax.
  if (!cands.totalExpenses) {
    var inc = cands.totalIncome || cands.totalRevenue, pbt = cands["3.1"];
    if (inc && pbt && inc.cur && pbt.cur) {
      var teLbl = "Total expenses (= Total Income − Profit before tax)";
      allLines.push({ label: teLbl, nl: normLabel(teLbl), sheet: inc.sheet, scale: inc.scale, derived: true,
        cur: { v: inc.cur.v - pbt.cur.v, cell: "" },
        prev: (inc.prev && pbt.prev) ? { v: inc.prev.v - pbt.prev.v, cell: "" } : null });
      cands.totalExpenses = { srcLabel: teLbl };
    }
  }
  // 5.5 Imports = foreign-currency outflow (CIF value of imports + expenditure
  // in foreign currency). Overrides a weak/zero direct match.
  var fo = extractForeignOutflow(wb, sheets);
  if (fo && (Math.abs(fo.cur || 0) > 0.5 || Math.abs(fo.prev || 0) > 0.5) && (!cands.imports || !cands.imports.cur || Math.abs(cands.imports.cur.v) < 0.5)) {
    var foLbl = "Foreign-currency outflow (CIF imports + FX expenditure)";
    allLines.push({ label: foLbl, nl: normLabel(foLbl), sheet: fo.sheet || "(notes)", scale: fo.scale || defaultScale, derived: true,
      cur: { v: fo.cur || 0, cell: "" }, prev: fo.prev != null ? { v: fo.prev, cell: "" } : null });
    cands.imports = { srcLabel: foLbl };
  }
  // Additions to fixed assets — read the CURRENT-year total from the PPE /
  // intangibles movement note (matrix format). Prefer it over a generic
  // "Additions during the year" match, which can land on an unrelated note
  // (e.g. a right-of-use / lease-asset schedule).
  var aa = extractAssetAdditions(wb, sheets);
  if (aa && (Math.abs(aa.cur || 0) > 0.005 || Math.abs(aa.prev || 0) > 0.005)) {
    var aaLbl = "Additions to fixed assets — current year (PPE + intangibles note)";
    allLines.push({ label: aaLbl, nl: normLabel(aaLbl), sheet: aa.sheet || "(notes)", scale: aa.scale || defaultScale, derived: true,
      cur: { v: aa.cur || 0, cell: aa.cell || "" }, prev: aa.prev != null ? { v: aa.prev, cell: "" } : null });
    cands.assetAdditions = { srcLabel: aaLbl };
  }
  // Exports = earnings in foreign currency / export sales, from the notes.
  var fe = extractForeignEarnings(wb, sheets);
  if (fe && (Math.abs(fe.cur || 0) > 0.5 || Math.abs(fe.prev || 0) > 0.5) && (!cands.exports || !cands.exports.cur || Math.abs(cands.exports.cur.v) < 0.5)) {
    var feLbl = "Earnings in foreign currency (exports)";
    allLines.push({ label: feLbl, nl: normLabel(feLbl), sheet: fe.sheet || "(notes)", scale: fe.scale || defaultScale, derived: true,
      cur: { v: fe.cur || 0, cell: "" }, prev: fe.prev != null ? { v: fe.prev, cell: "" } : null });
    cands.exports = { srcLabel: feLbl };
  }
  // A foreign subsidiary may bill its overseas group (that revenue is Exports,
  // not Domestic). We do NOT assume — only flag it — because many foreign-owned
  // companies also have genuine domestic sales.
  var foreignSubNoExports = foreignSub && cands.totalRevenue && (!cands.exports || !cands.exports.cur || Math.abs(cands.exports.cur.v) < 0.5);
  // 1.2 Non-Participating Preference — Compulsorily Convertible Preference
  // Shares (common in start-ups) are a separate instrument the 1.2 rule can't
  // match; pull the closing balance from the share-capital reconciliation note.
  var ccps = extractCCPS(wb, sheets);
  if (ccps && ccps.cur && !cands["1.2"]) {
    allLines.push({ label: ccps.srcLabel, nl: normLabel(ccps.srcLabel), sheet: ccps.sheet, scale: ccps.scale || defaultScale, derived: true,
      cur: { v: ccps.cur.v, cell: ccps.cur.cell }, prev: ccps.prev ? { v: ccps.prev.v, cell: ccps.prev.cell } : null });
    cands["1.2"] = { srcLabel: ccps.srcLabel };
  }
  // FLA equity split: differentiate 1.1(a) Equity from 1.1(b) Participating
  // Preference / "instruments entirely equity in nature", summing fully- AND
  // partly-paid amounts. Net Worth (4.3) then correctly includes participating
  // preference (FAQ 1 · Q29). Only fires when the note has both components.
  var scb = extractShareCapitalBreakdown(wb, sheets);
  var splitEquity = false;
  if (scb && scb.pps && (Math.abs(scb.pps.cur || 0) > 0.005 || Math.abs(scb.pps.prev || 0) > 0.005) && (Math.abs(scb.equity.cur || 0) > 0.005 || Math.abs(scb.equity.prev || 0) > 0.005)) {
    splitEquity = true;
    var eqLbl = "Equity share capital — paid-up (incl. partly paid)";
    allLines.push({ label: eqLbl, nl: normLabel(eqLbl), sheet: scb.sheet, scale: scb.scale || defaultScale, derived: true,
      cur: { v: scb.equity.cur, cell: scb.equity.cell }, prev: scb.equity.prev != null ? { v: scb.equity.prev, cell: "" } : null });
    cands["1.1a"] = { srcLabel: eqLbl };
    var ppsLbl = "Participating preference / instruments entirely equity in nature (incl. partly paid)";
    allLines.push({ label: ppsLbl, nl: normLabel(ppsLbl), sheet: scb.sheet, scale: scb.scale || defaultScale, derived: true,
      cur: { v: scb.pps.cur, cell: scb.pps.cell }, prev: scb.pps.prev != null ? { v: scb.pps.prev, cell: "" } : null });
    cands["1.1b"] = { srcLabel: ppsLbl };
    if (scb.faceEq) faceValue = scb.faceEq;
  }
  if (!allLines.length) {
    modal({ title: "Import financials", body: "<p>No Balance Sheet / P&L data could be read from <strong>" + esc(fileName) + "</strong>.</p><p class='hint'>Sheets scanned: " + esc(wb.SheetNames.join(", ")) + "</p><p class='hint'>Make sure the workbook has recognisable ‘Balance Sheet’ and ‘Profit and Loss’ statements with a current & previous year column — or enter figures manually.</p>" });
    return;
  }
  var linesByNl = {}; allLines.forEach(function (L, i) { if (!(L.nl in linesByNl)) linesByNl[L.nl] = i; });
  var sel = {};        // field/input key -> [line index, ...]
  var apply = {};      // t -> whether the writable field is checked
  var suggested = {};  // key -> true when the source is a fuzzy best-guess (verify)
  IMPORT_MODEL.forEach(function (g) { g.rows.forEach(function (row) {
    if (row.kind === "shares" || row.kind === "calc") { if (row.t && !(row.t in apply)) apply[row.t] = !has(f.s2[row.t + ".amtCur"]); return; }
    var key = row.input || row.t;
    var idxs = [];
    if (row.cand && cands[row.cand] && cands[row.cand].srcLabel) { var i = linesByNl[normLabel(cands[row.cand].srcLabel)]; if (i != null) idxs.push(i); }
    // No rule/learned match → try a conservative fuzzy guess (variant wording).
    if (!idxs.length) { var fg = fuzzyGuess(key, allLines); if (fg >= 0) { idxs.push(fg); suggested[key] = true; } }
    sel[key] = idxs;
    // Auto-apply everything: checked unless it would overwrite an existing
    // value, or it's an optional field we couldn't detect (then leave blank).
    // A fuzzy suggestion is left UNCHECKED — the user must confirm it.
    if (row.t) apply[row.t] = !has(f.s2[row.t + ".amtCur"]) && !(row.optional && idxs.length === 0) && !suggested[row.t];
  }); });
  var applyShares = (!!faceValue || (eqCount && eqCount.cur != null)) && !has(f.s2["1.1a.shCur"]);
  var applyFDI = foreignSh.length > 0 && !((f.s3 || {}).fdiInvestors || []).length;
  // Number of shares for a given INR-lakh equity amount and the face value.
  function sharesFor(amtLakh) { return (amtLakh != null && faceValue) ? Math.round(amtLakh * 1e5 / faceValue) : null; }
  function applyShareholders() {
    if (!f.s3) f.s3 = { fdiInvestors: [], fdiLtInvestors: [] };
    var fdi = [], di = [];
    foreignSh.forEach(function (h) {
      var inv = { name: h.name, country: guessCountry(h.name), pctPrev: round4(h.pct), pctCur: round4(h.pct) };
      (h.pct >= 10 ? fdi : di).push(inv);
    });
    if (fdi.length) { f.s3.fdiInvestors = fdi; f.s3.fdiCount = String(fdi.length); }
    if (di.length) { f.s3.fdiLtInvestors = di; f.s3.fdiLtCount = String(di.length); }
    // Section 2 · 2.1.1 "2. Companies" — equity held by non-resident COMPANIES.
    // Use the foreign company's ACTUAL holding (shares from the note), not the
    // whole company's shares — e.g. the parent holds 9,999 of 10,000 with 1
    // nominee share, so this must be 9,999 (× face value), not 10,000.
    if (foreignSub) {
      var oneA = IMPORT_MODEL[0].rows[0];
      var totCur = fieldVals(oneA, "cur"), totPrev = fieldVals(oneA, "prev");
      var isCoRe = /ltd|limited|pte|\binc\b|llc|gmbh|\bb\.?v\.?\b|\bs\.?a\.?\b|corp|company|holdings?|\bplc\b/i;
      var coHolders = foreignSh.filter(function (h) { return isCoRe.test(h.name); });
      var shCo = coHolders.reduce(function (s, h) { return s + (h.shares || 0); }, 0);
      var pctCo = coHolders.reduce(function (s, h) { return s + (h.pct || 0); }, 0);
      function eqAmt(tot) { if (shCo > 0 && faceValue) return round4(shCo * faceValue / 1e5); return tot != null ? round4(tot * (pctCo > 0 ? Math.min(pctCo, 100) : 100) / 100) : null; }
      var aCur = eqAmt(totCur), aPrev = eqAmt(totPrev);
      if (aCur != null) { f.s2["eq2.amtCur"] = aCur; f.src["eq2.amtCur"] = { file: fileName, derived: true, note: "Non-resident company holding" + (pctCo ? " (" + fmt(pctCo, 2) + "%)" : "") + " — from the shareholding note" }; }
      if (aPrev != null) f.s2["eq2.amtPrev"] = aPrev;
      var shC = shCo || sharesFor(aCur), shP = shCo || sharesFor(aPrev);
      if (shC) f.s2["eq2.shCur"] = shC;
      if (shP) f.s2["eq2.shPrev"] = shP;
    }
  }
  // Section 3 · Other Capital (Item 2): 2.1 = payables to direct investor,
  // 2.2 = receivables from direct investor — from the related-party note.
  function applyRelatedParty() {
    if (!rpt || !f.s3) return 0;
    // Use the RPT note's OWN sheet scale (it may be in crores while the main
    // statements are in actual rupees — mixed-unit workbook).
    var m = ((rpt.scale && scaleById(rpt.scale)) ? scaleById(rpt.scale) : scaleById(scaleSel.value)).mul, wrote = 0;
    function put(rowId, part, note) {
      if (!part) return;
      var kc = "fdi10cap." + rowId + ".amtCur", kp = "fdi10cap." + rowId + ".amtPrev";
      if (part.cur != null && !has(f.s3[kc])) { f.s3[kc] = round4(part.cur * m); wrote++;
        f.src[kc] = { file: fileName, sheet: rpt.sheet, cell: (part.cells || []).join("+"), label: note + " — " + rpt.investor, note: note + " (related-party ‘" + rpt.investor + "’ column — VERIFY this is the non-resident direct investor)" }; }
      if (part.prev != null && !has(f.s3[kp])) f.s3[kp] = round4(part.prev * m);
    }
    put("2.1", rpt.liab, "Other Capital — payables to direct investor");
    put("2.2", rpt.claims, "Other Capital — receivables from direct investor (reverse investment)");
    return wrote;
  }

  var body = el("div");
  if (lowConfidence) {
    body.appendChild(el("div", { class: "import-warn" }, [
      el("strong", { text: "⚠ Low confidence — verify these values before applying" }),
      el("div", { html: lowConfMsg + " Prefer the sheet that shows just two columns (current & previous year). Every value below is editable in the sections after import." })
    ]));
  }
  body.appendChild(el("p", { class: "hint", style: "margin-top:0", html: "Everything below is <strong>auto-detected, calculated, or defaulted</strong> — just review and click Apply. Fields with no matching line (preference shares, dividend, exports, imports…) default to nil. Adjust a source only if you need to. Sheets: <strong>" + (kindsFound.length ? esc(kindsFound.join(", ")) : "scanned by content") + "</strong>" }));
  // What was inferred beyond the plain line items (shareholders → FDI, exports treatment)
  var infoBits = [];
  if (foreignSh.length) infoBits.push("Detected <strong>" + foreignSh.length + " non-resident shareholder" + (foreignSh.length > 1 ? "s" : "") + "</strong> (" + esc(foreignSh.map(function (h) { return h.name + " " + fmt(h.pct, 2) + "%"; }).slice(0, 3).join("; ")) + (foreignSh.length > 3 ? "…" : "") + ") → Section 3 FDI investors" + (foreignSub ? " and Non-Resident ‘Companies’ holding" : "") + (shareholders.length > foreignSh.length ? " · " + (shareholders.length - foreignSh.length) + " resident/individual holder(s) left out" : ""));
  else if (shareholders.length) infoBits.push("Detected " + shareholders.length + " shareholder(s) but none appear non-resident — none added to Section 3 (add manually if any are foreign).");
  if (foreignSubNoExports) infoBits.push("⚠ <strong>Foreign subsidiary, no export figure found.</strong> If sales are billed to the overseas group they are <strong>Exports (5.2)</strong>, not Domestic Sales — set 5.2's source to ‘Revenue from operations’ if so.");
  if (ccps && ccps.cur) infoBits.push("Detected <strong>Compulsorily Convertible Preference Shares</strong> → 1.2 Non-Participating Preference (₹" + fmt(ccps.cur.v, 2) + " lakh" + (ccps.curShares != null ? ", " + fmt(ccps.curShares, 0) + " shares" : "") + ") from the share-capital reconciliation note.");
  if (splitEquity) infoBits.push("Split the paid-up capital note into <strong>1.1(a) Equity ₹" + fmt(scb.equity.cur, 2) + "</strong> and <strong>1.1(b) Participating Preference ₹" + fmt(scb.pps.cur, 2) + "</strong> (‘instruments entirely equity in nature’), summing fully- and partly-paid amounts. Both feed Net Worth (4.3). <em>Verify these are participating (equity-nature) — a purely non-participating / CCD-like instrument belongs in 1.2 or Section 3 Other Capital instead.</em>");
  if (cands.assetAdditions && cands.assetAdditions.srcLabel) infoBits.push("⚠ <strong>Additions to fixed assets ‘" + esc(cands.assetAdditions.srcLabel) + "’ — please verify.</strong> A PPE note usually has several movement tables (tangible, intangible, capital-work-in-progress) across many year columns, so the auto-read can pick the wrong table/year. Confirm it is the <strong>current-year</strong> additions from the main PPE (and intangibles) roll-forward, or set the source with the ⊕ picker.");
  if (rpt && (rpt.claims || rpt.liab)) infoBits.push("Related-party balances with <strong>" + esc(rpt.investor) + "</strong> → Section 3 Other Capital" + (rpt.liab ? " · 2.1 payables ₹" + fmt(rpt.liab.cur, 2) : "") + (rpt.claims ? " · 2.2 receivables ₹" + fmt(rpt.claims.cur, 2) : "") + " <em>(verify this is the non-resident direct investor)</em>.");
  if (faceValue) infoBits.push("Face value <strong>₹" + faceValue + "</strong> detected → number of shares computed automatically.");
  if (infoBits.length) body.appendChild(el("div", { class: "import-info" }, [el("div", { html: "✓ " + infoBits.join("<br>✓ ") })]));
  // Add a second workbook (e.g. a separate P&L) — merged with this one.
  var addInput = el("input", { type: "file", accept: ".xlsx,.xls,.xlsm", hidden: true });
  addInput.addEventListener("change", function () { var file = addInput.files[0]; if (!file) return; toast("Merging " + file.name + "…"); readWorkbook(file, function (wb2, name2) { runImport(f, mergeWorkbooks(wb, wb2), fileName + " + " + name2); }); });
  body.appendChild(el("div", { style: "margin-bottom:12px" }, [
    el("button", { class: "btn btn-ghost btn-sm", html: "＋ Add another file (e.g. separate P&amp;L)", onclick: function () { addInput.click(); } }), addInput
  ]));
  var scaleSel = el("select", { class: "f-select", style: "max-width:260px" });
  SCALES.forEach(function (s) { scaleSel.appendChild(el("option", { value: s.id, text: s.label, selected: s.id === defaultScale })); });
  body.appendChild(el("div", { class: "field", style: "margin-bottom:14px" }, [
    el("label", { text: "Workbook figures are in (converted to INR lakh):" }), scaleSel
  ]));
  var host = el("div"); body.appendChild(host);

  function mul() { return scaleById(scaleSel.value).mul; }
  // Multiplier for ONE source line: in a mixed-unit workbook use the line's own
  // sheet scale (so a crore note and a rupee statement each convert right);
  // otherwise the single global scale the user selected.
  function lineMul(L) { if (mixedUnit && L && L.scale && scaleById(L.scale)) return scaleById(L.scale).mul; return mul(); }
  function rawSum(key, yr) { var arr = sel[key] || [], any = false, s = 0; arr.forEach(function (i) { var L = allLines[i]; var c = L && L[yr]; if (c && c.v != null) { s += c.v; any = true; } }); return any ? s : null; }
  function inScaled(key, yr) { var arr = sel[key] || [], any = false, s = 0; arr.forEach(function (i) { var L = allLines[i]; var c = L && L[yr]; if (c && c.v != null) { s += c.v * lineMul(L); any = true; } }); return any ? round4(s) : null; }
  function fieldVals(row, yr) {
    if (row.kind === "calc") {
      var V = {}; ["totalRevenue", "exports", "totalExpenses", "depreciation", "assetAdditions", "imports", "3.2", "3.3", "3.4"].forEach(function (k) { V[k] = inScaled(k, yr); });
      var v = row.compute(V); return v == null ? null : round4(v);
    }
    if (row.noScale) { var raw = rawSum(row.input || row.t, yr); return raw == null ? (row.nilable ? 0 : null) : Math.round(raw); }
    var sv = inScaled(row.input || row.t, yr);
    return sv == null ? (row.nilable ? 0 : null) : sv;
  }

  // Searchable "choose line" combobox (native <select> has no filter, and the
  // financial-line list is long). Calls onChange({target:{value}}) like a select.
  function lineSelect(key, idxVal, onChange, placeholder) {
    var wrap = el("div", { class: "src-combo" });
    function labelOf(L) { return L.label + "  ·  " + fmt(L.cur.v, 0) + " (" + L.sheet.slice(0, 10) + "·" + L.cur.cell + ")"; }
    var cur = idxVal >= 0 ? allLines[idxVal] : null;
    var disp = el("input", { class: "src-combo-input", type: "text", readonly: true, placeholder: placeholder || "— choose line —" });
    disp.value = cur ? labelOf(cur) : "";
    var menu = el("div", { class: "src-combo-menu", hidden: true });
    var search = el("input", { class: "src-combo-search", type: "text", placeholder: "Type to search a line…" });
    var list = el("div", { class: "src-combo-list" });
    menu.appendChild(search); menu.appendChild(list); wrap.appendChild(disp); wrap.appendChild(menu);
    function pick(i) { close(); onChange({ target: { value: String(i) } }); }
    function draw(q) {
      list.innerHTML = ""; q = (q || "").toLowerCase(); var shown = 0;
      if (idxVal >= 0) list.appendChild(el("div", { class: "src-combo-item rm", text: "— remove this line —", onclick: function () { pick(-1); } }));
      for (var i = 0; i < allLines.length; i++) {
        var t = labelOf(allLines[i]);
        if (q && t.toLowerCase().indexOf(q) === -1) continue;
        if (shown >= 300) break; shown++;
        (function (idx, txt) { list.appendChild(el("div", { class: "src-combo-item" + (idx === idxVal ? " sel" : ""), text: txt, onclick: function () { pick(idx); } })); })(i, t);
      }
      if (!shown) list.appendChild(el("div", { class: "src-combo-empty", text: "No matching line" }));
    }
    function place() {
      var r = disp.getBoundingClientRect(), below = window.innerHeight - r.bottom;
      menu.style.left = r.left + "px"; menu.style.width = Math.max(r.width, 260) + "px";
      if (below < 300 && r.top > below) { menu.style.top = "auto"; menu.style.bottom = (window.innerHeight - r.top + 3) + "px"; }
      else { menu.style.bottom = "auto"; menu.style.top = (r.bottom + 3) + "px"; }
    }
    function onDocDown(e) { if (!wrap.contains(e.target) && !menu.contains(e.target)) close(); }
    function open() { if (!menu.hidden) return; menu.hidden = false; wrap.classList.add("open"); search.value = ""; draw(""); place(); document.addEventListener("mousedown", onDocDown, true); window.addEventListener("scroll", close, true); setTimeout(function () { search.focus(); }, 0); }
    function close() { if (menu.hidden) return; menu.hidden = true; wrap.classList.remove("open"); document.removeEventListener("mousedown", onDocDown, true); window.removeEventListener("scroll", close, true); }
    disp.addEventListener("mousedown", function (e) { e.preventDefault(); menu.hidden ? open() : close(); });
    search.addEventListener("input", function () { draw(search.value.trim()); });
    search.addEventListener("keydown", function (e) { if (e.key === "Escape") { close(); } else if (e.key === "Enter") { var it = list.querySelector(".src-combo-item:not(.rm)"); if (it) it.click(); } });
    return wrap;
  }
  function build() {
    host.innerHTML = "";
    IMPORT_MODEL.forEach(function (g) {
      host.appendChild(el("div", { class: "imp-group", text: g.group }));
      g.rows.forEach(function (row) {
        if (row.kind === "shares") { if (faceValue) host.appendChild(shareRow()); return; }
        host.appendChild(fieldRow(row));
      });
    });
  }
  function fieldRow(row) {
    var key = row.input || row.t;
    var curV = fieldVals(row, "cur"), prevV = fieldVals(row, "prev");
    var writable = !!row.t;
    // left: checkbox (writable) + label + hint/formula
    var left = el("div", { class: "imp-field" });
    if (writable) {
      var cb = el("input", { type: "checkbox", checked: apply[row.t] ? true : undefined });
      cb.addEventListener("change", function () { apply[row.t] = cb.checked; });
      left.appendChild(cb);
    } else left.appendChild(el("span", { class: "imp-nobox", text: "↳" }));
    var isSuggested = !!suggested[key] && (sel[key] || []).length > 0;
    var meta = el("div", null, [
      el("div", { class: "imp-label" }, [document.createTextNode(row.label), isSuggested ? el("span", { class: "imp-suggest", title: "Matched by similarity, not an exact rule — please confirm the line is correct, then tick the box to apply.", text: "≈ suggested — verify" }) : null]),
      el("div", { class: "imp-hint", text: row.kind === "calc" ? ("= " + row.formulaText) : (row.hint || "") })
    ]);
    left.appendChild(meta);
    // middle: source picker(s) — calc rows have no picker (computed from inputs)
    var mid = el("div", { class: "imp-src" });
    var count = (sel[key] || []).length;
    if (row.kind === "calc") {
      mid.appendChild(el("span", { class: "imp-calc", text: "calculated" }));
    } else if (count === 0) {
      // Nothing matched — auto-defaulted, no manual action needed. Show a
      // quiet status + a compact "set source" affordance (optional override).
      var status = row.nilable ? "auto: nil (no matching line)" : row.optional ? "not disclosed — optional" : "not found — pick a line";
      var placeholder = row.nilable ? "＋ set source (optional)" : row.optional ? "＋ add if disclosed" : "— choose line —";
      mid.appendChild(el("span", { class: "imp-status" + (row.nilable || row.optional ? "" : " req"), text: status }));
      var picker = lineSelect(key, -1, function (e) { var v = parseInt(e.target.value, 10); if (v >= 0) { sel[key].push(v); build(); } }, placeholder);
      if (!row.nilable && !row.optional) picker.classList.add("needs");
      mid.appendChild(picker);
    } else {
      (sel[key] || []).forEach(function (idx, pos) {
        mid.appendChild(lineSelect(key, idx, function (e) {
          var v = parseInt(e.target.value, 10);
          if (v < 0) sel[key].splice(pos, 1); else sel[key][pos] = v;
          build();
        }));
      });
      mid.appendChild(lineSelect(key, -1, function (e) {
        var v = parseInt(e.target.value, 10); if (v >= 0) { sel[key].push(v); build(); }
      }, "＋ add line (sum)"));
    }
    // right: values (previous first, then current — matching the FLA form/Excel)
    var right = el("div", { class: "imp-vals" }, [
      el("div", { class: "imp-v prev", text: prevV != null ? fmt(prevV, row.noScale ? 0 : 2) : "—" }),
      el("div", { class: "imp-v", text: curV != null ? fmt(curV, row.noScale ? 0 : 2) : "—" })
    ]);
    return el("div", { class: "imp-row" + (writable ? "" : " sub") + (isSuggested ? " suggested" : "") }, [left, mid, right]);
  }
  function shareRow() {
    var oneA = IMPORT_MODEL[0].rows[0]; // 1.1(a) equity capital
    var curV = sharesFor(fieldVals(oneA, "cur")), prevV = sharesFor(fieldVals(oneA, "prev"));
    var cb = el("input", { type: "checkbox", checked: applyShares ? true : undefined });
    cb.addEventListener("change", function () { applyShares = cb.checked; });
    return el("div", { class: "imp-row" }, [
      el("div", { class: "imp-field" }, [cb, el("div", null, [el("div", { class: "imp-label", text: "1.1(a) — Number of equity shares" }), el("div", { class: "imp-hint", text: "= equity capital ÷ ₹" + faceValue + " face value" })])]),
      el("div", { class: "imp-src" }, [el("span", { class: "imp-calc", text: "calculated" })]),
      el("div", { class: "imp-vals" }, [el("div", { class: "imp-v prev", text: prevV != null ? fmt(prevV, 0) : "—" }), el("div", { class: "imp-v", text: curV != null ? fmt(curV, 0) : "—" })])
    ]);
  }
  var colHead = el("div", { class: "imp-row head" }, [
    el("div", { class: "imp-field", text: "FLA field" }), el("div", { class: "imp-src", text: "Comes from (financial line)" }),
    el("div", { class: "imp-vals" }, [el("div", { class: "imp-v prev", text: "Previous" }), el("div", { class: "imp-v", text: "Current" })])
  ]);
  body.insertBefore(colHead, host);
  scaleSel.addEventListener("change", build);
  build();

  modal({
    title: "Review financials import — " + fileName, body: body, lg: true,
    buttons: [
      { label: "Cancel", class: "btn-ghost" },
      { label: "Apply", class: "btn-primary", onClick: function () {
        var n = 0, learned = 0;
        if (!f.src) f.src = {};
        IMPORT_MODEL.forEach(function (g) { g.rows.forEach(function (row) {
          if (!row.t || !apply[row.t]) return;
          var cur = fieldVals(row, "cur"), prev = fieldVals(row, "prev");
          var lines = (sel[row.input || row.t] || []).map(function (i) { return allLines[i]; });
          if (cur != null) { f.s2[row.t + ".amtCur"] = cur; f.src[row.t + ".amtCur"] = srcMeta(row, lines, "cur"); n++; }
          if (prev != null) { f.s2[row.t + ".amtPrev"] = prev; f.src[row.t + ".amtPrev"] = srcMeta(row, lines, "prev"); n++; }
          // learn only unambiguous single-line mappings
          if (row.kind !== "calc" && lines.length === 1) { learnMapping(f, lines[0].label, row.t, lines[0].sheet, fileName); learned++; }
        }); });
        // CCPS carries its own disclosed share count (Non-Participating Pref).
        if (ccps && apply["1.2"] && ccps.curShares != null && !has(f.s2["1.2.shCur"])) {
          f.s2["1.2.shCur"] = ccps.curShares;
          f.src["1.2.shCur"] = { file: fileName, sheet: ccps.sheet, cell: ccps.curSharesCell, label: "CCPS closing count", note: "Compulsorily convertible preference shares — closing count (reconciliation note)" };
          if (ccps.prevShares != null) f.s2["1.2.shPrev"] = ccps.prevShares;
          n++;
        }
        // Number of equity shares = 1.1(a) amount ÷ face value.
        if (faceValue && applyShares) {
          var oneA = IMPORT_MODEL[0].rows[0];
          var shCur = faceValue ? sharesFor(fieldVals(oneA, "cur")) : null, shPrev = faceValue ? sharesFor(fieldVals(oneA, "prev")) : null;
          var shNote = "Equity capital ÷ ₹" + faceValue + " face value", shNoteP = shNote;
          // Prefer the ACTUAL issued count read verbatim from the share-capital
          // note (exact for partly-paid and avoids amount÷face rounding). Falls
          // back to the amount-derived count only where the note doesn't state it.
          if (splitEquity && scb.equityShares != null) { shCur = scb.equityShares; shNote = "Number of equity shares issued (incl. partly-paid), from the share-capital note"; }
          if (eqCount && eqCount.cur != null) { shCur = eqCount.cur; shNote = "Actual number of equity shares from the share-capital note (not rounded)"; }
          if (eqCount && eqCount.prev != null) { shPrev = eqCount.prev; shNoteP = "Actual number of equity shares from the share-capital note (not rounded)"; }
          if (shCur != null) { f.s2["1.1a.shCur"] = shCur; f.src["1.1a.shCur"] = { file: fileName, derived: true, note: shNote }; n++; }
          if (shPrev != null) { f.s2["1.1a.shPrev"] = shPrev; f.src["1.1a.shPrev"] = { file: fileName, derived: true, note: shNoteP }; }
        }
        // Foreign shareholders → Section 3 FDI investors + Section 2 · 2.1.1 "Companies".
        if (applyFDI && shareholders.length) applyShareholders();
        // Related-party balances → Section 3 Other Capital (2.1 payables / 2.2 receivables).
        if (rpt) n += applyRelatedParty();
        // OFBV → Section 3 · 1.1 Liabilities to Direct Investor (Net Worth × NR %).
        n += ofbvAutoFill(f);
        f.lastImport = { file: fileName, at: Date.now() };
        recordImportVersion(f, fileName, n, rawBytes);
        touch(); save(); render();
        toast(n ? ("Applied " + n + " value(s)" + (learned ? " · learned " + learned + " mapping(s)" : "") + " — blue dots show the source") : "Nothing to apply", n ? "success" : "warn");
      } }
    ]
  });
  function srcMeta(row, lines, yr) {
    if (row.kind === "calc") {
      var parts = (row.parts || []).map(function (p) {
        var pl = (sel[p.key] || []).map(function (i) { return allLines[i]; });
        return {
          label: p.label, sign: p.sign, value: inScaled(p.key, yr),
          cells: pl.map(function (L) { return { sheet: L.sheet, cell: L[yr] ? L[yr].cell : "", derived: !!L.derived }; }),
          srcLabel: pl.map(function (L) { return L.label; }).join(" + ")
        };
      });
      return { file: fileName, derived: true, note: row.formulaText, parts: parts, result: fieldVals(row, yr) };
    }
    if (!lines.length) return { file: fileName, derived: true, note: "Defaulted to nil — no matching line found in the statements" };
    return { file: fileName, sheet: lines[0].sheet,
      cell: lines.map(function (L) { return L[yr] ? L[yr].cell : ""; }).filter(Boolean).join("+"),
      label: lines.map(function (L) { return L.label; }).join(" + "),
      raw: lines.reduce(function (s, L) { return s + (L[yr] ? L[yr].v : 0); }, 0),
      scale: row.noScale ? null : (mixedUnit && lines[0] && lines[0].scale ? lines[0].scale : scaleSel.value) };
  }
}
/* Clean floating-point noise WITHOUT rounding away real precision. Amounts are
   in INR lakh, where ₹1 = 0.00001 lakh (5 decimals), so a paid-up share capital
   of ₹1,72,575,696 is 1725.75696 lakh — keeping 6 decimals preserves it exactly
   (the old 4-decimal rounding turned it into 1725.757, i.e. off by a few rupees).
   Float noise only appears far beyond the 6th decimal, so it is still removed. */
function round4(n) { return Math.round(n * 1e6) / 1e6; }

/* provenance popup for a sourced cell */
function showSource(f, storeKey) {
  var s = (f.src || {})[storeKey];
  if (!s) return;
  var body = el("div");
  if (s.derived) {
    body.appendChild(kbBlock("Derived value", s.note || "Computed from other financial-statement figures during import."));
    if (s.parts && s.parts.length) {
      var wrap = el("div", { class: "kb-block" }, [el("h4", { text: "Calculation (INR lakh)" })]);
      var tbl = el("div", { class: "src-parts" });
      s.parts.forEach(function (p, i) {
        var op = p.sign < 0 ? "−" : (i === 0 ? "" : "+");
        var cellTxt = (p.cells || []).filter(function (c) { return c.cell; }).map(function (c) { return (c.sheet || "").slice(0, 12) + "·" + c.cell; }).join(" + ");
        if (!cellTxt) cellTxt = p.srcLabel || (p.value == null ? "nil (no line found)" : "derived");
        tbl.appendChild(el("div", { class: "src-part" }, [
          el("span", { class: "src-part-op", text: op }),
          el("span", { class: "src-part-label", text: p.label }),
          el("span", { class: "src-part-cell", text: cellTxt }),
          el("span", { class: "src-part-val", text: p.value == null ? "nil" : fmt(p.value, 2) })
        ]));
      });
      tbl.appendChild(el("div", { class: "src-part result" }, [
        el("span", { class: "src-part-op", text: "=" }),
        el("span", { class: "src-part-label", text: "Result" }),
        el("span", { class: "src-part-cell", text: "" }),
        el("span", { class: "src-part-val", text: s.result == null ? "—" : fmt(s.result, 2) })
      ]));
      wrap.appendChild(tbl);
      body.appendChild(wrap);
    }
    body.appendChild(kbBlock("File", s.file || ""));
  } else {
    body.appendChild(kbBlock("Source", "Financial statements — " + (s.file || "")));
    body.appendChild(kbBlock("Sheet", s.sheet || ""));
    body.appendChild(kbBlock("Cell", s.cell || ""));
    body.appendChild(kbBlock("Line item", "“" + (s.label || "") + "”"));
    if (s.raw != null) body.appendChild(kbBlock("Original value", s.scale ? (fmt(s.raw) + "  (scale: " + (scaleById(s.scale) ? scaleById(s.scale).label : s.scale) + ")") : (fmt(s.raw, 0) + "  (actual count — no conversion)")));
  }
  modal({ title: "Source traceability", body: body });
}

/* ---- drag & drop ------------------------------------------------- */
function wireDropTarget(zone, onFile) {
  ["dragenter", "dragover"].forEach(function (ev) { zone.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); zone.classList.add("drag"); }); });
  ["dragleave", "drop"].forEach(function (ev) { zone.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); zone.classList.remove("drag"); }); });
  zone.addEventListener("drop", function (e) {
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.(xlsx|xls|xlsm)$/i.test(file.name)) { toast("Drop an Excel workbook (.xlsx)", "warn"); return; }
    onFile(file);
  });
}
/* window-level drop: any Excel dropped while a filing is open imports into it */
function wireGlobalDrop() {
  var inner = el("div", { class: "drop-overlay-inner", html: "<div class='dz-ico'>⬆</div>Drop financials workbook to import" });
  var overlay = el("div", { class: "drop-overlay", hidden: true }, [inner]);
  document.body.appendChild(overlay);
  var depth = 0;
  window.addEventListener("dragenter", function (e) {
    if (!current) return;
    if (!(e.dataTransfer && Array.prototype.slice.call(e.dataTransfer.types || []).indexOf("Files") !== -1)) return;
    inner.innerHTML = "<div class='dz-ico'>⬆</div>" + (view === "s1" ? "Drop last year’s FLA workbook to carry Section 1 forward" : "Drop financials workbook to import");
    depth++; overlay.hidden = false;
  });
  window.addEventListener("dragleave", function () { if (!current) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener("dragover", function (e) { if (current) e.preventDefault(); });
  window.addEventListener("drop", function (e) {
    if (!current) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file || !/\.(xlsx|xls|xlsm)$/i.test(file.name)) return;
    var fRef = current, onS1 = view === "s1";
    readWorkbook(file, function (wb, name, bytes) { if (onS1) importSection1(fRef, wb, name); else runImport(fRef, wb, name, bytes); });
  });
}

/* ================================================================== *
 * Export
 * ================================================================== */
/* Export the filing as an Excel workbook that mirrors the firm's FLA
   template — four sheets (Section 1–4), End-March prev/cur columns,
   shares + amount for the capital blocks — ready to transcribe into FLAIR. */
/* ---- minimal styled .xlsx writer -------------------------------- *
   The bundled (community) SheetJS cannot WRITE cell styles, so the export
   came out plain. This tiny OOXML writer reproduces the firm's format:
   Calibri 11, bold titles/headers, thin borders round the table, merged
   "Shares in Actual"/"Amount in INR lakh" headers, comma number formats.
   Style indices (into cellXfs below): 1=bold title · 2=label · 3=bold label
   · 4=header · 5=shares(#,##0) · 6=amount(#,##0.0000) · 7=centre · 8=bold
   amount · 9=bold shares. */
var FLA_STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.0000"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color indexed="64"/></left><right style="thin"><color indexed="64"/></right><top style="thin"><color indexed="64"/></top><bottom style="thin"><color indexed="64"/></bottom><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="10">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left"/></xf>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
  '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' +
  '<xf numFmtId="3" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
function xlsxCol(c) { var s = ""; c++; while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = ((c - m - 1) / 26) | 0; } return s; }
function xesc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function sheetXml(sheet) {
  var rowsXml = "", maxc = 1;
  (sheet.rows || []).forEach(function (row, ri) {
    if (!row) return;
    var cells = "";
    row.forEach(function (cell, ci) {
      if (cell == null) return;
      if (ci > maxc) maxc = ci;
      var ref = xlsxCol(ci) + (ri + 1), sAttr = cell.s != null ? ' s="' + cell.s + '"' : "";
      if (cell.v == null || cell.v === "") cells += '<c r="' + ref + '"' + sAttr + '/>';
      else if (cell.t === "n") cells += '<c r="' + ref + '"' + sAttr + '><v>' + cell.v + '</v></c>';
      else cells += '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t xml:space="preserve">' + xesc(cell.v) + '</t></is></c>';
    });
    rowsXml += '<row r="' + (ri + 1) + '">' + cells + '</row>';
  });
  var colsXml = (sheet.cols && sheet.cols.length) ? '<cols>' + sheet.cols.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join("") + '</cols>' : "";
  var merges = (sheet.merges && sheet.merges.length) ? '<mergeCells count="' + sheet.merges.length + '">' + sheet.merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join("") + '</mergeCells>' : "";
  var dim = "A1:" + xlsxCol(maxc) + Math.max((sheet.rows || []).length, 1);
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="' + dim + '"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>' + colsXml + '<sheetData>' + rowsXml + '</sheetData>' + merges + '</worksheet>';
}
var _crcTab;
function crc32(u8) {
  if (!_crcTab) { _crcTab = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); _crcTab[n] = c >>> 0; } }
  var crc = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) crc = _crcTab[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) {
  var enc = new TextEncoder(), parts = [], central = [], offset = 0;
  function u16(n) { return [n & 255, (n >> 8) & 255]; }
  function u32(n) { return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]; }
  files.forEach(function (f) {
    var name = enc.encode(f.name), data = f.data, crc = crc32(data), len = data.length;
    var lh = new Uint8Array([].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(len), u32(len), u16(name.length), u16(0)));
    parts.push(lh, name, data);
    central.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(len), u32(len), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
    offset += lh.length + name.length + len;
  });
  var cdSize = 0; central.forEach(function (c) { cdSize += c.length; });
  var eocd = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
  var all = parts.concat(central, [eocd]), total = 0; all.forEach(function (a) { total += a.length; });
  var out = new Uint8Array(total), p = 0; all.forEach(function (a) { out.set(a, p); p += a.length; });
  return out;
}
function buildStyledXlsx(sheets) {
  var enc = new TextEncoder(), files = [];
  function add(name, str) { files.push({ name: name, data: enc.encode(str) }); }
  var ctSheets = sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join("");
  add("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + ctSheets + '</Types>');
  add("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  var sheetEntries = sheets.map(function (s, i) { return '<sheet name="' + xesc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join("");
  add("xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheetEntries + '</sheets></workbook>');
  var sheetRels = sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join("");
  add("xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheetRels + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  add("xl/styles.xml", FLA_STYLES_XML);
  sheets.forEach(function (s, i) { add("xl/worksheets/sheet" + (i + 1) + ".xml", sheetXml(s)); });
  return new Blob([makeZip(files)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
/* Build the 4 styled sheets (data + styling) that mirror the firm's FLA workbook. */
function exportExcelSheets(f) {
  var y = f.currentYearEnd || new Date().getFullYear();
  var ep = "End March " + (y - 1), ec = "End March " + y;
  var fp = "April - March " + (y - 1), fc = "April - March " + y;
  function numOrBlank(x) { return (x == null || x === "") ? "" : Number(round4(Number(x))); }
  function T(v, s) { return { v: v, t: "s", s: s == null ? 2 : s }; }         // text cell
  function N(v, s) { v = numOrBlank(v); return (v === "" || v == null) ? { s: s } : { v: v, t: "n", s: s }; } // number (blank keeps border)
  var sheets = [];

  // Section 1
  var r1 = [[T("Section 1 — Identification of the Indian Company", 1)], null];
  S1_FIELDS.forEach(function (fld, i) { r1.push([{ v: i + 1, t: "n", s: 7 }, T(fld.label, 2), T(f.s1[fld.id] != null ? String(f.s1[fld.id]) : "", 2)]); });
  sheets.push({ name: "Section 1", cols: [6, 54, 50], merges: [], rows: r1 });

  // Section 2
  var res = s2Resolver(f.s2 || {});
  function v2(id, col) { return res(id, col); }
  var r2 = [[T("Section 2 — Financial Details", 1)], null], m2 = [];
  S2_BLOCKS.forEach(function (b) {
    var cap = b.cols.length === 4;
    r2.push([T(b.title, 1)]);
    var h = r2.length; // 0-based index of the first header row
    if (cap) {
      r2.push([T("Item", 4), T("Shares in Actual", 4), { s: 4 }, T("Amount in INR lakh", 4), { s: 4 }]);
      r2.push([{ s: 4 }, T(ep, 4), T(ec, 4), T(ep, 4), T(ec, 4)]);
      m2.push("A" + (h + 1) + ":A" + (h + 2), "B" + (h + 1) + ":C" + (h + 1), "D" + (h + 1) + ":E" + (h + 1));
      b.rows.forEach(function (row) { var bo = row.kind === "calc"; var aS = row.integer ? (bo ? 9 : 5) : (bo ? 8 : 6); r2.push([T(row.label, bo ? 3 : 2), N(v2(row.id, "shPrev"), bo ? 9 : 5), N(v2(row.id, "shCur"), bo ? 9 : 5), N(v2(row.id, "amtPrev"), aS), N(v2(row.id, "amtCur"), aS)]); });
    } else {
      // A count block (e.g. employees "in actual numbers") is NOT an INR-lakh amount.
      var isCount = b.rows.some(function (r) { return r.integer; });
      r2.push([T("Item", 4), T(isCount ? "In actual numbers" : "Amount in INR lakh", 4), { s: 4 }]);
      r2.push([{ s: 4 }, T(fp, 4), T(fc, 4)]);
      m2.push("A" + (h + 1) + ":A" + (h + 2), "B" + (h + 1) + ":C" + (h + 1));
      b.rows.forEach(function (row) { var bo = row.kind === "calc"; var aS = row.integer ? (bo ? 9 : 5) : (bo ? 8 : 6); r2.push([T(row.label, bo ? 3 : 2), N(v2(row.id, "amtPrev"), aS), N(v2(row.id, "amtCur"), aS)]); });
    }
    r2.push(null);
  });
  sheets.push({ name: "Section 2", cols: [56, 16, 16, 16, 16], merges: m2, rows: r2 });

  // Sections 3 & 4
  [["Section 3", "s3", S3_PARTS, "Section 3 — Foreign Liabilities (FDI in India)"],
   ["Section 4", "s4", S4_PARTS, "Section 4 — Foreign Assets (Overseas Investment)"]].forEach(function (sec) {
    var store = f[sec[1]] || {}, rows = [[T(sec[3], 1)], [T(ec, 1)], null];
    sec[2].forEach(function (part) {
      if (part.type === "scalars") { if (part.title) rows.push([T(part.title, 1)]); part.fields.forEach(function (fld) { rows.push([T(fld.label, 2), T(store[fld.id] != null ? String(store[fld.id]) : "", 2)]); }); rows.push(null); }
      else if (part.type === "entities") {
        rows.push([T(part.title, 1)]);
        rows.push([T(part.die ? "Name of DIE" : "Name of the Non-Resident Investor", 4), T("Country", 4), T("% " + ep, 4), T("% " + ec, 4)]);
        (store[part.listKey] || []).forEach(function (e) { rows.push([T(e.name || "", 2), T(e.country || "", 7), N(e.pctPrev, 7), N(e.pctCur, 7)]); });
        rows.push(null);
      } else if (part.type === "capital") {
        var rr = blockResolver(store, part.block);
        rows.push([T(part.block.title, 1)]);
        rows.push([T(part.block.unit && /foreign currency/i.test(part.block.unit) ? "Item (Foreign Currency)" : "Type of Capital (INR Lakh)", 4), T(ep, 4), T(ec, 4)]);
        part.block.rows.forEach(function (row) {
          var bo = row.kind === "calc";
          var pv = row.kind === "calc" ? rr(row.id, "amtPrev") : store[part.block.id + "." + row.id + ".amtPrev"];
          var cv = row.kind === "calc" ? rr(row.id, "amtCur") : store[part.block.id + "." + row.id + ".amtCur"];
          rows.push([T(row.label, bo ? 3 : 2), N(pv, bo ? 8 : 6), N(cv, bo ? 8 : 6)]);
        });
        rows.push(null);
      }
    });
    sheets.push({ name: sec[0], cols: [58, 18, 18, 14], merges: [], rows: rows });
  });
  return sheets;
}
function exportExcel(f) {
  var y = f.currentYearEnd || new Date().getFullYear();
  var fn = "FLA information_" + (f.s1.name || "return").replace(/[^a-z0-9]+/gi, " ").trim() + "_FY " + (y - 1) + "-" + String(y).slice(2) + ".xlsx";
  try { saveBlob(buildStyledXlsx(exportExcelSheets(f)), fn); toast("Exported in FLA format — " + fn, "success"); }
  catch (e) { toast("Export failed: " + e.message, "error"); }
}
/* ================================================================== *
 * Global search — companies / filings only (KB has its own search)
 * ================================================================== */
function wireSearch() {
  var inp = $("#globalSearch"), box = $("#searchResults");
  inp.setAttribute("placeholder", "Search companies…");
  inp.addEventListener("input", function () {
    var q = inp.value.trim().toLowerCase();
    if (!q) { box.hidden = true; return; }
    var res = DB.filings.filter(function (f) {
      return (f.s1.name || "").toLowerCase().indexOf(q) !== -1 ||
        (f.s1.cin || "").toLowerCase().indexOf(q) !== -1 ||
        (f.s1.pan || "").toLowerCase().indexOf(q) !== -1;
    }).slice(0, 10);
    box.innerHTML = "";
    if (!res.length) { box.appendChild(el("div", { class: "sr-item", text: "No matching company" })); box.hidden = false; return; }
    res.forEach(function (f) {
      box.appendChild(el("div", { class: "sr-item", onclick: function () { openFiling(f); box.hidden = true; inp.value = ""; } },
        [document.createTextNode(f.s1.name || "(Unnamed company)"), el("small", { text: (f.s1.year || "FY " + f.currentYearEnd) + (f.s1.cin ? " · " + f.s1.cin : "") })]));
    });
    box.hidden = false;
  });
  inp.addEventListener("blur", function () { setTimeout(function () { box.hidden = true; }, 180); });
}

/* ================================================================== *
 * Persistence helpers
 * ================================================================== */
var saveTimer = null;
function touch(light) {
  if (current) current.updatedAt = Date.now();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () { save(); }, 250);
  if (!light) updateNavBadges();
}
function updateNavBadges() { if (current && view !== "list") renderNav(); }

/* ================================================================== *
 * Boot
 * ================================================================== */
function applyTheme() { document.body.setAttribute("data-theme", UI.theme || "light"); $("#themeToggle").innerHTML = UI.theme === "dark" ? "&#9728;" : "&#9790;"; }
function boot() {
  load(); loadUI(); loadKBUser(); applyTheme();
  if (DB.filings && DB.filings.length) backupDB(true);   // snapshot the loaded state up front
  pushUndo();                                            // seed undo history with the loaded state
  document.addEventListener("keydown", function (e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    var k = (e.key || "").toLowerCase();
    if (k === "z" && !e.shiftKey) { e.preventDefault(); undoRestore(-1); }
    else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); undoRestore(1); }
  });
  $("#themeToggle").addEventListener("click", function () { UI.theme = UI.theme === "dark" ? "light" : "dark"; saveUI(); applyTheme(); });
  function goHome() { current = null; view = "list"; $("#sidebar").classList.remove("open"); render(); }
  $("#backToListBtn").addEventListener("click", goHome);
  $("#brandHome").addEventListener("click", goHome);
  $("#resetBtn").addEventListener("click", function () {
    modal({ title: "Reset all data?", body: "<p>This erases every FLA filing stored in this browser. Export a backup first if needed.</p>",
      buttons: [{ label: "Cancel", class: "btn-ghost" }, { label: "Erase everything", class: "btn-danger", onClick: function () { DB = { filings: [] }; save(); current = null; view = "list"; render(); toast("All data erased"); } }] });
  });
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalOverlay").addEventListener("click", function (e) { if (e.target === $("#modalOverlay")) closeModal(); });
  $("#menuToggle").addEventListener("click", function () { $("#sidebar").classList.toggle("open"); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeModal(); });
  wireSearch();
  wireGlobalDrop();
  render();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

/* internal hook exposing internals for the self-test suite (selftest.js) */
window.__fla = {
  current: function () { return current; }, setCurrent: function (f) { current = f; },
  DB: function () { return DB; }, snapshot: function () { return JSON.stringify(DB); }, restore: function (s) { DB = JSON.parse(s); },
  save: save, load: load, render: render, go: go, goToField: goToField, focusField: focusField, openFiling: openFiling, newFiling: newFiling,
  s2Resolver: s2Resolver, blockResolver: blockResolver, validateAll: validateAll,
  missingItems: missingItems, completeness: completeness, yearLabels: yearLabels,
  classifySheets: classifySheets, extractCandidates: extractCandidates, detectScale: detectScale,
  rowAmounts: rowAmounts, extractShares: extractShares, extractUnmapped: extractUnmapped, derivedRows: derivedRows,
  toNum: toNum, round4: round4, findPeriodColumns: findPeriodColumns, parsePeriodYear: parsePeriodYear, extractRetainedEarnings: extractRetainedEarnings,
  extractFaceValue: extractFaceValue, extractForeignOutflow: extractForeignOutflow, extractShareholders: extractShareholders, extractCCPS: extractCCPS, extractShareCapitalBreakdown: extractShareCapitalBreakdown, extractEquityShareCount: extractEquityShareCount, extractAssetAdditions: extractAssetAdditions, extractRelatedPartyBalances: extractRelatedPartyBalances, guessCountry: guessCountry, looksForeign: looksForeign, mergeWorkbooks: mergeWorkbooks, exportExcel: exportExcel, exportExcelSheets: exportExcelSheets, buildStyledXlsx: buildStyledXlsx,
  learnMapping: learnMapping, effectiveMap: effectiveMap, globalMap: globalMap, companyKey: companyKey,
  normLabel: normLabel, forgetMapping: forgetMapping, shiftYear: shiftYear, shiftEntities: shiftEntities, deriveFromCIN: deriveFromCIN,
  extractSection1: extractSection1, importSection1: importSection1, mapS1Value: mapS1Value,
  runImport: runImport, repairZip: repairZip, findCapBlock: findCapBlock, effectiveKB: effectiveKB, schemaKbCards: schemaKbCards, showSource: showSource,
  fuzzyGuess: fuzzyGuess, gatherLines: gatherLines, openFieldSourcePicker: openFieldSourcePicker, loadLatestImportWb: loadLatestImportWb, loadOdiWb: loadOdiWb, recordOdiImport: recordOdiImport, runOdiImport: runOdiImport,
  extractForeignEarnings: extractForeignEarnings, extractForeignOutflow: extractForeignOutflow, extractDieEquity: extractDieEquity,
  parsePeriodYear: parsePeriodYear, parsePeriodMonth: parsePeriodMonth, excelSerialYM: excelSerialYM,
  backupDB: backupDB, listBackups: listBackups, restoreBackup: restoreBackup, setBackup: function (on) { _bkOff = !on; },
  undoRestore: undoRestore, pushUndo: pushUndo,
  extractCompliances: extractCompliances, reviewKbPdf: reviewKbPdf, KBUser: function () { return KBUser; },
  idbGet: idbGet, idbPut: idbPut, idbDel: idbDel, recordImportVersion: recordImportVersion,
  ofbvCompute: ofbvCompute, ofbvAutoFill: ofbvAutoFill,
  ensureFlair: ensureFlair, flairMap: flairMap, flairLetterText: flairLetterText, flairChangeLines: flairChangeLines, flairFileName: flairFileName,
  parseAckPdf: parseAckPdf, letterDocHtml: letterDocHtml, readPdfText: readPdfText,
  schema: { S1_FIELDS: S1_FIELDS, S2_BLOCKS: S2_BLOCKS, S3_PARTS: S3_PARTS, S4_PARTS: S4_PARTS }
};

})();
