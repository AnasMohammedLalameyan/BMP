/* FLA Return: the list of a company's returns, and one return with its tabs.
   Address: #/fla  and  #/fla/{id}/{tab}. */

import * as F from "./act-fla-api.js";
import * as ai from "./act-fla-ai.js";
import { filesHTML, openImport } from "./act-fla-import.js";
import * as papers from "./act-fla-papers.js";
import * as P from "./act-placement-api.js";
import * as sections from "./act-fla-sections.js";
import { modal } from "./act-drafting-api.js";
import { renderHistory } from "./act-history.js";
import * as records from "./act-record-updates.js";
import { $, esc, fmtDate, toast } from "./util.js";

const TABS = [["overview", "Overview"], ["s1", "1. Company details"], ["s2", "2. Financials"], ["s3", "3. Foreign liabilities"], ["s4", "4. Foreign assets"], ["papers", "Letters and papers"], ["checks", "Checks"], ["history", "History"]];
const tabs = () => (ai.enabled() ? [...TABS, ["assistant", "Assistant"]] : TABS);
const LEAVE = "You have changes that are not saved. Leave without saving them?";
let archived = false, dirty = false, turn = 0, jump = null;

window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
/** Asked before the address, the company or the page changes. */
export function canLeave() {
  if (dirty && !window.confirm(LEAVE)) return false;
  dirty = false;
  return true;
}

export async function show(ctx) {
  const mine = ++turn, [, id, tab] = ctx.parts;
  $("#crumb").textContent = "Activities Dashboard";
  $("#regActions").innerHTML = "";
  $("#view").innerHTML = `<div class="text-muted p-3">Loading…</div>`;
  try {
    if (id && /^\d+$/.test(id)) {
      const [d, shape] = await Promise.all([F.load(id), F.form()]);
      if (mine !== turn) return;
      if (d.company.id !== ctx.companyId()) await ctx.selectCompany(d.company.id);
      if (mine === turn) drawOne(d, shape, tabs().some(([k]) => k === tab) ? tab : "overview", ctx);
    } else {
      const out = await F.list(ctx.companyId(), archived);
      if (mine === turn) drawList(out, ctx);
    }
  } catch (e) {
    if (mine !== turn) return;
    $("#pageTitle").textContent = "FLA Return";
    $("#pageSub").textContent = "";
    $("#view").innerHTML = `<div class="tbl-card p-5 text-center text-muted">${esc(e.message)}<br><a href="#/fla">All FLA returns</a></div>`;
  }
}

/* ---- the list ---- */
function drawList(out, ctx) {
  $("#pageTitle").textContent = "FLA Return";
  $("#pageSub").textContent = "RBI's yearly return on foreign liabilities and assets, due by 15 July";
  $("#regActions").innerHTML = out.can_write ? `<button class="btn btn-brand" id="flaNew" type="button">+ New return</button>` : "";
  $("#view").innerHTML = `<div class="list-bar"><div class="left"></div><div class="right"><label class="small"><input type="checkbox" id="flaArchived" ${archived ? "checked" : ""}> Show archived</label></div></div>
    <div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Year</th><th>Status</th><th>Due</th><th>Required fields filled</th><th class="num">To put right</th><th class="num">To check</th><th>Filed on</th></tr></thead><tbody>
      ${out.returns.length ? out.returns.map((r) => `<tr data-fla="${r.id}" class="${r.is_archived ? "row-archived" : ""}"><td><a href="#/fla/${r.id}/overview">${esc(r.year)}</a>${r.is_provisional ? ` ${F.badge("Provisional", "bs-na")}` : ""}</td><td>${F.badge(r.status, F.STATUS_CLASS[r.status])}</td>
        <td>${r.status === "Not due" ? "–" : `${esc(fmtDate(r.due_on))} ${F.dueChip(r.days_left)}`}</td><td>${r.status === "Not due" ? "–" : `${r.percent}%`}</td><td class="num">${r.errors}</td><td class="num">${r.warnings}</td><td>${esc(fmtDate(r.filed_on)) || "–"}</td></tr>`).join("")
    : `<tr><td colspan="7" class="text-center text-muted p-5">No FLA return is recorded for this company.</td></tr>`}</tbody></table></div></div>`;
  $("#flaArchived").addEventListener("change", (e) => { archived = e.target.checked; show(ctx); });
  $("#view tbody").addEventListener("click", (e) => { const tr = e.target.closest("[data-fla]"); if (tr && !e.target.closest("a")) location.hash = `#/fla/${tr.dataset.fla}/overview`; });
  if (out.can_write) $("#flaNew").addEventListener("click", () => {
    const y = out.suggested_year, years = [y, y - 1, y - 2, y - 3, y - 4].map((n) => [String(n), `${n - 1}-${n} (as at 31 March ${n})`]);
    const m = modal("New FLA return", `<div class="rec-error" role="alert" hidden></div><div class="rec-grid">${P.fieldHTML({ name: "year_end", label: "Financial year", type: "select", options: years }, String(y))}
      ${P.fieldHTML({ name: "is_provisional", label: "Unaudited (provisional) figures", type: "check", help: "RBI accepts them by 15 July; revise the return once the accounts are audited." }, false)}</div>
      <div class="small text-muted mt-2">If last year's return is here, its figures become the previous-year column. The company's details, capital and foreign shareholders are filled from its records.</div>`, [{ label: "Cancel", cls: "btn-outline-secondary" },
      { label: "Create", cls: "btn-brand", act: async () => {
        const v = P.readForm(m.body);
        try { begin(await F.start(ctx.companyId(), { year_end: Number(v.year_end), is_provisional: v.is_provisional }), m); } catch (e) { P.showErrors(m.body, e, m.body.querySelector(".rec-error")); }
      } }]);
  });
}

