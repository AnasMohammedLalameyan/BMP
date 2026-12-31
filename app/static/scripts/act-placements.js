/* Private Placement: the list of a company's issues, and one issue with its tabs.
   Address: #/placements  and  #/placements/{id}/{tab}. */

import * as P from "./act-placement-api.js";
import * as ai from "./act-placement-ai.js";
import { modal } from "./act-drafting-api.js";
import * as details from "./act-placement-details.js";
import * as allottees from "./act-placement-allottees.js";
import * as checklist from "./act-placement-checklist.js";
import * as documents from "./act-placement-documents.js";
import * as records from "./act-record-updates.js";
import { renderHistory } from "./act-history.js";
import { $, esc, fmtDate, fmtNumber, toast } from "./util.js";

const TABS = [["details", "Details"], ["allottees", "Allottees"], ["checklist", "Checklist"], ["documents", "Documents"], ["compliance", "Compliance check"], ["history", "History"]];
const tabs = () => (ai.enabled() ? [...TABS, ["assistant", "Assistant"]] : TABS);
const KEYS = ["identified_persons", "number_of_securities"];
let archived = false, dirty = false, turn = 0;

const badge = (s) => `<span class="badge-soft ${P.STATUS_CLASS[s]}">${esc(s)}</span>`;
const bar = (n) => `<div class="progress pp-bar" role="progressbar" aria-label="Checklist progress" aria-valuenow="${n}" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" style="width:${n}%"></div></div>`;
const LEAVE = "Your changes on this page are not saved. Leave without saving?";
window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });

/** Called before the page moves away: false keeps the user where they are. */
export function canLeave() {
  if (dirty && !window.confirm(LEAVE)) return false;
  dirty = false;
  return true;
}

export async function show(ctx) {
  const mine = ++turn;
  const [, id, tab] = ctx.parts;
  $("#crumb").textContent = "Activities Dashboard";
  $("#regActions").innerHTML = "";
  $("#view").innerHTML = `<div class="text-muted p-3">Loading…</div>`;
  try {
    if (id && /^\d+$/.test(id)) {
      const d = await P.load(id);
      if (mine !== turn) return;
      if (d.company.id !== ctx.companyId()) await ctx.selectCompany(d.company.id);        // a link to another company's issue
      drawIssue(d, tabs().some(([k]) => k === tab) ? tab : "details", ctx);
      if (tab === "official") {                                                                // an address from before the popup
        history.replaceState(null, "", `#/placements/${d.placement.id}/details`);
        records.open("placement", d.placement.id);
      }
    } else {
      const out = await P.list(ctx.companyId(), archived);
      if (mine === turn) drawList(out, ctx);
    }
  } catch (e) {
    if (mine !== turn) return;
    $("#pageTitle").textContent = "Private Placement";
    $("#pageSub").textContent = "";
    $("#view").innerHTML = `<div class="tbl-card p-5 text-center text-muted">${esc(e.message)}<br><a href="#/placements">All private placements</a></div>`;
  }
}

/* ---- the list ---- */
function drawList(out, ctx) {
  $("#pageTitle").textContent = "Private Placement";
  $("#pageSub").textContent = "Issues of securities under Section 42, across all financial years";
  $("#regActions").innerHTML = out.can_write ? `<button class="btn btn-brand" id="ppNew" type="button">+ New private placement</button>` : "";
  $("#view").innerHTML = `<div class="list-bar"><div class="left"></div><div class="right"><label class="small"><input type="checkbox" id="ppArchived" ${archived ? "checked" : ""}> Show archived</label></div></div>
    <div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Reference</th><th>Security</th><th class="num">Number</th><th class="num">Amount ₹</th>
      <th class="num">Allottees</th><th>Started</th><th>Next due</th><th>Progress</th><th>Status</th></tr></thead><tbody>${out.placements.length ? out.placements.map((r) => `<tr data-pp="${r.id}" class="${r.is_archived ? "row-archived" : ""}">
      <td><a href="#/placements/${r.id}/checklist">${esc(r.reference)}</a></td><td>${esc(r.security_type)}</td><td class="num">${esc(fmtNumber(r.number_of_securities))}</td>
      <td class="num">${esc(fmtNumber(r.total_amount, 2))}</td><td class="num">${esc(fmtNumber(r.allottees || r.identified_persons))}</td><td>${esc(fmtDate(r.start_date))}</td>
      <td>${esc(fmtDate(r.next_due)) || '<span class="muted-dash">–</span>'}${r.overdue ? ` <span class="badge-soft bs-no">${r.overdue} overdue</span>` : ""}</td>
      <td>${bar(r.progress)}<span class="small text-muted">${r.progress}%</span></td><td>${badge(r.status)}${r.is_archived ? "" : ` <span data-records-badge="placement:${r.id}"></span>`}</td></tr>`).join("")
      : `<tr><td colspan="9" class="text-center text-muted p-5">No private placement is recorded for this company.</td></tr>`}</tbody></table></div></div>`;
  records.drawBadges(ctx.companyId());
  $("#ppArchived").addEventListener("change", (e) => { archived = e.target.checked; show(ctx); });
  $("#view tbody").addEventListener("click", (e) => { const tr = e.target.closest("[data-pp]"); if (tr && !e.target.closest("a")) location.hash = `#/placements/${tr.dataset.pp}/checklist`; });
  if (out.can_write) $("#ppNew").addEventListener("click", () => startNew(ctx));
}

