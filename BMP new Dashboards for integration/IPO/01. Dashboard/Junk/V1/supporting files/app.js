/* =====================================================================
   BMP & Co. LLP — IPO Due-Diligence Dashboard
   Tracks the documents requisitioned from an IPO client for each PCS
   certificate (AoA, Companies Act compliance, corporate governance,
   ESOP, share-capital build-up), their receipt status, ageing and the
   readiness of each certificate.

   Seeded from "PCS_Certificate_DD_Tracker.xlsx" (5 certificates,
   35 requisition items). Fully offline — localStorage only.
   ===================================================================== */
(function () {
"use strict";

var LSKEY = "bmp_ipo_v1";

/* ---------------- utils ---------------- */
function $(s, r) { return (r || document).querySelector(s); }
function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function uid() { return "id" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function todayISO() {
  var d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function fmtDate(iso) {
  if (!iso) return "—";
  var p = String(iso).split("-");
  if (p.length !== 3) return String(iso);
  return p[2] + "/" + p[1] + "/" + p[0];
}
function fmtLong(iso) {
  if (!iso) return "";
  var M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var p = String(iso).split("-");
  if (p.length !== 3) return String(iso);
  return String(+p[2]) + " " + M[+p[1] - 1] + " " + p[0];
}
function daysSince(iso) {
  if (!iso) return null;
  var p = String(iso).split("-");
  if (p.length !== 3) return null;
  var a = Date.UTC(+p[0], +p[1] - 1, +p[2]);
  var n = new Date(), b = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
  return Math.round((b - a) / 86400000);
}
function pct(a, b) { return b > 0 ? Math.round((a / b) * 100) : 0; }
function wrap(text, width, indent) {
  var words = String(text).split(/\s+/), lines = [], cur = "";
  for (var i = 0; i < words.length; i++) {
    if (!cur.length) { cur = words[i]; }
    else if ((cur + " " + words[i]).length <= width) { cur += " " + words[i]; }
    else { lines.push(cur); cur = words[i]; }
  }
  if (cur.length) lines.push(cur);
  return lines.map(function (l, i) { return (i === 0 ? "" : indent) + l; }).join("\n");
}

/* ---------------- statuses ---------------- */
var STATUS = [
  { key: "pending",  label: "Pending",            xl: "Pending" },
  { key: "partial",  label: "Partially received", xl: "Partially Received" },
  { key: "received", label: "Received",           xl: "Received" },
  { key: "na",       label: "Not applicable",     xl: "Not Applicable" }
];
function stLabel(k) { for (var i = 0; i < STATUS.length; i++) if (STATUS[i].key === k) return STATUS[i].label; return k; }
function stXl(k) { for (var i = 0; i < STATUS.length; i++) if (STATUS[i].key === k) return STATUS[i].xl; return k; }
function stFromText(t) {
  var s = String(t || "").toLowerCase().trim();
  if (/^partial/.test(s)) return "partial";
  if (/^received/.test(s) || s === "yes" || s === "done") return "received";
  if (/^not\s*applicable/.test(s) || s === "na" || s === "n.a." || s === "n/a") return "na";
  return "pending";
}

/* ---------------- input rules (CIN, e-mail, dates) ----------------
   Basic sanity checks so a mis-keyed CIN or an impossible date is caught
   at entry rather than showing up on a certificate.                     */
var CIN_RE = /^([LU])(\d{5})([A-Z]{2})(\d{4})([A-Z]{3})(\d{6})$/;
var CIN_STATE = { AP:1, AR:1, AS:1, BR:1, CG:1, CH:1, DL:1, DN:1, GA:1, GJ:1, HP:1, HR:1, JH:1, JK:1, KA:1, KL:1,
  LD:1, MH:1, ML:1, MN:1, MP:1, MZ:1, NL:1, OD:1, OR:1, PB:1, PY:1, RJ:1, SK:1, TG:1, TN:1, TR:1, TS:1, UK:1, UP:1, UR:1, WB:1, AN:1 };
var CIN_TYPES = { PTC:"Private company", PLC:"Public company", OPC:"One Person Company", FTC:"Subsidiary of a foreign company",
  GOI:"Government of India company", SGC:"State Government company", GAP:"General association (public)",
  GAT:"General association (private)", NPL:"Section 8 company", ULL:"Unlimited liability (public)", ULT:"Unlimited liability (private)" };
function cinInfo(cin) {
  var m = CIN_RE.exec(String(cin || "").trim().toUpperCase());
  if (!m) return null;
  return { listed: m[1] === "L", state: m[3], year: +m[4], code: m[5], type: CIN_TYPES[m[5]] || m[5] };
}
/* → {level:"ok"|"warn"|"err", text} or null when the field is empty */
function cinCheck(cin) {
  var v = String(cin || "").trim().toUpperCase();
  if (!v) return null;
  if (v.length !== 21) return { level: "err", text: "A CIN is 21 characters — this has " + v.length + ". Example: U74999KA2015PTC067890" };
  var i = cinInfo(v);
  if (!i) return { level: "err", text: "That is not a valid CIN. Expected L/U + 5 digits + state + year + company type + 6 digits, e.g. U74999KA2015PTC067890" };
  var notes = [], level = "ok";
  if (!CIN_STATE[i.state]) { notes.push("“" + i.state + "” is not a standard ROC state code"); level = "warn"; }
  var yr = new Date().getFullYear();
  if (i.year > yr || i.year < 1857) { notes.push("the incorporation year " + i.year + " looks wrong"); level = "warn"; }
  if (i.listed) { notes.push("this CIN says the company is already listed — check it is the right entity"); level = "warn"; }
  if (level === "ok") return { level: "ok", text: i.type + " · " + i.state + " · incorporated " + i.year };
  return { level: "warn", text: i.type + " · " + i.state + " · " + notes.join("; ") };
}
function emailCheck(v) {
  v = String(v || "").trim();
  if (!v) return null;
  if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(v)) return { level: "err", text: "That does not look like an e-mail address" };
  return null;
}
function futureCheck(iso, label) {
  if (!iso) return null;
  var d = daysSince(iso);
  if (d != null && d < 0) return { level: "warn", text: label + " is in the future" };
  return null;
}
/* every rule for the engagement form, in one place */
function engChecks(v) {
  var out = {};
  var c = cinCheck(v.cin); if (c) out.e_cin = c;
  var e = emailCheck(v.contactEmail); if (e) out.e_cmail = e;
  var f = futureCheck(v.requestedOn, "The requisition date"); if (f) out.e_req = f;
  if (v.requestedOn && v.targetDate && v.targetDate < v.requestedOn)
    out.e_target = { level: "err", text: "The filing target is before the requisition date" };
  return out;
}
function msgHtml(chk) {
  if (!chk) return "";
  var cls = chk.level === "err" ? "field-msg" : (chk.level === "warn" ? "field-msg warn" : "field-msg ok");
  var ico = chk.level === "err" ? "&#9888;" : (chk.level === "warn" ? "&#9888;" : "&#10003;");
  return '<div class="' + cls + '">' + ico + " " + esc(chk.text) + "</div>";
}

/* ---------------- the PCS certificate requisition master ----------------
   Straight from the firm's tracker workbook. A new engagement starts
   from this list; items can be added or removed per company.          */
var SEED = [
  { code: "A", title: "Certificate on Articles of Association (AoA)", items: [
    "Certified copy of the Memorandum of Association (MoA) and Articles of Association (AoA) of the Company, as amended to date.",
    "Certified copies of the board resolution(s) approving the AoA and any subsequent amendments thereto.",
    "Certified copies of the shareholders’ (special) resolution(s) approving the AoA and amendments, together with the notice and explanatory statement.",
    "Copies of relevant RoC form filings (e.g., Form MGT-14) and payment challans in relation to adoption of / alterations to the AoA."
  ]},
  { code: "B", title: "Certificate on Compliance with the Companies Act, 2013", items: [
    "Minutes of all board meetings, committee meetings and general meetings (AGMs/EGMs) held since incorporation up to date.",
    "Copies of all statutory forms filed with the Registrar of Companies (RoC) since incorporation, together with acknowledgements/challans.",
    "Statutory registers maintained under the Companies Act (register of members, register of directors and KMP, register of charges, register of contracts, etc.) since incorporation.",
    "Audited financial statements of the Company since incorporation.",
    "Details of any penalty, show-cause notice or instance of non-compliance under the Companies Act since incorporation, together with current status/remedial action taken, if any."
  ]},
  { code: "C", title: "Certificate on Corporate Governance", items: [
    "Register of Directors, Key Managerial Personnel (KMP) and Senior Management, and their shareholding in the Company.",
    "Register of contracts / related-party transactions and other bodies corporate in which directors are interested.",
    "Independence declarations from independent directors and disclosure-of-interest forms (e.g., Form MBP-1 / DIR-8) from all directors.",
    "Details of related-party transactions, including evidence of audit committee and shareholder approvals obtained, as applicable.",
    "Details of credit ratings obtained by the Company, if any.",
    "Relevant RoC filings pertaining to appointment/cessation of directors and constitution of Board committees (e.g., Form DIR-12)."
  ]},
  { code: "D", title: "Certificate on Employee Stock Option Scheme (ESOP)", items: [
    "Copy of the ESOP scheme document(s), as amended from time to time.",
    "Certified copies of board resolutions approving the ESOP scheme and any amendments thereto.",
    "Certified copies of shareholders’ (special) resolutions approving the ESOP scheme and amendments, together with the notice and explanatory statement.",
    "Grant letters issued to employees under the ESOP scheme.",
    "Employee-wise details of options granted, vested, exercised, forfeited and lapsed.",
    "Independent valuer’s report on the fair value of options granted.",
    "Register maintained by the Company for tracking issuance of options.",
    "Relevant RoC filings (e.g., Form PAS-3) in relation to allotment of shares pursuant to exercise of options.",
    "Confirmation that no options have been granted to promoters or members of the promoter group."
  ]},
  { code: "E", title: "Certificate on Share Capital Build-up", items: [
    "Certified copies of board and shareholders’ resolutions for all issuances and allotments of shares since incorporation.",
    "Register of members and other statutory registers relevant to share capital.",
    "Return of allotment (Form PAS-3) and other relevant RoC filings and challans since incorporation.",
    "Copies of the Memorandum and Articles of Association, as amended, applicable at the time of each issuance.",
    "Bank statements / ledgers evidencing receipt of share application / consideration money.",
    "Depository statements and BENPOS statement(s) as of the relevant dates.",
    "Share transfer forms and DIS slips for all transfers of shares, including transfers by/to promoters, promoter group and selling shareholders.",
    "Demat statements of the promoters and selling shareholders.",
    "Details and documents relating to foreign investment filings (Form FC-GPR, FIRC, Form FC-TRS), as applicable.",
    "Annual returns filed with the RoC for every financial year since incorporation.",
    "Details and supporting documents for any bonus issue, buy-back or other corporate action affecting share capital."
  ]}
];
function seedSections() {
  return SEED.map(function (s) {
    return {
      code: s.code, title: s.title,
      items: s.items.map(function (t, i) {
        return { id: uid(), no: i + 1, text: t, status: "pending", dateReceived: "", remarks: "", requestedOn: "", reqLog: [], flag: false, updatedAt: "" };
      })
    };
  });
}

/* ---------------- state ---------------- */
function blank() { return { engagements: [], settings: { theme: "light", engId: "" } }; }
function normalise(s) {
  s = s || {};
  s.engagements = s.engagements || [];
  s.settings = s.settings || {};
  if (!s.settings.theme) s.settings.theme = "light";
  if (!("engId" in s.settings)) s.settings.engId = "";
  s.engagements.forEach(function (e) {
    e.id = e.id || uid();
    e.sections = e.sections || [];
    e.sections.forEach(function (sec) {
      sec.items = sec.items || [];
      sec.items.forEach(function (it, i) {
        it.id = it.id || uid();
        it.no = it.no || i + 1;
        if (!it.status) it.status = "pending";
        it.dateReceived = it.dateReceived || "";
        it.remarks = it.remarks || "";
        it.requestedOn = it.requestedOn || "";
        it.reqLog = Array.isArray(it.reqLog) ? it.reqLog : [];   /* earlier request dates, oldest first */
        it.flag = !!it.flag;
      });
    });
  });
  /* engId empty = no client open (the engagement list is the home screen) */
  if (s.settings.engId && !s.engagements.some(function (e) { return e.id === s.settings.engId; })) s.settings.engId = "";
  return s;
}
function load() {
  try {
    var raw = localStorage.getItem(LSKEY);
    if (!raw) return blank();
    return normalise(JSON.parse(raw));
  } catch (e) { return blank(); }
}
function save() {
  try { localStorage.setItem(LSKEY, JSON.stringify(state)); return true; }
  catch (e) { toast("Could not save (storage full?)", "error"); return false; }
}
var state = load();
var curView = "overview";
var filter = { status: "all", q: "" };

function curEng() {
  if (!state.settings.engId) return null;
  for (var i = 0; i < state.engagements.length; i++) if (state.engagements[i].id === state.settings.engId) return state.engagements[i];
  return null;
}
function findItem(eng, itemId) {
  for (var i = 0; i < eng.sections.length; i++) {
    var sec = eng.sections[i];
    for (var j = 0; j < sec.items.length; j++) if (sec.items[j].id === itemId) return { sec: sec, item: sec.items[j], si: i, ii: j };
  }
  return null;
}

/* ---------------- derivations ---------------- */
function countItems(list) {
  var c = { total: 0, received: 0, partial: 0, pending: 0, na: 0 };
  list.forEach(function (it) { c.total++; c[it.status] = (c[it.status] || 0) + 1; });
  c.live = c.total - c.na;                       /* items that actually apply */
  c.outstanding = c.pending + c.partial;
  c.pc = pct(c.received, c.live);                /* completion of applicable items */
  return c;
}
function secCount(sec) { return countItems(sec.items); }
function engItems(eng) {
  var out = [];
  (eng.sections || []).forEach(function (sec) {
    sec.items.forEach(function (it) { out.push({ sec: sec, item: it }); });
  });
  return out;
}
function engCount(eng) { return countItems(engItems(eng).map(function (r) { return r.item; })); }
function itemRef(sec, it) { return sec.code + String(it.no); }
function itemAge(eng, it) {
  var from = it.requestedOn || eng.requestedOn || "";
  if (!from) return null;
  if (it.status === "received" || it.status === "na") return null;
  var d = daysSince(from);
  return d == null || d < 0 ? null : d;   /* a request dated in the future has no ageing yet */
}
function ageChip(d) {
  if (d == null) return "";
  var cls = d >= 21 ? "age-bad" : (d >= 10 ? "age-warn" : "age-ok");
  return '<span class="age-chip ' + cls + '">' + d + "d</span>";
}
/* certificate readiness: every applicable item received */
function certState(sec) {
  var c = secCount(sec);
  if (c.live === 0) return "na";
  if (c.received === c.live) return "ready";
  if (c.pc >= 60) return "near";
  return "block";
}

/* ---------------- views ---------------- */
/* Two levels, like the firm's other dashboards: the engagement (client) list
   is home; opening a client reveals its workspace and the exit button.     */
var CLIENT_VIEWS = ["overview", "tracker", "certs", "followups"];
var NAV_HOME = [
  ["engagements", "⌂", "IPO engagements"],
  ["guide",       "ℹ", "How it works"]
];
var NAV_CLIENT = [
  ["overview",  "▦", "Overview"],
  ["tracker",   "☑", "Requisition tracker"],
  ["certs",     "✓", "Certificate readiness"],
  ["followups", "↻", "Follow-ups & requests"]
];
function openEngagement(id) {
  state.settings.engId = id;
  curView = "overview";
  filter = { status: "all", q: "" };
  save(); render();
}
function exitClient() {
  state.settings.engId = "";
  curView = "engagements";
  filter = { status: "all", q: "" };
  $("#sidebar").classList.remove("open");
  save(); render();
}
function navBtn(n, badge) {
  return '<button class="nav-item' + (curView === n[0] ? " active" : "") + '" data-view="' + n[0] + '">' +
    '<span class="nav-ico">' + n[1] + "</span>" + n[2] + (badge || "") + "</button>";
}
function renderNav() {
  var eng = curEng();
  var c = eng ? engCount(eng) : null;
  /* at the list level the engagement list is the first nav item; inside a client
     the "Exit client" button is the single way back, so it is not repeated here */
  var html = eng ? "" : navBtn(NAV_HOME[0], state.engagements.length ? '<span class="nav-badge ok">' + state.engagements.length + "</span>" : "");
  if (eng) {
    html += '<div class="nav-section-label">' + esc(eng.name) + "</div>";
    html += NAV_CLIENT.map(function (n) {
      var badge = "";
      if (n[0] === "followups" && c.outstanding) badge = '<span class="nav-badge warn">' + c.outstanding + "</span>";
      if (n[0] === "certs") {
        var ready = eng.sections.filter(function (s) { return certState(s) === "ready"; }).length;
        if (ready) badge = '<span class="nav-badge ok">' + ready + "</span>";
      }
      return navBtn(n, badge);
    }).join("");
    html += '<div class="nav-section-label">Reference</div>';
  }
  html += navBtn(NAV_HOME[1]);
  $("#mainNav").innerHTML = html;
  $$("#mainNav .nav-item").forEach(function (b) {
    b.onclick = function () { curView = b.getAttribute("data-view"); render(); };
  });
  $("#exitClient").hidden = !eng;
}
function renderEngSelect() {
  var sel = $("#engSelect"), eng = curEng();
  sel.hidden = !eng || state.engagements.length < 2;   /* only useful when there is something to switch to */
  if (sel.hidden) return;
  sel.innerHTML = state.engagements.map(function (e) {
    return '<option value="' + e.id + '"' + (e.id === state.settings.engId ? " selected" : "") + ">" + esc(e.name) + "</option>";
  }).join("");
}
function render() {
  document.body.setAttribute("data-theme", state.settings.theme);
  /* a client-scoped view needs a client — otherwise fall back to the list */
  if (CLIENT_VIEWS.indexOf(curView) !== -1 && !curEng()) curView = "engagements";
  renderNav();
  renderEngSelect();
  var titles = {
    overview: "Overview", tracker: "Requisition tracker", certs: "Certificate readiness",
    followups: "Follow-ups & requests", engagements: "IPO engagements", guide: "How it works"
  };
  $("#viewTitle").textContent = titles[curView] || "";
  var host = $("#viewContainer");
  host.scrollTop = 0;
  if (curView === "overview") renderOverview(host);
  else if (curView === "tracker") renderTracker(host);
  else if (curView === "certs") renderCerts(host);
  else if (curView === "followups") renderFollowups(host);
  else if (curView === "engagements") renderEngagements(host);
  else renderGuide(host);
  wireCommon(host);
}
function wireCommon(host) {
  $$("[data-go]", host).forEach(function (b) {
    b.onclick = function () { curView = b.getAttribute("data-go"); render(); };
  });
  $$("[data-open-eng]", host).forEach(function (b) {
    b.onclick = function () { openEngagement(b.getAttribute("data-open-eng")); };
  });
  $$("[data-new-eng]", host).forEach(function (b) { b.onclick = function () { engModal(null); }; });
  $$("[data-import]", host).forEach(function (b) { b.onclick = pickWorkbook; });
}
function emptyState(msg) {
  return '<div class="empty-state">' +
    '<div class="es-ico">▤</div><h3>' + esc(msg) + "</h3>" +
    '<p>Start an IPO engagement — the 35 standard PCS requisition items are created for you.</p>' +
    '<div class="row-gap" style="justify-content:center;margin-top:14px">' +
      '<button class="btn btn-primary" data-new-eng>+ New IPO engagement</button>' +
      '<button class="btn btn-ghost" data-import>&#8679; Import tracker workbook</button>' +
    "</div></div>";
}

/* ---------------- view: overview ---------------- */
function renderOverview(host) {
  if (!state.engagements.length) { host.innerHTML = emptyState("No IPO engagement yet"); return; }
  var eng = curEng(), c = engCount(eng);
  var chase = engItems(eng).filter(function (r) { return r.item.status === "pending" || r.item.status === "partial"; })
    .map(function (r) { return { ref: itemRef(r.sec, r.item), sec: r.sec, item: r.item, age: itemAge(eng, r.item) }; })
    .sort(function (a, b) { return (b.age == null ? -1 : b.age) - (a.age == null ? -1 : a.age); })
    .slice(0, 6);

  var deg = { received: c.live ? (c.received / c.live) * 360 : 0, partial: c.live ? (c.partial / c.live) * 360 : 0 };
  var g1 = deg.received, g2 = deg.received + deg.partial;
  var ring = "background: conic-gradient(var(--green) 0deg " + g1.toFixed(1) + "deg, var(--amber) " + g1.toFixed(1) +
    "deg " + g2.toFixed(1) + "deg, var(--grey-200) " + g2.toFixed(1) + "deg 360deg);";

  var html = '<div class="page-head"><div>' +
      "<h2>" + esc(eng.name) + "</h2>" +
      "<p>" + (eng.cin ? esc(eng.cin) + " &middot; " : "") +
      (eng.requestedOn ? "Requisition issued " + fmtDate(eng.requestedOn) : "Requisition date not set") +
      (eng.targetDate ? " &middot; DRHP target " + fmtDate(eng.targetDate) : "") + "</p></div>" +
    '<button class="btn btn-primary btn-sm" data-go="tracker">Open tracker</button></div>';

  html += '<div class="stat-grid">' +
    stat("Requisition items", c.total, (c.na ? c.na + " marked not applicable" : "across " + eng.sections.length + " certificates")) +
    stat("Received", c.received, c.live + " applicable", "s-received") +
    stat("Partially received", c.partial, "need the balance", "s-partial") +
    stat("Still pending", c.pending, c.outstanding + " outstanding in total", "s-pending") +
    '<div class="stat"><div class="st-label">Completion</div><div class="st-value">' + c.pc + '%</div>' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + c.pc + '%"></div></div></div>' +
    "</div>";

  html += '<div class="ov-split">';

  /* left: certificate readiness */
  html += '<div class="card card-pad"><div class="sec-head">' +
    "<div><h3>Certificate readiness</h3><p>A certificate can be issued once every applicable item is in.</p></div></div>";
  html += '<div class="cert-lines">' + eng.sections.map(function (sec) {
    var sc = secCount(sec), st = certState(sec);
    var note = st === "ready" ? "Ready to issue"
      : st === "na" ? "Nothing applicable"
      : sc.outstanding + " outstanding" + (sc.na ? " &middot; " + sc.na + " N.A." : "");
    return '<div class="eng-row is-' + st + '" data-cert="' + sec.code + '">' +
      '<div class="er-name">' + esc(sec.code + ". " + sec.title) + "<small>" + note + "</small></div>" +
      '<div class="er-bar"><i style="width:' + sc.pc + '%"></i></div>' +
      '<div class="er-pc">' + sc.pc + "%</div></div>";
  }).join("") + "</div></div>";

  /* right: status mix (stretches to the same height as the card beside it) */
  html += '<div class="card card-pad"><div class="sec-head">' +
    "<div><h3>Status mix</h3><p>Across all " + c.total + " requisition items.</p></div></div>" +
    '<div class="donut"><div class="donut-ring" style="' + ring + '"><i>' + c.pc + "%</i></div>" +
    '<div class="legend">' +
      legend("var(--green)", "Received", c.received) +
      legend("var(--amber)", "Partially received", c.partial) +
      legend("var(--grey-300)", "Pending", c.pending) +
      legend("var(--grey-100)", "Not applicable", c.na) +
    "</div></div></div></div>";

  /* full width: the chase list has room to breathe, so every row is one line */
  html += '<div class="card card-pad ov-wide"><div class="sec-head">' +
    "<div><h3>Longest outstanding</h3><p>Oldest unanswered requests first.</p></div>" +
    '<button class="btn btn-ghost btn-sm" data-go="followups">All follow-ups</button></div>';
  if (!chase.length) html += '<p class="muted" style="margin:0">Nothing outstanding — every applicable item is in.</p>';
  else html += '<table class="fu-table compact"><tbody>' + chase.map(function (r) {
    return '<tr><td class="fu-refcell"><span class="fu-ref">' + r.ref + "</span></td>" +
      '<td class="fu-doc"><span class="fu-doc-t">' + esc(r.item.text) + "</span>" +
      '<span class="fu-cert">' + esc(r.sec.title) + "</span></td>" +
      '<td class="fu-st">' + statusPill(r.item.status) + " " + ageChip(r.age) + "</td></tr>";
  }).join("") + "</tbody></table>";
  html += "</div>";

  host.innerHTML = html;
  $$("[data-cert]", host).forEach(function (el) {
    el.onclick = function () { curView = "certs"; render(); };
  });
}
function stat(label, value, sub, cls) {
  return '<div class="stat ' + (cls || "") + '"><div class="st-label">' + esc(label) + "</div>" +
    '<div class="st-value">' + value + "</div>" +
    (sub ? '<div class="st-sub">' + esc(sub) + "</div>" : "") + "</div>";
}
function legend(color, label, n) {
  return "<span><em style=\"background:" + color + '"></em>' + esc(label) + "<b>" + n + "</b></span>";
}
function statusPill(k) { return '<span class="pill st-' + k + '">' + esc(stLabel(k)) + "</span>"; }

/* ---------------- view: requisition tracker ---------------- */
function renderTracker(host) {
  if (!state.engagements.length) { host.innerHTML = emptyState("No IPO engagement yet"); return; }
  var eng = curEng(), c = engCount(eng);
  var q = filter.q.toLowerCase();

  var html = '<div class="page-head"><div>' +
      "<h2>Requisition tracker</h2>" +
      "<p>" + c.received + " of " + c.live + " applicable items received &middot; " + c.outstanding + " outstanding</p></div>" +
    '<div class="row-gap">' +
      '<button class="btn btn-ghost btn-sm" id="toggleAll">Collapse all</button>' +
      '<button class="btn btn-ghost btn-sm" id="addItem">+ Add item</button>' +
      '<button class="btn btn-ghost btn-sm" id="xlOut">&#8681; Excel</button>' +
    "</div></div>";

  html += '<div class="filterbar">' +
    chip("all", "All", c.total) + chip("pending", "Pending", c.pending) +
    chip("partial", "Partially received", c.partial) + chip("received", "Received", c.received) +
    chip("na", "Not applicable", c.na) + chip("flag", "Flagged", engItems(eng).filter(function (r) { return r.item.flag; }).length) +
    '<input class="fsearch" id="fq" type="search" placeholder="Search documents…" value="' + esc(filter.q) + '" />' +
    "</div>";

  var shown = 0;
  html += eng.sections.map(function (sec) {
    var rows = sec.items.filter(function (it) { return matches(it, q); });
    shown += rows.length;
    var sc = secCount(sec);
    if (!rows.length) return "";
    return '<details class="cert" open data-sec="' + esc(sec.code) + '">' +
      '<summary><span class="cert-code">' + esc(sec.code) + "</span>" +
      '<span class="cert-ttl">' + esc(sec.title) + "<small>" + sc.received + " of " + sc.live + " received" +
        (sc.outstanding ? " &middot; " + sc.outstanding + " outstanding" : "") +
        (rows.length !== sec.items.length ? " &middot; showing " + rows.length + " of " + sec.items.length : "") + "</small></span>" +
      '<span class="cert-mini"><span class="cert-bar"><i style="width:' + sc.pc + '%"></i></span>' +
        '<span class="cert-pc">' + sc.pc + "%</span></span>" +
      '<span class="cert-arrow">&#9656;</span></summary>' +
      '<div class="cert-body">' +
        '<div class="itm head"><div>#</div><div>Document / information requested</div><div>Status</div><div>Date received</div><div>Remarks / client comments</div><div></div></div>' +
        rows.map(function (it) { return itemRow(eng, sec, it); }).join("") +
      "</div></details>";
  }).join("");

  if (!shown) html += '<div class="empty-state"><div class="es-ico">⌕</div><h3>No items match this filter</h3>' +
    '<p>Clear the search or pick a different status.</p></div>';

  host.innerHTML = html;
  wireTracker(host, eng);
}
function matches(it, q) {
  if (filter.status === "flag") { if (!it.flag) return false; }
  else if (filter.status !== "all" && it.status !== filter.status) return false;
  if (q && it.text.toLowerCase().indexOf(q) === -1 && String(it.remarks).toLowerCase().indexOf(q) === -1) return false;
  return true;
}
function chip(k, label, n) {
  return '<button class="fchip' + (filter.status === k ? " active" : "") + '" data-filter="' + k + '">' +
    esc(label) + '<span class="fc-n">' + n + "</span></button>";
}
/* the Requested cell: plain dd/mm/yyyy, click to change it */
function reqCellHtml(eng, it) {
  var own = it.requestedOn || "";
  var base = eng.requestedOn || "";
  var title = own ? "Requested on " + fmtDate(own) + " — click to change"
    : (base ? "No date set for this item — ageing counts from the engagement's requisition date (" + fmtDate(base) + "). Click to set one."
            : "No requisition date set — click to set one.");
  return '<button class="fu-reqbtn' + (own ? "" : " placeholder") + '" data-reqedit="' + it.id +
    '" title="' + esc(title) + '">' + (own ? fmtDate(own) : "dd/mm/yyyy") + "</button>" + prevReqHtml(it);
}
/* the request dates this item carried before the current one */
function prevReqHtml(it) {
  if (!it.reqLog || !it.reqLog.length) return "";
  var last = it.reqLog[it.reqLog.length - 1];
  var all = it.reqLog.map(fmtDate).join(", ");
  return '<div class="fu-prev" title="Previously requested on ' + esc(all) + '">&#8635; last asked ' + fmtDate(last) +
    (it.reqLog.length > 1 ? " (" + (it.reqLog.length + 1) + " requests)" : "") + "</div>";
}
/* a date the document was received cannot be in the future, nor before we asked */
function dateReceivedIssue(eng, iso) {
  if (!iso) return "";
  var d = daysSince(iso);
  if (d != null && d < 0) return "That receipt date is in the future";
  if (eng.requestedOn && iso < eng.requestedOn) return "That is before the requisition was issued (" + fmtDate(eng.requestedOn) + ")";
  return "";
}
function itemRow(eng, sec, it) {
  var age = itemAge(eng, it);
  return '<div class="itm ' + (it.status === "na" ? "na" : "") + '" data-item="' + it.id + '">' +
    '<div class="itm-no">' + esc(sec.code + String(it.no)) + "</div>" +
    '<div class="itm-text">' + esc(it.text) +
      '<div class="itm-meta">' +
        '<button class="itm-flag' + (it.flag ? " on" : "") + '" data-flag="' + it.id + '" title="' +
          (it.flag ? "Flagged for follow-up" : "Flag for follow-up") + '">' + (it.flag ? "&#9733;" : "&#9734;") + "</button>" +
        (age != null ? '<span title="Requested on ' + fmtDate(it.requestedOn || eng.requestedOn) +
          (it.reqLog && it.reqLog.length ? " &middot; previously " + it.reqLog.map(fmtDate).join(", ") : "") + '">' + ageChip(age) + "</span>" : "") +
      "</div>" +
    "</div>" +
    '<div><select class="itm-sel s-' + it.status + '" data-st="' + it.id + '">' +
      STATUS.map(function (s) {
        return '<option value="' + s.key + '"' + (it.status === s.key ? " selected" : "") + ">" + esc(s.label) + "</option>";
      }).join("") + "</select></div>" +
    '<div><input class="itm-date' + (dateReceivedIssue(eng, it.dateReceived) ? " warnval" : "") + '" type="date" value="' +
      esc(it.dateReceived) + '" title="' + esc(dateReceivedIssue(eng, it.dateReceived)) + '" data-dt="' + it.id + '" /></div>' +
    '<div><textarea class="itm-rem" rows="1" placeholder="Remarks…" data-rm="' + it.id + '">' + esc(it.remarks) + "</textarea></div>" +
    '<div><button class="itm-del" data-del="' + it.id + '" title="Remove this item">&#10005;</button></div>' +
    "</div>";
}
function wireTracker(host, eng) {
  $$("[data-filter]", host).forEach(function (b) {
    b.onclick = function () { filter.status = b.getAttribute("data-filter"); render(); };
  });
  var fq = $("#fq", host);
  if (fq) {
    fq.oninput = function () {
      filter.q = this.value;
      clearTimeout(fq._t);
      fq._t = setTimeout(function () {
        render();
        var el = $("#fq"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      }, 260);
    };
  }
  $$("[data-st]", host).forEach(function (sel) {
    sel.onchange = function () {
      var f = findItem(eng, sel.getAttribute("data-st")); if (!f) return;
      f.item.status = sel.value;
      f.item.updatedAt = todayISO();
      if (sel.value === "received" && !f.item.dateReceived) f.item.dateReceived = todayISO();
      if (sel.value === "pending" || sel.value === "na") f.item.dateReceived = "";
      if (sel.value === "received") f.item.flag = false;
      save();
      sel.className = "itm-sel s-" + sel.value;
      var row = sel.closest(".itm");
      if (row) {
        row.classList.toggle("na", sel.value === "na");
        var dt = $("[data-dt]", row); if (dt) dt.value = f.item.dateReceived;
        var fl = $("[data-flag]", row);
        if (fl) { fl.classList.toggle("on", f.item.flag); fl.innerHTML = f.item.flag ? "&#9733;" : "&#9734;"; }
      }
      refreshChrome(eng);
    };
  });
  $$("[data-dt]", host).forEach(function (inp) {
    inp.onchange = function () {
      var f = findItem(eng, inp.getAttribute("data-dt")); if (!f) return;
      f.item.dateReceived = inp.value;
      f.item.updatedAt = todayISO();
      var why = dateReceivedIssue(eng, inp.value);
      inp.classList.toggle("warnval", !!why);
      inp.title = why || "";
      if (why) toast(why, "warn");
      if (inp.value && f.item.status === "pending") {
        f.item.status = "received";
        var sel = $("[data-st]", inp.closest(".itm"));
        if (sel) { sel.value = "received"; sel.className = "itm-sel s-received"; }
      }
      save(); refreshChrome(eng);
    };
  });
  $$("[data-rm]", host).forEach(function (ta) {
    ta.oninput = function () {
      var f = findItem(eng, ta.getAttribute("data-rm")); if (!f) return;
      f.item.remarks = ta.value;
      f.item.updatedAt = todayISO();
      clearTimeout(ta._t); ta._t = setTimeout(save, 400);
    };
  });
  $$("[data-flag]", host).forEach(function (b) {
    b.onclick = function () {
      var f = findItem(eng, b.getAttribute("data-flag")); if (!f) return;
      f.item.flag = !f.item.flag;
      b.classList.toggle("on", f.item.flag);
      b.innerHTML = f.item.flag ? "&#9733;" : "&#9734;";
      b.title = f.item.flag ? "Flagged for follow-up" : "Flag for follow-up";
      save();
    };
  });
  $$("[data-del]", host).forEach(function (b) {
    b.onclick = function () {
      var id = b.getAttribute("data-del"), f = findItem(eng, id);
      if (!f) return;
      confirmModal("Remove this requisition item?", esc(f.item.text), function () {
        f.sec.items.splice(f.ii, 1);
        f.sec.items.forEach(function (x, i) { x.no = i + 1; });
        save(); closeModal(); render();
        toast("Item removed", "warn");
      });
    };
  });
  var tg = $("#toggleAll", host);
  if (tg) tg.onclick = function () {
    var open = $$("details.cert", host).some(function (d) { return d.open; });
    $$("details.cert", host).forEach(function (d) { d.open = !open; });
    tg.textContent = open ? "Expand all" : "Collapse all";
  };
  var ai = $("#addItem", host); if (ai) ai.onclick = function () { addItemModal(eng); };
  var xo = $("#xlOut", host); if (xo) xo.onclick = function () { exportWorkbook(eng); };
}
/* update counts / bars in place so typing is never interrupted by a re-render */
function refreshChrome(eng) {
  var host = $("#viewContainer");
  eng.sections.forEach(function (sec) {
    var d = $('details.cert[data-sec="' + sec.code + '"]', host);
    if (!d) return;
    var sc = secCount(sec);
    var bar = $(".cert-bar i", d), pc = $(".cert-pc", d), sub = $(".cert-ttl small", d);
    if (bar) bar.style.width = sc.pc + "%";
    if (pc) pc.textContent = sc.pc + "%";
    if (sub) sub.innerHTML = sc.received + " of " + sc.live + " received" + (sc.outstanding ? " &middot; " + sc.outstanding + " outstanding" : "");
  });
  var c = engCount(eng);
  var map = { all: c.total, pending: c.pending, partial: c.partial, received: c.received, na: c.na,
    flag: engItems(eng).filter(function (r) { return r.item.flag; }).length };
  $$("[data-filter]", host).forEach(function (b) {
    var n = $(".fc-n", b); if (n) n.textContent = map[b.getAttribute("data-filter")];
  });
  var ph = $(".page-head p", host);
  if (ph) ph.innerHTML = c.received + " of " + c.live + " applicable items received &middot; " + c.outstanding + " outstanding";
  renderNav();
}

/* ---------------- view: certificate readiness ---------------- */
function renderCerts(host) {
  if (!state.engagements.length) { host.innerHTML = emptyState("No IPO engagement yet"); return; }
  var eng = curEng();
  var ready = eng.sections.filter(function (s) { return certState(s) === "ready"; }).length;

  var html = '<div class="page-head"><div><h2>Certificate readiness</h2>' +
    "<p>" + ready + " of " + eng.sections.length + " certificates have every applicable document in hand</p></div>" +
    '<button class="btn btn-ghost btn-sm" data-go="tracker">Open tracker</button></div>';

  html += '<div class="rdy-grid">' + eng.sections.map(function (sec) {
    var sc = secCount(sec), st = certState(sec);
    var out = sec.items.filter(function (it) { return it.status === "pending" || it.status === "partial"; });
    var head = st === "ready" ? '<span class="pill ok">Ready to issue</span>'
      : st === "na" ? '<span class="pill neutral">Not applicable</span>'
      : '<span class="pill ' + (st === "near" ? "warn" : "err") + '">' + out.length + " outstanding</span>";
    return '<div class="rdy is-' + st + '">' +
      "<h3><span class=\"cert-code\">" + esc(sec.code) + "</span><span>" + esc(sec.title) + "</span></h3>" +
      '<div class="rdy-sub">' + head +
        '<span class="cert-bar" style="width:110px"><i style="width:' + sc.pc + '%"></i></span>' +
        "<span>" + sc.received + "/" + sc.live + "</span></div>" +
      (out.length
        ? "<div class=\"hint\" style=\"font-weight:600\">Awaiting:</div><ul class=\"rdy-list\">" +
            out.map(function (it) {
              var a = itemAge(eng, it);
              return "<li><b>" + esc(sec.code + String(it.no)) + "</b> " + esc(it.text.slice(0, 96)) +
                (it.text.length > 96 ? "…" : "") +
                (it.status === "partial" ? ' <span class="pill st-partial">Partial</span>' : "") +
                (a != null ? " " + ageChip(a) : "") + "</li>";
            }).join("") + "</ul>"
        : '<p class="hint" style="margin:6px 0 0">All applicable documents received — the certificate can be drafted.</p>') +
      "</div>";
  }).join("") + "</div>";

  host.innerHTML = html;
}

/* ---------------- view: follow-ups & requisition list ---------------- */
function renderFollowups(host) {
  if (!state.engagements.length) { host.innerHTML = emptyState("No IPO engagement yet"); return; }
  var eng = curEng();
  var rows = engItems(eng)
    .filter(function (r) { return r.item.status === "pending" || r.item.status === "partial"; })
    .map(function (r) { return { sec: r.sec, item: r.item, age: itemAge(eng, r.item) }; })
    .sort(function (a, b) {
      if (a.item.flag !== b.item.flag) return a.item.flag ? -1 : 1;
      return (b.age == null ? -1 : b.age) - (a.age == null ? -1 : a.age);
    });

  var html = '<div class="page-head"><div><h2>Follow-ups &amp; requests</h2>' +
    "<p>" + rows.length + " item" + (rows.length === 1 ? "" : "s") + " outstanding &middot; " +
    (eng.requestedOn ? "requisition issued " + fmtDate(eng.requestedOn) : "<span class=\"warn-text\">requisition date not set &mdash; ageing cannot be counted</span>") +
    (eng.contactName ? " &middot; contact " + esc(eng.contactName) : "") + "</p></div>" +
    '<div class="row-gap">' +
      '<button class="btn btn-ghost btn-sm" id="dlReq">&#8681; Download as text</button>' +
      '<button class="btn btn-primary btn-sm" id="copyReq">&#10697; Copy requisition list</button>' +
    "</div></div>";

  if (!rows.length) {
    html += '<div class="note-banner ok"><span>&#10003;</span><div><strong>Nothing outstanding.</strong> ' +
      "Every applicable document has been received — move on to drafting the certificates.</div></div>";
  } else {
    html += '<div class="card card-pad" style="margin-bottom:18px"><div class="table-wrap"><table class="fu-table"><thead><tr>' +
      "<th>Ref</th><th>Document / information</th><th>Status</th>" +
      '<th title="When this document was asked for. Blank rows inherit the engagement&#39;s requisition date; set a date here if you re-requested this one.">Requested</th>' +
      "<th>Ageing</th><th>Remarks</th><th></th>" +
      "</tr></thead><tbody>" +
      rows.map(function (r) {
        var from = r.item.requestedOn || eng.requestedOn;
        return "<tr>" +
          '<td><span class="fu-ref">' + esc(r.sec.code + String(r.item.no)) + "</span>" +
            (r.item.flag ? ' <span title="Flagged">&#9733;</span>' : "") + "</td>" +
          "<td>" + esc(r.item.text) + '<div class="fu-cert">' + esc(r.sec.title) + "</div></td>" +
          "<td>" + statusPill(r.item.status) + "</td>" +
          '<td class="fu-req">' + reqCellHtml(eng, r.item) + "</td>" +
          '<td class="fu-age">' + (r.age != null ? ageChip(r.age) : '<span class="hint">—</span>') + "</td>" +
          "<td>" + (r.item.remarks ? esc(r.item.remarks) : '<span class="hint">—</span>') + "</td>" +
          '<td><button class="btn btn-ghost btn-sm" data-got="' + r.item.id + '">Mark received</button></td>' +
          "</tr>";
      }).join("") + "</tbody></table></div></div>";
  }

  html += '<div class="sec-head"><div><h3>Requisition list to send the client</h3>' +
    "<p>Only the outstanding items, grouped by certificate. Edit here before you send — the tracker is not changed.</p></div></div>" +
    '<textarea class="req-text" id="reqText" spellcheck="false">' + esc(requisitionText(eng)) + "</textarea>";

  host.innerHTML = html;

  wireReqCells(eng, host);
  $$("[data-got]", host).forEach(function (b) {
    b.onclick = function () {
      var f = findItem(eng, b.getAttribute("data-got")); if (!f) return;
      f.item.status = "received";
      f.item.dateReceived = f.item.dateReceived || todayISO();
      f.item.updatedAt = todayISO();
      f.item.flag = false;
      save(); render();
      toast(f.sec.code + f.item.no + " marked received", "success");
    };
  });
  var cp = $("#copyReq", host);
  if (cp) cp.onclick = function () {
    var t = $("#reqText").value;
    copyText(t).then(function () { toast("Requisition list copied", "success"); },
      function () { toast("Could not copy — select the text and copy manually", "error"); });
  };
  var dl = $("#dlReq", host);
  if (dl) dl.onclick = function () {
    download(new Blob([$("#reqText").value], { type: "text/plain;charset=utf-8" }),
      "Requisition list - " + safeName(eng.name) + " - " + todayISO() + ".txt");
    toast("Requisition list downloaded", "success");
  };
}
function wireReqCells(eng, host) {
  $$("[data-reqedit]", host).forEach(function (b) {
    b.onclick = function () { editReqDate(eng, b.getAttribute("data-reqedit"), b.parentElement); };
  });
}
function editReqDate(eng, id, td) {
  var f = findItem(eng, id); if (!f) return;
  td.innerHTML = '<input class="fu-reqin" type="date" value="' + esc(f.item.requestedOn || "") + '" />' + prevReqHtml(f.item);
  var inp = td.querySelector("input"), done = false;
  inp.focus();
  if (inp.showPicker) { try { inp.showPicker(); } catch (e) { /* not supported */ } }
  function commit() {
    if (done) return; done = true;
    var was = f.item.requestedOn || eng.requestedOn || "";   /* the date it counted from until now */
    f.item.requestedOn = inp.value;                          /* empty = fall back to the engagement date */
    var now = f.item.requestedOn || eng.requestedOn || "";
    if (was && was !== now) f.item.reqLog.push(was);                     /* keep the previous request date */
    if (was !== now) f.item.updatedAt = todayISO();
    save();
    var warn = futureCheck(now, "That request date");
    if (warn) toast(warn.text, "warn");
    td.innerHTML = reqCellHtml(eng, f.item);
    if (warn) td.querySelector(".fu-reqbtn").classList.add("warnval");
    wireReqCells(eng, td);
    var cell = td.parentElement.querySelector(".fu-age");
    var age = itemAge(eng, f.item);
    if (cell) cell.innerHTML = age != null ? ageChip(age) : '<span class="hint">—</span>';
  }
  inp.onchange = commit;
  inp.onblur = commit;
  inp.onkeydown = function (e) {
    if (e.key === "Enter") { e.preventDefault(); inp.blur(); }
    else if (e.key === "Escape") { done = true; td.innerHTML = reqCellHtml(eng, f.item); wireReqCells(eng, td); }
  };
}
function requisitionText(eng) {
  var L = [];
  L.push("PENDING DOCUMENT REQUISITION - PCS CERTIFICATES (IPO)");
  L.push("Company : " + eng.name + (eng.cin ? "  (" + eng.cin + ")" : ""));
  L.push("As on   : " + fmtLong(todayISO()));
  if (eng.requestedOn) L.push("Requisition originally issued on " + fmtLong(eng.requestedOn) + ".");
  L.push("");
  L.push("We are yet to receive the following documents / information. Items marked");
  L.push("\"part received\" are those where some, but not all, of the papers have come in.");
  L.push("");
  var n = 0;
  eng.sections.forEach(function (sec) {
    var out = sec.items.filter(function (it) { return it.status === "pending" || it.status === "partial"; });
    if (!out.length) return;
    L.push(sec.code + ". " + sec.title.toUpperCase());
    L.push(new Array(Math.min(sec.title.length + 4, 78) + 1).join("-"));
    out.forEach(function (it) {
      n++;
      var tag = it.status === "partial" ? " [part received]" : "";
      L.push("  " + String(it.no) + ". " + wrap(it.text + tag, 74, "     "));
      if (it.reqLog && it.reqLog.length) L.push("     (first requested " + fmtLong(it.reqLog[0]) + ")");
      if (it.remarks) L.push("     Note: " + wrap(it.remarks, 68, "           "));
    });
    L.push("");
  });
  if (!n) { L.push("Nothing is outstanding at present."); L.push(""); }
  else L.push("Total outstanding items: " + n);
  L.push("");
  L.push("We request you to provide the above at the earliest to enable us to issue");
  L.push("the certificates. Please write to us if any item is not applicable to the");
  L.push("Company, and we will mark it accordingly.");
  L.push("");
  L.push("For BMP & Co. LLP");
  L.push("Company Secretaries");
  return L.join("\n");
}

/* ---------------- view: engagements ---------------- */
function renderEngagements(host) {
  var html = '<div class="page-head"><div><h2>IPO engagements</h2>' +
    "<p>One tracker per company. Each starts with the firm's 35 standard PCS requisition items.</p></div>" +
    '<div class="row-gap">' +
      '<button class="btn btn-ghost btn-sm" data-import>&#8679; Import tracker workbook</button>' +
      '<button class="btn btn-primary btn-sm" data-new-eng>+ New engagement</button>' +
    "</div></div>";

  if (!state.engagements.length) {
    html += '<div class="dropzone" id="engDrop"><div class="dz-ico">&#8679;</div>' +
      "<strong>Start from your tracker workbook</strong>" +
      '<span class="hint">Drag &amp; drop the PCS Certificate DD Tracker (.xlsx), or click to choose a file</span></div>' +
      emptyState("No IPO engagement yet");
    host.innerHTML = html; wireEngDrop(host); return;
  }

  html += '<div class="eng-dropwrap" id="engDrop"><div class="filing-grid">' + state.engagements.map(function (e) {
    var c = engCount(e);
    var ready = e.sections.filter(function (s) { return certState(s) === "ready"; }).length;
    return '<div class="filing-card" data-open-eng="' + e.id + '">' +
      "<h3>" + esc(e.name) + "</h3>" +
      '<div class="fc-fy">' + (e.cin ? esc(e.cin) : "CIN not recorded") + "</div>" +
      '<div class="fc-meta">' +
        (e.brlm ? "<span>BRLM: " + esc(e.brlm) + "</span>" : "") +
        (e.contactName ? "<span>Contact: " + esc(e.contactName) + (e.contactEmail ? " &middot; " + esc(e.contactEmail) : "") + "</span>" : "") +
        "<span>Requisition issued: " + (e.requestedOn ? fmtDate(e.requestedOn) : "not set") + "</span>" +
        (e.targetDate ? "<span>DRHP target: " + fmtDate(e.targetDate) + "</span>" : "") +
      "</div>" +
      '<div class="progress-track"><div class="progress-fill" style="width:' + c.pc + '%"></div></div>' +
      '<div class="fc-foot"><div class="row-gap">' +
        '<span class="pill ' + (c.outstanding ? "warn" : "ok") + '">' + c.received + "/" + c.live + " received</span>" +
        '<span class="pill info">' + ready + "/" + e.sections.length + " certs ready</span>" +
      "</div><div class=\"row-gap\">" +
        '<button class="btn btn-ghost btn-sm" data-edit="' + e.id + '">Edit</button>' +
        '<button class="btn btn-ghost btn-sm" data-del-eng="' + e.id + '">Delete</button>' +
      "</div></div></div>";
  }).join("") + "</div></div>";

  host.innerHTML = html;
  wireEngDrop(host);
  $$("[data-edit]", host).forEach(function (b) {
    b.onclick = function (ev) {
      ev.stopPropagation();
      var id = b.getAttribute("data-edit");
      for (var i = 0; i < state.engagements.length; i++) if (state.engagements[i].id === id) engModal(state.engagements[i]);
    };
  });
  $$("[data-del-eng]", host).forEach(function (b) {
    b.onclick = function (ev) {
      ev.stopPropagation();
      var id = b.getAttribute("data-del-eng");
      var e = null;
      state.engagements.forEach(function (x) { if (x.id === id) e = x; });
      if (!e) return;
      confirmModal("Delete this engagement?",
        "<strong>" + esc(e.name) + "</strong> and all of its requisition statuses, dates and remarks will be removed. This cannot be undone.",
        function () {
          state.engagements = state.engagements.filter(function (x) { return x.id !== id; });
          if (state.settings.engId === id) { state.settings.engId = ""; curView = "engagements"; }
          save(); closeModal(); render();
          toast("Engagement deleted", "warn");
        });
    };
  });
  $$(".filing-card", host).forEach(function (card) {
    card.onclick = function () { openEngagement(card.getAttribute("data-open-eng")); };
  });
}
function wireEngDrop(host) {
  var dz = $("#engDrop", host);
  if (!dz) return;
  /* click-to-choose only on the empty-state dropzone — on the populated list the
     wrapper is a drop target only, else clicking a client card opens a file picker */
  if (dz.classList.contains("dropzone")) dz.onclick = pickWorkbook;
  ["dragenter", "dragover"].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.add("drag"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.remove("drag"); });
  });
  dz.addEventListener("drop", function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readWorkbook(f);
  });
}