function begin(d, m) {
  if (m) m.close();
  location.hash = `#/fla/${d.return.id}/overview`;
  tell("The return has been started", d.filled);
}
const tell = (title, notes) => modal(title, `<ul class="mb-0">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`, null, { size: "" });

/* ---- one return ---- */
function summary(d) {
  const r = d.return, w = d.work, wrong = F.count(w.findings, "error"), check = F.count(w.findings, "warning");
  return `<div class="d-flex justify-content-between align-items-center gap-2 flex-wrap"><div>${F.badge(r.status, F.STATUS_CLASS[r.status])} ${r.is_provisional ? F.badge("Provisional", "bs-na") : ""} ${r.is_archived ? F.badge("Archived", "bs-part") : ""}
    <span class="small text-muted ms-1">${r.status === "Filed" ? `Filed on ${esc(fmtDate(r.filed_on))}` : r.status === "Not due" ? "The client has confirmed that nothing is due" : `Due ${esc(fmtDate(d.due_on))} ${F.dueChip(d.days_left)}`}</span></div>
    <div class="small">${r.status === "Not due" ? "" : wrong ? F.badge(`${wrong} to put right`, "bs-no") : F.badge("Nothing to put right", "bs-ok")} ${check ? F.badge(`${check} to check`, "bs-warn") : ""}</div></div>`;
}

