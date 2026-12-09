/* BSE / NSE Filings: what the stock exchanges published for a listed company, and whether each SEBI filing it owed
   was made on time.

   Four tabs: Compliance (each event in the year with its obligations, one line each: due, filed, days late, verdict),
   Filings (everything collected), Data sources (the collection log that explains every "Could not verify") and
   Listing (link the company to its BSE / NSE listing). Collection itself runs in the separate refresh worker; the
   Refresh button only queues a job and this screen follows it.

   The rule on screen, as in the previous tool: "Could not verify" is grey and never red. It means the exchange could
   not be read, not that the company failed to file. */

import * as api from "./api.js";
import { company, state } from "./state.js";
import { $, esc, fmtDate, fmtDateTime, toast } from "./util.js";
import { mountTabs } from "./tabs.js";
import { closeModal, openModal } from "./entity.js";

const TONE_CLASS = { ok: "bs-ok", finding: "bs-no", open: "bs-prog", unknown: "bs-unverified" };
const LATE_CLASS = "bs-part";
const PHASES = { events: "Preparing the year", collecting: "Reading the exchange", analysing: "Checking obligations",
  announcements: "Reading announcements" };

let ctx = null;          // { cid, summary, meta, exchange }
let poll = null;

const base = (cid) => `/exchange/companies/${cid}`;
const badge = (o) => `<span class="badge-soft ${o.status === "late" ? LATE_CLASS : (TONE_CLASS[o.tone] || "bs-na")}">${esc(o.status_label)}</span>`;
const docLink = (url, text) => (url && /^https:\/\//.test(url)
  ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text || "document")}</a>` : esc(text || ""));

export async function render() {
  stopPolling();
  const co = company();
  const cid = state.companyId;
  $("#crumb").textContent = "";
  $("#pageTitle").textContent = "BSE / NSE Filings";
  $("#pageSub").innerHTML = `${esc(co ? co.name : "")} &middot; <span class="text-muted">filings published by the stock exchanges, checked against SEBI deadlines</span>`;
  $("#view").innerHTML = `<div class="tbl-card p-4 text-muted">Loading…</div>`;
  try {
    const [summary, meta] = await Promise.all([api.get(base(cid)), api.get("/exchange/meta")]);
    ctx = { cid, summary, meta, exchange: (summary.listings[0] || {}).exchange || null };
  } catch (e) {
    $("#view").innerHTML = `<div class="tbl-card p-4 text-danger">${esc(e.message)}</div>`;
    return;
  }
  draw();
}

function draw() {
  const { summary } = ctx;
  const listed = summary.listings.length > 0;
  $("#view").innerHTML = `<div id="exchange-tab">
      <div class="tbl-card p-3 mb-3" id="exHead">${headHTML()}</div>
      <div id="exTabs"></div></div>`;
  wireHead();
  const tabs = listed
    ? [{ id: "compliance", label: "Compliance", render: compliancePane },
       { id: "filings", label: "Filings", render: filingsPane },
       { id: "sources", label: "Data sources", render: sourcesPane },
       { id: "listing", label: "Listing", render: listingPane }]
    : [{ id: "listing", label: "Listing", render: listingPane }];
  mountTabs($("#exTabs"), tabs, { active: state.tab });
  followJob(summary.job);
}

/* ---------- header: listings, last read, refresh ---------- */

function headHTML() {
  const { summary } = ctx;
  if (!summary.listings.length) {
    return `<div class="fw-semibold">Not linked to a stock exchange listing yet</div>
      <div class="small text-muted">Open <strong>Listing</strong> to find this company on BSE or NSE. Only listed companies have exchange filings.</div>`;
  }
  const chips = summary.listings.map((l) => `<span class="ss-chip me-2"><strong>${esc(l.exchange)}</strong> ${esc(l.identifier)}
      ${l.symbol && l.symbol !== l.identifier ? "&middot; " + esc(l.symbol) : ""} <span class="text-muted">since ${esc(fmtDate(l.tracked_from))}</span></span>`).join("");
  const picker = summary.listings.length > 1
    ? `<select class="form-select form-select-sm w-auto d-inline-block ms-2" id="exExchange">${summary.listings.map((l) =>
        `<option value="${esc(l.exchange)}" ${l.exchange === ctx.exchange ? "selected" : ""}>${esc(l.exchange)}</option>`).join("")}</select>` : "";
  return `<div class="d-flex flex-wrap align-items-center gap-2">
      <div class="flex-grow-1">${chips}${picker}
        <div class="small text-muted mt-1">ISIN ${esc(summary.company.isin || "—")} &middot; last read ${summary.last_run_at ? esc(fmtDateTime(summary.last_run_at)) : "never"}</div></div>
      ${summary.can_write ? `<button class="btn btn-sm btn-outline-brand" id="exRefresh" type="button" title="Read every feed for this company again now">
        <svg class="refresh-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>
        Refresh from exchange</button>` : ""}
    </div><div id="exJob" class="mt-2"></div>`;
}

function wireHead() {
  const pick = $("#exExchange");
  if (pick) pick.addEventListener("change", () => { ctx.exchange = pick.value; draw(); });
  const btn = $("#exRefresh");
  if (btn) btn.addEventListener("click", async () => {
    try {
      const { job } = await api.post(`${base(ctx.cid)}/refresh`);
      followJob(job);
    } catch (e) { toast(e.message); }
  });
}

/* ---------- following a refresh job ---------- */

function stopPolling() { if (poll) { clearTimeout(poll); poll = null; } }

function followJob(job) {
  stopPolling();
  const host = $("#exJob");
  const btn = $("#exRefresh");
  if (!host) return;
  const open = job && (job.status === "queued" || job.status === "running");
  if (btn) { btn.disabled = !!open; btn.classList.toggle("is-refreshing", !!open); }
  if (!job) { host.innerHTML = ""; return; }
  if (open) {
    const p = job.progress || {};
    const frac = p.total ? Math.round((100 * (p.done || 0)) / p.total) : null;
    host.innerHTML = `<div class="refresh-strip"><strong>${job.status === "queued" ? "Waiting for the refresh worker" : esc(PHASES[p.phase] || "Working")}</strong>
      <div class="progress"><div class="progress-bar ${frac === null ? "progress-bar-striped progress-bar-animated w-100" : ""}" style="${frac === null ? "" : `width:${frac}%`}"></div></div>
      <span class="text-muted">${p.total ? `${p.done || 0} of ${p.total} feeds · ${p.filings || 0} filings${p.failed ? ` · ${p.failed} could not be read` : ""}` : ""}</span></div>`;
    poll = setTimeout(async () => {
      if (!document.body.contains(host)) return;           // the user left this screen
      try {
        const res = await api.get(`${base(ctx.cid)}/refresh`);
        if (res.job && (res.job.status === "done" || res.job.status === "failed")) {
          toast(res.job.status === "done" ? "The exchange data has been refreshed." : (res.job.error || "The refresh failed."));
          render();
        } else followJob(res.job);
      } catch (e) { followJob(job); }
    }, 4000);
  } else if (job.status === "failed") {
    host.innerHTML = `<div class="small text-danger">The last refresh did not finish: ${esc(job.error || "unknown error")}</div>`;
  } else {
    const failed = ((job.progress || {}).summary || {}).failed || [];
    host.innerHTML = failed.length
      ? `<div class="small"><span class="badge-soft bs-unverified">${failed.length} feed${failed.length === 1 ? "" : "s"} could not be read</span>
         <span class="text-muted">in the last refresh (${esc(fmtDateTime(job.finished_at))}). See Data sources.</span></div>` : "";
  }
}

/* ---------- Compliance ---------- */

async function compliancePane(pane) {
  pane.innerHTML = `<div class="tbl-card p-4 text-muted">Loading…</div>`;
  let data;
  try {
    data = await api.get(`${base(ctx.cid)}/compliance`, { fy: state.fy, exchange: ctx.exchange });
  } catch (e) { pane.innerHTML = `<div class="tbl-card p-4 text-danger">${esc(e.message)}</div>`; return; }
  const order = ["filed", "late", "not_filed", "absent", "present", "pending", "unverified", "not_implemented"];
  const strip = order.filter((k) => data.counts[k]).map((k) => `<span class="badge-soft ${
    k === "late" ? LATE_CLASS : (TONE_CLASS[(ctx.meta.statuses.find((s) => s.key === k) || {}).tone] || "bs-na")} me-1">${esc(data.statuses[k])}: ${data.counts[k]}</span>`).join("");
  const canAdd = ctx.summary.can_write && ctx.meta.creatable_events.length;
  pane.innerHTML = `<div class="tbl-card p-3">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
        <div class="flex-grow-1">${strip || `<span class="text-muted small">Nothing has been checked for ${esc(state.fy || "this year")} yet.</span>`}</div>
        ${canAdd ? `<button class="btn btn-sm btn-outline-brand" id="exAddEvent" type="button">Put a meeting on record</button>` : ""}</div>
      <div class="small text-muted mb-3"><span class="badge-soft bs-unverified">Could not verify</span> means the exchange's data could not be read
        (see Data sources). It is not a finding that the company did not file.</div>
      ${data.events.length ? data.events.map(eventHTML).join("") : `<div class="text-muted">No events for ${esc(state.fy || "this year")}.</div>`}
    </div>`;
  const add = $("#exAddEvent", pane);
  if (add) add.addEventListener("click", () => addEventModal(() => compliancePane(pane)));
  pane.querySelectorAll("[data-withdraw]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Withdraw this meeting and its obligations? It stays in the record as withdrawn.")) return;
    try {
      await api.post(`${base(ctx.cid)}/events/${b.dataset.withdraw}/withdraw`);
      toast("The meeting was withdrawn.");
      compliancePane(pane);
    } catch (e) { toast(e.message); }
  }));
}

