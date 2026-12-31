/* Private Placement > Checklist: the firm's 13 steps (run by the task engine) and its register of required documents. */

import * as P from "./act-placement-api.js";
import { modal, isAdmin } from "./act-drafting-api.js";
import { state } from "./state.js";
import { esc, fmtDate, toast } from "./util.js";

const STATUS = { not_started: ["bs-na", "Not started"], in_progress: ["bs-prog", "In progress"], completed: ["bs-ok", "Completed"], skipped: ["bs-na", "Not applicable"],
  overdue: ["bs-no", "Overdue"] };
const DOC_STATUS = ["Pending", "Drafted", "Executed", "Filed", "Not Applicable"];
const OPEN = (s) => s.status !== "completed" && s.status !== "skipped";
const latest = (s) => s.confirmations[s.confirmations.length - 1] || null;
const btn = (act, label, cls) => `<button type="button" class="btn btn-sm ${cls || "btn-outline-brand"}" data-act="${act}">${label}</button>`;

function approvalHTML(s) {
  if (!s.requires_confirmation || s.status === "skipped") return "";
  const c = latest(s);
  if (s.confirmed) return `<div class="small text-success mb-1">Approved by ${esc((s.confirmations.find((x) => x.status === "confirmed") || {}).confirmed_by_name)}.</div>`;
  if (c && c.status === "pending") return `<div class="task-block">Waiting for approval, asked by ${esc(c.requested_by_name)}.</div>`;
  if (c && c.status === "rejected") return `<div class="task-block">Approval was refused by ${esc(c.confirmed_by_name)}. Ask again once it is put right.</div>`;
  return `<div class="small text-muted mb-1">Needs a partner's approval before it can be completed.</div>`;
}

function actions(s) {
  const out = [];
  const c = latest(s), pending = c && c.status === "pending" && !s.confirmed;
  if (OPEN(s)) {
    if (s.status === "not_started") out.push(btn("in_progress", "Start"));
    if (s.requires_confirmation && !s.confirmed) {
      if (!pending) out.push(isAdmin() ? btn("approve", "Approve", "btn-brand") : btn("ask", "Ask for approval"));
      else if (c.requested_by !== state.user.id || isAdmin()) out.push(btn("confirm", "Approve", "btn-brand"), btn("reject", "Refuse"));
    } else if (!s.blocked_by.length) out.push(btn("completed", "Complete", "btn-brand"));
    out.push(btn("skipped", "Not applicable"));
  } else out.push(btn("in_progress", "Reopen"));
  out.push(btn("edit", "Edit"));
  return out.join(" ");
}

function stepHTML(s, can) {
  const late = s.is_overdue, [cls, label] = late ? STATUS.overdue : STATUS[s.status];
  return `<div class="task-card${s.status === "completed" ? " done" : ""}${late ? " overdue" : ""}" data-step="${s.id}">
    <div class="task-head"><span class="task-seq" aria-hidden="true">${esc(s.number || "•")}</span><span class="task-title pp-step">${esc(s.title)}</span>
      <span class="badge-soft ${cls}">${label}</span></div>
    <div class="task-body"><div class="task-meta"><span>Due: <strong>${esc(fmtDate(s.due_date) || "not set")}</strong></span>
      <span>Responsible: <strong>${esc(s.assigned_name || s.role)}</strong></span>${s.timeline ? `<span>Timeline: ${esc(s.timeline)}</span>` : ""}<span>${esc(s.law)}</span></div>
      ${s.date ? `<div>${esc(s.date_label)}: <strong>${esc(fmtDate(s.date))}</strong></div>` : ""}
      ${s.status === "completed" ? `<div class="small text-muted">Completed by ${esc(s.completed_by_name)} on ${esc(fmtDate(s.completed_at))}.</div>` : ""}
      ${OPEN(s) && s.blocked_by.length ? `<div class="task-block">First finish: ${s.blocked_by.map(esc).join("; ")}</div>` : ""}
      ${approvalHTML(s)}${s.notes ? `<div class="mb-1">Remarks: ${esc(s.notes)}</div>` : ""}
      <details class="mb-2"><summary class="small">What to do</summary><div class="pp-text mt-1">${esc(s.instructions)}</div></details>
      ${can ? `<div class="d-flex gap-1 flex-wrap">${actions(s)}</div>` : ""}</div></div>`;
}

