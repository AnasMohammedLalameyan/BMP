/* IPO Due Diligence > Tracker: every document asked for, by certificate. Each change is saved as it is made. */

import * as I from "./act-ipo-api.js";
import * as P from "./act-placement-api.js";
import * as ai from "./act-ipo-ai.js";
import { dropZone, modal, wireDrop } from "./act-drafting-api.js";
import { esc, fmtDate, toast, words } from "./util.js";

const filter = { status: "", q: "" };
let filterFor = null;

const matches = (i) => (filter.status === "flag" ? i.is_flagged : !filter.status || i.status === filter.status)
  && (!filter.q || `${i.ref} ${i.description} ${i.remarks || ""}`.toLowerCase().includes(filter.q.toLowerCase()));

function rowHTML(i, can) {
  const off = can ? "" : "disabled", label = esc(i.ref);
  return `<tr data-item="${i.id}" class="${i.status === "Not Applicable" ? "row-archived" : ""}"><td class="text-nowrap"><button type="button" class="btn btn-link btn-sm p-0 ipo-flag" data-f="flag" aria-pressed="${i.is_flagged}"
      title="${i.is_flagged ? "Marked for follow-up" : "Mark for follow-up"}" aria-label="Follow up ${label}" ${off}>${i.is_flagged ? "★" : "☆"}</button> ${label}</td>
    <td>${esc(i.description)}<div class="d-flex gap-2 flex-wrap align-items-center small mt-1">${I.ageChip(i.age)}${i.files.map((f) => `<span class="ipo-file"><button type="button" class="btn btn-link btn-sm p-0" data-open="${f.document_id}">${esc(f.filename)}</button>${can
      ? ` <button type="button" class="btn-close" data-detach="${f.id}" aria-label="Take ${esc(f.filename)} off this item"></button>` : ""}</span>`).join("")}
      ${can ? `<button type="button" class="btn btn-link btn-sm p-0" data-act="file">Attach file</button>` : ""}</div>${i.note ? `<div class="small text-danger">${esc(i.note)}</div>` : ""}</td>
    <td><select class="form-select form-select-sm" data-f="status" aria-label="Status of ${label}" ${off}>${I.ITEM_STATUSES.map((s) => `<option ${s === i.status ? "selected" : ""}>${s}</option>`).join("")}</select></td>
    <td><input type="date" class="form-control form-control-sm" data-f="date_received" value="${esc(i.date_received || "")}" aria-label="Date ${label} was received" ${off || (i.status === "Not Applicable" ? "disabled" : "")}></td>
    <td><textarea class="form-control form-control-sm" rows="2" data-f="remarks" aria-label="Remarks on ${label}" ${off}>${esc(i.remarks || "")}</textarea></td>
    <td>${can ? `<button type="button" class="btn btn-link btn-sm" data-act="edit" aria-label="Edit ${label}">Edit</button>` : ""}</td></tr>`;
}
const headHTML = (c) => `<strong>${esc(c.code)}. ${esc(c.title)}</strong> <span class="small text-muted">${c.counts.received} of ${c.counts.applicable} received${c.counts.outstanding ? `, ${c.counts.outstanding} outstanding` : ""}</span>`;
const sectionHTML = (c, can) => {
  const rows = c.items.filter(matches);
  return rows.length ? `<details class="tbl-card mb-3" open data-cert="${c.code}"><summary class="p-3">${headHTML(c)}</summary><div class="table-responsive"><table class="table table-sm mb-0 ipo-table"><thead><tr><th>Ref</th><th>Document / information</th>
    <th>Status</th><th>Received on</th><th>Remarks</th><th></th></tr></thead><tbody>${rows.map((i) => rowHTML(i, can)).join("")}</tbody></table></div></details>` : "";
};