function eventHTML(e) {
  const origin = { feed: "from an exchange filing", time: "period end", auditor: "put on record by hand" }[e.origin] || e.origin;
  const when = e.origin === "time" ? fmtDate(e.at) : fmtDateTime(e.at);
  const rows = e.obligations.map((o) => `<tr>
      <td>${esc(o.name)}<div class="small text-muted">${esc(o.regulation)}${o.source ? " · " + esc(o.source) : ""}</div></td>
      <td class="text-nowrap">${esc(fmtDate(o.due_at))}</td>
      <td class="text-nowrap">${o.filed_at ? esc(fmtDate(o.filed_at)) : "—"}${o.days_late ? `<div class="small text-danger">${o.days_late} day${o.days_late === 1 ? "" : "s"} late</div>` : ""}</td>
      <td class="text-nowrap">${badge(o)}</td>
      <td class="small">${o.evidence.slice(0, 2).map((f) => docLink(f.url, f.headline || "filing")).join("<br>")}</td></tr>`).join("");
  return `<section class="md-card md-wide mb-3"><div class="md-h-row">
      <h3 class="md-h">${esc(e.name)} <span class="text-muted fw-normal">&middot; ${esc(when)} &middot; ${esc(e.exchange)} &middot; ${esc(origin)}</span></h3>
      ${e.origin === "auditor" && ctx.summary.can_write ? `<button class="btn btn-sm btn-link text-danger" type="button" data-withdraw="${e.id}">Withdraw</button>` : ""}</div>
    ${e.note ? `<div class="small mb-2">${esc(e.note)}</div>` : ""}
    ${rows ? `<table class="table table-sm align-middle mb-0"><thead><tr><th>Obligation</th><th style="width:120px">Due</th>
      <th style="width:130px">Filed</th><th style="width:160px">Status</th><th style="width:260px">Evidence</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<div class="small text-muted">No obligations.</div>`}</section>`;
}