/* ---------------- view: guide ---------------- */
function renderGuide(host) {
  host.innerHTML =
    '<div class="page-head"><div><h2>How it works</h2>' +
    "<p>Everything stays on this computer — no uploads, no internet.</p></div></div>" +

    '<div class="card card-pad" style="margin-bottom:18px"><h3 style="font-size:15px;margin-bottom:8px">What this tracks</h3>' +
    '<p class="man-p">For an IPO, the firm issues five PCS certificates. Each one depends on a set of documents ' +
    "requisitioned from the company. This dashboard holds that requisition list per engagement, records what has " +
    "come in, shows how long each pending item has been outstanding, and tells you when a certificate has " +
    "everything it needs.</p>" +
    '<table class="gd-table"><thead><tr><th>Certificate</th><th>Items</th><th>Covers</th></tr></thead><tbody>' +
    SEED.map(function (s) {
      return "<tr><td><strong>" + esc(s.code) + "</strong>. " + esc(s.title) + "</td><td>" + s.items.length + "</td><td>" +
        esc(s.items[0].slice(0, 70)) + "…</td></tr>";
    }).join("") + "</tbody></table></div>" +

    '<div class="card card-pad" style="margin-bottom:18px"><h3 style="font-size:15px;margin-bottom:8px">The four statuses</h3>' +
    '<table class="gd-table"><tbody>' +
    "<tr><td>" + statusPill("received") + "</td><td>Document or information provided in full.</td></tr>" +
    "<tr><td>" + statusPill("partial") + "</td><td>Some but not all of the papers have come in — the balance still goes on the chase list.</td></tr>" +
    "<tr><td>" + statusPill("pending") + "</td><td>Yet to be provided.</td></tr>" +
    "<tr><td>" + statusPill("na") + "</td><td>Does not apply to this company — excluded from the counts and from certificate readiness.</td></tr>" +
    "</tbody></table>" +
    '<p class="man-p" style="margin-top:10px">Setting a status to <em>Received</em> fills today’s date automatically; typing a ' +
    "date into a pending row marks it received. Ageing counts from the requisition date on the engagement (or a " +
    "per-item date if you set one) and turns amber at 10 days, red at 21.</p></div>" +

    '<div class="card card-pad" style="margin-bottom:18px"><h3 style="font-size:15px;margin-bottom:8px">A typical run</h3>' +
    '<ol class="man-list">' +
    "<li>Create the engagement — the 35 standard items are seeded. Set the requisition date so ageing starts.</li>" +
    "<li>Work the <strong>Requisition tracker</strong>: set statuses, dates and remarks as papers arrive. Star anything you want on the chase list.</li>" +
    "<li>Check <strong>Certificate readiness</strong> to see which certificates you can draft and exactly what is blocking the rest.</li>" +
    "<li>Use <strong>Follow-ups &amp; requests</strong> to send the client a clean list of only what is missing — copy it into an email or download it.</li>" +
    "<li><strong>Export to Excel</strong> whenever someone wants the workbook, in the same layout as the original tracker.</li>" +
    "</ol></div>" +

    '<div class="card card-pad" style="margin-bottom:18px"><h3 style="font-size:15px;margin-bottom:8px">What gets checked as you type</h3>' +
    '<p class="man-p">Entries are sanity-checked so a mis-keyed number does not end up on a certificate. ' +
    "A <strong>red</strong> note is a clear mistake and the form will not save until it is fixed; an " +
    "<strong>amber</strong> note is a caution you can accept and carry on.</p>" +
    '<table class="gd-table"><tbody>' +
    "<tr><td><strong>CIN</strong></td><td>Must be the 21-character MCA format (L/U, five digits, state, year, company type, six digits). " +
    "The state code, the incorporation year and the listing letter are checked too — a CIN beginning with " +
    "<strong>L</strong> says the company is already listed, which is worth a second look on an IPO file.</td></tr>" +
    "<tr><td><strong>Contact e-mail</strong></td><td>Must look like an e-mail address.</td></tr>" +
    "<tr><td><strong>Dates</strong></td><td>The filing target cannot fall before the requisition date, and a requisition date in the future is flagged.</td></tr>" +
    "<tr><td><strong>Date received</strong></td><td>Cannot be in the future, or before the requisition was issued — the box turns amber and tells you why.</td></tr>" +
    "</tbody></table></div>" +

    '<div class="card card-pad"><h3 style="font-size:15px;margin-bottom:8px">Your data</h3>' +
    '<p class="man-p">Everything is stored in this browser on this machine (<code>bmp_ipo_v1</code>). It is not shared ' +
    "with anyone and never leaves the computer. Use <strong>Backup data</strong> in the sidebar before clearing browser " +
    "data or moving to another machine, and <strong>Restore backup</strong> on the other side. Importing a tracker " +
    "workbook reads it locally — nothing is uploaded.</p>" +
    '<p class="hint" style="margin-top:12px">Created by Varsha Chopra</p></div>';
}