/** changed(detail): the figures above the tabs follow */
export function render(host, detail, changed) {
  let d = detail, last = Promise.resolve();
  const id = d.engagement.id, can = d.can_write;
  if (filterFor !== id) { filter.status = ""; filter.q = ""; filterFor = id; }
  const items = () => d.certificates.flatMap((c) => c.items);
  const item = (el) => items().find((i) => i.id === Number(el.closest("[data-item]").dataset.item));
  const chips = () => [["", "All", d.counts.total], ["Pending", "Pending", d.counts.pending], ["Partially Received", "Partially received", d.counts.partial], ["Received", "Received", d.counts.received],
    ["Not Applicable", "Not applicable", d.counts.not_applicable], ["flag", "For follow-up", items().filter((i) => i.is_flagged).length]]
    .map(([k, l, n]) => `<button type="button" class="btn btn-sm ${filter.status === k ? "btn-brand" : "btn-outline-brand"}" data-filter="${k}" aria-pressed="${filter.status === k}">${l} (${n})</button>`).join(" ");
  const drawItems = () => {
    host.querySelector("#ipoItems").innerHTML = d.certificates.map((c) => sectionHTML(c, can)).join("") || `<div class="tbl-card p-5 text-center text-muted">Nothing matches. Clear the search or choose another status.</div>`;
  };
  const figures = () => {
    host.querySelector("#ipoChips").innerHTML = chips();
    d.certificates.forEach((c) => { const s = host.querySelector(`[data-cert="${c.code}"] summary`); if (s) s.innerHTML = headHTML(c); });
    changed(d);
  };
  const draw = () => {
    host.innerHTML = `<div class="list-bar"><div class="left d-flex gap-1 flex-wrap" id="ipoChips"></div><div class="right d-flex gap-2 flex-wrap">
        <input type="search" class="form-control form-control-sm w-auto" id="ipoQ" placeholder="Search documents" aria-label="Search documents" value="${esc(filter.q)}">
        ${can ? `<button type="button" class="btn btn-sm btn-outline-brand" id="ipoAdd">+ Add item</button><button type="button" class="btn btn-sm btn-outline-brand" id="ipoIn">Update from Excel</button>${ai.enabled() ? ` <button type="button" class="btn btn-sm btn-outline-brand" id="ipoMatch">Match a file</button>` : ""}` : ""}
        <button type="button" class="btn btn-sm btn-outline-brand" id="ipoOut">Download Excel</button></div></div><div id="ipoItems"></div>
      ${d.removed.length ? `<details class="small"><summary>Removed items (${d.removed.length})</summary>${d.removed.map((i) => `<div class="my-1">${esc(i.ref)}. ${esc(i.description)} ${can ? `<button type="button" class="btn btn-link btn-sm p-0" data-back="${i.id}">Put back</button>` : ""}</div>`).join("")}</details>` : ""}`;
    figures();
    drawItems();
    host.querySelector("#ipoQ").addEventListener("input", (e) => { filter.q = e.target.value.trim(); drawItems(); });
    host.querySelector("#ipoOut").addEventListener("click", () => I.workbook(id).catch((e) => toast(e.message)));
    if (can) {
      host.querySelector("#ipoAdd").addEventListener("click", addItem);
      host.querySelector("#ipoIn").addEventListener("click", () => importWorkbook(d, fresh));
      if (ai.enabled()) host.querySelector("#ipoMatch").addEventListener("click", () => ai.matchFile(() => d, fresh));
    }
  };
  const fresh = (saved) => { if (!host.isConnected) return; d = saved; const y = window.scrollY; draw(); window.scrollTo(0, y); };

  /** Redraw one row; a box the user has moved on to keeps its focus and what was typed in it. */
  const redrawRow = (itemId) => {
    const tr = host.querySelector(`[data-item="${itemId}"]`), i = items().find((x) => x.id === itemId);
    if (!tr || !i) return;
    const on = tr.contains(document.activeElement) ? document.activeElement : null, f = on && on.dataset.f, typed = on && "value" in on && on.tagName === "TEXTAREA" && on.value !== on.defaultValue ? on.value : null;
    tr.insertAdjacentHTML("afterend", rowHTML(i, can));
    const neu = tr.nextElementSibling;
    tr.remove();
    if (f) { const el = neu.querySelector(`[data-f="${f}"]`); if (typed != null) el.value = typed; el.focus(); }
  };
  // one save after the other, so each carries the version the one before it left
  const change = (itemId, body) => {
    last = last.then(async () => {
      const now = items().find((x) => x.id === itemId);
      if (!now) return;
      try {
        d = await I.saveItem(id, itemId, { ...body, updated_at: now.updated_at });
        if (!host.isConnected) return;
        figures();
      } catch (e) {
        toast([e.message, ...Object.values(e.fields || {})].join(" "));
        if (e.code === "stale") { try { const cur = await I.load(id); if (host.isConnected) { d = cur; figures(); } } catch (e2) { /* the row below still shows what was saved */ } }
      }
      if (host.isConnected) redrawRow(itemId);
    });
    return last;
  };
  const run = async (work, done) => { try { fresh(await work()); if (done) toast(done); return true; } catch (e) { toast(e.message); return false; } };

  function addItem() {
    form("Add a requisition item", [{ name: "certificate", label: "Certificate", type: "select", options: d.certificates.map((c) => [c.code, `${c.code}. ${c.title}`]), wide: true },
      { name: "description", label: "Document / information requested", type: "textarea", required: true },
      { name: "requested_on", label: "Requested on", type: "date", help: "Leave blank to use the date of the engagement." }], {}, async (v) => { const s = await I.addItem(id, v); filter.status = ""; filter.q = ""; return s; });
  }
  function form(title, fields, values, save, extra) {
    const m = modal(title, `<div class="rec-error" role="alert" hidden></div><div class="rec-grid">${fields.map((f) => P.fieldHTML(f, values[f.name])).join("")}</div>`, [...(extra ? [extra(() => m.close())] : []), { label: "Cancel", cls: "btn-outline-secondary" },
      { label: "Save", cls: "btn-brand", act: async () => {
        const box = m.body.querySelector(".rec-error");
        box.hidden = true;
        try { const s = await save(P.readForm(m.body)); m.close(); fresh(s); } catch (e) { P.showErrors(m.body, e, box); }
      } }], { size: "" });
  }
  function editItem(i) {
    form(`Item ${i.ref}`, [{ name: "description", label: "Document / information requested", type: "textarea", required: true },
      { name: "requested_on", label: "Requested on", type: "date", help: `${i.first_requested_on ? `First requested on ${fmtDate(i.first_requested_on)}. ` : ""}Set a new date when you ask again. Blank: the date of the engagement.` }], i,
    (v) => I.saveItem(id, i.id, { ...v, updated_at: i.updated_at }),
    (close) => ({ label: "Remove item", cls: "btn-outline-secondary", act: async () => {
      if (!window.confirm(`Remove ${i.ref} from this engagement? It can be put back from "Removed items".`)) return;
      if (await run(() => I.removeItem(id, i.id), `${i.ref} removed.`)) close();
    } }));
  }
  async function attachFile(i) {
    let stored = [];
    try { stored = (await I.files(d.company.id)).options.filter((f) => !i.files.some((x) => x.document_id === f.id)); } catch (e) { toast(e.message); }
    const m = modal(`Files for ${i.ref}`, `<p class="small">${esc(i.description)}</p>${dropZone("ipoFile", ".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.tif,.tiff", "The file is stored under the company's documents")}
      ${stored.length ? `<label class="form-label small mt-3 mb-1" for="ipoStored">Or one already stored for the company</label><select class="form-select form-select-sm" id="ipoStored"><option value="">Choose…</option>${stored.map((f) => `<option value="${f.id}">${esc(f.label)}</option>`).join("")}</select>` : ""}
      <div class="small text-muted mt-2">Attaching a file does not change the status.</div>`, [{ label: "Close" }], { size: "" });
    const put = async (work) => { if (await run(work, "File attached.")) m.close(); };
    wireDrop(m.body, "ipoFile", (fs) => put(() => I.uploadFile(id, d.company.id, i.id, fs[0])));
    const pick = m.body.querySelector("#ipoStored");
    if (pick) pick.addEventListener("change", () => { if (pick.value) put(() => I.attach(id, i.id, Number(pick.value))); });
  }

  host.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.filter != null) { filter.status = b.dataset.filter; host.querySelector("#ipoChips").innerHTML = chips(); drawItems(); }
    else if (b.dataset.f === "flag") change(item(b).id, { is_flagged: !item(b).is_flagged });
    else if (b.dataset.open) I.openFile(b.dataset.open, b.textContent).catch((x) => toast(x.message));
    else if (b.dataset.detach) run(() => I.detach(id, item(b).id, b.dataset.detach), "File taken off this item. It is still stored for the company.");
    else if (b.dataset.back) run(() => I.restoreItem(id, b.dataset.back), "Item put back.");
    else if (b.dataset.act === "edit") editItem(item(b));
    else if (b.dataset.act === "file") attachFile(item(b));
  };
  host.onchange = (e) => {
    const f = e.target.dataset.f;
    if (f && f !== "flag") { if (e.target.tagName === "TEXTAREA") e.target.defaultValue = e.target.value; change(item(e.target).id, { [f]: e.target.value || null }); }
  };
  draw();
}

