/* The Documents panel on a meeting card: every document the meeting has (Board: Notice & Agenda, Notes to Agenda,
   Attendance, Minutes, a Shorter-Notice Consent per director, a CTC per resolution; committees add the three
   acknowledgements), with Generate, Preview, Word / PDF, Upload edited version, Use as template, Review, Versions and
   diff, maker-checker, physical copy - and the Board Meeting pack. Editing happens in Word: download, edit, upload. */

import * as D from "./act-drafting-api.js";
import { $, esc, fmtDate, fmtDateTime, toast } from "./util.js";

const open = new Map();          // meeting id -> last loaded panel data
let wired = false;

const STATUS_CLS = { Draft: "bs-info", "Under review": "bs-warn", Approved: "bs-yes", Signed: "bs-yes" };

export function button(m) {
  return `<button class="btn btn-sm btn-link" type="button" data-doc-act="toggle" data-mid="${m.meeting_id}"
    aria-expanded="${open.has(m.meeting_id)}">Documents</button>`;
}

export function slot(m) {
  return `<div class="doc-panel no-print" id="docPanel-${m.meeting_id}" ${open.has(m.meeting_id) ? "" : "hidden"}></div>`;
}

function rowHTML(d, i, data) {
  const cur = d.current;
  const w = data.can_write;
  const lh = data.letterhead_kinds.includes(d.doc_kind) ? `<span class="badge-soft bs-info" title="The client's letterhead is added">letterhead</span>` : "";
  const status = cur ? `<span class="badge-soft ${STATUS_CLS[cur.status] || ""}">${esc(cur.status)}</span>` : `<span class="text-muted small">not drafted</span>`;
  const ver = cur ? `<span class="small text-muted">v${cur.version}${cur.origin !== "generated" ? ` · ${esc(cur.origin)}` : ""}</span>` : "";
  const acts = [];
  if (w && d.doc_kind !== "pack") acts.push(`<button class="btn btn-sm btn-outline-brand" data-doc-act="generate" data-i="${i}">${cur ? "Regenerate" : "Generate"}</button>`);
  if (cur) {
    acts.push(`<button class="btn btn-sm btn-link" data-doc-act="preview" data-i="${i}">Preview</button>`,
      `<button class="btn btn-sm btn-link" data-doc-act="docx" data-i="${i}">.docx</button>`,
      `<button class="btn btn-sm btn-link" data-doc-act="pdf" data-i="${i}">PDF</button>`);
    if (w && d.doc_kind !== "pack") acts.push(`<button class="btn btn-sm btn-link" data-doc-act="upload" data-i="${i}">Upload edited version</button>`,
      `<button class="btn btn-sm btn-link" data-doc-act="template" data-i="${i}">Use as template</button>`);
    acts.push(`<button class="btn btn-sm btn-link" data-doc-act="review" data-i="${i}">Review</button>`);
    if (d.versions.length > 1) acts.push(`<button class="btn btn-sm btn-link" data-doc-act="versions" data-i="${i}">Versions (${d.versions.length})</button>`);
    if (w && cur.status === "Draft" && d.doc_kind !== "pack") acts.push(`<button class="btn btn-sm btn-link" data-doc-act="send" data-i="${i}">Send for review</button>`);
    if (w && cur.status === "Under review") acts.push(`<button class="btn btn-sm btn-link" data-doc-act="decide" data-i="${i}">Approve / return</button>`);
    if (w && cur.status === "Approved") acts.push(`<button class="btn btn-sm btn-link" data-doc-act="signed" data-i="${i}">Mark signed</button>`);
  }
  const phys = cur && d.doc_kind !== "pack" ? `<label class="small ms-2 text-nowrap"><input type="checkbox" data-doc-act="physical" data-i="${i}"
      ${cur.physical_copy_held ? "checked" : ""} ${w ? "" : "disabled"}> physical copy held${cur.physical_location ? ` (${esc(cur.physical_location)})` : ""}</label>` : "";
  const note = cur && cur.review_note ? `<div class="small text-danger">Returned: ${esc(cur.review_note)}</div>` : "";
  const sentInfo = d.dispatch ? `<div class="small text-success">Sent ${esc(fmtDateTime(d.dispatch.sent_at))}: v${d.dispatch.notice_version},
    ${d.dispatch.sent} of ${d.dispatch.total}${d.dispatch.not_reached.length ? ` (not reached: ${esc(d.dispatch.not_reached.join(", "))})` : ""}${d.dispatch.sandbox ? " · test mode" : ""}</div>` : "";
  return `<tr><td><strong>${esc(d.label)}</strong>${d.who ? `<div class="small text-muted">${esc(d.who)}</div>` : ""}${note}${sentInfo}</td>
    <td class="text-nowrap">${status} ${ver} ${lh}</td><td>${acts.join(" ")}${phys}</td></tr>`;
}