/* ---------------- modals ---------------- */
function openModal(title, body, foot, size) {
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = body;
  $("#modalFoot").innerHTML = foot || "";
  var m = $("#modal");
  m.classList.remove("wide", "form", "lg");
  if (size) m.classList.add(size);
  $("#modalOverlay").hidden = false;
}
function closeModal() {
  $("#modalOverlay").hidden = true;
  var m = $("#modal"); if (m) m.classList.remove("wide", "form", "lg");
}
function confirmModal(title, bodyHtml, onYes) {
  openModal(title, "<p style=\"margin:0;font-size:13.5px;line-height:1.6\">" + bodyHtml + "</p>",
    '<button class="btn btn-ghost" id="cNo">Cancel</button><button class="btn btn-danger" id="cYes">Delete</button>');
  $("#cNo").onclick = closeModal;
  $("#cYes").onclick = onYes;
}
function fld(label, id, val, type, ph, cls) {
  return '<div class="field ' + (cls || "") + '"><label for="' + id + '">' + esc(label) + "</label>" +
    '<input id="' + id + '" type="' + (type || "text") + '" value="' + esc(val || "") + '" placeholder="' + esc(ph || "") + '" />' +
    '<div class="fmsg" data-msg="' + id + '"></div></div>';
}
/* paint the rule messages for a form and report whether anything is a hard error */
function paintChecks(checks, ids) {
  var bad = null;
  ids.forEach(function (id) {
    var host = $('[data-msg="' + id + '"]'), inp = $("#" + id);
    var chk = checks[id] || null;
    if (host) host.innerHTML = msgHtml(chk);
    if (inp) {
      inp.classList.toggle("invalid", !!chk && chk.level === "err");
      inp.classList.toggle("warnval", !!chk && chk.level === "warn");
    }
    if (chk && chk.level === "err" && !bad) bad = id;
  });
  return bad;
}
function engModal(eng) {
  var e = eng || {};
  var body =
    '<div class="mgrid">' +
      fld("Company name", "e_name", e.name, "text", "e.g. Acme Industries Limited", "full") +
      fld("CIN", "e_cin", e.cin, "text", "U12345KA2015PLC067890", "span2") +
      '<div class="field"><label for="e_req">Requisition issued on</label>' +
        '<input id="e_req" type="date" value="' + esc(e.requestedOn || (eng ? "" : todayISO())) + '" />' +
        '<div class="fmsg" data-msg="e_req"></div>' +
        '<div class="f-note">Ageing on every item is counted from this date.</div></div>' +
      fld("DRHP / filing target", "e_target", e.targetDate, "date") +
      fld("BRLM / merchant banker", "e_brlm", e.brlm, "text", "", "span2") +
      fld("Client contact", "e_cname", e.contactName, "text", "Name") +
      fld("Contact email", "e_cmail", e.contactEmail, "email", "name@company.com") +
      '<div class="field full"><label for="e_notes">Notes</label>' +
        '<input id="e_notes" type="text" value="' + esc(e.notes || "") + '" placeholder="Anything worth remembering about this mandate" /></div>' +
    "</div>" +
    (eng ? "" : '<p class="hint" style="margin-top:10px">The 35 standard PCS requisition items will be created for this company.</p>');
  openModal(eng ? "Edit engagement" : "New IPO engagement", body,
    '<button class="btn btn-ghost" id="eCancel">Cancel</button><button class="btn btn-primary" id="eSave">' +
    (eng ? "Save changes" : "Create engagement") + "</button>", "form");
  $("#eCancel").onclick = closeModal;
  $("#e_name").focus();

  var FIELDS = ["e_cin", "e_cmail", "e_req", "e_target"];
  function formVals() {
    return { cin: $("#e_cin").value, contactEmail: $("#e_cmail").value,
      requestedOn: $("#e_req").value, targetDate: $("#e_target").value };
  }
  function runChecks() { return paintChecks(engChecks(formVals()), FIELDS); }
  FIELDS.forEach(function (id) {
    var inp = $("#" + id);
    inp.oninput = runChecks;
    inp.onchange = runChecks;
  });
  $("#e_cin").oninput = function () { this.value = this.value.toUpperCase(); runChecks(); };
  runChecks();

  $("#eSave").onclick = function () {
    var name = $("#e_name").value.trim();
    if (!name) { $("#e_name").classList.add("invalid"); $("#e_name").focus(); toast("Company name is needed", "error"); return; }
    var bad = runChecks();
    if (bad) { $("#" + bad).focus(); toast("Check the highlighted field before saving", "error"); return; }
    var target = eng;
    if (!target) {
      target = { id: uid(), createdAt: todayISO(), sections: seedSections() };
      state.engagements.push(target);
    }
    target.name = name;
    target.cin = $("#e_cin").value.trim().toUpperCase();
    target.requestedOn = $("#e_req").value;
    target.targetDate = $("#e_target").value;
    target.brlm = $("#e_brlm").value.trim();
    target.contactName = $("#e_cname").value.trim();
    target.contactEmail = $("#e_cmail").value.trim();
    target.notes = $("#e_notes").value.trim();
    save(); closeModal();
    if (eng) render(); else openEngagement(target.id);
    toast(eng ? "Engagement updated" : "Engagement created with 35 requisition items", "success");
  };
}
function addItemModal(eng) {
  var body = '<div class="mgrid">' +
    '<div class="field full"><label for="i_sec">Certificate</label><select id="i_sec">' +
      eng.sections.map(function (s) { return '<option value="' + esc(s.code) + '">' + esc(s.code + ". " + s.title) + "</option>"; }).join("") +
    "</select></div>" +
    '<div class="field full"><label for="i_text">Document / information requested</label>' +
      '<input id="i_text" type="text" placeholder="Describe the document you are asking the client for" /></div>' +
    fld("Requested on", "i_req", eng.requestedOn || todayISO(), "date") +
    "</div>";
  openModal("Add a requisition item", body,
    '<button class="btn btn-ghost" id="iCancel">Cancel</button><button class="btn btn-primary" id="iSave">Add item</button>', "form");
  $("#iCancel").onclick = closeModal;
  $("#i_text").focus();
  $("#i_req").onchange = function () {
    paintChecks({ i_req: futureCheck(this.value, "The request date") }, ["i_req"]);
  };
  $("#iSave").onclick = function () {
    var text = $("#i_text").value.trim();
    if (!text) { $("#i_text").classList.add("invalid"); toast("Describe the document first", "error"); return; }
    var code = $("#i_sec").value;
    eng.sections.forEach(function (s) {
      if (s.code !== code) return;
      s.items.push({ id: uid(), no: s.items.length + 1, text: text, status: "pending", dateReceived: "",
        remarks: "", requestedOn: $("#i_req").value, flag: false, updatedAt: todayISO(), custom: true });
    });
    filter.status = "all"; filter.q = "";     /* so the new row is actually visible */
    save(); closeModal(); render();
    toast("Item added to certificate " + code, "success");
  };
}