/* ---- update from the firm's tracker workbook ---- */
const said = (v) => (v == null || v === "" ? "blank" : /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v);
function importWorkbook(d, fresh) {
  let file = null, plan = null, turn = 0;
  const m = modal("Update from Excel", `<p class="small">Choose the tracker workbook (the layout "Download Excel" gives). It is compared with this engagement; you tick what to take. An empty cell never clears anything.</p>
    ${dropZone("ipoXl", ".xlsx", "Excel workbook (.xlsx)")}<div id="ipoPlan" class="mt-3"></div>`, [{ label: "Cancel" },
    { label: "Take the ticked rows", cls: "btn-brand", id: "ipoTake", act: async () => {
      const keys = Array.from(m.body.querySelectorAll("[data-key]:checked")).map((c) => c.dataset.key);
      if (!keys.length) { toast("Tick what to take first."); return; }
      try {
        const out = await I.readWorkbook(d.engagement.id, file, keys, plan.token);
        m.close();
        fresh(out);
        toast(`${out.changed} item(s) updated, ${out.added} added.`);
      } catch (e) { toast(e.message); if (e.code === "stale") read(file); }
    } }], { size: "modal-xl" });
  const take = m.el.querySelector("#ipoTake"), box = m.body.querySelector("#ipoPlan");
  take.disabled = true;
  const read = async (f) => {
    const mine = ++turn;
    file = f;
    take.disabled = true;
    box.innerHTML = `<div class="text-muted">Reading ${esc(f.name)}…</div>`;
    try { plan = await I.readWorkbook(d.engagement.id, f); } catch (e) { if (mine === turn) box.innerHTML = `<div class="rec-error">${esc(e.message)}</div>`; return; }
    if (mine !== turn) return;
    const usable = plan.rows.filter((r) => r.key);
    box.innerHTML = `<p class="small">${plan.same} item(s) are the same.${plan.missing.length ? ` Not in the workbook, and left as they are: ${esc(plan.missing.join(", "))}.` : ""}</p>
      ${plan.rows.length ? `<div class="table-responsive"><table class="table table-sm align-middle"><thead><tr><th>Take</th><th>Ref</th><th>Document</th><th>Change</th></tr></thead><tbody>${plan.rows.map((r) => `<tr>
        <td>${r.key ? `<input type="checkbox" class="form-check-input" data-key="${esc(r.key)}" ${r.back ? "" : "checked"} aria-label="Take ${esc(r.ref)}">` : "–"}</td><td>${esc(r.ref)}</td><td class="small">${esc(r.description)}</td>
        <td class="small">${r.kind === "new" ? "<strong>New item</strong><br>" : ""}${r.changes.map((c) => `${esc(words(c.field))}: ${r.kind === "new" ? "" : `${esc(said(c.from))} → `}<strong>${esc(said(c.to))}</strong>`).join("<br>")}
        ${r.back && r.kind === "change" ? '<div class="text-danger">Goes back from what is recorded</div>' : ""}${r.problems.map((x) => `<div class="text-danger">${esc(x)}</div>`).join("")}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="text-muted">The workbook changes nothing.</div>`}`;
    take.disabled = !usable.length;
  };
  wireDrop(m.body, "ipoXl", (fs) => read(fs[0]));
}
