/* Board Meeting drafting (Activities Dashboard): the calls to /api for documents, the library and the drafting
   set-up, and one small Bootstrap modal helper shared by every drafting dialog. */

import * as api from "./api.js";
import { state } from "./state.js";
import { $, esc } from "./util.js";

/* ---- documents of a meeting ---- */
export const documents = (mid) => api.get(`/meetings/${mid}/documents`);
export const generate = (mid, kind, body) => api.post(`/meetings/${mid}/documents/${kind}/generate`, body || {});
export const pack = (mid) => api.post(`/meetings/${mid}/pack`);
export const preview = (id) => api.get(`/meeting-documents/${id}/preview`);
export const download = (id, format, name) => api.download(`/meeting-documents/${id}/download`, { format }, name || `document.${format}`);
export const updateDoc = (id, body) => api.patch(`/meeting-documents/${id}`, body);
export const reviewDoc = (id) => api.post(`/meeting-documents/${id}/review`);
export const diff = (id, from, to) => api.get(`/meeting-documents/${id}/diff`, { from, to });
export const sendForReview = (id) => api.post(`/meeting-documents/${id}/send-for-review`);
export const decide = (id, decision, note) => api.post(`/meeting-documents/${id}/decision`, { decision, note });
export const reviewQueue = () => api.get("/drafting/reviews");
export function uploadVersion(id, file) {
  const f = new FormData(); f.append("file", file);
  return api.upload(`/meeting-documents/${id}/upload-version`, f);
}
export function applyTemplate(id, file, pairs, sourceMeetingId) {
  const f = new FormData(); f.append("file", file);
  if (pairs) f.append("pairs", JSON.stringify(pairs));
  if (sourceMeetingId) f.append("source_meeting_id", String(sourceMeetingId));
  return api.upload(`/meeting-documents/${id}/apply-template`, f);
}

/* ---- agenda helpers (the meeting form) ---- */
const draftBody = (agenda, extra) => ({ agenda, ...extra });
export const standardItems = (mid, agenda, extra) => api.post(`/meetings/${mid || 0}/agenda/standard-items`, draftBody(agenda, extra));
export const preAgmItems = (mid, agenda, extra) => api.post(`/meetings/${mid || 0}/agenda/pre-agm-items`, draftBody(agenda, extra));
export const csrItems = (mid, agenda, extra) => api.post(`/meetings/${mid || 0}/agenda/csr-items`, draftBody(agenda, extra));
export const conflicts = (mid, agenda) => api.post(`/meetings/${mid || 0}/conflicts`, { agenda });
export const resolutionItem = (rid) => api.get(`/resolutions/${rid}/agenda-item`);
export const search = (q) => api.get("/drafting/search", { q });

/* ---- library ---- */
export const resolutions = (params) => api.get("/resolutions", params);
export const resolution = (id) => api.get(`/resolutions/${id}`);
export const createResolution = (body) => api.post("/resolutions", body);
export const updateResolution = (id, body) => api.patch(`/resolutions/${id}`, body);
export const archiveResolution = (id) => api.post(`/resolutions/${id}/archive`);
export function importResolutions(file, text) {
  const f = new FormData(); if (file) f.append("file", file); if (text) f.append("text", text);
  return api.upload("/resolutions/import", f);
}
export const saveImports = (items) => api.post("/resolutions/import/save", { items });
export function readCirculars(companyId, file, text) {
  const f = new FormData(); if (file) f.append("file", file); if (text) f.append("text", text);
  return api.upload(`/companies/${companyId}/circular-resolutions/import`, f);
}
export const saveCirculars = (companyId, rows, meetingId) =>
  api.post(`/companies/${companyId}/circular-resolutions/import/save`, { rows, meeting_id: meetingId || null });

/* ---- set-up ---- */
export const templates = () => api.get("/doc-templates");
export function uploadTemplate(kind, appliesTo, file, note) {
  const f = new FormData(); f.append("doc_kind", kind); f.append("applies_to", appliesTo); f.append("file", file);
  if (note) f.append("note", note);
  return api.upload("/doc-templates", f);
}
export const activateTemplate = (id) => api.post(`/doc-templates/${id}/activate`);
export const useDefault = (appliesTo, kind) => api.post(`/doc-templates/${appliesTo}/${kind}/use-default`);
export const downloadTemplate = (id, name) => api.download(`/doc-templates/${id}/download`, {}, name);
export const downloadDefault = (appliesTo, kind) => api.download(`/doc-templates/default/${appliesTo}/${kind}/download`, {}, `${kind}.docx`);
export const settings = () => api.get("/doc-settings");
export const saveSettings = (body) => api.put("/doc-settings", body);
export const letterhead = (cid) => api.get(`/companies/${cid}/letterhead`);
export const venues = (cid) => api.get(`/companies/${cid}/venues`);
export const addVenue = (cid, venue) => api.post(`/companies/${cid}/venues`, { venue });
export const calendar = (params) => api.get("/calendar", params);
export function reviewUpload(file, companyId, meetingId) {
  const f = new FormData(); f.append("file", file);
  if (companyId) f.append("company_id", String(companyId));
  if (meetingId) f.append("meeting_id", String(meetingId));
  return api.upload("/review", f);
}
export function readMca(file, text) {
  const f = new FormData(); if (file) f.append("file", file); if (text) f.append("text", text);
  return api.upload("/companies/import-mca", f);
}
export const saveMca = (company, directors) => api.post("/companies/import-mca/save", { company, directors });