function panelHTML(mid, data) {
  const rows = data.documents.map((d, i) => rowHTML(d, i, data)).join("");
  return `<div class="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
      <strong>Documents</strong>
      <div>${data.can_write ? `<button class="btn btn-sm btn-brand" data-doc-act="pack" data-mid="${mid}">Board Meeting pack</button>` : ""}
        <span class="small text-muted ms-2">Edit in Word: download the .docx, edit it, then upload it back as a new version.</span></div></div>
    <div class="table-responsive"><table class="table table-sm align-middle doc-table mb-0"><tbody>${rows}</tbody></table></div>`;
}

async function load(mid) {
  const host = $(`#docPanel-${mid}`);
  if (!host) return;
  host.innerHTML = `<div class="text-muted small p-2">Loading documents…</div>`;
  try {
    const data = await D.documents(mid);
    open.set(mid, data);
    host.innerHTML = panelHTML(mid, data);
  } catch (e) { host.innerHTML = `<div class="text-danger small p-2">${esc(e.message)}</div>`; }
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = accept;
    input.addEventListener("change", () => resolve(input.files[0] || null));
    input.click();
  });
}

function slotBody(d) {
  return { directorship_id: d.directorship_id, agenda_item_id: d.agenda_item_id };
}

async function previewDoc(d) {
  try {
    const p = await D.preview(d.current.id);
    D.modal(`${d.label} — v${p.version}`, `<div class="doc-preview">${p.html}</div>`, null, { size: "modal-xl" });
  } catch (e) { toast(e.message); }
}