function addEventModal(done) {
  const types = ctx.meta.creatable_events.filter((t) => t.exchanges.some((x) => ctx.summary.listings.some((l) => l.exchange === x)));
  const exchanges = ctx.summary.listings.map((l) => l.exchange);
  const entry = openModal(`<div class="modal-header"><h5 class="modal-title">Put a meeting on record</h5>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body"><form id="exEvForm" novalidate>
      <p class="small text-muted">For a meeting that was held but that no exchange filing disclosed. Its obligations are checked straight away.</p>
      <div class="mb-2"><label class="form-label" for="exEvType">Meeting</label><select class="form-select" id="exEvType" name="event_type">${types.map((t) =>
        `<option value="${esc(t.type)}">${esc(t.name)}</option>`).join("")}</select></div>
      <div class="row g-2 mb-2"><div class="col"><label class="form-label" for="exEvDate">Date</label><input class="form-control" type="date" id="exEvDate" name="date" required></div>
        <div class="col"><label class="form-label" for="exEvTime">Time</label><input class="form-control" type="time" id="exEvTime" name="time" value="11:00"></div>
        <div class="col"><label class="form-label" for="exEvExchange">Exchange</label><select class="form-select" id="exEvExchange" name="exchange">${exchanges.map((x) =>
          `<option ${x === ctx.exchange ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></div></div>
      <div class="mb-2"><label class="form-label" for="exEvNote">Note</label><textarea class="form-control" id="exEvNote" name="note" rows="2" placeholder="Where it is recorded, e.g. the minutes book"></textarea></div>
      <div class="text-danger small" id="exEvErr" role="alert"></div></form></div>
    <div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
      <button type="button" class="btn btn-brand" id="exEvSave">Save</button></div>`, { size: "modal-md" });
  const root = entry.el;
  $("#exEvSave", root).addEventListener("click", async () => {
    const f = $("#exEvForm", root);
    const body = Object.fromEntries(new FormData(f).entries());
    try {
      await api.post(`${base(ctx.cid)}/events`, body);
      closeModal(entry);
      toast("The meeting was put on record.");
      done();
    } catch (e) { $("#exEvErr", root).textContent = e.message; }
  });
}

/* ---------- Filings ---------- */

async function filingsPane(pane, page = 1, type = "") {
  pane.innerHTML = `<div class="tbl-card p-4 text-muted">Loading…</div>`;
  let data;
  try {
    data = await api.get(`${base(ctx.cid)}/filings`, { fy: state.fy, exchange: ctx.exchange, type: type || undefined, page, size: 50 });
  } catch (e) { pane.innerHTML = `<div class="tbl-card p-4 text-danger">${esc(e.message)}</div>`; return; }
  const pages = Math.max(1, Math.ceil(data.total / data.size));
  pane.innerHTML = `<div class="tbl-card p-3">
      <div class="d-flex flex-wrap gap-2 align-items-center mb-2">
        <select class="form-select form-select-sm w-auto" id="exType"><option value="">All kinds of filing</option>${data.types.map((t) =>
          `<option value="${esc(t.type)}" ${t.type === type ? "selected" : ""}>${esc(t.label)} (${t.count})</option>`).join("")}</select>
        <span class="small text-muted flex-grow-1">${data.total} filing${data.total === 1 ? "" : "s"} in ${esc(state.fy || "all years")}</span>
        <button class="btn btn-sm btn-outline-secondary" id="exPrev" ${page <= 1 ? "disabled" : ""}>Previous</button>
        <span class="small">${page} / ${pages}</span>
        <button class="btn btn-sm btn-outline-secondary" id="exNext" ${page >= pages ? "disabled" : ""}>Next</button></div>
      ${data.rows.length ? `<table class="table table-sm align-middle mb-0"><thead><tr><th>Filing</th><th style="width:220px">Kind</th>
          <th style="width:80px">Exchange</th><th style="width:150px">Submitted</th><th style="width:150px">Published</th></tr></thead><tbody>${data.rows.map((r) => `<tr>
          <td>${docLink(r.document_url, r.headline || r.type_label)}</td><td class="small">${esc(r.type_label)}</td><td>${esc(r.exchange)}</td>
          <td class="small text-nowrap">${esc(fmtDateTime(r.submitted_at))}</td><td class="small text-nowrap">${esc(fmtDateTime(r.disseminated_at))}</td></tr>`).join("")}</tbody></table>`
        : `<div class="text-muted">No filings collected for this year.</div>`}</div>`;
  $("#exType", pane).addEventListener("change", (ev) => filingsPane(pane, 1, ev.target.value));
  $("#exPrev", pane).addEventListener("click", () => filingsPane(pane, page - 1, type));
  $("#exNext", pane).addEventListener("click", () => filingsPane(pane, page + 1, type));
}

/* ---------- Data sources ---------- */

async function sourcesPane(pane) {
  pane.innerHTML = `<div class="tbl-card p-4 text-muted">Loading…</div>`;
  let data;
  try { data = await api.get(`${base(ctx.cid)}/sources`); } catch (e) {
    pane.innerHTML = `<div class="tbl-card p-4 text-danger">${esc(e.message)}</div>`; return;
  }
  const rows = data.sources.filter((s) => !ctx.exchange || s.exchange === ctx.exchange);
  pane.innerHTML = `<div class="tbl-card p-3"><div class="small text-muted mb-2">Each feed of the exchange this company is read from.
      When a feed could not be read, the obligations it proves show <span class="badge-soft bs-unverified">Could not verify</span> until it is read again.</div>
    <table class="table table-sm align-middle src-table mb-0"><thead><tr><th>Feed</th><th style="width:70px">Exchange</th><th style="width:220px">Last attempt</th>
      <th style="width:150px">When</th><th style="width:80px">Records</th><th style="width:150px">Next try</th></tr></thead><tbody>${rows.map((s) => `<tr>
      <td>${esc(s.name)}${s.error && !s.verified ? `<div class="src-err">${esc(s.error)}</div>` : ""}</td><td>${esc(s.exchange)}</td>
      <td class="text-nowrap"><span class="badge-soft ${s.status === null ? "bs-na" : (s.verified ? "bs-ok" : "bs-unverified")}">${esc(s.status_label)}</span></td>
      <td class="text-nowrap">${esc(fmtDateTime(s.last_attempt))}</td><td>${s.records === null ? "—" : esc(s.records)}</td>
      <td class="text-nowrap">${esc(fmtDateTime(s.next_attempt))}</td></tr>`).join("")}</tbody></table></div>`;
}

/* ---------- Listing ---------- */

function fyStart() {
  const m = /^(\d{4})-/.exec(state.fy || "");
  return m ? `${Number(m[1]) - 1}-04-01` : `${new Date().getFullYear() - 1}-04-01`;
}

function listingPane(pane) {
  const { summary, meta } = ctx;
  const missing = meta.exchanges.filter((x) => !summary.listings.some((l) => l.exchange === x));
  pane.innerHTML = `<div class="tbl-card p-3">
      ${summary.listings.length ? `<table class="table table-sm align-middle"><thead><tr><th>Exchange</th><th>Code</th><th>Symbol</th>
        <th>Name on the exchange</th><th>Collected from</th><th></th></tr></thead><tbody>${summary.listings.map((l) => `<tr>
        <td>${esc(l.exchange)}</td><td>${esc(l.identifier)}</td><td>${esc(l.symbol)}</td><td>${esc(l.name || "")}</td>
        <td>${esc(fmtDate(l.tracked_from))}</td><td class="text-end">${summary.can_write
          ? `<button class="btn btn-sm btn-link text-danger" data-stop="${l.id}" type="button">Stop collecting</button>` : ""}</td></tr>`).join("")}</tbody></table>` : ""}
      ${summary.can_write && missing.length ? `<h3 class="md-h mt-2">Link a listing</h3>
        <div class="small text-muted mb-2">Search the exchange's own list by company name, scrip code, symbol or ISIN.</div>
        <div class="row g-2 align-items-end">
          <div class="col-auto"><label class="form-label" for="exLinkEx">Exchange</label><select class="form-select" id="exLinkEx">${missing.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div>
          <div class="col"><label class="form-label" for="exLinkQ">Company</label><input class="form-control" id="exLinkQ" placeholder="Type at least two letters" autocomplete="off"></div>
          <div class="col-auto"><label class="form-label" for="exLinkFrom">Collect from</label><input class="form-control" type="date" id="exLinkFrom" value="${esc(fyStart())}"></div></div>
        <div id="exLinkResults" class="mt-2"></div>`
        : (!summary.listings.length ? `<div class="text-muted">You can read this company but not change it.</div>` : "")}
    </div>`;
  pane.querySelectorAll("[data-stop]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Stop collecting this listing? Filings and verdicts already collected stay on record.")) return;
    try { await api.post(`${base(ctx.cid)}/listings/${b.dataset.stop}/archive`); toast("Collection stopped."); render(); } catch (e) { toast(e.message); }
  }));
  const q = $("#exLinkQ", pane);
  if (!q) return;
  let timer = null;
  const search = async () => {
    const host = $("#exLinkResults", pane);
    if (q.value.trim().length < 2) { host.innerHTML = ""; return; }
    try {
      const res = await api.get("/exchange/directory", { q: q.value.trim(), exchange: $("#exLinkEx", pane).value });
      host.innerHTML = res.results.length ? `<div class="list-group">${res.results.map((r) => `<button type="button" class="list-group-item list-group-item-action"
          data-pick="${esc(r.identifier)}"><strong>${esc(r.name)}</strong> <span class="text-muted">${esc(r.exchange)} ${esc(r.identifier)} · ${esc(r.symbol)} · ${esc(r.isin)}</span></button>`).join("")}</div>`
        : `<div class="small text-muted">${res.loaded ? "No company on the exchange's list matches." : "The exchange's company list has not been downloaded yet (the refresh worker does it daily)."}</div>`;
      host.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", async () => {
        try {
          await api.post(`${base(ctx.cid)}/listings`, { exchange: $("#exLinkEx", pane).value, identifier: b.dataset.pick,
            tracked_from: $("#exLinkFrom", pane).value });
          toast("Linked. The first collection has been queued.");
          state.tab = "compliance";
          render();
        } catch (e) { toast(e.message); }
      }));
    } catch (e) { host.innerHTML = `<div class="small text-danger">${esc(e.message)}</div>`; }
  };
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 300); });
  $("#exLinkEx", pane).addEventListener("change", search);
}