function documentsHTML(d) {
  return `<h5 class="mt-4">Documents required</h5><div class="tbl-card"><div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>#</th><th>Document</th>
      <th>Prepared by</th><th>Executed by</th><th>Status</th><th>File and remarks</th><th></th></tr></thead><tbody>${d.required_documents.map((r) => `<tr data-doc="${r.id}"><td>${r.sr_no}</td>
      <td class="pp-text">${esc(r.description)}</td><td>${esc(r.prepared_by)}</td><td>${esc(r.executed_by)}</td>
      <td>${d.can_write ? `<select class="form-select form-select-sm" data-doc-status aria-label="Status of document ${r.sr_no}">${DOC_STATUS.map((s) => `<option ${s === r.status ? "selected" : ""}>${s}</option>`).join("")}</select>` : esc(r.status)}</td>
      <td class="small">${esc(r.filename || "")}${r.filename && r.remarks ? "<br>" : ""}${esc(r.remarks || "")}</td>
      <td>${d.can_write ? `<button class="btn btn-link btn-sm" type="button" data-doc-edit aria-label="Edit document ${r.sr_no}">Edit</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}

/** hooks: {onSaved(detail), reload()} */
export function render(host, d, hooks) {
  const id = d.placement.id, groups = [];
  d.steps.forEach((s) => { const g = groups[groups.length - 1]; if (g && g[0] === s.section) g[1].push(s); else groups.push([s.section, [s]]); });
  const stopped = d.placement.status === "Cancelled";
  host.innerHTML = `${stopped ? `<div class="rec-note mb-3">This issue is cancelled, so its checklist is stopped. Change the status under Details to go on.</div>` : ""}
    ${groups.map(([title, steps]) => `<h5 class="mt-3">${esc(title)}</h5>${steps.map((s) => stepHTML(s, d.can_write && !stopped)).join("")}`).join("")}${documentsHTML(d)}`;

  const run = async (work, done) => {
    try { const saved = await work(); if (done) toast(done); if (saved && saved.placement) hooks.onSaved(saved); else await hooks.reload(); return true; }
    catch (e) { toast(e.message); if (e.code === "stale") hooks.reload(); return false; }
  };
  const form = (title, fields, values, save) => {
    const m = modal(title, `<div class="rec-error" role="alert" hidden></div><div class="rec-grid">${fields.map((f) => P.fieldHTML(f, values[f.name])).join("")}</div>`, [
      { label: "Cancel", cls: "btn-outline-secondary" },
      { label: "Save", cls: "btn-brand", act: async () => {
        const box = m.body.querySelector(".rec-error");
        box.hidden = true;
        try { const saved = await save(P.readForm(m.body)); m.close(); hooks.onSaved(saved); } catch (e) { P.showErrors(m.body, e, box); }
      } }], { size: "" });
  };

  function act(s, what) {
    if (what === "ask") return run(() => P.askApproval(s.id), "Approval requested.");
    if (what === "approve") return run(async () => P.decideApproval((await P.askApproval(s.id)).confirmation.id, "confirm"), "Approved.");          // an administrator needs no one else
    if (what === "confirm" || what === "reject") return run(() => P.decideApproval(latest(s).id, what), what === "confirm" ? "Approved." : "Refused.");
    if (what === "completed" && s.date_label)
      return form("Complete this step", [{ name: "done_on", label: s.date_label + " on", type: "date", required: true }], { done_on: s.date },
        (v) => P.moveStep(id, s.id, { status: "completed", done_on: v.done_on }));
    if (what === "edit") {
      const people = [["", `Not assigned (${s.role})`], ...d.people.map((u) => [u.id, u.name])];
      if (s.assigned_to && !d.people.some((u) => u.id === s.assigned_to)) people.push([s.assigned_to, s.assigned_name]);
      return form("Edit step", [{ name: "due_date", label: "Due date", type: "date" }, { name: "assigned_to", label: "Person responsible", type: "select", options: people },
        { name: "notes", label: "Remarks", type: "textarea" }], s,
      (v) => P.editStep(id, s.id, { ...v, assigned_to: v.assigned_to ? Number(v.assigned_to) : null, updated_at: s.updated_at }));
    }
    return run(() => P.moveStep(id, s.id, { status: what }));
  }

  async function editDocument(r) {
    let files = [];
    try { files = (await P.files(d.placement.company_id)).options; } catch (e) { toast(e.message); }
    if (r.document_id && !files.some((f) => f.id === r.document_id)) files.unshift({ id: r.document_id, label: r.filename });
    form(`Document ${r.sr_no}`, [{ name: "prepared_by", label: "Prepared by" }, { name: "executed_by", label: "Executed by" },
      { name: "document_id", label: "File", type: "select", options: [["", "None"], ...files.map((f) => [f.id, f.label])], wide: true, help: "Files already stored for this company." },
      { name: "remarks", label: "Remarks", type: "textarea" }], r,
    (v) => P.saveRequired(id, r.id, { ...v, document_id: v.document_id ? Number(v.document_id) : null, updated_at: r.updated_at }));
  }

  host.onclick = (e) => {
    const b = e.target.closest("[data-act]");
    if (b) {
      const s = d.steps.find((x) => x.id === Number(b.closest("[data-step]").dataset.step));
      const wait = act(s, b.dataset.act);
      if (wait && wait.then) { b.disabled = true; wait.then(() => { b.disabled = false; }); }
      return;
    }
    if (e.target.closest("[data-doc-edit]")) editDocument(d.required_documents.find((x) => x.id === Number(e.target.closest("[data-doc]").dataset.doc)));
  };
  host.onchange = (e) => {
    if (!e.target.matches("[data-doc-status]")) return;
    const r = d.required_documents.find((x) => x.id === Number(e.target.closest("[data-doc]").dataset.doc));
    run(() => P.saveRequired(id, r.id, { status: e.target.value, updated_at: r.updated_at }), "Status saved.").then((ok) => { if (!ok) e.target.value = r.status; });
  };
}