function drawOne(d, shape, tab, ctx) {
  const r = d.return, again = (saved) => { if ($("#flaBody")) { const y = window.scrollY; drawOne(saved, shape, tab, ctx); window.scrollTo(0, y); } };
  dirty = false;
  $("#crumb").textContent = "Activities Dashboard · FLA Return";
  $("#pageTitle").textContent = `FLA return ${r.year}`;
  $("#pageSub").textContent = `${d.company.name} · ${d.company.cin}`;
  const b = (id, label, cls) => `<button class="btn ${cls || "btn-outline-brand"}" id="${id}" type="button">${label}</button>`;
  $("#regActions").innerHTML = `<a class="btn btn-outline-brand" href="#/fla">All FLA returns</a>${records.button("fla", r.id)}${b("flaExcel", "Excel")}
    ${d.can_write ? { Draft: b("flaReady", "Mark ready", "btn-brand"), Ready: b("flaReopen", "Reopen") + b("flaFiled", "Mark filed…", "btn-brand"), Filed: b("flaReopen", "Reopen to revise"), "Not due": b("flaReopen", "Reopen") }[r.status] + b("flaArchive", "Archive", "btn-outline-secondary") : ""}${d.can_restore ? b("flaRestore", "Restore", "btn-brand") : ""}`;
  $("#view").innerHTML = `<div class="tbl-card p-3 mb-3">${summary(d)}</div>
    <nav class="rec-tabs mb-3" aria-label="Sections of this return">${tabs().map(([k, l]) => { const n = k === "checks" ? 0 : F.count(d.work.findings, "error", k); return `<a class="rec-tab${k === tab ? " active" : ""}" href="#/fla/${r.id}/${k}" ${k === tab ? 'aria-current="page"' : ""}>${l}${n ? ` <span class="badge-soft bs-no" title="To put right">${n}</span>` : ""}</a>`; }).join("")}</nav>${d.can_edit && (tab === "overview" || /^s\d$/.test(tab)) ? `<div class="tbl-card p-3 mb-3" id="flaFiles"><strong>Fill this return from your files</strong>
      <div class="small text-muted mb-2">Upload them one at a time, in Excel (.xlsx): last year's FLA return, then the company's financial statements, then the accounts of each overseas company. Each file is recognised, and you see what was read before anything is saved.</div>
      <div><button type="button" class="btn btn-sm btn-brand" data-file="any">↑ Upload a file</button></div></div>` : ""}<div id="flaBody"></div>`;
  records.drawBadges(d.company.id);
  const host = $("#flaBody"), to = jump;
  jump = null;
  const hooks = { setDirty: (on) => { dirty = on; }, isDirty: () => dirty, onSaved: again, reload: () => show(ctx) };
  $("#view").querySelectorAll("[data-file]").forEach((el) => el.addEventListener("click", () => { if (dirty) { toast("Save your changes first."); return; } openImport(d, el.dataset.file, hooks); }));
  if (/^s\d$/.test(tab)) sections.render(host, d, shape, tab, hooks, to);
  else if (tab === "papers") papers.render(host, d, hooks);
  else if (tab === "assistant") ai.render(host, d);
  else if (tab === "checks") checks(host, d);
  else if (tab === "history") renderHistory(host, (offset) => F.history(r.id, offset));
  else overview(host, d, shape, again, hooks);

  const act = (id, run) => { const el = $(`#${id}`); if (el) el.addEventListener("click", async () => { el.disabled = true; try { await run(); } catch (e) { toast(e.message); } finally { el.disabled = false; } }); };
  const status = async (body) => again(await F.setStatus(r.id, { ...body, updated_at: r.updated_at }));
  act("flaExcel", () => { if (dirty) { toast("Save your changes first."); return null; } return F.workbook(r.id); });
  act("flaReady", async () => { if (dirty) { toast("Save your changes first."); return; } await status({ status: "Ready" }); toast("Marked ready."); });
  act("flaReopen", async () => {
    if (r.status === "Filed" && !window.confirm("Reopen this filed return? The filing date is removed until it is marked filed again. RBI's approval is needed before a revised return can be submitted.")) return;
    await status({ status: "Draft" });
  });
  act("flaFiled", async () => {
    const m = modal("Mark filed", `<div class="rec-error" role="alert" hidden></div><div class="rec-grid">${P.fieldHTML({ name: "filed_on", label: "Filed on FLAIR on", type: "date", required: true }, (d.papers.find((p) => p.kind === "acknowledgement") || {}).dated)}</div><div class="small text-muted mt-2">Nothing is sent to RBI from here.</div>`, [{ label: "Cancel", cls: "btn-outline-secondary" },
      { label: "Mark filed", cls: "btn-brand", act: async () => { try { await status({ status: "Filed", ...P.readForm(m.body) }); m.close(); } catch (e) { P.showErrors(m.body, e, m.body.querySelector(".rec-error")); } } }], { size: "" });
  });
  act("flaArchive", async () => { if (!canLeave() || !window.confirm(`Archive the ${r.year} return? You can restore it later from "Show archived".`)) return; await F.archive(r.id); toast("Archived."); location.hash = "#/fla"; });
  act("flaRestore", async () => { await F.restore(r.id); toast("Restored."); show(ctx); });
}