/* ---------------- Excel import / export ---------------- */
function pickWorkbook() {
  var inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".xlsx,.xls,.xlsm";
  inp.onchange = function () { if (inp.files[0]) readWorkbook(inp.files[0]); };
  inp.click();
}
function readWorkbook(file) {
  if (typeof XLSX === "undefined") { toast("Excel support did not load", "error"); return; }
  showLoading("Reading " + file.name + "…");
  var rd = new FileReader();
  rd.onload = function () {
    setTimeout(function () {                       /* let the overlay paint */
      try {
        var wb = XLSX.read(new Uint8Array(rd.result), { type: "array" });
        var parsed = parseTracker(wb);
        hideLoading();
        if (!parsed.sections.length) { toast("No requisition items found in that workbook", "error"); return; }
        importReview(parsed, file.name);
      } catch (e) {
        hideLoading();
        toast("Could not read that workbook", "error");
      }
    }, 40);
  };
  rd.onerror = function () { hideLoading(); toast("Could not read that file", "error"); };
  rd.readAsArrayBuffer(file);
}
/* Reads the firm's tracker layout: a "A." / "B." row starts a certificate,
   a numbered row is an item (text, status, date received, remarks).      */
function parseTracker(wb) {
  var out = { sections: [], company: "" };
  wb.SheetNames.forEach(function (nm) {
    if (out.sections.length) return;
    var aoa = XLSX.utils.sheet_to_json(wb.Sheets[nm], { header: 1, raw: false, defval: "" });
    var sections = [], cur = null;
    aoa.forEach(function (row) {
      var cells = (row || []).map(function (c) { return String(c == null ? "" : c).trim(); });
      /* find the first two non-empty cells: label column then text column */
      var i = 0; while (i < cells.length && !cells[i]) i++;
      var a = cells[i] || "", b = cells[i + 1] || "", st = cells[i + 2] || "", dt = cells[i + 3] || "", rm = cells[i + 4] || "";
      if (!a) return;
      if (/^[A-Z]\.?$/.test(a) && b && b.length > 6 && !/^S\.?\s*No/i.test(b)) {
        cur = { code: a.replace(".", ""), title: b, items: [] };
        sections.push(cur);
        return;
      }
      if (/^\d+$/.test(a) && b && b.length > 10 && cur) {
        cur.items.push({
          id: uid(), no: +a, text: b, status: stFromText(st),
          dateReceived: xlDate(dt), remarks: rm, requestedOn: "", flag: false, updatedAt: ""
        });
      }
      if (/company\s*name/i.test(a) && b) out.company = b;
    });
    if (sections.some(function (s) { return s.items.length; })) {
      out.sections = sections.filter(function (s) { return s.items.length; });
    }
  });
  return out;
}
function xlDate(v) {
  var s = String(v || "").trim();
  if (!s || s === "-") return "";
  var m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(s);
  if (m) {
    var y = m[3].length === 2 ? "20" + m[3] : m[3];
    return y + "-" + String(m[2]).padStart(2, "0") + "-" + String(m[1]).padStart(2, "0");
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  var n = parseFloat(s);                                   /* Excel serial */
  if (isFinite(n) && n > 20000 && n < 60000) {
    var d = new Date(Math.round((n - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  return "";
}
function importReview(parsed, fileName) {
  var all = [];
  parsed.sections.forEach(function (s) { s.items.forEach(function (i) { all.push(i); }); });
  var c = countItems(all);
  var eng = curEng();
  var body =
    '<div class="note-banner"><span>&#8679;</span><div><strong>' + esc(fileName) + "</strong><br />" +
      parsed.sections.length + " certificate" + (parsed.sections.length === 1 ? "" : "s") + " &middot; " +
      c.total + " requisition items &middot; " + c.received + " received, " + c.partial + " partial, " +
      c.pending + " pending, " + c.na + " N.A.</div></div>" +
    '<div class="mgrid">' + fld("Company name for this engagement", "imp_name",
      parsed.company || fileName.replace(/\.(xlsx|xlsm|xls)$/i, ""), "text", "", "full") +
      fld("Requisition issued on", "imp_req", todayISO(), "date") + "</div>" +
    '<div style="margin-top:14px">' + parsed.sections.map(function (s) {
      return '<div class="eng-row"><div class="er-name" style="cursor:default;color:var(--text)">' +
        esc(s.code + ". " + s.title) + "<small>" + s.items.length + " items</small></div>" +
        '<div class="er-bar"><i style="width:' + countItems(s.items).pc + '%"></i></div>' +
        '<div class="er-pc">' + countItems(s.items).pc + "%</div></div>";
    }).join("") + "</div>";
  var foot = '<button class="btn btn-ghost" id="impCancel">Cancel</button>' +
    (eng ? '<button class="btn btn-ghost" id="impMerge">Update &ldquo;' + esc(eng.name.slice(0, 22)) + '&rdquo;</button>' : "") +
    '<button class="btn btn-primary" id="impNew">Create new engagement</button>';
  openModal("Import tracker workbook", body, foot, "form");
  $("#impCancel").onclick = closeModal;
  $("#impNew").onclick = function () {
    var e = {
      id: uid(), createdAt: todayISO(), name: $("#imp_name").value.trim() || "Imported engagement",
      cin: "", requestedOn: $("#imp_req").value, sections: parsed.sections
    };
    state.engagements.push(e);
    save(); closeModal(); openEngagement(e.id);
    toast("Imported " + c.total + " items", "success");
  };
  var mg = $("#impMerge");
  if (mg) mg.onclick = function () {
    var n = 0;
    parsed.sections.forEach(function (ps) {
      ps.items.forEach(function (pi) {
        var key = norm(pi.text);
        eng.sections.forEach(function (s) {
          s.items.forEach(function (it) {
            if (norm(it.text) !== key) return;
            it.status = pi.status; it.dateReceived = pi.dateReceived;
            if (pi.remarks) it.remarks = pi.remarks;
            it.updatedAt = todayISO(); n++;
          });
        });
      });
    });
    curView = "tracker";
    save(); closeModal(); render();
    toast(n ? "Updated " + n + " items from the workbook" : "No matching items found", n ? "success" : "warn");
  };
}
function norm(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }

function exportWorkbook(eng) {
  if (typeof XLSX === "undefined") { toast("Excel support did not load", "error"); return; }
  var c = engCount(eng);
  var aoa = [];
  aoa.push(["", "Document Requisition Tracker – PCS Certificates (IPO)"]);
  aoa.push(["", eng.name + (eng.cin ? "  (" + eng.cin + ")" : "")]);
  aoa.push(["", "Requisition issued: " + (eng.requestedOn ? fmtDate(eng.requestedOn) : "-") +
    "   |   Position as on: " + fmtDate(todayISO())]);
  aoa.push([]);
  aoa.push(["", "S. No.", "Document / Information Requested", "Status", "Date Received", "Remarks / Client Comments"]);
  eng.sections.forEach(function (sec) {
    aoa.push(["", sec.code + ".", sec.title]);
    sec.items.forEach(function (it) {
      aoa.push(["", String(it.no), it.text, stXl(it.status), it.dateReceived ? fmtDate(it.dateReceived) : "", it.remarks || ""]);
    });
  });
  aoa.push([]);
  aoa.push(["", "Summary"]);
  aoa.push(["", "Received", c.received]);
  aoa.push(["", "Partially Received", c.partial]);
  aoa.push(["", "Pending", c.pending]);
  aoa.push(["", "Not Applicable", c.na]);
  aoa.push(["", "Total Items", c.total]);
  aoa.push([]);
  aoa.push(["", "Legend:"]);
  aoa.push(["", "Received – document/information provided in full | Partially Received – some but not all documents/information provided | Pending – yet to be provided | Not Applicable – does not apply to the Company"]);

  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 2 }, { wch: 8 }, { wch: 82 }, { wch: 20 }, { wch: 15 }, { wch: 40 }];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "PCS Certificate Tracker");
  XLSX.writeFile(wb, "PCS Certificate DD Tracker - " + safeName(eng.name) + " - " + todayISO() + ".xlsx");
  toast("Workbook downloaded", "success");
}
function safeName(s) { return String(s || "engagement").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60); }

/* ---------------- toast / loading / files ---------------- */
function toast(msg, kind) {
  var host = $("#toastHost");
  var t = document.createElement("div");
  t.className = "toast " + (kind || "");
  t.textContent = msg;
  host.appendChild(t);
  setTimeout(function () { t.remove(); }, 3600);
}
function showLoading(msg) {
  var el = $("#loadingOverlay");
  if (!el) {
    el = document.createElement("div");
    el.id = "loadingOverlay"; el.className = "loading-overlay";
    el.innerHTML = '<div class="loading-box"><div class="loading-spin"></div><div class="loading-msg"></div></div>';
    document.body.appendChild(el);
  }
  el.querySelector(".loading-msg").textContent = msg || "Working…";
  el.hidden = false;
}
function hideLoading() { var el = $("#loadingOverlay"); if (el) el.hidden = true; }
function download(blob, name) {
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 600);
}
function copyText(t) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
  return new Promise(function (res, rej) {
    try {
      var ta = document.createElement("textarea");
      ta.value = t; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand("copy");
      ta.remove();
      ok ? res() : rej();
    } catch (e) { rej(e); }
  });
}