/** PUT with a form (api.js only sends forms by POST). */
export async function putForm(path, form) {
  const res = await fetch("/api" + path, { method: "PUT", body: form, credentials: "same-origin",
    headers: state.csrf ? { "X-CSRF-Token": state.csrf } : {} });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data && data.error) || {};
    throw new api.ApiError(res.status, err.code || "error", err.message || `Request failed (${res.status})`, err.fields);
  }
  return data;
}

/* ---- a modal dialog: modal(title, bodyHtml, [{label, cls, act}], {size}) -> {el, body, close} ---- */
export function modal(title, bodyHtml, buttons, opts) {
  const o = opts || {};
  const wrap = document.createElement("div");
  wrap.className = "modal fade";
  wrap.tabIndex = -1;
  wrap.innerHTML = `<div class="modal-dialog modal-dialog-scrollable ${o.size || "modal-lg"}"><div class="modal-content">
      <div class="modal-header"><h5 class="modal-title">${esc(title)}</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-footer"></div></div></div>`;
  const foot = wrap.querySelector(".modal-footer");
  (buttons || [{ label: "Close", cls: "btn-outline-secondary" }]).forEach((b) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn ${b.cls || "btn-outline-secondary"}`;
    btn.textContent = b.label;
    if (b.id) btn.id = b.id;
    btn.addEventListener("click", async () => {
      if (!b.act) { inst.hide(); return; }
      btn.disabled = true;
      try { await b.act(api); } finally { btn.disabled = false; }
    });
    foot.appendChild(btn);
  });
  $("#modalHost").appendChild(wrap);
  const inst = window.bootstrap.Modal.getOrCreateInstance(wrap);
  wrap.addEventListener("hidden.bs.modal", () => { inst.dispose(); wrap.remove(); if (o.onClose) o.onClose(); });
  inst.show();
  return { el: wrap, body: wrap.querySelector(".modal-body"), close: () => inst.hide() };
}

export const isAdmin = () => !!(state.user && state.user.is_admin);
export const isStaff = () => !!(state.user && state.user.is_staff);

export const LEVEL = { fail: ["bs-no", "Fail"], warning: ["bs-warn", "Warning"], note: ["bs-info", "Note"] };

/** Findings grouped Fail / Warning / Note, each with its reference. */
export function findingsHTML(findings) {
  if (!findings || !findings.length) return `<div class="text-success">No findings — nothing to flag.</div>`;
  return ["fail", "warning", "note"].map((lvl) => {
    const rows = findings.filter((f) => f.level === lvl);
    if (!rows.length) return "";
    const [cls, label] = LEVEL[lvl];
    return `<div class="mb-3"><div class="fw-semibold mb-1"><span class="badge-soft ${cls}">${label}</span> ${rows.length}</div>
      <ul class="list-unstyled mb-0">${rows.map((f) => `<li class="mb-2"><strong>${esc(f.title)}</strong>
        <span class="text-muted small">— ${esc(f.ref)}</span><div class="small">${esc(f.detail)}</div></li>`).join("")}</ul></div>`;
  }).join("");
}

/** Word-level diff runs (green added, red struck-through removed). */
export function diffHTML(d) {
  if (d.too_large) return `<p class="text-muted">These versions are too large for a word-level comparison.</p>`;
  return `<div class="diff-view">${d.runs.map((r) => r.op === "ins" ? `<span class="diff-ins">${esc(r.text)}</span>`
    : r.op === "del" ? `<span class="diff-del">${esc(r.text)}</span>` : esc(r.text)).join("")}</div>`;
}

/** A file input + drop zone; calls onFiles(FileList). */
export function dropZone(id, accept, hint, multiple) {
  return `<input type="file" id="${id}File" accept="${accept}" ${multiple ? "multiple" : ""} hidden>
    <div id="${id}Drop" class="file-drop" role="button" tabindex="0"><div><strong>Drag &amp; drop a file here</strong></div>
      <div class="small text-muted">${esc(hint)} — or click to browse</div></div>`;
}

export function wireDrop(root, id, onFiles) {
  const input = root.querySelector(`#${id}File`), drop = root.querySelector(`#${id}Drop`);
  drop.addEventListener("click", () => input.click());
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files); });
  input.addEventListener("change", () => { if (input.files.length) onFiles(input.files); input.value = ""; });
}