function overview(host, d, shape, again, hooks) {
  const r = d.return, v = d.work.values, f = d.work.findings, figure = (label, text) => `<div class="tbl-card p-3"><div class="small text-muted">${label}</div><div class="ipo-figure">${text}</div></div>`;
  const amount = (k) => (v[k] == null ? "–" : esc(F.money(v[k])));
  host.innerHTML = `<div class="ipo-figures mb-3">${figure("Required fields filled", `${d.work.percent}%`)}${figure("Paid-up capital (₹ lakh)", amount("1.0.amtCur"))}${figure("Held by non-residents", v["2.3.amtCur"] == null ? "–" : `${amount("2.3.amtCur")}%`)}${figure("Net worth (₹ lakh)", amount("4.3.amtCur"))}</div>
    <div class="tbl-card p-3 mb-3">${TABS.slice(1, 5).map(([k, label]) => { const e = F.count(f, "error", k), w = F.count(f, "warning", k); return `<div class="ipo-paper"><a href="#/fla/${r.id}/${k}">${label}</a><span>${e ? F.badge(`${e} to put right`, "bs-no") : F.badge("Nothing to put right", "bs-ok")} ${w ? F.badge(`${w} to check`, "bs-warn") : ""}</span></div>`; }).join("")}</div>
    ${d.can_edit || d.can_write ? `<div class="d-flex gap-2 flex-wrap mb-3">${d.can_edit ? `<button type="button" class="btn btn-sm btn-outline-brand" data-do="fill">Fill blanks from the company's records</button>` : ""}
      ${d.next_id ? `<a class="btn btn-sm btn-outline-brand" href="#/fla/${d.next_id}/overview">Next year's return</a>` : d.can_write ? `<button type="button" class="btn btn-sm btn-outline-brand" data-do="next">Start next year's return</button>` : ""}${d.previous_id ? `<a class="btn btn-sm btn-outline-brand" href="#/fla/${d.previous_id}/overview">Last year's return</a>` : ""}</div>` : ""}
    ${filesHTML(d)}
    <form class="rec-section" novalidate><div class="rec-error mb-2" role="alert" hidden></div><div class="rec-grid">${P.fieldHTML({ name: "is_provisional", label: "Unaudited (provisional) figures", type: "check" }, r.is_provisional, !d.can_edit)}${P.fieldHTML({ name: "notes", label: "Internal notes (not part of the return)", type: "textarea" }, r.notes, !d.can_edit)}</div>
      ${d.can_edit ? `<button type="submit" class="btn btn-sm btn-brand mt-2">Save</button>` : ""}</form>
    <h5>Guidance</h5>${Object.entries(shape.guidance).filter(([k]) => k.startsWith("topic:")).map(([, g]) => `<details class="tbl-card p-3 mb-2 small"><summary><strong>${esc(g.title)}</strong></summary><div class="mt-2">${F.guidanceHTML(g)}</div></details>`).join("")}`;
  const form = host.querySelector("form");
  if (d.can_edit) form.addEventListener("input", () => { dirty = true; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const saved = await F.save(r.id, { ...P.readForm(form), updated_at: r.updated_at }); dirty = false; toast("Saved."); again(saved); } catch (x) { P.showErrors(form, x, form.querySelector(".rec-error")); }
  });
  host.querySelectorAll("[data-doc]").forEach((b) => b.addEventListener("click", () => F.openFile(b.dataset.doc, b.textContent).catch((e) => toast(e.message))));
  host.querySelectorAll("[data-do]").forEach((b) => b.addEventListener("click", async () => {
    if (dirty) { toast("Save your changes first."); return; }
    b.disabled = true;
    try {
      if (b.dataset.do === "next") begin(await F.start(d.company.id, { year_end: r.year_end + 1 }));
      else { const saved = await F.fill(r.id); again(saved); tell("Filled from the company's records", saved.filled); }
    } catch (e) { toast([e.message, ...Object.values(e.fields || {})].join(" ")); } finally { b.disabled = false; }
  }));
}

function checks(host, d) {
  const f = d.work.findings, names = Object.fromEntries(TABS);
  host.innerHTML = `<p class="small text-muted">Everything “to put right” has to be corrected before the return can be marked ready. The rest is for you to decide.</p>${f.length ? f.map((x, n) => { const [label, cls] = F.LEVEL[x.level]; return `<div class="pp-finding"><span class="badge-soft ${cls}">${label}</span><div class="flex-grow-1">${esc(x.text)}<div class="small text-muted">${esc(names[x.section])}</div></div>
    <a class="btn btn-sm btn-outline-brand" data-go="${n}" href="#/fla/${d.return.id}/${x.section}">Open</a></div>`; }).join("") : `<div class="ipo-ok">Nothing to put right or to check.</div>`}`;
  host.querySelectorAll("[data-go]").forEach((a) => a.addEventListener("click", () => { jump = f[Number(a.dataset.go)]; }));
}