/* ---------------- backup / restore ---------------- */
function backup() {
  download(new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }),
    "bmp_ipo_backup_" + todayISO() + ".json");
  toast("Backup downloaded", "success");
}
function restore(file) {
  var rd = new FileReader();
  rd.onload = function () {
    try {
      var s = JSON.parse(rd.result);
      if (!s || !Array.isArray(s.engagements)) throw new Error("bad file");
      state = normalise(s);
      save(); render();
      toast("Backup restored — " + state.engagements.length + " engagement(s)", "success");
    } catch (e) { toast("Not a valid backup file", "error"); }
  };
  rd.readAsText(file);
}

/* ---------------- boot ---------------- */
function boot() {
  $("#engSelect").onchange = function () { openEngagement(this.value); };
  $("#exitClient").onclick = exitClient;
  $("#themeToggle").onclick = function () {
    state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
    save(); render();
  };
  $("#brandHome").onclick = exitClient;
  $("#modalClose").onclick = closeModal;
  $("#modalOverlay").addEventListener("click", function (e) { if (e.target === this) closeModal(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeModal(); });
  $("#backupBtn").onclick = backup;
  $("#restoreBtn").onclick = function () { $("#restoreFile").click(); };
  $("#restoreFile").onchange = function () { if (this.files[0]) restore(this.files[0]); this.value = ""; };
  var mt = $("#menuToggle");
  if (mt) mt.onclick = function () { $("#sidebar").classList.toggle("open"); };
  render();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();

/* test/debug hook (like the other dashboards' window.__mca / window.__xbrl) */
window.__ipo = {
  parseTracker: parseTracker, requisitionText: requisitionText, seedSections: seedSections,
  countItems: countItems, certState: certState, xlDate: xlDate, stFromText: stFromText,
  state: function () { return state; }, save: save, render: render,
  setView: function (v) { curView = v; render(); }
};

})();
