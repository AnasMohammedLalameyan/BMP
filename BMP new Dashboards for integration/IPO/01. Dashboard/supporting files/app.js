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
    capOf(e);                               /* back-fill the capital record */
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
var CLIENT_VIEWS = ["overview", "tracker", "certs", "followups", "drafts"];
var NAV_HOME = [
  ["engagements", "⌂", "IPO engagements"],
  ["guide",       "ℹ", "How it works"]
];
var NAV_CLIENT = [
  ["overview",  "▦", "Overview"],
  ["tracker",   "☑", "Requisition tracker"],
  ["certs",     "✓", "Certificate readiness"],
  ["followups", "↻", "Follow-ups & requests"],
  ["drafts",    "✎", "Certificate drafts"]
];
function openEngagement(id) {
  state.settings.engId = id;
  curView = "overview";
  filter = { status: "all", q: "" };
  draftStep = "data"; annexPick = "B"; holderFilter = "all"; holderQ = "";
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
    followups: "Follow-ups & requests", drafts: "Certificate drafts", engagements: "IPO engagements", guide: "How it works"
  };
  $("#viewTitle").textContent = titles[curView] || "";
  var host = $("#viewContainer");
  /* A re-render driven by a control INSIDE the view (the shareholder search,
     a filter chip, a role change) must not throw the reader back to the top;
     a change of view must. Setting innerHTML resets scrollTop, so the kept
     position is restored AFTER the view is drawn. */
  var keepTop = keepScroll ? host.scrollTop : 0;
  keepScroll = false;
  if (curView === "overview") renderOverview(host);
  else if (curView === "tracker") renderTracker(host);
  else if (curView === "certs") renderCerts(host);
  else if (curView === "followups") renderFollowups(host);
  else if (curView === "drafts") renderDrafts(host);
  else if (curView === "engagements") renderEngagements(host);
  else renderGuide(host);
  wireCommon(host);
  host.scrollTop = keepTop;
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

    '<div class="card card-pad" style="margin-bottom:18px"><h3 style="font-size:15px;margin-bottom:8px">Certificate drafts — what it reads</h3>' +
    '<p class="man-p">The <strong>Certificate drafts</strong> view builds the share-capital annexures from the client’s own ' +
    "workbook and writes them into the firm’s certificate file. A client keeps its cap table however it likes, so three " +
    "layouts are read:</p>" +
    '<table class="gd-table"><tbody>' +
    "<tr><td><strong>One row per allottee</strong></td><td>The date and nature repeated down the sheet — rows that share a date and nature become one annexure entry with the allottees nested inside it.</td></tr>" +
    "<tr><td><strong>Allottees nested under each event</strong></td><td>One row carrying the totals, with “S. No. | Shareholders | No. of Shares” underneath. A date or nature on the line above is picked up, and a sub-division written as a sentence between two events is read as a real capital event.</td></tr>" +
    "<tr><td><strong>A transfer register</strong></td><td>One row per transfer, transferor and transferee in their own columns.</td></tr>" +
    "</tbody></table>" +
    '<p class="man-p" style="margin-top:10px">If the allotments and the transfers are in <strong>two different files</strong>, drop one and then the other — ' +
    "both are kept, and re-dropping a file replaces only its own entries. Promoters are tagged by hand in step 2; where the firm has " +
    "prepared the SEBI <strong>promoters and promoter-group matrix</strong> for the client, dropping that .docx tags them for you as a " +
    "shortcut — it is optional, a role you set by hand is never overwritten, and a matrix name that does not appear in the cap table " +
    "is listed rather than guessed at.</p>" +
    '<p class="man-p">Every entry is counted: the view leads with whether all of them reached an annexure, and anything the ' +
    "workbook cannot answer on its own — allottees named in a sentence, a list that does not add up to the stated total, a " +
    "cumulative column that disagrees with the arithmetic — is listed under <strong>Needs your attention</strong> instead of " +
    "being quietly printed. The certificate’s own format is untouched: only the <strong>[●]</strong> under each annexure " +
    "heading is replaced.</p></div>" +

    '<div class="card card-pad"><h3 style="font-size:15px;margin-bottom:8px">Your data</h3>' +
    '<p class="man-p">Everything is stored in this browser on this machine (<code>bmp_ipo_v1</code>). It is not shared ' +
    "with anyone and never leaves the computer. Use <strong>Backup data</strong> in the sidebar before clearing browser " +
    "data or moving to another machine, and <strong>Restore backup</strong> on the other side. Importing a tracker " +
    "workbook reads it locally — nothing is uploaded.</p>" +
    '<p class="hint" style="margin-top:12px">Created by Varsha Chopra</p></div>';
}


/* =====================================================================
   CERTIFICATE DRAFTS — read the share capital & transfers workbook, split it
   into the DRHP annexure tables, filter the promoters, and write the tables
   into the firm’s own certificate file without disturbing its format.
   ===================================================================== */

/* =====================================================================
   Cap-table core — parse the firm's "History of Cap Table (DRHP format)"
   workbook, bifurcate it, and build the DRHP-format annexure tables.
   Written in the dashboards' house style (ES5, module-scope functions)
   so it can be pasted into the IPO app.js verbatim.
   ===================================================================== */