async function useAsTemplate(mid, d) {
  const file = await pickFile(".docx");
  if (!file) return;
  let prop;
  try { prop = await D.applyTemplate(d.current.id, file); } catch (e) { toast(e.message); return; }
  const rows = prop.pairs.map((p, i) => `<tr data-pair="${i}"><td><input type="checkbox" class="form-check-input" data-p="use" checked></td>
      <td><input class="form-control form-control-sm" data-p="old" value="${esc(p.old)}"></td><td>→</td>
      <td><input class="form-control form-control-sm" data-p="new" value="${esc(p.new)}"></td>
      <td class="small text-muted">${esc(p.kind)}${p.found != null ? ` · ${p.found}×` : ""}</td></tr>`).join("");
  const m = D.modal(`Use “${file.name}” as the ${d.label}`, `
    <p class="small">The sample keeps its own formatting (bold, tables, numbering, header and footer); only the text below is
      replaced. It looks like a <b>${esc(prop.detected_kind)}</b>. Review every replacement before applying.</p>
    <table class="table table-sm align-middle" id="pairTable"><thead><tr><th></th><th>Find in the sample</th><th></th><th>Replace with</th><th></th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5" class="text-muted">Nothing to re-point was found. Add a row.</td></tr>`}</tbody></table>
    <button class="btn btn-sm btn-outline-brand" type="button" id="pairAdd">+ Row</button>`, [
    { label: "Cancel" },
    { label: "Apply and save as a new version", cls: "btn-brand", act: async () => {
      const pairs = Array.from(m.el.querySelectorAll("tr[data-pair]")).filter((tr) => tr.querySelector('[data-p="use"]').checked)
        .map((tr) => ({ old: tr.querySelector('[data-p="old"]').value, new: tr.querySelector('[data-p="new"]').value }))
        .filter((p) => p.old.trim());
      try {
        const out = await D.applyTemplate(d.current.id, file, pairs);
        toast(`${out.replacements} replacement(s) made — saved as version ${out.document.version}.`);
        m.close(); load(mid);
      } catch (e) { toast(e.message); }
    } }]);
  m.el.querySelector("#pairAdd").addEventListener("click", () => {
    const tb = m.el.querySelector("#pairTable tbody");
    const i = tb.querySelectorAll("tr[data-pair]").length;
    tb.insertAdjacentHTML("beforeend", `<tr data-pair="${i}"><td><input type="checkbox" class="form-check-input" data-p="use" checked></td>
      <td><input class="form-control form-control-sm" data-p="old"></td><td>→</td><td><input class="form-control form-control-sm" data-p="new"></td><td></td></tr>`);
  });
}

async function versions(d) {
  const vs = d.versions;
  const opts = vs.map((v) => `<option value="${v.id}">v${v.version} · ${esc(v.origin)} · ${esc(fmtDateTime(v.created_at))}${v.created_by_name ? " · " + esc(v.created_by_name) : ""}</option>`).join("");
  const m = D.modal(`${d.label} — versions`, `
    <table class="table table-sm"><thead><tr><th>Version</th><th>How</th><th>When</th><th>By</th><th>Status</th><th></th></tr></thead><tbody>
      ${vs.map((v) => `<tr><td>v${v.version}</td><td>${esc(v.origin)}</td><td>${esc(fmtDateTime(v.created_at))}</td><td>${esc(v.created_by_name || "")}</td>
        <td>${esc(v.status)}</td><td><button class="btn btn-sm btn-link" data-dl="${v.id}">.docx</button></td></tr>`).join("")}</tbody></table>
    <div class="d-flex gap-2 align-items-end flex-wrap"><div><label class="form-label small mb-0">Compare</label>
      <select class="form-select form-select-sm" id="dFrom">${opts}</select></div>
      <div><label class="form-label small mb-0">with</label><select class="form-select form-select-sm" id="dTo">${opts}</select></div>
      <button class="btn btn-sm btn-outline-brand" id="dGo" type="button">Show changes</button></div>
    <div class="small mt-2"><span class="diff-ins">added</span> <span class="diff-del">removed</span></div>
    <div id="dOut" class="mt-2"></div>`, null, { size: "modal-xl" });
  const from = m.el.querySelector("#dFrom"), to = m.el.querySelector("#dTo");
  if (vs.length > 1) { from.value = String(vs[vs.length - 2].id); to.value = String(vs[vs.length - 1].id); }
  const run = async () => {
    try { m.el.querySelector("#dOut").innerHTML = D.diffHTML(await D.diff(Number(to.value), from.value, to.value)); }
    catch (e) { m.el.querySelector("#dOut").innerHTML = `<div class="text-danger">${esc(e.message)}</div>`; }
  };
  m.el.querySelector("#dGo").addEventListener("click", run);
  m.el.querySelectorAll("[data-dl]").forEach((b) => b.addEventListener("click", () => D.download(Number(b.dataset.dl), "docx").catch((e) => toast(e.message))));
  if (vs.length > 1) run();
}

async function decide(mid, d) {
  const m = D.modal(`Check: ${d.label} v${d.current.version}`, `
    <p class="small">Approve the document, or return it to the person who drafted it with a note. You cannot check a document you sent yourself.</p>
    <textarea class="form-control" id="decNote" rows="3" placeholder="What needs to change (required to return)"></textarea>`, [
    { label: "Cancel" },
    { label: "Return to maker", cls: "btn-outline-danger", act: async () => {
      try { await D.decide(d.current.id, "return", m.el.querySelector("#decNote").value); toast("Returned to the maker."); m.close(); load(mid); }
      catch (e) { toast(e.message); }
    } },
    { label: "Approve", cls: "btn-brand", act: async () => {
      try { await D.decide(d.current.id, "approve", m.el.querySelector("#decNote").value); toast("Approved."); m.close(); load(mid); }
      catch (e) { toast(e.message); }
    } }]);
}

async function onClick(e) {
  const btn = e.target.closest("[data-doc-act]");
  if (!btn || btn.dataset.docAct === "physical") return;
  const act = btn.dataset.docAct;
  const panel = btn.closest(".doc-panel");
  const mid = Number(btn.dataset.mid || (panel && panel.id.replace("docPanel-", "")));
  if (act === "toggle") {
    const host = $(`#docPanel-${mid}`);
    if (!host) return;
    if (host.hidden) { host.hidden = false; btn.setAttribute("aria-expanded", "true"); await load(mid); }
    else { host.hidden = true; open.delete(mid); btn.setAttribute("aria-expanded", "false"); }
    return;
  }
  const data = open.get(mid);
  if (act === "pack") {
    btn.disabled = true;
    try {
      const out = await D.pack(mid);
      await D.download(out.document.id, "docx", out.document.filename);
      toast("Board Meeting pack downloaded."); load(mid);
    } catch (err) { toast(err.message); } finally { btn.disabled = false; }
    return;
  }
  if (!data) return;
  const d = data.documents[Number(btn.dataset.i)];
  try {
    if (act === "generate") {
      btn.disabled = true;
      await D.generate(mid, d.doc_kind, slotBody(d));
      toast(`${d.label} drafted.`); await load(mid);
    } else if (act === "preview") await previewDoc(d);
    else if (act === "docx") await D.download(d.current.id, "docx", d.current.filename);
    else if (act === "pdf") { toast("Making the PDF…"); await D.download(d.current.id, "pdf", (d.current.filename || "document").replace(/\.docx$/i, ".pdf")); }
    else if (act === "upload") {
      const file = await pickFile(".docx");
      if (!file) return;
      const out = await D.uploadVersion(d.current.id, file);
      toast(`Uploaded as version ${out.document.version}.`); await load(mid);
    } else if (act === "template") await useAsTemplate(mid, d);
    else if (act === "review") {
      const r = await D.reviewDoc(d.current.id);
      D.modal(`Review: ${d.label} v${d.current.version}`, D.findingsHTML(r.findings));
    } else if (act === "versions") await versions(d);
    else if (act === "send") { await D.sendForReview(d.current.id); toast("Sent for review."); await load(mid); }
    else if (act === "decide") await decide(mid, d);
    else if (act === "signed") { await D.updateDoc(d.current.id, { status: "Signed" }); toast("Marked as signed."); await load(mid); }
  } catch (err) { toast(err.message); } finally { btn.disabled = false; }
}

async function onChange(e) {
  const box = e.target.closest('[data-doc-act="physical"]');
  if (!box) return;
  const mid = Number(box.closest(".doc-panel").id.replace("docPanel-", ""));
  const d = open.get(mid).documents[Number(box.dataset.i)];
  const loc = box.checked ? window.prompt("Where is the physical copy kept? (optional)", d.current.physical_location || "") : null;
  try { await D.updateDoc(d.current.id, { physical_copy_held: box.checked, physical_location: box.checked ? loc : null }); await load(mid); }
  catch (err) { toast(err.message); box.checked = !box.checked; }
}

/** Call once; the panel listens on the whole view. */
export function wire() {
  if (wired) return;
  wired = true;
  document.addEventListener("click", (e) => { if (e.target.closest(".doc-panel, [data-doc-act='toggle']")) onClick(e); });
  document.addEventListener("change", (e) => { if (e.target.closest(".doc-panel")) onChange(e); });
}

/** After the list re-renders, reload the panels that were open. */
export function reopen() {
  open.forEach((_, mid) => { const h = $(`#docPanel-${mid}`); if (h) { h.hidden = false; load(mid); } });
}

export const _forTests = { fmtDate };