function startNew(ctx) {
  const now = new Date(), iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const fields = [{ name: "security_type", label: "Type of security", type: "select", options: P.SECURITY_TYPES, required: true },
    { name: "start_date", label: "Start date", type: "date", required: true, help: "Every due date in the checklist is counted from this date." },
    { name: "number_of_securities", label: "Number of securities", type: "number" }, { name: "identified_persons", label: "Number of persons identified", type: "number" }];
  const m = modal("New private placement", `<div class="rec-error" role="alert" hidden></div><div class="rec-grid">${fields.map((f) => P.fieldHTML(f, f.name === "start_date" ? iso : null)).join("")}</div>
      <div class="small text-muted mt-2">The 13-step checklist and the list of required documents are created with it. The rest can be filled in later.</div>`, [
    { label: "Cancel", cls: "btn-outline-secondary" },
    { label: "Create", cls: "btn-brand", act: async () => {
      const box = m.body.querySelector(".rec-error"), body = P.readForm(m.body);
      KEYS.forEach((k) => { if (body[k] == null) delete body[k]; });
      box.hidden = true;
      try { const d = await P.start(ctx.companyId(), body); m.close(); location.hash = `#/placements/${d.placement.id}/details`; } catch (e) { P.showErrors(m.body, e, box); }
    } }]);
  ai.mountStart(m.body, ctx.companyId());
}

/* ---- one issue ---- */
function drawIssue(d, tab, ctx) {
  const p = d.placement, amount = p.total_amount == null ? "" : ` · ₹ ${fmtNumber(p.total_amount, 2)}`;
  $("#crumb").textContent = "Activities Dashboard · Private Placement";
  $("#pageTitle").textContent = `${p.reference}: ${p.security_type}`;
  $("#pageSub").textContent = `${d.company.name}${amount}`;
  $("#regActions").innerHTML = `<a class="btn btn-outline-brand" href="#/placements">All private placements</a>${records.button("placement", p.id)}
    ${d.can_write ? `<button class="btn btn-outline-secondary" id="ppArchive" type="button">Archive</button>` : ""}
    ${d.can_restore ? `<button class="btn btn-brand" id="ppRestore" type="button">Restore</button>` : ""}`;
  $("#view").innerHTML = `<div class="tbl-card p-3 mb-3"><div class="d-flex justify-content-between align-items-center gap-2 flex-wrap"><div>${badge(p.status)}
      ${p.is_archived ? '<span class="badge-soft bs-part">Archived</span>' : ""} <span class="small text-muted ms-1">Started ${esc(fmtDate(p.start_date))}${p.due_date ? `, target ${esc(fmtDate(p.due_date))}` : ""}</span></div>
      <div class="small text-muted">${d.done} of ${d.counted} steps completed</div></div>${bar(d.progress)}</div>
    <nav class="rec-tabs mb-3" aria-label="Sections of this private placement">${tabs().map(([k, l]) => `<a class="rec-tab${k === tab ? " active" : ""}" href="#/placements/${p.id}/${k}" ${k === tab ? 'aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
    <div id="ppBody"></div>`;
  const host = $("#ppBody");
  records.drawBadges(d.company.id);
  const hooks = { setDirty: (on) => { dirty = on; }, onSaved: (saved) => { if (host.isConnected) keepScroll(() => drawIssue(saved, tab, ctx)); },
    reload: async () => { const y = window.scrollY; await show(ctx); window.scrollTo(0, y); } };
  if (tab === "details") details.render(host, d, hooks);
  else if (tab === "allottees") allottees.render(host, d);
  else if (tab === "checklist") checklist.render(host, d, hooks);
  else if (tab === "documents") documents.render(host, d, hooks);
  else if (tab === "assistant") ai.render(host, d);
  else if (tab === "compliance") complianceTab(host, p.id);
  else renderHistory(host, (offset) => P.history(p.id, offset));
  if (d.can_write) $("#ppArchive").addEventListener("click", async () => {
    if (!window.confirm(`Archive ${p.reference}? Its checklist stops with it. You can restore it later from "Show archived".`)) return;
    try { await P.archive(p.id); dirty = false; toast(`${p.reference} archived.`); location.hash = "#/placements"; } catch (e) { toast(e.message); }
  });
  if (d.can_restore) $("#ppRestore").addEventListener("click", async () => {
    try { await P.restore(p.id); toast(`${p.reference} restored.`); show(ctx); } catch (e) { toast(e.message); }
  });
}

function keepScroll(draw) {
  const y = window.scrollY;
  draw();
  window.scrollTo(0, y);
}

/* ---- compliance check ---- */
const LEVELS = [["fail", "bs-no", "Fail"], ["warn", "bs-part", "Check"], ["pass", "bs-ok", "Pass"], ["note", "bs-na", "Not applicable"]];
async function complianceTab(host, id) {
  host.innerHTML = `<div class="text-muted">Checking…</div>`;
  try {
    const out = await P.compliance(id);
    host.innerHTML = `<div class="mb-3">${LEVELS.filter(([k]) => out.counts[k]).map(([k, cls, label]) => `<span class="badge-soft ${cls} me-1">${out.counts[k]} ${label}</span>`).join("")}</div>
      ${LEVELS.map(([k, cls, label]) => out.findings.filter((f) => f.level === k).map((f) => `<div class="pp-finding"><span class="badge-soft ${cls}">${label}</span>
        <div><strong>${esc(f.title)}</strong> <span class="small text-muted">${esc(f.ref)}</span><div class="small">${esc(f.detail)}</div></div></div>`).join("")).join("")}
      <p class="small text-muted mt-3">Worked out from the details, the allottee list and the checklist each time this page opens. Where no actual date is recorded, the due date is used.
      It supports the firm's own review; it does not replace it.</p>`;
  } catch (e) { host.innerHTML = `<div class="rec-error">${esc(e.message)}</div>`; }
}