/* ---------------- numbers ---------------- */
function capNum(v) {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  var s = String(v).trim();
  if (!s || s === "-" || /^(na|n\.a\.?|not applicable|nil)$/i.test(s)) return null;
  var neg = /^\(.*\)$/.test(s);
  s = s.replace(/[()₹,\s]/g, "");
  s = s.replace(/^(?:rs\.?|inr|rupees)/i, "");      /* a face value written "Rs.10" */
  s = s.replace(/\/-+$/, "");                        /* "10/-" */
  var n = parseFloat(s);
  if (!isFinite(n)) return null;
  return neg ? -Math.abs(n) : n;
}
function fmtNum(n, dp) {
  if (n == null || !isFinite(n)) return "";
  var d = dp == null ? (Math.abs(n % 1) > 1e-9 ? 2 : 0) : dp;
  return Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
/* a reduction is shown in brackets, the way the DRHP does */
function fmtShares(n) {
  if (n == null || !isFinite(n)) return "";
  return n < 0 ? "(" + fmtNum(Math.abs(n)) + ")" : fmtNum(n);
}

/* ---------------- dates ---------------- */
var CAP_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function monthIdx(w) {
  var s = String(w || "").toLowerCase().replace(/\./g, "");
  for (var i = 0; i < CAP_MONTHS.length; i++) if (CAP_MONTHS[i].indexOf(s) === 0 && s.length >= 3) return i;
  return -1;
}
function iso(y, m, d) {
  return y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}
/* "05th September 2014" | "31st january 2018" | "9-Jul-25" | a Date | an Excel serial */
function parseCapDate(v) {
  if (v == null || v === "") return null;
  if (v instanceof Date && !isNaN(v)) {
    /* Excel's 1900 date system can land a date a few seconds short of
       midnight ("Wed Aug 20 1980 23:59:50" is the sheet's 21-08-1980), so a
       time within five minutes of midnight is rounded to the nearer day.  */
    var d2 = new Date(v.getTime());
    var msIn = d2.getHours() * 3600000 + d2.getMinutes() * 60000 + d2.getSeconds() * 1000;
    if (msIn >= 86400000 - 300000) d2 = new Date(d2.getTime() + 300000);
    return iso(d2.getFullYear(), d2.getMonth(), d2.getDate());
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    var dd = new Date(Math.round((v - 25569) * 86400000));
    return iso(dd.getUTCFullYear(), dd.getUTCMonth(), dd.getUTCDate());
  }
  var s = String(v).trim();
  if (!s) return null;
  var m = /^(\d{1,2})\s*(?:st|nd|rd|th)?[\s.\-]+([A-Za-z]{3,})[\s.\-,]+(\d{2,4})$/.exec(s);
  if (m) {
    var mi = monthIdx(m[2]);
    if (mi >= 0) {
      var y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900;
      return iso(y, mi, +m[1]);
    }
  }
  m = /^([A-Za-z]{3,})[\s.\-,]+(\d{1,2})\s*(?:st|nd|rd|th)?[\s.\-,]+(\d{2,4})$/.exec(s);
  if (m) {
    var mi2 = monthIdx(m[1]);
    if (mi2 >= 0) {
      var y2 = +m[3]; if (y2 < 100) y2 += y2 < 70 ? 2000 : 1900;
      return iso(y2, mi2, +m[2]);
    }
  }
  m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/.exec(s);   /* dd/mm/yyyy */
  if (m) {
    var y3 = +m[3]; if (y3 < 100) y3 += y3 < 70 ? 2000 : 1900;
    if (+m[2] >= 1 && +m[2] <= 12) return iso(y3, +m[2] - 1, +m[1]);
  }
  return null;
}
/* the DRHP writes dates as "September 5, 2014" */
function fmtDrhpDate(isoStr) {
  if (!isoStr) return "";
  var p = String(isoStr).split("-");
  if (p.length !== 3) return String(isoStr);
  var M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return M[+p[1] - 1] + " " + +p[2] + ", " + p[0];
}

/* ---------------- event classification ---------------- */
/* The "Nature of allotment / Transfer" cell drives everything downstream. */
function capKind(nature) {
  var s = String(nature || "").toLowerCase();
  if (/transfer|gift/.test(s)) return "transfer";
  if (/buy\s*-?\s*back|buyback/.test(s)) return "buyback";
  if (/cancellation|cancelled|extinguish/.test(s)) return "cancellation";
  if (/\bsplit\b|sub-?division|sub\s*divided/.test(s)) return "split";
  if (/bonus/.test(s)) return "bonus";
  if (/conversion|convert/.test(s)) return "conversion";
  return "allotment";
}
/* kinds that reduce the issued capital */
function isReduction(kind) { return kind === "buyback" || kind === "cancellation"; }
/* kinds that move existing shares between holders (capital unchanged) */
function isTransfer(kind) { return kind === "transfer"; }

/* ---------------- names ---------------- */
function normName(s) {
  var t = String(s || "").toLowerCase().replace(/[“”"'’`]/g, "").trim();
  /* The same holder is written "M/s. Saka Marketing Services Pvt.Ltd" in one
     file, "Saka Marketing Services Private Limited" in another and "Mr.
     Prashant Malladi" in a third — the honorific is not part of the name. */
  for (var i = 0; i < 3; i++) {
    var u = t.replace(/^(m\s*\/\s*s|messrs|mr|mrs|ms|miss|dr|shri|sri|smt|late)[\s.,]+/, "");
    if (u === t) break;
    t = u;
  }
  return t
    .replace(/\b(private|pvt|limited|ltd|llp|inc|incorporated|company|co|pte|plc|the)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ").trim();
}
/* The sheet's name cell is sometimes a sentence ("Allotment has been made to X").
   Strip the boilerplate so the annexure carries the name itself.           */
function cleanAllotteeName(s) {
  var t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  t = t.replace(/^the following allotments? (?:have|has) been made[:\-]?\s*/i, "");
  t = t.replace(/^allotments? (?:have|has) been made (?:to|in favour of)\s*/i, "");
  t = t.replace(/^(?:shares? )?allotted to\s*/i, "");
  t = t.replace(/^to\s+/i, "");
  t = t.replace(/[.,;]\s*$/, "");
  return t.trim();
}
/* true when the cell is prose/a ratio rather than a usable party name */
function nameLooksDescriptive(s) {
  var t = String(s == null ? "" : s);
  if (!t.trim()) return true;
  if (t.length > 90) return true;
  if (/\d[\d,]*\s*(?:shares|equity)/i.test(t)) return true;
  if (/\bratio\b|face value from|split of|every\s+\d/i.test(t)) return true;
  if (/;/.test(t)) return true;
  return false;
}
/* ---------- allottees written as a sentence ----------
   The workbook sometimes puts the whole allotment in the name cell as prose
   ("Ajay Prabhu has been allotted 514 shares, totaling 51,400; ..."), so the
   names ARE there — they just are not a list. These read them out. The share
   count is the number immediately before the word "shares", never the rupee
   "totaling" figure that follows it. A reading is only ever PRINTED when the
   shares it names add up to the total the workbook states for the event
   (see effectiveAllottees) — so it corroborates itself.                   */
function tidyParty(s) {
  var t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  t = t.replace(/^(?:and|also|to|the|of|in favour of|favour of)\s+/i, "");
  t = t.replace(/^[,;:.\-]+/, "").replace(/[,;:\-]+$/, "").trim();
  t = t.replace(/\.$/, "").trim();
  t = t.replace(/\bM\s*\/\s*s\b\.?/i, "M/s.");
  return t;
}
function looksLikeParty(s) {
  var t = tidyParty(s);
  if (t.length < 3 || t.length > 70) return false;
  if (/\d/.test(t)) return false;
  if (/\b(?:allot|allotted|share|shares|value|each|total|totaling|totalling|ratio|respectively|following|made)\b/i.test(t)) return false;
  return /[A-Za-z]{3}/.test(t);
}
function allotteesFromProse(text, total) {
  var s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  if (!s) return null;
  var out = [], seen = {}, m, re;
  function add(nameRaw, shares) {
    var nm = tidyParty(nameRaw);
    if (!looksLikeParty(nm)) return;
    var k = nm.toLowerCase();
    if (seen[k]) return;
    seen[k] = 1;
    out.push({ name: nm, shares: shares });
  }
  /* "Ajay Prabhu has been allotted 514 shares" */
  re = /([A-Za-z][A-Za-z.,&'\u2019\/\s-]{2,69}?)\s+(?:has|have|was|were|being)\s+(?:been\s+)?allotted\s+([\d][\d,]*(?:\.\d+)?)\s*(?:equity\s+|preference\s+)?shares?\b/gi;
  while ((m = re.exec(s))) add(m[1], capNum(m[2]));
  /* "to Mr. Raman Subramanian of 1,000 shares" */
  if (!out.length) {
    re = /\bto\s+([A-Za-z][A-Za-z.,&'\u2019\/\s-]{2,69}?)\s+of\s+([\d][\d,]*(?:\.\d+)?)\s*(?:equity\s+|preference\s+)?shares?\b/gi;
    while ((m = re.exec(s))) add(m[1], capNum(m[2]));
  }
  /* "1,000 shares were allotted to Mr X" */
  if (!out.length) {
    re = /([\d][\d,]*(?:\.\d+)?)\s*(?:equity\s+|preference\s+)?shares?\s+(?:were\s+|was\s+)?(?:allotted|issued)\s+to\s+([A-Za-z][A-Za-z.,&'\u2019\/\s-]{2,69}?)(?=[;,]|\sand\s|$)/gi;
    while ((m = re.exec(s))) add(m[2], capNum(m[1]));
  }
  /* one recipient and no split: "... in favour of M/s QuEST Global ... Ltd" */
  if (!out.length) {
    re = /\b(?:in favour of|favour of|allotted to|issued to|made to)\s+([A-Za-z][A-Za-z.,&'\u2019\/\s-]{2,69}?)(?=;|$)/gi;
    var last = null;
    while ((m = re.exec(s))) last = m[1];
    if (last && !/\band\b/i.test(tidyParty(last))) add(last, total == null ? null : Math.abs(total));
  }
  return out.length ? out : null;
}
/* why a sentence could not be turned into an allottee list — shown to the
   reviewer so the panel says WHY, not just "fill this in" */
function proseWhy(g) {
  var t = String(g.proseText || "");
  if (!t.trim()) return "The name cell is empty in the workbook.";
  if (g.proseRead && !g.proseTies) {
    return "The names read out of it add up to " + fmtNum(g.proseSum) + " shares, but the workbook states " +
      fmtNum(Math.abs(g.shares || 0)) + " for this entry — so the reading cannot be trusted.";
  }
  if (/\bratio\b|\bfor every\b|:\s*\d+\s*:\s*\d+/i.test(t)) {
    return "The workbook gives the bonus ratio here, not the allottees — a bonus goes to the holders on the record date, which the sheet does not list.";
  }
  if (/renounc/i.test(t)) return "The sentence names who renounced the shares, not who they were allotted to.";
  return "No name with a share count against it could be read out of the sentence.";
}
/* "Suresh to Raman" / "A to B (note)" -> {from, to} */
function splitTransfer(text) {
  var s = String(text || "").trim();
  var m = /^([\s\S]{2,}?)\s+to\s+([\s\S]{2,})$/i.exec(s);
  if (!m) return null;
  return { from: m[1].trim().replace(/[,;]$/, ""), to: m[2].trim().replace(/[,;]$/, "") };
}

/* ---------------- workbook parsing ----------------
   Returns { events, sections, issues, rowsRead } where every data row of the
   sheet becomes exactly one event (so nothing is dropped and nothing is
   counted twice — the reconciliation below depends on that invariant).     */
var CAP_COLS = [
  ["date", /date of allotment|date of event|date of transfer|^date$/i],
  ["nature", /nature of allotment|nature of transaction|nature of transfer/i],
  ["consideration", /nature of consideration/i],
  ["shares", /^number of (equity |preference |debenture )?shares|^no\.?\s*of\s*shares|^shares transferred/i],
  ["cumA", /cumulative number/i],
  ["cumB", /cumulative number/i],
  ["faceValue", /face value/i],
  ["issuePrice", /issue price|acquisition price|offer price|transfer price/i],
  ["cumCapital", /cumulative paid-?up/i],
  ["names", /names? of allottees?|names? of the allottees?/i],
  ["from", /name of (the )?transferor|^transferor|name of the shareholders?/i],
  ["to", /name of (the )?transferees?|^transferees?/i],
  ["residency", /resident/i],
  ["meeting", /shareholders meeting|or\s*\/\s*sr/i],
  ["valuation", /valuation/i],
  ["forms", /pas\s*-?\s*3|form\s*-?\s*2|sh-?4/i],
  ["bank", /bank statement/i],
  ["remarks", /remark/i]
];
function headerMap(row) {
  var map = {}, used = {};
  for (var c = 0; c < row.length; c++) {
    var cell = String(row[c] == null ? "" : row[c]).replace(/\s+/g, " ").trim();
    if (!cell) continue;
    for (var k = 0; k < CAP_COLS.length; k++) {
      var key = CAP_COLS[k][0], re = CAP_COLS[k][1];
      if (used[key]) continue;
      if (re.test(cell)) { map[key] = c; used[key] = 1; break; }
    }
  }
  return map;
}
function sectionOfText(t) {
  var s = String(t || "").toLowerCase();
  if (/equity share capital/.test(s)) return "equity";
  if (/debenture|\bccd/.test(s)) return "ccd";
  if (/pref/.test(s)) return "preference";
  return null;
}

/* ---------------- workbook shapes ----------------
   Three layouts turn up in the firm's own files, and the parser reads all
   three because a client's workbook is whatever that client keeps:
     (a) FLAT   — one row per allottee, the date and nature repeated.
     (b) NESTED — one row per EVENT carrying the totals, its allottees listed
                  underneath in a “S. No. | Shareholders | No. of Shares”
                  sub-table. Such a row's date or nature sometimes sits on the
                  line above it, and a sub-division is stated as a sentence on
                  a line of its own between two events.
     (c) TRANSFER REGISTER — one row per transfer, transferor and transferee
                  in their own columns.
   A nested sheet is expanded to one event per allottee, so everything
   downstream (grouping, cumulatives, reconciliation) stays identical.      */
function capCell(row, i) { return i == null ? "" : String(row[i] == null ? "" : row[i]).replace(/\s+/g, " ").trim(); }
/* the “S. No. | Shareholders | No. of Shares” strip that marks a nested sheet */
function subHeaderCols(row) {
  for (var c = 0; c < row.length; c++) {
    var a = capCell(row, c), b = capCell(row, c + 1), d = capCell(row, c + 2);
    if (/^s\.?\s*no\.?$/i.test(a) && /shareholder|allottee|holder|name/i.test(b) && /shares/i.test(d)) {
      return { sno: c, name: c + 1, shares: c + 2 };
    }
  }
  return null;
}
function rowIsBlank(row) {
  for (var c = 0; c < row.length; c++) if (capCell(row, c) !== "") return false;
  return true;
}
/* A sub-division is often stated only as a sentence ("… equity shares of ₹10
   each were sub-divided into ₹5 each … 19,48,000 Equity Shares of ₹5 each").
   Read the two face values out of it so the split still reaches the annexure
   and the running count stays right.                                       */
function splitFromText(t) {
  var s = String(t || "");
  if (!/sub-?divid|sub\s*divided|\bsplit\b/i.test(s)) return null;
  var fvs = [], m, re = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)/gi;
  while ((m = re.exec(s))) { var v = capNum(m[1]); if (v != null && v > 0) fvs.push(v); }
  if (fvs.length < 2) return null;
  var from = fvs[0], to = null;
  for (var i = 1; i < fvs.length; i++) if (fvs[i] !== from) { to = fvs[i]; break; }
  if (to == null) return null;
  var dm = /([A-Za-z]{3,}\s+\d{1,2},?\s+\d{4})|(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/.exec(s);
  var dISO = dm ? parseCapDate(dm[0].replace(/,$/, "")) : null;
  var cnt = null, cm, cre = /([\d][\d,]{4,})\s*(?:equity\s+)?shares/gi;
  while ((cm = cre.exec(s))) { var c2 = capNum(cm[1]); if (c2 != null) cnt = c2; }
  return { dateISO: dISO, prevFaceValue: from, faceValue: to, cumShares: cnt, text: s };
}

function parseCapTable(aoa, sheetName) {
  var events = [], issues = [], notes = [], map = null, section = "equity", rowsRead = 0;
  var sub = null, mode = "flat", cur = null, pendDate = null, pendNature = "", seq = 0;

  function pushIssue(r, level, msg, extra) {
    var o = { row: r, level: level, msg: msg };
    if (extra) for (var k in extra) o[k] = extra[k];
    issues.push(o);
  }
  /* one event per allottee — the unit every later step counts on */
  function mkEvent(r, row, d, nature, nameRaw, shares, part) {
    var kind = capKind(nature);
    var rawShares = shares;
    if (shares != null && isReduction(kind)) shares = -Math.abs(shares);
    var nameClean = cleanAllotteeName(nameRaw);
    var nameIsProse = nameLooksDescriptive(nameClean);
    return {
      id: "e" + (r + 1) + (part ? "_" + part : ""),
      srcRow: r + 1,
      cls: section,
      kind: kind,
      dateISO: d,
      dateRaw: capCell(row, map.date),
      nature: nature,
      consideration: capCell(row, map.consideration),
      shares: shares,
      rawShares: rawShares,
      signFixed: rawShares != null && shares !== rawShares,
      faceValue: capNum(row[map.faceValue]),
      issuePrice: capNum(row[map.issuePrice]),
      cumSharesXl: capNum(row[map.cumB]) != null ? capNum(row[map.cumB]) : capNum(row[map.cumA]),
      cumCapitalXl: capNum(row[map.cumCapital]),
      namesRaw: String(nameRaw == null ? "" : nameRaw).replace(/\s+/g, " ").trim(),
      name: nameIsProse ? "" : nameClean,
      nameIsProse: nameIsProse,
      residency: capCell(row, map.residency),
      meeting: capCell(row, map.meeting),
      valuation: capCell(row, map.valuation),
      forms: capCell(row, map.forms),
      bank: capCell(row, map.bank),
      remarks: capCell(row, map.remarks),
      seq: seq++
    };
  }

  for (var r = 0; r < aoa.length; r++) {
    var row = aoa[r] || [];
    if (rowIsBlank(row)) continue;
    var joined = row.map(function (c) { return String(c == null ? "" : c); }).join(" ").replace(/\s+/g, " ").trim();
    if (!joined) continue;

    /* a header row re-arms the column map (a sheet repeats it per section) */
    /* A share-capital history always states the NATURE of each allotment — the
       annexure is built from it. A working summary of the same allotments
       (date, name, number) has no nature column, so it is not read as a second
       cap table and its rows cannot be counted twice. A transfer register is
       recognised by its transferor/transferee columns instead.            */
    var hm = headerMap(row);
    if (hm.date != null && (hm.nature != null || (hm.to != null && hm.from != null)) &&
        /date of (allotment|event|transfer)/i.test(joined)) {
      map = hm;
      mode = map.to != null && map.from != null ? "transfer" : "flat";
      sub = null; cur = null; pendDate = null; pendNature = "";
      continue;
    }
    /* a one-cell banner switches the share class */
    var nonEmpty = row.filter(function (c) { return String(c == null ? "" : c).trim() !== ""; });
    if (nonEmpty.length <= 2) {
      var sec = sectionOfText(joined);
      if (sec) { section = sec; cur = null; continue; }
    }
    if (!map) continue;

    /* the allottee sub-table strip — on its own row, or inside an event row */
    var sh = subHeaderCols(row);
    if (sh) {
      sub = sh; mode = "nested";
      var onlySub = true;
      for (var c2 = 0; c2 < row.length; c2++) {
        if (c2 >= sh.sno && c2 <= sh.shares) continue;
        if (capCell(row, c2) !== "") { onlySub = false; break; }
      }
      if (onlySub) continue;          /* a plain sub-header row carries nothing else */
    }

    var dISO = parseCapDate(row[map.date]);
    var nature = capCell(row, map.nature);
    var shareCell = capNum(row[map.shares]);
    /* when the sub-header sits inside this row, the row's sub-columns hold the
       column titles, not an allottee — the allottees are the rows beneath it */
    var subName = sub && !sh ? capCell(row, sub.name) : "";
    var subShares = sub && !sh ? capNum(row[sub.shares]) : null;
    var namesCell = sub ? "" : capCell(row, map.names);

    /* ---- (c) transfer register: every row is one transfer ---- */
    if (mode === "transfer") {
      if (!dISO) {
        if (joined.length > 50 && nonEmpty.length <= 2) notes.push({ row: r + 1, text: joined });
        continue;
      }
      rowsRead++;
      var tev = mkEvent(r, row, dISO, nature || "Transfer of shares", "", shareCell, 0);
      tev.kind = "transfer";
      tev.from = capCell(row, map.from);
      tev.to = capCell(row, map.to);
      if (!nature) tev.nature = "Transfer of " + (shareCell == null ? "" : fmtShares(Math.abs(shareCell)) + " ") + "shares";
      if (!tev.from || !tev.to) pushIssue(r + 1, "warn", "Transfer on " + fmtDrhpDate(dISO) + " — the transferor or transferee is blank in the register.");
      events.push(tev);
      continue;
    }

    /* ---- (b) nested: a child row carries only the sub-table ---- */
    if (sub && !dISO && shareCell == null && subName && subShares != null) {
      if (!cur) { pushIssue(r + 1, "warn", 'Allottee “' + subName + '” sits above the first allotment row — it was not included.'); continue; }
      rowsRead++;
      var child = mkEvent(r, cur.row, cur.dateISO, cur.nature, subName, subShares, cur.n);
      child.cls = cur.cls;
      child.parentRow = cur.row0 + 1;
      if (cur.n === 1) child.eventShares = capNum(cur.row[map.shares]);   /* the event's own total */
      cur.n++;
      events.push(child);
      continue;
    }

    /* a row that only carries a date (or only a nature) belongs to the next event */
    var cums = [capNum(row[map.cumCapital]), capNum(row[map.cumB]), capNum(row[map.cumA])];
    var hasNumbers = shareCell != null;
    for (var ci = 0; ci < cums.length; ci++) if (cums[ci] != null && cums[ci] !== 0) hasNumbers = true;
    if (!hasNumbers && !subName && !namesCell) {
      if (dISO) { pendDate = dISO; continue; }
      if (nature) { pendNature = nature; continue; }
      if (joined.length > 50) {
        /* a sentence between two events — a sub-division is a real capital event */
        var sp = splitFromText(joined);
        if (sp) {
          rowsRead++;
          var sev = mkEvent(r, row, sp.dateISO || pendDate || (events.length ? events[events.length - 1].dateISO : null),
                            "Sub-division of equity shares", "", null, 0);
          sev.kind = "split";
          sev.faceValue = sp.faceValue;
          sev.prevFaceValue = sp.prevFaceValue;
          sev.cumSharesXl = sp.cumShares;
          sev.narrative = sp.text;
          events.push(sev);
          cur = null;
        } else notes.push({ row: r + 1, text: joined });
      }
      continue;
    }

    if (!dISO && pendDate) dISO = pendDate;
    if (!nature && pendNature) nature = pendNature;
    pendDate = null; pendNature = "";

    if (!dISO) {
      var cumChk = cums[0] || cums[1] || cums[2];
      if (cumChk != null && !capCell(row, map.date)) pushIssue(r + 1, "info", "Totals row in the sheet — used only as a cross-check, not as an entry.");
      else if (capCell(row, map.date)) pushIssue(r + 1, "warn", 'Could not read the date "' + capCell(row, map.date) + '" — this row was not included.');
      continue;
    }

    /* ---- the event row itself ---- */
    /* a nested event row whose sub-columns carry the sub-header has no allottee
       of its own: it opens the event, and the rows beneath it are its allottees */
    if (sub && sh) {
      cur = { row: row, row0: r, dateISO: dISO, nature: nature, cls: section, n: 1 };
      continue;
    }
    rowsRead++;
    var nm = sub ? subName : namesCell;
    var evShares = sub ? (subShares != null ? subShares : shareCell) : shareCell;
    var ev = mkEvent(r, row, dISO, nature, nm, evShares, sub ? 1 : 0);
    if (sub) {
      ev.eventShares = shareCell;                    /* the event's own total, to cross-check */
      cur = { row: row, row0: r, dateISO: dISO, nature: nature, cls: section, n: 2 };
    } else if (isTransfer(ev.kind)) {
      var t = splitTransfer(ev.namesRaw);
      if (t) { ev.from = t.from; ev.to = t.to; }
      else pushIssue(r + 1, "warn", "Transfer on " + fmtDrhpDate(dISO) + ' — could not read "from" and "to" from "' + ev.namesRaw + '". Set them by hand.');
    }
    if (map.from != null) ev.from = capCell(row, map.from) || ev.from;
    if (map.to != null) ev.to = capCell(row, map.to) || ev.to;
    if (ev.nameIsProse && !isTransfer(ev.kind) && ev.kind !== "split") {
      pushIssue(r + 1, "warn", "The " + ev.kind + " dated " + fmtDrhpDate(dISO) + " does not name its allottees in a usable form — set them under “Allottees to confirm”.",
        { attn: true, eventId: ev.id });
    }
    if (ev.shares == null && ev.kind !== "split") {
      pushIssue(r + 1, "warn", "No share count on the " + ev.kind + " dated " + fmtDrhpDate(dISO) + ".");
    }
    events.push(ev);
  }
  if (!map) issues.push({ row: 0, level: "error", msg: "No header row found — expected a row with “Date of allotment…” (or “Date of transfer…”) and the columns beside it." });
  return { events: events, issues: issues, notes: notes, rowsRead: rowsRead, mode: mode, sheet: sheetName || "" };
}
/* ---------------- bifurcation ----------------
   The DRHP shows ONE row per allotment event, with the allottees listed
   inside it. The sheet holds one row per allottee, so rows that share a
   date + nature are one event. Every source row lands in exactly one group. */
function groupKey(ev) {
  return ev.cls + "|" + ev.dateISO + "|" + ev.kind + "|" + String(ev.nature || "").toLowerCase().replace(/\s+/g, " ").trim();
}
function groupEvents(events) {
  var order = [], byKey = {};
  events.forEach(function (ev) {
    var k = groupKey(ev);
    if (!byKey[k]) { byKey[k] = { key: k, cls: ev.cls, kind: ev.kind, dateISO: ev.dateISO, nature: ev.nature, rows: [] }; order.push(byKey[k]); }
    byKey[k].rows.push(ev);
  });
  order.forEach(function (g) {
    var first = g.rows[0];
    g.consideration = first.consideration;
    g.faceValue = first.faceValue;
    g.issuePrice = first.issuePrice;
    g.shares = g.rows.reduce(function (a, e) { return a + (e.shares || 0); }, 0);
    g.allottees = g.rows.map(function (e) {
      return { name: e.name, raw: e.namesRaw, prose: e.nameIsProse, shares: e.shares, from: e.from, to: e.to, srcRow: e.srcRow };
    });
    g.needsAllottees = g.rows.some(function (e) { return e.nameIsProse && !isTransfer(e.kind) && e.kind !== "split"; });
    /* The name cell is sometimes a whole sentence. Read the allottees out of
       it rather than leaving the annexure at [●], and record whether the
       reading adds up to the total the workbook states for the event. */
    if (g.needsAllottees) {
      var parsed = [], readable = true, sentence = "";
      g.rows.forEach(function (e) {
        if (!e.nameIsProse) { if (e.name) parsed.push({ name: e.name, shares: e.shares }); return; }
        if (!sentence) sentence = e.namesRaw;
        var got = allotteesFromProse(e.namesRaw, e.shares);
        if (!got) { readable = false; return; }
        got.forEach(function (a) { parsed.push(a); });
      });
      g.proseText = sentence;
      g.proseRead = readable && parsed.length ? parsed : null;
      if (g.proseRead) {
        g.proseSum = g.proseRead.reduce(function (a, x) { return a + Math.abs(x.shares || 0); }, 0);
        g.proseTies = Math.abs(g.proseSum - Math.abs(g.shares || 0)) < 0.5;
      }
    }
    if (first.prevFaceValue != null) g.prevFaceValue = first.prevFaceValue;
    if (first.narrative) g.narrative = first.narrative;
    /* a nested sheet states the event's own total beside its allottees — if the
       allottees do not add up to it, say so rather than quietly printing the sum */
    g.eventSharesXl = first.eventShares == null ? null : first.eventShares;
    g.allotteeSumMismatch = g.eventSharesXl != null && !isTransfer(g.kind) &&
      Math.abs(Math.abs(g.shares || 0) - Math.abs(g.eventSharesXl)) > 0.5;
    /* the sheet's own cumulative on the LAST row of the group, for cross-checking */
    var last = g.rows[g.rows.length - 1];
    g.cumSharesXl = last.cumSharesXl;
    g.cumCapitalXl = last.cumCapitalXl;
  });
  return order;
}

/* Running cumulative, computed rather than trusted — then compared with the
   sheet's own figures so a mismatch is surfaced instead of shipped silently. */
function withCumulative(groups) {
  /* Equity, CCDs and preference shares each carry their own running total —
     a single counter across all three would inflate every class after the
     first (the preference annexure would open at the equity closing count). */
  var cum = {}, fvOf = {};
  groups.forEach(function (g) {
    var cls = g.cls || "equity";
    if (cum[cls] == null) { cum[cls] = 0; fvOf[cls] = null; }
    if (g.kind === "split") {
      /* A split restates the count at the new face value. Take the sheet's
         own figure when it gives one; otherwise restate the running count by
         the ratio of the two face values (a sheet that states the split only
         as a sentence gives the face values but no count).                 */
      var pfv = g.prevFaceValue != null ? g.prevFaceValue : fvOf[cls];
      if (g.cumSharesXl != null) cum[cls] = g.cumSharesXl;
      else if (g.faceValue && pfv && cum[cls]) cum[cls] = Math.round(cum[cls] * (pfv / g.faceValue));
      else if (g.shares) cum[cls] = g.shares;
      if (g.faceValue != null) fvOf[cls] = g.faceValue;
      g.prevFaceValue = g.prevFaceValue == null ? fvOf[cls] : g.prevFaceValue;
      g.cumShares = cum[cls];
      g.cumCapital = fvOf[cls] != null ? cum[cls] * fvOf[cls] : null;
      return;
    }
    if (!isTransfer(g.kind)) cum[cls] += (g.shares || 0);
    if (g.faceValue != null) fvOf[cls] = g.faceValue;
    var fv = fvOf[cls];
    g.cumShares = isTransfer(g.kind) ? null : cum[cls];
    g.cumCapital = isTransfer(g.kind) ? null : (fv != null ? cum[cls] * fv : null);
    /* Only a genuine disagreement counts. The sheet's cumulative column is a
       per-allottee running figure inside a multi-row allotment, so it is only
       comparable when the event is a single row; and when it simply repeats the
       event's own share count it is a per-row figure, not a running total.     */
    var perRow = g.cumSharesXl != null && Math.abs(g.cumSharesXl - Math.abs(g.shares || 0)) < 0.5;
    g.cumMismatch = (!isTransfer(g.kind) && g.rows.length === 1 && g.cumSharesXl != null &&
                     g.cumShares != null && !perRow && Math.abs(g.cumSharesXl - g.cumShares) > 0.5);
  });
  return groups;
}

/* ---------------- shareholders + roles ---------------- */
var CAP_ROLES = [
  { key: "promoter", label: "Promoter" },
  { key: "promoterGroup", label: "Promoter group" },
  { key: "selling", label: "Selling shareholder" },
  { key: "other", label: "Other shareholder" }
];
/* Every distinct party in the sheet — allottees plus both sides of a transfer. */
function shareholders(events) {
  var out = [], seen = {};
  function add(name, srcRow) {
    var n = String(name || "").trim();
    if (!n) return;
    var k = normName(n);
    if (!k) return;
    if (!seen[k]) { seen[k] = { key: k, name: n, rows: [] }; out.push(seen[k]); }
    seen[k].rows.push(srcRow);
  }
  events.forEach(function (ev) {
    if (isTransfer(ev.kind)) { add(ev.from, ev.srcRow); add(ev.to, ev.srcRow); }
    else if (ev.manualAllottees && ev.manualAllottees.length) {
      ev.manualAllottees.forEach(function (a) { add(a.name, ev.srcRow); });
    } else if (!ev.nameIsProse) add(ev.name, ev.srcRow);
  });
  return out;
}
/* The canonical identity of a holder: its display name once any alias is
   applied. Two spellings of the same holder share one canonical key. */
function canonKey(cap, name) { return normName(displayName(cap, name)); }
/* Resolve the role from EITHER spelling — the one the sheet uses or the one
   the DRHP uses — so it does not matter which the user tagged. */
function roleOf(cap, name) {
  var roles = cap.roles || {};
  var k = normName(name);
  if (roles[k]) return roles[k];
  var ck = canonKey(cap, name);
  if (roles[ck]) return roles[ck];
  var aliases = cap.aliases || {};
  for (var vk in aliases) {                       /* a variant tagged instead */
    if (!Object.prototype.hasOwnProperty.call(aliases, vk)) continue;
    if (roles[vk] && normName(aliases[vk]) === ck) return roles[vk];
  }
  return "other";
}
function displayName(cap, name) {
  var k = normName(name);
  return (cap.aliases && cap.aliases[k]) || name;
}

/* =====================================================================
   Annexure builders — turn the bifurcated cap-table into the DRHP-format
   tables the PCS certificates carry as Annexure B / C / D.
   Table shape: { title, note, cols:[], rows:[ {kind, cells:[], nested} ] }
     kind "data"      — an ordinary row
     kind "section"   — a full-width band (a promoter's name)
     kind "total"     — a totals row
     kind "narrative" — a full-width sentence (a share split)
   ===================================================================== */


function money(n) { return n == null ? "" : fmtNum(n); }
function price(n) { return n == null ? "N.A." : fmtNum(n, Math.abs(n % 1) > 1e-9 ? 2 : 2); }

/* The sheet's nature text already reads like the DRHP's wording; keep it as
   written by the firm rather than inventing phrasing. */
function natureText(g) { return String(g.nature || "").trim(); }

/* Events that carry no issue price in the DRHP: a cancellation, a bonus
   issue, and anything allotted under a scheme of arrangement. A conversion
   or a buy-back DOES carry its price, so it is not covered here.          */
function noPrice(g) {
  if (g.kind === "cancellation" || g.kind === "bonus") return true;
  if (/scheme|merger|amalgamation|demerger/i.test(String(g.nature || ""))) return true;
  return g.issuePrice == null;
}

/* ---------- allottee cell ----------
   One allottee  -> a sentence, the way the DRHP writes it.
   Several       -> a nested table, exactly the two columns a prospectus uses:
                    "Name of the allottee | Number of <unit> allotted", with a
                    header row and no serial column. Checked against the
                    reference PDRHP's own share-capital history (its 16 nested
                    allottee tables all read that way). No Total row either —
                    the event's total already sits in the parent row's own
                    "Number allotted" cell, and a list that does not add up to
                    it is reported under "Needs your attention".            */
function allotteeCell(cap, g, unitLabel) {
  var list = effectiveAllottees(cap, g);
  if (!list.length) return { text: "[●]" };
  if (list.length === 1) {
    var a = list[0];
    var nm = displayName(cap, a.name) || "[●]";
    var n = Math.abs(a.shares || g.shares || 0);
    var verb = isReduction(g.kind) ? (g.kind === "buyback" ? "bought back from" : "cancelled, held by") : "allotted to";
    return { text: fmtNum(n) + " " + unitLabel + " of face value of ₹ " + (g.faceValue == null ? "[●]" : fmtNum(g.faceValue)) + " each " + verb + " " + nm };
  }
  return {
    nested: {
      cols: ["Name of the allottee", "Number of " + unitLabel + " allotted"],
      rows: list.map(function (a) {
        return { kind: "data", cells: [displayName(cap, a.name) || "[●]", fmtNum(Math.abs(a.shares || 0))] };
      })
    }
  };
}
/* a user-supplied allottee list overrides a prose cell the sheet could not give */
function effectiveAllottees(cap, g) {
  var manual = cap.manualAllottees && cap.manualAllottees[g.key];
  if (manual && manual.length) return manual;
  /* read out of the workbook sentence — trusted only when the shares it
     names add up to the total the workbook itself states for the event */
  if (g.proseRead && g.proseTies) return g.proseRead;
  return (g.allottees || []).filter(function (a) { return a.name; });
}

/* ---------- Annexure B — share capital history ---------- */
function annexureB(cap, cls) {
  var unit = cls === "preference" ? "Preference Shares" : cls === "ccd" ? "CCDs" : "equity shares";
  var groups = (cap.groups || []).filter(function (g) { return g.cls === cls && !isTransfer(g.kind); });
  var cols = [
    "Date of allotment/ buy back of " + unit,
    "Number of " + unit + " allotted/ bought back",
    "Face value per " + (cls === "equity" ? "equity share" : "share") + " (in ₹)",
    "Issue price/ buy back price per " + (cls === "equity" ? "equity share" : "share") + " (in ₹)",
    "Nature of allotment/ details of buy back",
    "Nature of consideration",
    "Names of allottees/ shareholders/ persons from whom " + unit + " were bought back",
    "Cumulative number of " + unit,
    "Cumulative paid-up " + (cls === "equity" ? "equity share" : "share") + " capital (in ₹)"
  ];
  var rows = [];
  groups.forEach(function (g) {
    if (g.kind === "split") {
      rows.push({
        kind: "narrative", key: g.key, srcRows: g.rows.map(function (e) { return e.uid || e.srcRow; }),
        text: "Pursuant to a resolution passed by the Board and a resolution passed by the Shareholders on " +
          fmtDrhpDate(g.dateISO) + ", each equity share of face value of ₹ " + (g.prevFaceValue == null ? "[●]" : fmtNum(g.prevFaceValue)) +
          " each has been split into equity shares of face value of ₹ " + (g.faceValue == null ? "[●]" : fmtNum(g.faceValue)) +
          " each. Accordingly, the issued, subscribed and paid-up capital of the Company was sub-divided to " +
          fmtNum(g.cumShares) + " equity shares of face value of ₹ " + fmtNum(g.faceValue) + " each."
      });
      return;
    }
    var cell = allotteeCell(cap, g, unit);
    rows.push({
      kind: "data", key: g.key, srcRows: g.rows.map(function (e) { return e.uid || e.srcRow; }),
      cells: [
        fmtDrhpDate(g.dateISO),
        fmtShares(g.shares),
        g.faceValue == null ? "[●]" : fmtNum(g.faceValue),
        noPrice(g) ? "N.A." : price(g.issuePrice),
        natureText(g),
        g.consideration || "[●]",
        cell.text || "",
        g.cumShares == null ? "" : fmtNum(g.cumShares),
        g.cumCapital == null ? "" : money(g.cumCapital)
      ],
      nestedAt: cell.nested ? 6 : -1,
      nested: cell.nested || null
    });
  });
  return { title: "Build-up of " + (cls === "equity" ? "equity share capital" : cls === "preference" ? "preference share capital" : "compulsorily convertible debentures"), cols: cols, rows: rows };
}

/* ---------- Annexure C — build-up of the Promoters' shareholding ----------
   Only parties tagged as promoters, grouped per promoter with a subtotal,
   exactly as the DRHP lays it out.                                        */
var ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
function annexureC(cap, cls) {
  var unit = cls === "preference" ? "Preference Shares" : "equity shares";
  var cols = [
    "Date of allotment/ transfer",
    "Nature of transaction",
    "Number of " + unit + " allotted/ transferred",
    "Nature of consideration",
    "Face value per " + (cls === "equity" ? "equity share" : "share") + " (in ₹)",
    "Issue price/ transfer price per " + (cls === "equity" ? "equity share" : "share") + " (in ₹)",
    "Percentage of the pre-Offer equity share capital on a fully diluted basis (%)",
    "Percentage of post-Offer equity share capital (%)"
  ];
  var base = cap.dilutedBase || 0;
  var promoters = promoterHoldings(cap, cls);
  var rows = [], grand = 0, idx = 0;
  promoters.forEach(function (p) {
    rows.push({ kind: "section", text: displayName(cap, p.name) });
    p.events.forEach(function (e) {
      rows.push({
        kind: "data", srcRows: [e.uid || e.srcRow],
        cells: [
          fmtDrhpDate(e.dateISO),
          e.label,
          fmtShares(e.shares),
          e.consideration || "[●]",
          e.faceValue == null ? "[●]" : fmtNum(e.faceValue),
          e.price == null ? "N.A." : price(e.price),
          pctText(e.shares, base),
          "[●]"
        ]
      });
    });
    var letter = ALPHA[idx++] || "+";
    grand += p.total;
    rows.push({ kind: "total", cells: ["Total (" + letter + ")", "", p.total === 0 ? "Nil" : fmtNum(p.total), "", "", "", p.total === 0 ? "Nil" : pctText(p.total, base), "[●]"] });
  });
  if (promoters.length) {
    var tag = promoters.map(function (_, i) { return ALPHA[i]; }).join("+");
    rows.push({ kind: "total", cells: ["Total (" + tag + ")", "", fmtNum(grand), "", "", "", pctText(grand, base), "[●]"] });
  }
  return { title: "Build-up of the Promoters’ " + (cls === "equity" ? "equity shareholding" : "preference shareholding"), cols: cols, rows: rows, base: base };
}
function pctText(n, base) {
  if (!base || n == null) return "[●]";
  var p = (Math.abs(n) / base) * 100;
  if (p === 0) return "Nil";
  return p < 0.01 ? "Negligible" : p.toFixed(2);
}

/* Every movement of a promoter's holding: allotments to them, and transfers
   in or out. A transfer out is shown as a reduction, the way the DRHP does. */
function promoterHoldings(cap, cls) {
  var out = [], byKey = {};
  /* Bucket on the DISPLAY name so "Ajit" and "Ajit Aravind Prabhu" are one
     promoter — otherwise a holder acquired under one spelling and disposed
     under another would show as two people whose holdings never net off. */
  function bucket(name) {
    var k = normName(displayName(cap, name));
    if (!byKey[k]) { byKey[k] = { key: k, name: displayName(cap, name), events: [], total: 0 }; out.push(byKey[k]); }
    return byKey[k];
  }
  (cap.groups || []).forEach(function (g) {
    if (g.cls !== cls) return;
    if (isTransfer(g.kind)) {
      g.rows.forEach(function (e) {
        if (e.to && roleOf(cap, e.to) === "promoter") {
          var b = bucket(e.to);
          b.events.push({ dateISO: e.dateISO, label: transferLabel(cap, e), shares: Math.abs(e.shares || 0), consideration: e.consideration, faceValue: e.faceValue, price: e.issuePrice, srcRow: e.srcRow });
          b.total += Math.abs(e.shares || 0);
        }
        if (e.from && roleOf(cap, e.from) === "promoter") {
          var b2 = bucket(e.from);
          b2.events.push({ dateISO: e.dateISO, label: transferLabel(cap, e), shares: -Math.abs(e.shares || 0), consideration: e.consideration, faceValue: e.faceValue, price: e.issuePrice, srcRow: e.srcRow });
          b2.total -= Math.abs(e.shares || 0);
        }
      });
      return;
    }
    effectiveAllottees(cap, g).forEach(function (a) {
      if (roleOf(cap, a.name) !== "promoter") return;
      var b = bucket(a.name);
      b.events.push({ dateISO: g.dateISO, label: natureText(g), shares: a.shares == null ? g.shares : a.shares, consideration: g.consideration, faceValue: g.faceValue, price: g.issuePrice, srcRow: a.srcRow });
      b.total += (a.shares == null ? g.shares : a.shares) || 0;
    });
  });
  out.forEach(function (p) { p.events.sort(function (x, y) { return x.dateISO < y.dateISO ? -1 : x.dateISO > y.dateISO ? 1 : 0; }); });
  return out;
}
function transferLabel(cap, e) {
  var f = displayName(cap, e.from) || "[●]", t = displayName(cap, e.to) || "[●]";
  var g = /gift/i.test(e.nature || "") ? "Gift of shares" : "Transfer of shares";
  return g + " from " + f + " to " + t;
}

/* ---------- Annexure D — secondary transfers ---------- */
function annexureD(cap, opts) {
  opts = opts || {};
  var cols = ["Sr. No.", "Name of the transferor", "Name of the transferee", "Date of transfer",
    "Number of equity shares transferred", "Nature of transaction", "Face value per equity share (in ₹)", "Transfer price per equity share (in ₹)"];
  var rows = [], n = 0;
  (cap.groups || []).forEach(function (g) {
    if (!isTransfer(g.kind)) return;
    g.rows.forEach(function (e) {
      var rf = roleOf(cap, e.from), rt = roleOf(cap, e.to);
      var relevant = ["promoter", "promoterGroup", "selling"];
      if (opts.relevantOnly && relevant.indexOf(rf) === -1 && relevant.indexOf(rt) === -1) return;
      n++;
      rows.push({
        kind: "data", srcRows: [e.uid || e.srcRow],
        cells: [String(n), displayName(cap, e.from) || "[●]", displayName(cap, e.to) || "[●]",
          fmtDrhpDate(e.dateISO), fmtNum(Math.abs(e.shares || 0)), natureText(g),
          e.faceValue == null ? "[●]" : fmtNum(e.faceValue), e.issuePrice == null ? "N.A." : price(e.issuePrice)]
      });
    });
  });
  return { title: "Details of transfers of Shares", cols: cols, rows: rows };
}

/* ---------- reconciliation ----------
   Two separate questions, because they have different answers:
     • coverage  — did every row of the sheet reach one of the PRIMARY tables
                   (the share-capital histories and the transfer schedule)?
     • duplicates— does any row appear twice WITHIN one table?
   A row legitimately appears in both Annexure B and Annexure C (the promoter
   build-up is a filtered view of the same allotments), so a cross-table repeat
   is not a duplicate and must not be reported as one.                        */
function reconcile(cap, primaryTables) {
  var seen = {}, dup = [];
  primaryTables.forEach(function (t) {
    var within = {};
    (t.rows || []).forEach(function (r) {
      (r.srcRows || []).forEach(function (sr) {
        if (within[sr]) dup.push({ table: t.title, row: sr });
        within[sr] = 1;
        seen[sr] = 1;
      });
    });
  });
  var missing = [];
  (cap.events || []).forEach(function (e) {
    var k = e.uid || e.srcRow;
    if (!seen[k]) missing.push(e.srcRow);
  });
  return { total: (cap.events || []).length, placed: Object.keys(seen).length, missing: missing, duplicated: dup };
}

/* =====================================================================
   DOCX writer — fills the firm's own certificate file.
   The certificate .docx is used as the TEMPLATE: we read its zip, replace
   only the "[●]" placeholder paragraph under each annexure heading with a
   generated table, and write the zip back. Every other byte of the file —
   styles, headers, footers, numbering, the landscape annexure section — is
   carried over untouched, so the firm's format cannot drift.
   ===================================================================== */

/* ---------- zip (offline, no library) ---------- */
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot unzip the file.");
  var ds = new DecompressionStream("deflate-raw");
  var ab = await new Response(new Response(bytes).body.pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(ab);
}
function parseZip(arrayBuffer) {
  var dv = new DataView(arrayBuffer), u8 = new Uint8Array(arrayBuffer), eocd = -1;
  for (var i = u8.length - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error("That file is not a .docx.");
  var cdOff = dv.getUint32(eocd + 16, true), cdCount = dv.getUint16(eocd + 10, true);
  var entries = [], p = cdOff;
  for (var k = 0; k < cdCount; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    var method = dv.getUint16(p + 10, true), compSize = dv.getUint32(p + 20, true);
    var nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    var localOff = dv.getUint32(p + 42, true);
    var name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name: name, method: method, compSize: compSize, localOff: localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { dv: dv, u8: u8, entries: entries };
}
async function zipReadEntry(zip, e) {
  var lo = e.localOff;
  var nameLen = zip.dv.getUint16(lo + 26, true), extraLen = zip.dv.getUint16(lo + 28, true);
  var start = lo + 30 + nameLen + extraLen;
  var data = zip.u8.subarray(start, start + e.compSize);
  if (e.method === 0) return data.slice();
  if (e.method === 8) return await inflateRaw(data);
  throw new Error("Unsupported compression in the .docx.");
}
var CRC_TABLE = (function () { var t = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) {
  var enc = new TextEncoder();
  var u16 = function (n) { return [n & 255, (n >> 8) & 255]; };
  var u32 = function (n) { return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]; };
  var parts = [], central = [], offset = 0;
  files.forEach(function (f) {
    var name = enc.encode(f.name), data = f.data, crc = crc32(data);
    var lh = new Uint8Array([].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0)));
    parts.push(lh, name, data);
    var ce = new Uint8Array([].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset)));
    central.push(ce, name);
    offset += lh.length + name.length + data.length;
  });
  var cdSize = 0; central.forEach(function (c) { cdSize += c.length; });
  var eocd = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
  var all = parts.concat(central, [eocd]);
  var total = 0; all.forEach(function (a) { total += a.length; });
  var out = new Uint8Array(total), p = 0;
  all.forEach(function (a) { out.set(a, p); p += a.length; });
  return out;
}

/* ---------- WordML ---------- */
function escXml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
/* A run that inherits the document's Normal font, at the size we pass. */
function wRun(text, o) {
  o = o || {};
  var rPr = "<w:rPr>" + (o.bold ? "<w:b/>" : "") + (o.italic ? "<w:i/>" : "") +
    '<w:sz w:val="' + (o.sz || 16) + '"/><w:szCs w:val="' + (o.sz || 16) + '"/></w:rPr>';
  var parts = String(text == null ? "" : text).split("\n");
  return parts.map(function (t, i) {
    return "<w:r>" + rPr + (i ? "<w:br/>" : "") + '<w:t xml:space="preserve">' + escXml(t) + "</w:t></w:r>";
  }).join("");
}
function wPara(text, o) {
  o = o || {};
  var jc = o.align ? '<w:jc w:val="' + o.align + '"/>' : '<w:jc w:val="left"/>';
  return "<w:p><w:pPr>" + '<w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/>' + jc +
    "</w:pPr>" + wRun(text, o) + "</w:p>";
}
function wCell(width, inner, o) {
  o = o || {};
  var shd = o.shade ? '<w:shd w:val="clear" w:color="auto" w:fill="' + o.shade + '"/>' : "";
  var span = o.span && o.span > 1 ? '<w:gridSpan w:val="' + o.span + '"/>' : "";
  return "<w:tc><w:tcPr>" + '<w:tcW w:w="' + width + '" w:type="dxa"/>' + span + shd +
    '<w:vAlign w:val="center"/>' + "</w:tcPr>" + inner + "</w:tc>";
}
/* Column widths: spread `total` twips across the columns using the weights. */
function colWidths(weights, total) {
  var sum = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
  var out = weights.map(function (w) { return Math.max(400, Math.round(total * w / sum)); });
  var diff = total - out.reduce(function (a, b) { return a + b; }, 0);
  out[out.length - 1] += diff;
  return out;
}
/* Build a <w:tbl> for one annexure table. */
function wTable(t, opts) {
  opts = opts || {};
  var total = opts.totalWidth || 13900;
  var sz = opts.sz || (t.cols.length > 7 ? 14 : 16);        /* 7pt for very wide, else 8pt */
  var weights = opts.weights || t.cols.map(function (c) { return Math.min(3, Math.max(1, Math.round(c.length / 14))); });
  var w = colWidths(weights, total);
  var xml = "<w:tbl><w:tblPr>" +
    '<w:tblStyle w:val="TableGrid"/>' +
    '<w:tblW w:w="' + total + '" w:type="dxa"/>' +
    "<w:tblBorders>" +
    ["top", "left", "bottom", "right", "insideH", "insideV"].map(function (s) {
      return "<w:" + s + ' w:val="single" w:sz="4" w:space="0" w:color="auto"/>';
    }).join("") +
    "</w:tblBorders>" +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar>' +
    "</w:tblPr><w:tblGrid>" + w.map(function (x) { return '<w:gridCol w:w="' + x + '"/>'; }).join("") + "</w:tblGrid>";

  /* header row — repeats on every page */
  xml += "<w:tr><w:trPr><w:tblHeader/></w:trPr>" +
    t.cols.map(function (c, i) {
      return wCell(w[i], wPara(c, { bold: true, align: "center", sz: sz }), { shade: "D9D9D9" });
    }).join("") + "</w:tr>";

  (t.rows || []).forEach(function (r) {
    if (r.kind === "narrative" || r.kind === "section") {
      var bold = r.kind === "section";
      xml += "<w:tr>" + wCell(total, wPara(r.text, { bold: bold, align: r.kind === "section" ? "left" : "both", sz: sz }),
        { span: t.cols.length, shade: r.kind === "section" ? "F2F2F2" : "" }) + "</w:tr>";
      return;
    }
    var isTot = r.kind === "total";
    xml += "<w:tr>" + (r.cells || []).map(function (cell, i) {
      var inner;
      if (r.nested && r.nestedAt === i) {
        inner = wTable(r.nested, { totalWidth: Math.max(2600, w[i] - 120), sz: sz - 1, nested: true }) + "<w:p/>";
      } else {
        var numeric = /^[\(\)\d,.\s₹%-]+$/.test(String(cell || "")) && /\d/.test(String(cell || ""));
        inner = wPara(cell, { bold: isTot, align: numeric ? "right" : "left", sz: sz });
      }
      return wCell(w[i], inner, { shade: isTot ? "F2F2F2" : "" });
    }).join("") + "</w:tr>";
  });
  return xml + "</w:tbl>";
}

/* ---------- locating the placeholder ---------- */
/* Top-level <w:p> and <w:tbl> blocks of the body, with their text. */
function bodyBlocks(xml) {
  var bodyStart = xml.indexOf("<w:body>");
  var body = bodyStart < 0 ? xml : xml;
  var out = [], tag = /<w:(p|tbl)\b[^>]*?(\/)?>|<\/w:(p|tbl)>/g, m, depth = 0, start = -1, kind = null;
  while ((m = tag.exec(body))) {
    var open = m[1], selfClose = m[2], close = m[3];
    if (open && !selfClose) { if (depth === 0) { start = m.index; kind = open; } depth++; }
    else if (close) {
      depth--;
      if (depth === 0 && start >= 0) { out.push({ kind: kind, start: start, end: tag.lastIndex, xml: body.slice(start, tag.lastIndex) }); start = -1; }
    }
  }
  return out;
}
/* The visible text of a block — Word splits a sentence across many runs, so a
   plain string search on the XML will not find it. */
function blockText(x) {
  var out = "", re = /<w:(t|tab|br|cr)\b([^>]*)(\/>|>([\s\S]*?)<\/w:\1>)/g, m;
  while ((m = re.exec(x))) {
    if (m[1] === "t") out += (m[4] || "");
    else out += " ";
  }
  return out.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/\s+/g, " ").trim();
}

/* Fill the template.
   slots: [{ anchor: RegExp (a heading before the placeholder),
             placeholder: RegExp (default: the "[●]" paragraph),
             table: <annexure table> | null,
             replaceWith: "xml" }]
   Returns { xml, filled:[{anchor, ok, blockIndex}], unmatched:[...] }      */
function fillDocumentXml(xml, slots, opts) {
  opts = opts || {};
  var blocks = bodyBlocks(xml);
  var texts = blocks.map(function (b) { return blockText(b.xml); });
  var edits = [], report = [];
  var searchFrom = 0;
  slots.forEach(function (slot) {
    var ai = -1;
    for (var i = searchFrom; i < texts.length; i++) {
      if (blocks[i].kind === "p" && slot.anchor.test(texts[i])) { ai = i; break; }
    }
    if (ai < 0) { report.push({ anchor: String(slot.anchor), ok: false, why: "heading not found" }); return; }
    /* The placeholder is the next NON-EMPTY paragraph carrying the "●" mark.
       Blank spacer paragraphs sit between the heading and the placeholder, so
       they must be skipped or the table lands above the real placeholder. */
    var ph = slot.placeholder || /●/;
    var pi = -1;
    for (var j = ai + 1; j < Math.min(texts.length, ai + 8); j++) {
      if (blocks[j].kind !== "p") continue;
      if (!texts[j]) continue;
      if (ph.test(texts[j])) { pi = j; break; }
      break;                       /* real content before the placeholder — stop */
    }
    if (pi < 0) { report.push({ anchor: String(slot.anchor), ok: false, why: "placeholder not found under the heading" }); return; }
    var replacement = slot.replaceWith != null ? slot.replaceWith
      : (slot.table ? wTable(slot.table, opts) + "<w:p/>" : "");
    edits.push({ start: blocks[pi].start, end: blocks[pi].end, xml: replacement });
    report.push({ anchor: String(slot.anchor), ok: true, blockIndex: pi, was: texts[pi].slice(0, 60) });
    searchFrom = pi + 1;
  });
  edits.sort(function (a, b) { return b.start - a.start; });      /* apply back-to-front */
  var out = xml;
  edits.forEach(function (e) { out = out.slice(0, e.start) + e.xml + out.slice(e.end); });
  return { xml: out, report: report };
}

/* Read a .docx, fill it, write it back. */
async function fillDocx(arrayBuffer, slots, opts) {
  var zip = parseZip(arrayBuffer);
  var files = [], docXml = null, report = null;
  for (var i = 0; i < zip.entries.length; i++) {
    var e = zip.entries[i];
    var data = await zipReadEntry(zip, e);
    if (e.name === "word/document.xml") {
      docXml = new TextDecoder().decode(data);
      var r = fillDocumentXml(docXml, slots, opts);
      report = r.report;
      data = new TextEncoder().encode(r.xml);
    }
    files.push({ name: e.name, data: data });
  }
  if (!docXml) throw new Error("word/document.xml missing — is this a .docx?");
  return { bytes: makeZip(files), report: report };
}


/* ---------------- promoter / promoter-group matrix ----------------
   The firm prepares a SEBI promoter-group matrix: one table per promoter,
   naming that promoter and then every immediate relative and body corporate
   that falls in the promoter group. Reading it tags the holders in the cap
   table, instead of tagging a hundred-odd names by hand. Nothing already
   tagged is overwritten, and a name the matrix carries but the cap table does
   not is reported rather than dropped.                                     */
function docxTableRows(tblXml) {
  var rows = [], re = /<w:tr\b[\s\S]*?<\/w:tr>/g, m;
  while ((m = re.exec(tblXml))) {
    var cells = [], cre = /<w:tc\b[\s\S]*?<\/w:tc>/g, c;
    while ((c = cre.exec(m[0]))) cells.push(blockText(c[0]));
    rows.push(cells);
  }
  return rows;
}
/* "1.Satyanarayana Cheruvu 2.Cheruvu Venkata Ramana" -> two names;
   "Khivraj Auto Private Limited – 51.68% holding by Rohit Malladi" -> one. */
function splitMatrixCell(t) {
  var s = String(t || "").replace(/\s+/g, " ").trim();
  if (!s) return [];
  if (/^(na|n\.a\.?|no|nil|none|not applicable|yes)$/i.test(s)) return [];
  /* a numbered list ("1.Satyanarayana Cheruvu 2.Cheruvu Venkata Ramana") splits
     only where a marker is followed by a letter, so "51.68%" stays intact */
  var parts = s.split(/(?=\d{1,2}\s*[.)]\s*[A-Za-z])/).map(function (p) {
    return p.replace(/^\s*\d{1,2}\s*[.)]\s*/, "");
  }).filter(function (p) { return p.trim(); });
  if (!parts.length) parts = [s];
  var out = [];
  parts.forEach(function (p) {
    var n = p.split(/\s*[–—]\s*|\s+-\s+/)[0];      /* cut "– 51.68% holding by X" */
    n = n.split(/\s*\(/)[0];                       /* cut a parenthetical */
    n = n.replace(/\[[^\]]*\]?/g, " ")             /* cut a drafting note */
      .replace(/\b(deceased|huf of|jointly with)\b/gi, " ")
      .replace(/[,;.]\s*$/, "").replace(/\s+/g, " ").trim();
    if (n.length < 4 || n.length > 80) return;
    if (/^(na|no|nil|none|not applicable|yes)$/i.test(n)) return;
    if (/\b(holds?|holding|equity share capital|aggregate|shareholding|to be (received|determined|updated)|name of the|particulars)\b/i.test(n)) return;
    if (!/[a-z]/i.test(n)) return;
    out.push(n);
  });
  return out;
}
function matrixNames(xml) {
  var blocks = bodyBlocks(xml), promoters = [], group = [], lastP = "";
  blocks.forEach(function (b) {
    if (b.kind === "p") { var t = blockText(b.xml); if (t) lastP = t; return; }
    var rows = docxTableRows(b.xml);
    if (!rows.length) return;
    var head = (rows[0] || []).join(" | ").toLowerCase();
    var isMatrix = /particulars/.test(head) && /name of the individual|name of the entity|individual\s*\/\s*entity/.test(head);
    if (!isMatrix) return;
    /* the promoter's own name: the single-cell row under "Immediate relative…" */
    var name = "";
    for (var r = 1; r < rows.length; r++) {
      var cells = rows[r].filter(function (c) { return c; });
      if (cells.length === 1 && /immediate relative|where promoter is/i.test(rows[r][0] || "")) continue;
      if (cells.length === 1 && cells[0].length >= 4 && cells[0].length <= 80 && !/^(sr|particulars)/i.test(cells[0])) { name = cells[0]; break; }
    }
    if (!name && lastP && lastP.length <= 80) name = lastP;
    if (name) promoters.push(name);
    rows.forEach(function (row, ri) {
      if (ri === 0 || row.length < 3) return;       /* row 0 is the column header */
      splitMatrixCell(row[row.length - 1]).forEach(function (n) { group.push(n); });
    });
  });
  function uniq(a) {
    var seen = {}, out = [];
    a.forEach(function (n) { var k = normName(n); if (!k || seen[k]) return; seen[k] = 1; out.push(n); });
    return out;
  }
  var proms = uniq(promoters), pk = {};
  proms.forEach(function (n) { pk[normName(n)] = 1; });
  return { promoters: proms, group: uniq(group).filter(function (n) { return !pk[normName(n)]; }) };
}
async function readMatrixDocx(arrayBuffer) {
  var zip = parseZip(arrayBuffer), xml = null;
  for (var i = 0; i < zip.entries.length; i++) {
    if (zip.entries[i].name !== "word/document.xml") continue;
    xml = new TextDecoder().decode(await zipReadEntry(zip, zip.entries[i]));
    break;
  }
  if (!xml) throw new Error("word/document.xml missing — is this a .docx?");
  return matrixNames(xml);
}
/* Tag the cap table's holders from the matrix. A holder already tagged by
   hand keeps its role; matching is on the normalised name only (never fuzzy),
   so a near-miss is reported instead of guessed. */
function applyMatrix(eng, m) {
  var cap = capOf(eng), holders = shareholders(cap.events);
  var byKey = {};
  holders.forEach(function (h) { byKey[h.key] = h; });
  var hit = { promoter: 0, promoterGroup: 0 }, used = {}, out = [];
  function tag(name, role) {
    var k = normName(name);
    if (!k || !byKey[k]) return false;
    used[k] = 1;
    if (cap.roles[k] && cap.roles[k] !== "other") return true;   /* a hand-set role wins */
    cap.roles[k] = role; hit[role]++;
    return true;
  }
  m.promoters.forEach(function (n) { if (!tag(n, "promoter")) out.push({ name: n, role: "promoter" }); });
  m.group.forEach(function (n) { if (!tag(n, "promoterGroup")) out.push({ name: n, role: "promoterGroup" }); });
  cap.matrix = { at: todayISO(), promoters: m.promoters, group: m.group, unmatched: out };
  return { tagged: hit, unmatched: out, matrix: m };
}
function pickMatrixFile(eng) {
  var inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".docx";
  inp.onchange = function () { if (inp.files[0]) readMatrixFile(eng, inp.files[0]); };
  inp.click();
}
function readMatrixFile(eng, file) {
  showLoading("Reading " + file.name + "…");
  var rd = new FileReader();
  rd.onload = function () {
    readMatrixDocx(rd.result).then(function (m) {
      hideLoading();
      if (!m.promoters.length && !m.group.length) { toast("No promoter matrix tables found in that document", "error"); return; }
      var res = applyMatrix(eng, m);
      logDoc(capOf(eng), "matrix", file.name,
        res.tagged.promoter + " promoter(s), " + res.tagged.promoterGroup + " promoter-group holder(s) tagged" +
        (res.unmatched.length ? ", " + res.unmatched.length + " name(s) not in the cap table" : ""));
      save(); reRender();
      toast("Tagged " + res.tagged.promoter + " promoter(s) and " + res.tagged.promoterGroup + " promoter-group holder(s)", "success");
    }).catch(function (e) {
      hideLoading();
      toast("Could not read that document: " + (e && e.message ? e.message : "unknown error"), "error");
    });
  };
  rd.onerror = function () { hideLoading(); toast("Could not read that file", "error"); };
  rd.readAsArrayBuffer(file);
}

/* ================= Certificate drafts — view ================= */

/* The engagement's capital record. Only the raw entries and the decisions the
   user makes are stored; the grouping and the annexures are derived on render
   so a change to a role or an allottee shows up everywhere at once.        */
/* ---------------- the documents this engagement was built from ----------------
   Every workbook, matrix and certificate that goes through the drafts view is
   written to an append-only log, so the reviewer can see WHICH file produced
   what is on screen and when it was replaced. Reading the same file name
   again makes a new version of it; the earlier ones stay in the history.  */
function nowStamp() {
  var d = new Date();
  return todayISO() + "T" + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function fmtWhen(s) {
  var t = String(s || "");
  if (!t) return "";
  var p = t.split("T");
  return fmtDate(p[0]) + (p[1] ? " &middot; " + p[1] : "");
}
function logDoc(cap, kind, file, detail) {
  cap.docs = cap.docs || [];
  cap.docs.push({ at: nowStamp(), kind: kind, file: String(file || ""), detail: String(detail || "") });
  if (cap.docs.length > 80) cap.docs = cap.docs.slice(-80);
}
/* newest entry per (kind, file name), with its version number and the ones it replaced */
function docVersions(cap, kind) {
  var byFile = {}, order = [];
  (cap.docs || []).forEach(function (d) {
    if (d.kind !== kind) return;
    if (!byFile[d.file]) { byFile[d.file] = []; order.push(d.file); }
    byFile[d.file].push(d);
  });
  return order.map(function (f) {
    var all = byFile[f];
    return { file: f, version: all.length, latest: all[all.length - 1], earlier: all.slice(0, -1).reverse() };
  });
}
function docRowHtml(v, extra) {
  var ico = v.kind === "matrix" ? "&#9782;" : v.kind === "certificate" ? "&#9999;" : "&#9636;";
  return '<div class="doc-row"><div class="doc-ico">' + ico + "</div>" +
    '<div class="doc-main"><div class="doc-name">' + esc(v.file) +
    (v.version > 1 ? ' <span class="pill info">v' + v.version + "</span>" : "") + "</div>" +
    '<div class="doc-meta">' + (extra || esc(v.latest.detail)) +
    " &middot; " + (v.kind === "certificate" ? "filled " : "read ") + fmtWhen(v.latest.at) + "</div>" +
    (v.earlier.length
      ? '<div class="doc-prev">&#8635; replaced ' + v.earlier.length + " earlier version" + (v.earlier.length === 1 ? "" : "s") +
        " (" + v.earlier.map(function (e) { return fmtWhen(e.at); }).join("; ") + ")</div>"
      : "") + "</div></div>";
}
function docPanelHtml(cap) {
  var wbV = docVersions(cap, "workbook"), mxV = docVersions(cap, "matrix"), ctV = docVersions(cap, "certificate");
  var srcByFile = {}, files = [];
  (cap.sources || []).forEach(function (s) {
    if (!srcByFile[s.file]) { srcByFile[s.file] = []; files.push(s.file); }
    srcByFile[s.file].push(s);
  });
  var html = '<div class="card card-pad" style="margin-bottom:18px"><div class="sec-head"><div>' +
    "<h3>Documents in this engagement</h3><p>What is loaded right now, and what it replaced. " +
    "Reading the same file again makes a new version of it.</p></div></div>";

  /* workbooks — the live source list is what the annexures are built from;
     the log only adds the version number and the replaced history */
  if (files.length) {
    html += '<h4 class="doc-head">Workbooks in use</h4><div class="doc-list">';
    files.forEach(function (f) {
      var sheets = srcByFile[f];
      var n = sheets.reduce(function (a, s) { return a + s.count; }, 0);
      var v = wbV.filter(function (x) { return x.file === f; })[0] ||
        { file: f, version: 1, latest: { at: sheets[0].at || cap.importedAt, detail: "" }, earlier: [] };
      v.kind = "workbook";
      var detail = n + " entr" + (n === 1 ? "y" : "ies") + " from " + sheets.map(function (s) {
        var shape = s.mode === "transfer" ? "transfer register" : s.mode === "nested" ? "allottees nested" : "one row per allottee";
        return esc(s.sheet) + ' <span class="hint">(' + shape + ")</span>";
      }).join(", ");
      html += docRowHtml(v, detail);
    });
    html += "</div>";
    /* a file read earlier whose entries are no longer in the cap table */
    var gone = wbV.filter(function (v) { return files.indexOf(v.file) === -1; });
    if (gone.length) {
      html += '<h4 class="doc-head">No longer in use</h4><div class="doc-list">' +
        gone.map(function (v) { v.kind = "workbook"; return docRowHtml(v); }).join("") + "</div>";
    }
  } else {
    html += '<p class="hint" style="margin:0">No workbook has been read yet.</p>';
  }

  if (mxV.length || cap.matrix) {
    html += '<h4 class="doc-head">Promoter-group matrix</h4><div class="doc-list">';
    if (mxV.length) {
      html += mxV.map(function (v) { v.kind = "matrix"; return docRowHtml(v); }).join("");
    } else {
      html += '<div class="doc-row"><div class="doc-ico">&#9782;</div><div class="doc-main">' +
        '<div class="doc-name">a matrix was read</div><div class="doc-meta">read ' + fmtDate(cap.matrix.at) + "</div></div></div>";
    }
    html += "</div>";
  }
  if (ctV.length) {
    html += '<h4 class="doc-head">Certificates generated</h4><div class="doc-list">' +
      ctV.map(function (v) { v.kind = "certificate"; return docRowHtml(v); }).join("") + "</div>";
  }

  var hist = (cap.docs || []).slice().reverse();
  if (hist.length > 1) {
    html += '<details class="doc-hist"><summary>Full history (' + hist.length + " upload" + (hist.length === 1 ? "" : "s") + ")</summary>" +
      '<div class="table-wrap"><table class="fu-table"><tbody>' + hist.map(function (d) {
        var lbl = d.kind === "matrix" ? "Promoter matrix" : d.kind === "certificate" ? "Certificate" : "Workbook";
        return "<tr><td>" + esc(d.file) + '<div class="fu-cert">' + lbl + (d.detail ? " &middot; " + esc(d.detail) : "") + "</div></td>" +
          '<td class="hint" style="white-space:nowrap;width:160px">' + fmtWhen(d.at) + "</td></tr>";
      }).join("") + "</tbody></table></div></details>";
  }
  return html + "</div>";
}
function capOf(eng) {
  if (!eng.capital) eng.capital = { fileName: "", importedAt: "", sheet: "", events: [], roles: {}, aliases: {}, manualAllottees: {}, dilutedBase: 0, issues: [], sources: [], docs: [] };
  var c = eng.capital;
  c.events = c.events || []; c.roles = c.roles || {}; c.aliases = c.aliases || {};
  c.manualAllottees = c.manualAllottees || {}; c.issues = c.issues || []; c.sources = c.sources || [];
  c.docs = c.docs || [];
  return c;
}
/* The allotments and the transfers often live in two different workbooks, so
   the events are kept in date order (stable, so two entries on one date keep
   the order their sheet had) before anything is built from them. */
function capSorted(events) {
  var out = (events || []).slice().sort(function (a, b) {
    return String(a.dateISO || "").localeCompare(String(b.dateISO || ""));
  });
  /* The reconciliation counts entries, so each needs an identity that is
     unique ACROSS workbooks — row 5 of the allotment sheet and row 5 of the
     transfer register are two different entries. */
  out.forEach(function (e) { if (!e.uid) e.uid = (e.srcFile || e.src || "") + "#" + e.srcRow + "#" + (e.id || ""); });
  return out;
}
function capBuilt(eng) {
  var cap = capOf(eng);
  cap.events = capSorted(cap.events);
  var groups = withCumulative(groupEvents(cap.events));
  cap.groups = groups;
  var classes = {};
  groups.forEach(function (g) { classes[g.cls] = 1; });
  var out = { cap: cap, groups: groups, classes: Object.keys(classes) };
  out.B = annexureB(cap, "equity");
  out.Bpref = classes.preference ? annexureB(cap, "preference") : null;
  out.Bccd = classes.ccd ? annexureB(cap, "ccd") : null;
  out.C = annexureC(cap, "equity");
  out.Cpref = classes.preference ? annexureC(cap, "preference") : null;
  out.D = annexureD(cap, {});
  var primary = [out.B, out.D].concat(out.Bpref ? [out.Bpref] : []).concat(out.Bccd ? [out.Bccd] : []);
  out.rec = reconcile(cap, primary);
  out.holders = shareholders(cap.events);
  out.promoters = out.holders.filter(function (h) { return roleOf(cap, h.name) === "promoter"; });
  out.attn = groups.filter(function (g) {
    return g.needsAllottees && !(cap.manualAllottees[g.key] || []).length && !(g.proseRead && g.proseTies);
  });
  /* read out of a sentence and self-corroborating — nothing to do, but worth
     putting in front of the reviewer to confirm */
  out.read = groups.filter(function (g) {
    return g.needsAllottees && !(cap.manualAllottees[g.key] || []).length && g.proseRead && g.proseTies;
  });
  out.fixed = groups.filter(function (g) {
    return g.needsAllottees && (cap.manualAllottees[g.key] || []).length;
  });
  return out;
}
/* total used for the pre-Offer percentage in Annexure C */
function capDefaultBase(built) {
  var eq = 0, pr = 0;
  built.groups.forEach(function (g) {
    if (isTransfer(g.kind) || g.cumShares == null) return;
    if (g.cls === "equity") eq = g.cumShares;
    if (g.cls === "preference") pr = g.cumShares;
  });
  return eq + pr;
}

/* ---------------- preview rendering ---------------- */
function annexHtml(t, max) {
  if (!t) return "";
  var rows = t.rows || [];
  var shown = max && rows.length > max ? rows.slice(0, max) : rows;
  var h = '<div class="table-wrap"><table class="anx-table"><thead><tr>' +
    t.cols.map(function (c) { return "<th>" + esc(c) + "</th>"; }).join("") + "</tr></thead><tbody>";
  shown.forEach(function (r) {
    if (r.kind === "narrative" || r.kind === "section") {
      h += '<tr class="anx-' + r.kind + '"><td colspan="' + t.cols.length + '">' + esc(r.text) + "</td></tr>";
      return;
    }
    h += '<tr' + (r.kind === "total" ? ' class="anx-total"' : "") + ">" +
      (r.cells || []).map(function (cell, i) {
        if (r.nested && r.nestedAt === i) {
          return "<td>" + '<table class="anx-nested"><thead><tr>' +
            (r.nested.cols || []).map(function (nc) { return "<th>" + esc(nc) + "</th>"; }).join("") +
            "</tr></thead><tbody>" +
            r.nested.rows.map(function (nr) {
              return "<tr" + (nr.kind === "total" ? ' class="anx-total"' : "") + ">" +
                nr.cells.map(function (nc) { return "<td>" + esc(nc) + "</td>"; }).join("") + "</tr>";
            }).join("") + "</tbody></table></td>";
        }
        return "<td>" + esc(cell) + "</td>";
      }).join("") + "</tr>";
  });
  h += "</tbody></table></div>";
  if (shown.length < rows.length) h += '<p class="hint" style="margin:6px 0 0">Showing ' + shown.length + " of " + rows.length + " rows.</p>";
  return h;
}

/* ---------------- the view ----------------
   One step at a time: read the workbook, tag the promoters, check the
   annexures and generate. The step, the annexure on show and the holder
   filter are view state only — nothing here is saved. */
var draftStep = "data", annexPick = "B", holderFilter = "all", holderQ = "";
/* set by reRender() so render() keeps where the reader was */
var keepScroll = false;
function reRender() { keepScroll = true; render(); }
function renderDrafts(host) {
  if (!state.engagements.length) { host.innerHTML = emptyState("No IPO engagement yet"); return; }
  var eng = curEng(), cap = capOf(eng);

  if (!cap.events.length) {
    host.innerHTML = '<div class="page-head"><div><h2>Certificate drafts</h2>' +
      "<p>Build the PCS certificate annexures from the share capital &amp; transfers workbook.</p></div></div>" +
      '<div class="dropzone" id="capDrop"><div class="dz-ico">&#8679;</div>' +
      "<strong>Import the share capital &amp; transfers Excel</strong>" +
      '<span class="hint">Drag &amp; drop the cap-table workbook (.xlsx), or click to choose a file. ' +
      "If the allotments and the transfers are in two files, drop one and then the other — both are kept.</span></div>" +
      '<div class="card card-pad" style="margin-top:18px"><h3 style="font-size:15px;margin-bottom:8px">What this produces</h3>' +
      '<p class="man-p">The workbook is read entry by entry and split into its share classes — equity, preference and debentures — ' +
      "and within equity into allotments, buy-backs, cancellations, bonus issues, splits and transfers. From that the dashboard builds " +
      "the annexures in the DRHP format:</p>" +
      '<table class="gd-table"><tbody>' +
      "<tr><td><strong>Annexure B</strong></td><td>The full share capital build-up since incorporation — every allottee.</td></tr>" +
      "<tr><td><strong>Annexure C</strong></td><td>The Promoters’ build-up only — the same entries, filtered to the holders you tag as promoters.</td></tr>" +
      "<tr><td><strong>Annexure D</strong></td><td>The transfer schedule.</td></tr>" +
      "</tbody></table>" +
      '<p class="man-p" style="margin-top:10px">They are then written into your own certificate file, replacing only the ' +
      "<strong>[●]</strong> placeholder under each annexure heading — every other part of the document is left exactly as the firm drafted it.</p></div>";
    wireCapDrop(host, eng);
    return;
  }

  var b = capBuilt(eng);
  if (!cap.dilutedBase) cap.dilutedBase = capDefaultBase(b);

  var counts = { allotment: 0, transfer: 0, reduction: 0 };
  b.groups.forEach(function (g) {
    if (isTransfer(g.kind)) counts.transfer += g.rows.length;
    else if (isReduction(g.kind)) counts.reduction += g.rows.length;
    else counts.allotment += g.rows.length;
  });
  var untagged = b.holders.filter(function (h) { return roleOf(cap, h.name) === "other"; }).length;
  /* an "allottees to confirm" issue is already shown as its own row below,
     with the button to set them — don't list the same thing twice */
  var issues = (cap.issues || []).filter(function (i) { return i.level !== "info" && !i.attn; });
  var sumOff = b.groups.filter(function (g) { return g.allotteeSumMismatch; });
  var cumOff = b.groups.filter(function (g) { return g.cumMismatch; });
  /* What is left to DO. An entry whose allottees were read out of a sentence
   and add up is finished — it is shown separately, not counted here. */
  var todo = b.attn.length + issues.length + sumOff.length + cumOff.length;
  var recOk = !b.rec.missing.length && !b.rec.duplicated.length;
  var nFiles = (cap.sources || []).map(function (s) { return s.file; })
    .filter(function (v, i, a) { return a.indexOf(v) === i; }).length;

  /* ---- header ---- */
  var html = '<div class="page-head"><div><h2>Certificate drafts</h2>' +
    "<p>" + cap.events.length + " entries from " + (nFiles || 1) + " workbook" + (nFiles === 1 ? "" : "s") +
    " &middot; " + b.groups.length + " events &middot; " + b.holders.length + " shareholders</p></div>" +
    '<div class="row-gap">' +
    '<button class="btn btn-ghost btn-sm" id="capReimport">&#8679; Add / replace a workbook</button>' +
    '<button class="btn btn-primary btn-sm" id="capGen">&#8681; Generate certificate</button>' +
    "</div></div>";

  /* ---- the one promise that matters, always on screen ---- */
  html += '<div class="note-banner ' + (recOk ? "ok" : "warn") + '"><span>' + (recOk ? "&#10003;" : "&#9888;") + "</span><div>" +
    (recOk
      ? "<strong>All " + b.rec.total + " entries accounted for.</strong> Every entry in the workbook appears in exactly one annexure — none missing, none repeated."
      : "<strong>Check the entries.</strong> " + (b.rec.missing.length ? b.rec.missing.length + " row(s) did not reach an annexure (rows " + b.rec.missing.slice(0, 12).join(", ") + "). " : "") +
        (b.rec.duplicated.length ? b.rec.duplicated.length + " row(s) appear twice in one annexure." : "")) +
    "</div></div>";

  /* ---- three steps, one at a time ---- */
  var steps = [
    { key: "data", n: "1", label: "The workbook",
      note: b.attn.length ? b.attn.length + " to fill in" : todo ? todo + " to read over" : "read cleanly" },
    { key: "promoters", n: "2", label: "Promoters", note: b.promoters.length ? b.promoters.length + " tagged" : "none tagged yet" },
    { key: "annex", n: "3", label: "Annexures &amp; certificate", note: "" }
  ];
  html += '<div class="flair-tabs">' + steps.map(function (s) {
    return '<button class="flair-tab' + (draftStep === s.key ? " active" : "") + '" data-step="' + s.key + '">' +
      s.n + ". " + s.label + (s.note ? ' <span class="hint">· ' + s.note + "</span>" : "") + "</button>";
  }).join("") + "</div>";

  /* ================= step 1 — the workbook ================= */
  if (draftStep === "data") {
    html += '<p class="step-lead">What the workbook says. Fix anything listed below, then move to step 2.</p>';
    html += '<div class="stat-grid">' +
      stat("Entries read", cap.events.length, b.groups.length + " events") +
      stat("Allotments", counts.allotment, "incl. bonus, splits, conversions") +
      stat("Buy-backs / cancellations", counts.reduction, "", counts.reduction ? "s-partial" : "") +
      stat("Transfers", counts.transfer, "Annexure D") +
      "</div>";

    html += docPanelHtml(cap);

    if (!todo) {
      html += '<div class="note-banner ok"><span>&#10003;</span><div><strong>Nothing needs a decision from you.</strong> ' +
        "Every entry named its allottees, the lists add up and the cumulative columns agree with the arithmetic.</div></div>";
    } else {
      /* Split by what the reader has to DO about it. One list of mixed
         problems reads as a wall; "fill this in" and "two figures differ"
         need different reactions, so each gets its own heading. */
      var nAct = b.attn.length, nDiff = sumOff.length + cumOff.length;
      var nRest = nDiff + issues.length;
      var lead;
      if (nAct && nRest) {
        lead = "<strong>" + nAct + "</strong> of them need" + (nAct === 1 ? "s" : "") + " something from you; the other " +
          (nRest === 1 ? "one just tells" : nRest + " just tell") + " you what the workbook says, so you can confirm it.";
      } else if (nAct) {
        lead = "All " + (nAct === 1 ? "of it needs" : nAct + " of them need") + " something from you.";
      } else {
        lead = "None of them needs a change here — they tell you what the workbook says, so you can confirm it.";
      }
      html += '<div class="card card-pad"><div class="sec-head"><div>' +
        "<h3>Needs your attention (" + todo + ")</h3>" +
        "<p>Nothing is ever left out of the annexure. " + lead + "</p></div></div>";

      /* ---- group 1: the only ones that need an action ---- */
      if (nAct) {
        html += '<div class="attn-group"><h4><span class="pill warn">Needs you</span> Who received these shares?</h4>' +
          "<p>The workbook describes " + (nAct === 1 ? "this entry" : "these entries") + " in a sentence, and the allottees could not be read out of it — " +
          "each line below says why. The annexure prints <strong>[●]</strong> in the names column until you fill them in; " +
          "the totals and the running balance are already correct.</p>" +
          '<div class="table-wrap"><table class="fu-table"><tbody>';
        b.attn.forEach(function (g) {
          html += "<tr><td>" + fmtDrhpDate(g.dateISO) + " &middot; " + esc(g.nature) +
            '<div class="fu-cert">' + fmtNum(Math.abs(g.shares)) + " shares &middot; workbook row " +
            g.rows.map(function (e) { return e.srcRow; }).join(", ") + "</div>" +
            '<div class="attn-why">' + esc(proseWhy(g)) + "</div>" +
            (g.proseText ? '<div class="attn-src">The workbook says: &ldquo;' + esc(g.proseText.slice(0, 240)) +
              (g.proseText.length > 240 ? "…" : "") + "&rdquo;</div>" : "") + "</td>" +
            '<td style="white-space:nowrap;width:150px"><button class="btn btn-primary btn-sm" data-allot="' + esc(g.key) + '">' +
            "Set allottees</button></td></tr>";
        });
        html += "</tbody></table></div></div>";
      }

      /* ---- group 2: a difference inside the workbook, already resolved ---- */
      if (nDiff) {
        html += '<div class="attn-group"><h4><span class="pill info">No action</span> Two figures in the workbook disagree</h4>' +
          "<p>Read these and confirm the workbook is right — each line says which figure the annexure prints. " +
          "If the workbook is wrong, correct it there and drop it in again.</p>" +
          '<div class="table-wrap"><table class="fu-table"><tbody>';
        sumOff.forEach(function (g) {
          html += "<tr><td>" + fmtDrhpDate(g.dateISO) + " &middot; " + esc(g.nature) +
            '<div class="fu-cert">The allottees named add up to <strong>' + fmtNum(Math.abs(g.shares)) + "</strong> shares, but the sheet states <strong>" +
            fmtNum(Math.abs(g.eventSharesXl)) + "</strong> for this event — " + fmtNum(Math.abs(Math.abs(g.eventSharesXl) - Math.abs(g.shares))) +
            " unaccounted for. The annexure prints the allottees as listed. &middot; workbook row " +
            (g.rows[0].parentRow || g.rows[0].srcRow) + "</div></td></tr>";
        });
        cumOff.forEach(function (g) {
          html += "<tr><td>" + fmtDrhpDate(g.dateISO) + " &middot; " + esc(g.nature) +
            '<div class="fu-cert">Adding up the entries gives <strong>' + fmtNum(g.cumShares) + "</strong> shares in issue, but the sheet’s own cumulative column says <strong>" +
            fmtNum(g.cumSharesXl) + "</strong>. The annexure prints the added-up figure. &middot; workbook row " + g.rows[0].srcRow + "</div></td></tr>";
        });
        html += "</tbody></table></div></div>";
      }

      /* ---- group 3: rows the parser could not use at all ---- */
      if (issues.length) {
        html += '<div class="attn-group"><h4><span class="pill neutral">Skipped</span> Rows that could not be read</h4>' +
          "<p>These rows were not understood, so they are not in any annexure. Check them in the workbook.</p>" +
          '<div class="table-wrap"><table class="fu-table"><tbody>';
        issues.forEach(function (i) {
          html += "<tr><td>" + esc(i.msg) +
            '<div class="fu-cert">workbook row ' + i.row + (i.sheet ? " &middot; " + esc(i.sheet) : "") + "</div></td></tr>";
        });
        html += "</tbody></table></div></div>";
      }
      html += "</div>";
    }

    /* Entries whose allottees were read out of a sentence and add up: nothing
       to do, so this sits below the attention panel, collapsed, for a check. */
    if (b.read.length) {
      html += '<details class="read-note"><summary><span class="pill ok">Done</span> ' +
        "Allottees read out of a sentence (" + b.read.length + ")" +
        '<span class="rn-hint">open to check them</span></summary>' +
        '<p class="rn-lead">' + (b.read.length === 1 ? "This entry names" : "These entries name") +
        " their allottees in a sentence rather than a list. The names were read out of it and the shares add up to the total " +
        "the workbook states, so the annexure prints them. Correct one here if anything is off.</p>" +
        '<div class="table-wrap"><table class="fu-table"><tbody>';
      b.read.forEach(function (g) {
        html += "<tr><td>" + fmtDrhpDate(g.dateISO) + " &middot; " + esc(g.nature) +
          '<div class="fu-cert">' + fmtNum(Math.abs(g.shares)) + " shares &middot; workbook row " +
          g.rows.map(function (e) { return e.srcRow; }).join(", ") + "</div>" +
          '<div class="attn-read">' + g.proseRead.map(function (a) {
            return "<span>" + esc(displayName(cap, a.name) || a.name) + " <strong>" +
              fmtNum(Math.abs(a.shares || 0)) + "</strong></span>";
          }).join("") + "</div>" +
          (g.proseText ? '<div class="attn-src">The workbook says: &ldquo;' + esc(g.proseText.slice(0, 240)) +
            (g.proseText.length > 240 ? "…" : "") + "&rdquo;</div>" : "") + "</td>" +
          '<td style="white-space:nowrap;width:150px"><button class="btn btn-ghost btn-sm" data-allot="' + esc(g.key) + '">' +
          "Edit allottees</button></td></tr>";
      });
      html += "</tbody></table></div></details>";
    }
  }

  /* ================= step 2 — promoters ================= */
  if (draftStep === "promoters") {
    html += '<p class="step-lead">Annexure B lists every holder. Annexure C is only the promoters — so tag them in the list below. ' +
      "A name typed in the right-hand box is what the annexure prints instead of the workbook’s spelling.</p>";

    /* The matrix is a SHORTCUT, never a requirement — a client may not have
       one (the Qi papers don't), and tagging by hand is the normal path.   */
    html += '<div class="card card-pad matrix-card" id="matrixCard" style="margin-bottom:16px;padding:12px 16px">' +
      '<div class="matrix-row"><div><strong style="font-size:13px">Shortcut: read the promoter-group matrix</strong>' +
      '<p class="hint" style="margin:3px 0 0;max-width:620px">If the firm has prepared the SEBI promoters and promoter-group matrix for this client ' +
      "(a .docx naming each promoter and the names in their group), drop it here and those holders are tagged for you. " +
      "Optional — tag by hand below if there isn’t one. A role you set yourself is never overwritten.</p></div>" +
      '<button class="btn btn-ghost btn-sm" id="matrixDrop" style="white-space:nowrap">&#8679; Choose matrix (.docx)</button>' +
      "</div>" +
      (docVersions(cap, "matrix").map(function (v) {
        v.kind = "matrix";
        return '<div class="doc-list" style="margin-top:10px">' + docRowHtml(v) + "</div>";
      }).join("")) +
      "</div>";
    if (cap.matrix) {
      html += '<p class="hint" style="margin:8px 0 14px">Matrix read ' + esc(fmtDate(cap.matrix.at)) + " &middot; " +
        cap.matrix.promoters.length + " promoter(s), " + cap.matrix.group.length + " promoter-group name(s)" +
        ((cap.matrix.unmatched || []).length
          ? " &middot; " + cap.matrix.unmatched.length + " matrix name(s) are not in the cap table: " +
            esc(cap.matrix.unmatched.slice(0, 6).map(function (u) { return u.name; }).join("; ")) +
            (cap.matrix.unmatched.length > 6 ? "…" : "")
          : " &middot; every matrix name was found") + "</p>";
    }

    html += '<div class="mgrid" style="margin:4px 0 14px">' +
      '<div class="field"><label for="capBase">Pre-Offer capital on a fully diluted basis (shares)</label>' +
      '<input id="capBase" class="f-input a4-num" type="text" value="' + esc(fmtNum(cap.dilutedBase)) + '" />' +
      '<div class="f-note">Drives the percentage column in Annexure C. Defaults to equity + preference; raise it to include the ESOP pool.</div></div></div>';

    var tagCount = { all: b.holders.length, promoter: 0, promoterGroup: 0, selling: 0, other: 0 };
    b.holders.forEach(function (h) { tagCount[roleOf(cap, h.name)]++; });
    var picks = [["all", "All"], ["promoter", "Promoters"], ["promoterGroup", "Promoter group"], ["selling", "Selling"], ["other", "Untagged"]];
    html += '<div class="filterbar">' + picks.map(function (p) {
      return '<button class="fchip' + (holderFilter === p[0] ? " active" : "") + '" data-hfilter="' + p[0] + '">' +
        p[1] + '<span class="fc-n">' + (tagCount[p[0]] || 0) + "</span></button>";
    }).join("") +
      '<input id="hq" class="fsearch" type="search" placeholder="Search a shareholder…" value="' + esc(holderQ) + '" />' +
      "</div>";

    var q = holderQ.trim().toLowerCase();
    var list = b.holders.filter(function (h) {
      if (holderFilter !== "all" && roleOf(cap, h.name) !== holderFilter) return false;
      if (q && h.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    html += '<div class="card card-pad">' +
      '<div class="table-wrap"><table class="fu-table role-table"><thead><tr>' +
      '<th style="width:40px">#</th><th>Shareholder (as written in the workbook)</th><th>Entries</th><th>Role</th><th>Name to print in the annexure</th></tr></thead><tbody>' +
      list.map(function (h, hi) {
        var role = roleOf(cap, h.name);
        return "<tr>" + '<td class="hint">' + (hi + 1) + "</td><td>" + esc(h.name) + "</td>" +
          '<td class="hint">' + h.rows.length + "</td>" +
          '<td><select class="itm-sel role-sel ' + (role === "promoter" ? "s-received" : "") + '" data-role="' + esc(h.key) + '">' +
          CAP_ROLES.map(function (r) {
            return '<option value="' + r.key + '"' + (role === r.key ? " selected" : "") + ">" + esc(r.label) + "</option>";
          }).join("") + "</select></td>" +
          '<td><input class="itm-rem" type="text" data-alias="' + esc(h.key) + '" placeholder="' + esc(h.name) + '" value="' +
          esc((cap.aliases[h.key] && cap.aliases[h.key] !== h.name) ? cap.aliases[h.key] : "") + '" /></td></tr>';
      }).join("") +
      (list.length ? "" : '<tr><td colspan="5" class="hint">No shareholder matches that.</td></tr>') +
      "</tbody></table></div>" +
      '<p class="hint" style="margin:8px 0 0">' + list.length + " of " + b.holders.length + " shareholder(s) shown." +
      (holderFilter === "all" && !q ? "" : " Clear the filter and the search box to see them all.") + "</p>" +
      "</div>";
  }

  /* ================= step 3 — annexures & certificate ================= */
  if (draftStep === "annex") {
    var tabs = [
      { key: "B", label: "Annexure B — equity", sub: "every allotment, buy-back and cancellation since incorporation", t: b.B },
      { key: "Bpref", label: "Annexure B — preference", sub: "preference / CCPS allotments", t: b.Bpref },
      { key: "Bccd", label: "Annexure B — CCDs", sub: "this certificate has no CCD placeholder — shown for your reference", t: b.Bccd },
      { key: "C", label: "Annexure C — Promoters", sub: b.promoters.length ? "the same entries, filtered to the " + b.promoters.length + " holder(s) tagged as promoters" : "tag at least one promoter in step 2", t: b.C },
      { key: "Cpref", label: "Annexure C — Promoters’ preference", sub: "preference shares held by the promoters", t: b.Cpref },
      { key: "D", label: "Annexure D — transfers", sub: "every transfer in the workbook", t: b.D }
    ].filter(function (x) { return x.t; });
    if (!tabs.some(function (x) { return x.key === annexPick; })) annexPick = tabs.length ? tabs[0].key : "B";
    var cur = tabs.filter(function (x) { return x.key === annexPick; })[0];

    html += '<p class="step-lead">Only the [●] under each annexure heading is replaced — ' +
      "the rest of the document stays exactly as the firm drafted it.</p>";

    /* The certificate box sits ABOVE the annexures: an annexure runs to
       hundreds of rows, so anything below it is effectively hidden.       */
    html += '<div class="card card-pad" style="margin-bottom:18px"><div class="sec-head" style="margin-top:0"><div>' +
      "<h3>Generate the certificate</h3><p>Drop in the firm’s certificate file — the annexures below are written into it.</p></div></div>" +
      '<div class="dropzone dz-mini" id="certDrop"><div class="dz-ico">&#8679;</div>' +
      "<strong>Drop the certificate (.docx)</strong>" +
      '<span class="hint">e.g. “Project Qi - Certificate on Share Capital Build Up.docx”</span></div>' +
      (docVersions(cap, "certificate").map(function (v) {
        v.kind = "certificate";
        return '<div class="doc-list" style="margin:10px 0 0">' + docRowHtml(v) + "</div>";
      }).join("")) + '<div id="certReport"></div></div>';

    /* sticky: the strip stays put while a long annexure scrolls under it */
    html += '<div class="flair-tabs sub sticky">' + tabs.map(function (x) {
      return '<button class="flair-tab' + (annexPick === x.key ? " active" : "") + '" data-annex="' + x.key + '">' +
        esc(x.label) + ' <span class="hint">· ' + (x.t.rows || []).length + "</span></button>";
    }).join("") + "</div>";
    if (cur) {
      html += '<div class="card card-pad" style="margin-bottom:18px"><p class="hint" style="margin:0 0 10px">' + esc(cur.sub) + "</p>" +
        annexHtml(cur.t, 200) + "</div>";
    }
  }

  host.innerHTML = html;
  wireDrafts(host, eng, b);
}

/* ---------------- wiring ---------------- */
function wireCapDrop(host, eng) {
  var dz = $("#capDrop", host);
  if (!dz) return;
  dz.onclick = function () { pickCapFile(eng); };
  ["dragenter", "dragover"].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; dz.classList.add("drag"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.remove("drag"); });
  });
  dz.addEventListener("drop", function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readCapFile(eng, f);
  });
}
function pickCapFile(eng) {
  var inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".xlsx,.xls,.xlsm";
  inp.onchange = function () { if (inp.files[0]) readCapFile(eng, inp.files[0]); };
  inp.click();
}
function readCapFile(eng, file) {
  if (typeof XLSX === "undefined") { toast("Excel support did not load", "error"); return; }
  showLoading("Reading " + file.name + "…");
  var rd = new FileReader();
  rd.onload = function () {
    setTimeout(function () {
      try {
        var wb = XLSX.read(new Uint8Array(rd.result), { type: "array", cellDates: true });
        /* Every sheet that reads as share-capital data is taken, not just the
           biggest one: a client keeps the allotments and the transfers on
           different sheets — often in different files altogether.          */
        var parts = [], evs = [], issues = [];
        wb.SheetNames.forEach(function (nm) {
          var aoa = XLSX.utils.sheet_to_json(wb.Sheets[nm], { header: 1, raw: true, defval: "" });
          var p = parseCapTable(aoa, nm);
          if (!p.events.length) return;
          p.events.forEach(function (e) { e.src = file.name + " · " + nm; e.srcFile = file.name; });
          p.issues.forEach(function (i) { i.sheet = nm; i.file = file.name; });
          parts.push(p); evs = evs.concat(p.events); issues = issues.concat(p.issues);
        });
        hideLoading();
        if (!evs.length) { toast("No share capital entries found in that workbook", "error"); return; }
        var cap = capOf(eng);
        /* re-importing a file replaces only its own entries */
        cap.events = (cap.events || []).filter(function (e) { return e.srcFile !== file.name; }).concat(evs);
        cap.issues = (cap.issues || []).filter(function (i) { return i.file && i.file !== file.name; }).concat(issues);
        cap.sources = (cap.sources || []).filter(function (s) { return s.file !== file.name; }).concat(
          parts.map(function (p) {
            return { file: file.name, sheet: p.sheet, mode: p.mode, count: p.events.length, at: todayISO() };
          }));
        cap.fileName = cap.sources.map(function (s) { return s.file; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(", ");
        cap.sheet = parts.map(function (p) { return p.sheet; }).join(", ");
        cap.importedAt = todayISO();
        cap.dilutedBase = 0;
        logDoc(cap, "workbook", file.name, evs.length + " entries from " + parts.map(function (p) { return p.sheet; }).join(", "));
        save(); reRender();
        toast("Read " + evs.length + " entries from “" + cap.sheet + "”", "success");
      } catch (e) { hideLoading(); toast("Could not read that workbook", "error"); }
    }, 40);
  };
  rd.onerror = function () { hideLoading(); toast("Could not read that file", "error"); };
  rd.readAsArrayBuffer(file);
}

function wireDrafts(host, eng, b) {
  var cap = capOf(eng);
  var ri = $("#capReimport", host); if (ri) ri.onclick = function () { pickCapFile(eng); };

  $$("[data-step]", host).forEach(function (btn) {
    btn.onclick = function () { draftStep = btn.getAttribute("data-step"); render(); };
  });
  $$("[data-annex]", host).forEach(function (btn) {
    btn.onclick = function () { annexPick = btn.getAttribute("data-annex"); render(); };
  });
  $$("[data-hfilter]", host).forEach(function (btn) {
    btn.onclick = function () { holderFilter = btn.getAttribute("data-hfilter"); reRender(); };
  });
  var hq = $("#hq", host);
  if (hq) {
    hq.oninput = function () {
      holderQ = this.value;
      clearTimeout(hq._t);
      hq._t = setTimeout(function () {
        reRender();
        var el = $("#hq"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      }, 260);
    };
  }

  $$("[data-role]", host).forEach(function (sel) {
    sel.onchange = function () {
      cap.roles[sel.getAttribute("data-role")] = sel.value;
      save(); reRender();
    };
  });
  $$("[data-alias]", host).forEach(function (inp) {
    inp.onchange = function () {
      var k = inp.getAttribute("data-alias"), v = inp.value.trim();
      if (v) cap.aliases[k] = v; else delete cap.aliases[k];
      save(); reRender();
    };
  });
  var base = $("#capBase", host);
  if (base) base.onchange = function () {
    var n = capNum(this.value);
    cap.dilutedBase = n && n > 0 ? n : capDefaultBase(capBuilt(eng));
    save(); render();
  };
  $$("[data-allot]", host).forEach(function (btn) {
    btn.onclick = function () { allotteeModal(eng, btn.getAttribute("data-allot")); };
  });

  var mdz = $("#matrixDrop", host);
  if (mdz) mdz.onclick = function () { pickMatrixFile(eng); };
  /* the whole card takes a drop — a button is too small a target */
  var mcard = $("#matrixCard", host);
  if (mcard) {
    ["dragenter", "dragover"].forEach(function (ev) {
      mcard.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; mcard.classList.add("drag"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      mcard.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); mcard.classList.remove("drag"); });
    });
    mcard.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readMatrixFile(eng, f);
    });
  }

  var gen = $("#capGen", host);
  if (gen) gen.onclick = function () { pickCertFile(eng); };
  var dz = $("#certDrop", host);
  if (dz) {
    dz.onclick = function () { pickCertFile(eng); };
    ["dragenter", "dragover"].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; dz.classList.add("drag"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.remove("drag"); });
    });
    dz.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) makeCertificate(eng, f);
    });
  }
}

