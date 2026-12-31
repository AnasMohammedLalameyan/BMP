/* Document Reviewer: upload any Notice / Minutes (Word, PDF or a scan) and see clerical mistakes, missing elements and
   SS-1 / Companies Act points, grouped Fail / Warning / Note with the reference. Documents drafted here have their own
   Review button in the Documents panel. Also lists the documents waiting for this user's check (maker-checker). */

import * as D from "./act-drafting-api.js";
import { state } from "./state.js";
import { $, esc, fmtDate, fmtDateTime, toast } from "./util.js";

async function queue() {
  const host = $("#revQueue");
  try {
    const { reviews, placements, postings, updates } = await D.reviewQueue();
    host.innerHTML = reviews.length ? `<table class="table table-sm"><thead><tr><th>Company</th><th>Meeting</th><th>Document</th><th>Sent by</th><th>When</th></tr></thead><tbody>
      ${reviews.map((r) => `<tr><td>${esc(r.company_name)}</td><td>${esc(r.meeting_number || "")} · ${esc(fmtDate(r.meeting_date))}</td>
        <td>${esc(r.label)} v${r.version}</td><td>${esc(r.requested_by_name || "")}${r.mine ? " (you)" : ""}</td><td>${esc(fmtDateTime(r.sent_at))}</td></tr>`).join("")}</tbody></table>
      <div class="small text-muted">Open the meeting's Documents panel to approve or return a document. Only an administrator can check one they sent themself.</div>`
      : placements.length || postings.length || updates.length ? "" : `<div class="text-muted small">Nothing is waiting for review.</div>`;
    if (placements.length) host.insertAdjacentHTML("beforeend", `<h6 class="mt-3">Private placements</h6><table class="table table-sm"><thead><tr><th>Company</th><th>Issue</th><th>Document</th><th>Sent by</th></tr></thead><tbody>
      ${placements.map((r) => `<tr><td>${esc(r.company_name)}</td><td><a href="#/placements/${r.placement_id}/documents">${esc(r.reference)}</a></td>
        <td>${esc(r.label)}${r.allottee_name ? `: ${esc(r.allottee_name)}` : ""} v${r.version}</td><td>${esc(r.requested_by_name || "")}${r.mine ? " (you)" : ""}, ${esc(fmtDateTime(r.sent_at))}</td></tr>`).join("")}</tbody></table>`);
    if (updates.length) host.insertAdjacentHTML("beforeend", `<h6 class="mt-3">Changes to the company's records</h6><table class="table table-sm"><thead><tr><th>Company</th><th>From</th><th>Changes</th><th>Asked by</th></tr></thead><tbody>
      ${updates.map((r) => `<tr><td>${esc(r.company_name)}</td><td><button type="button" class="btn btn-sm btn-link p-0 text-start" data-records="${r.source_type}:${r.source_id}">${esc(r.title)}</button></td><td>${r.changes}</td>
        <td>${esc(r.requested_by_name || "")}${r.mine ? " (you)" : ""}, ${esc(fmtDateTime(r.sent_at))}</td></tr>`).join("")}</tbody></table>`);
    if (postings.length) host.insertAdjacentHTML("beforeend", `<h6 class="mt-3">Allotments to post to the official records</h6><table class="table table-sm"><thead><tr><th>Company</th><th>Issue</th><th>Asked by</th></tr></thead><tbody>
      ${postings.map((r) => `<tr><td>${esc(r.company_name)}</td><td><a href="#/placements/${r.placement_id}/official">${esc(r.reference)}</a></td>
        <td>${esc(r.requested_by_name || "")}${r.mine ? " (you)" : ""}, ${esc(fmtDateTime(r.sent_at))}</td></tr>`).join("")}</tbody></table>`);
  } catch (e) { host.innerHTML = `<div class="text-danger small">${esc(e.message)}</div>`; }
}

export async function show() {
  $("#crumb").textContent = "Activities Dashboard · Drafting";
  $("#pageTitle").textContent = "Document Reviewer";
  $("#pageSub").textContent = "Clerical, identity and SS-1 / Companies Act checks on a finished document";
  $("#regActions").innerHTML = "";
  $("#view").innerHTML = `<div class="row g-3"><div class="col-lg-6"><div class="tbl-card p-3">
      <h6>Review a document</h6>
      <p class="small text-muted">The file is read in memory and not stored. Checked against the company in the picker${state.companyId ? "" : ""}.</p>
      ${D.dropZone("rv", ".docx,.pdf,.txt,.jpg,.jpeg,.png,.tif,.tiff", "Word, PDF, text or a scanned picture")}
      <div id="revOut" class="mt-3"></div></div></div>
    <div class="col-lg-6"><div class="tbl-card p-3"><h6>Waiting for a check</h6><div id="revQueue" class="small text-muted">Loading…</div></div></div></div>`;
  D.wireDrop($("#view"), "rv", async (files) => {
    const out = $("#revOut");
    out.innerHTML = `<div class="text-muted small">Reading ${esc(files[0].name)}…</div>`;
    try {
      const r = await D.reviewUpload(files[0], state.companyId);
      out.innerHTML = `<div class="small mb-2"><strong>${esc(r.filename)}</strong> — ${r.summary.fail} fail, ${r.summary.warning} warning, ${r.summary.note} note${r.ocr ? " · read by OCR" : ""}</div>${D.findingsHTML(r.findings)}`;
    } catch (e) { out.innerHTML = ""; toast(e.message); }
  });
  await queue();
}