/* ---------------- allottees the sheet could not give ---------------- */
function allotteeModal(eng, key) {
  var cap = capOf(eng), b = capBuilt(eng);
  var g = b.groups.filter(function (x) { return x.key === key; })[0];
  if (!g) return;
  var list = (cap.manualAllottees[key] || []).slice();
  /* start from whatever could be read out of the workbook sentence, so this is
     a list to correct rather than one to type from scratch */
  if (!list.length && g.proseRead) list = g.proseRead.map(function (a) { return { name: a.name, shares: a.shares }; });
  if (!list.length) list = [{ name: "", shares: null }];
  function rowHtml(a, i) {
    return '<div class="allot-row" data-i="' + i + '">' +
      '<input class="f-input text" type="text" placeholder="Name of allottee" value="' + esc(a.name || "") + '" data-an="' + i + '" />' +
      '<input class="f-input a4-num" type="text" placeholder="Shares" value="' + esc(a.shares == null ? "" : fmtNum(a.shares)) + '" data-as="' + i + '" />' +
      '<button class="itm-del" data-ad="' + i + '" title="Remove">&#10005;</button></div>';
  }
  function body() {
    return '<div class="note-banner"><span>&#8505;</span><div>' + fmtDrhpDate(g.dateISO) + " &middot; " + esc(g.nature) +
      "<br />The workbook records this as <em>“" + esc(String(g.proseText || g.rows[0].namesRaw).slice(0, 220)) + "”</em> — a sentence rather than a list." +
      (g.proseRead && g.proseTies
        ? " The names below were read out of it and add up correctly; correct them if anything is off."
        : g.proseRead
          ? " The names below were read out of it, but " + esc(proseWhy(g))
          : " " + esc(proseWhy(g))) +
      "<br />They should add up to <strong>" + fmtNum(Math.abs(g.shares)) + "</strong> shares.</div></div>" +
      '<div id="allotList">' + list.map(rowHtml).join("") + "</div>" +
      '<button class="btn btn-ghost btn-sm" id="allotAdd" style="margin-top:8px">+ Add allottee</button>' +
      '<div class="fmsg" id="allotSum"></div>';
  }
  openModal("Allottees — " + fmtDrhpDate(g.dateISO), body(),
    '<button class="btn btn-ghost" id="allotCancel">Cancel</button><button class="btn btn-primary" id="allotSave">Save allottees</button>', "form");

  function collect() {
    var out = [];
    $$("#allotList .allot-row").forEach(function (r) {
      var i = r.getAttribute("data-i");
      var nm = $('[data-an="' + i + '"]', r).value.trim();
      var sh = capNum($('[data-as="' + i + '"]', r).value);
      if (nm || sh != null) out.push({ name: nm, shares: sh, srcRow: g.rows[0].srcRow });
    });
    return out;
  }
  function refreshSum() {
    var tot = collect().reduce(function (s, a) { return s + (a.shares || 0); }, 0);
    var want = Math.abs(g.shares || 0);
    var el = $("#allotSum");
    if (!el) return;
    if (!tot) { el.innerHTML = ""; return; }
    var ok = Math.abs(tot - want) < 0.5;
    el.className = "field-msg " + (ok ? "ok" : "warn");
    el.innerHTML = (ok ? "&#10003; " : "&#9888; ") + fmtNum(tot) + " of " + fmtNum(want) + " shares" + (ok ? " — matches the entry." : " — does not match the entry yet.");
  }
  function wire() {
    $$("#allotList input").forEach(function (i) { i.oninput = refreshSum; });
    $$("[data-ad]").forEach(function (btn) {
      btn.onclick = function () {
        list = collect();
        list.splice(+btn.getAttribute("data-ad"), 1);
        if (!list.length) list = [{ name: "", shares: null }];
        $("#allotList").innerHTML = list.map(rowHtml).join("");
        wire(); refreshSum();
      };
    });
    var add = $("#allotAdd");
    if (add) add.onclick = function () {
      list = collect(); list.push({ name: "", shares: null });
      $("#allotList").innerHTML = list.map(rowHtml).join("");
      wire(); refreshSum();
    };
  }
  wire(); refreshSum();
  $("#allotCancel").onclick = closeModal;
  $("#allotSave").onclick = function () {
    var out = collect().filter(function (a) { return a.name; });
    if (!out.length) delete cap.manualAllottees[key]; else cap.manualAllottees[key] = out;
    save(); closeModal(); render();
    toast(out.length ? out.length + " allottee(s) saved" : "Allottees cleared", "success");
  };
}

/* ---------------- certificate generation ---------------- */
/* Where each annexure goes, per certificate. The anchor is the heading the
   firm's format already carries; the table replaces the [●] under it.    */
function certSlotDefs(b) {
  return [{
    name: "Certificate on Share Capital Build Up",
    slots: [
      { anchor: /^Build-up of equity share capital/i, table: b.B, label: "Annexure B — equity" },
      { anchor: /^Build-up of preference share capital/i, table: b.Bpref, label: "Annexure B — preference" },
      { anchor: /build-up of the Promoters.{0,3} equity shareholding/i, table: b.C, label: "Annexure C — equity" },
      { anchor: /build-up of the Promoters.{0,3} preference shareholding/i, table: b.Cpref, label: "Annexure C — preference" },
      { anchor: /Details of transfers of Shares by the Promoter/i, table: b.D, label: "Annexure D — transfers" }
    ]
  }];
}
function pickCertFile(eng) {
  var inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".docx";
  inp.onchange = function () { if (inp.files[0]) makeCertificate(eng, inp.files[0]); };
  inp.click();
}
function makeCertificate(eng, file) {
  var b = capBuilt(eng);
  showLoading("Filling " + file.name + "…");
  var rd = new FileReader();
  rd.onload = function () {
    var defs = certSlotDefs(b);
    var def = defs[0];
    var slots = def.slots.filter(function (s) { return s.table; });
    fillDocx(rd.result, slots, { totalWidth: 13900 }).then(function (res) {
      hideLoading();
      var okCount = res.report.filter(function (r) { return r.ok; }).length;
      if (!okCount) {
        toast("No annexure placeholders found in that document", "error");
        reportCert(res.report, slots, 0, null);
        return;
      }
      var name = file.name.replace(/\.docx$/i, "") + " (filled " + todayISO() + ").docx";
      download(new Blob([res.bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), name);
      logDoc(capOf(eng), "certificate", file.name, okCount + " of " + slots.length + " annexure(s) filled");
      save(); reRender();
      reportCert(res.report, slots, okCount, name);
      toast("Filled " + okCount + " annexure(s) — " + name, "success");
    }).catch(function (e) {
      hideLoading();
      toast("Could not fill that document: " + (e && e.message ? e.message : "unknown error"), "error");
    });
  };
  rd.onerror = function () { hideLoading(); toast("Could not read that file", "error"); };
  rd.readAsArrayBuffer(file);
}
function reportCert(report, slots, okCount, name) {
  var host = $("#certReport");
  if (!host) return;
  var h = '<div class="note-banner ' + (okCount === slots.length ? "ok" : "warn") + '" style="margin-top:14px"><span>' +
    (okCount === slots.length ? "&#10003;" : "&#9888;") + "</span><div><strong>" +
    (name ? esc(name) + " downloaded." : "Nothing was written.") + "</strong> " +
    okCount + " of " + slots.length + " annexure placeholder(s) filled.</div></div>";
  h += '<div class="table-wrap"><table class="fu-table"><tbody>' + report.map(function (r, i) {
    var s = slots[i] || {};
    return "<tr><td>" + esc(s.label || "") + "</td><td>" +
      (r.ok ? '<span class="pill st-received">Filled</span> <span class="hint">replaced “' + esc(r.was) + "”</span>"
            : '<span class="pill st-pending">Not found</span> <span class="hint">' + esc(r.why) + "</span>") +
      "</td></tr>";
  }).join("") + "</tbody></table></div>";
  host.innerHTML = h;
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
  parseCapTable: parseCapTable, groupEvents: groupEvents, withCumulative: withCumulative,
  annexureB: annexureB, annexureC: annexureC, annexureD: annexureD, reconcile: reconcile,
  shareholders: shareholders, roleOf: roleOf, capBuilt: capBuilt, fillDocx: fillDocx,
  wTable: wTable, blockText: blockText, bodyBlocks: bodyBlocks, capOf: capOf,
  matrixNames: matrixNames, readMatrixDocx: readMatrixDocx, applyMatrix: applyMatrix,
  splitMatrixCell: splitMatrixCell, normName: normName, parseCapDate: parseCapDate, capSorted: capSorted,
  parseTracker: parseTracker, requisitionText: requisitionText, seedSections: seedSections,
  countItems: countItems, certState: certState, xlDate: xlDate, stFromText: stFromText,
  state: function () { return state; }, save: save, render: render,
  setView: function (v) { curView = v; render(); }
};

})();
