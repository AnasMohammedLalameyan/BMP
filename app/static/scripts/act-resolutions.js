/* Resolution Master: the firm's library of model resolutions. Search, filter by category, view (Notice preamble,
   Minutes preamble, resolution, tables), copy to the clipboard, and - for administrators - add, edit (a built-in is
   saved as an editable copy), archive and import from Word / PDF / scans. */

import * as D from "./act-drafting-api.js";
import { $, esc, toast } from "./util.js";

let q = "", category = "", page = 0;
const LIMIT = 30;

function paras(text) {
  return String(text || "").split(/\n+/).filter((s) => s.trim()).map((s) => `<p class="mb-1">${esc(s)}</p>`).join("");
}

function tablesHTML(tables) {
  // table HTML from the docket / imports, shown as plain cells (never as live markup)
  return (tables || []).map((t) => {
    const doc = new DOMParser().parseFromString(t, "text/html");
    const rows = Array.from(doc.querySelectorAll("tr")).map((tr) => `<tr>${Array.from(tr.children).map((td) => `<td>${esc(td.textContent.trim())}</td>`).join("")}</tr>`).join("");
    return `<table class="table table-sm table-bordered small">${rows}</table>`;
  }).join("");
}

async function list() {
  const host = $("#resList");
  host.innerHTML = `<div class="text-muted p-3">Loading…</div>`;
  try {
    const out = await D.resolutions({ q, category, limit: LIMIT, offset: page * LIMIT });
    const cats = out.categories.map((c) => `<option value="${esc(c.category)}" ${c.category === category ? "selected" : ""}>${esc(c.category)} (${c.n})</option>`).join("");
    $("#resCat").innerHTML = `<option value="">All categories</option>${cats}`;
    host.innerHTML = out.resolutions.length ? `<div class="list-group">${out.resolutions.map((r) => `<button type="button" class="list-group-item list-group-item-action"
        data-res-open="${r.id}"><div class="d-flex justify-content-between gap-2"><strong>${esc(r.title)}</strong>
        <span class="small text-nowrap">${r.is_builtin ? `<span class="badge-soft bs-info">built-in</span>` : `<span class="badge-soft bs-yes">${esc(r.source)}</span>`}</span></div>
        <div class="small text-muted">${esc(r.category)} · ${esc(r.kind)}</div></button>`).join("")}</div>
        <div class="d-flex justify-content-between align-items-center mt-2 small"><span>${out.total} resolution(s)</span><span>
          <button class="btn btn-sm btn-link" data-res-page="-1" ${page ? "" : "disabled"}>‹ Previous</button>
          <button class="btn btn-sm btn-link" data-res-page="1" ${(page + 1) * LIMIT < out.total ? "" : "disabled"}>Next ›</button></span></div>`
      : `<div class="tbl-card p-4 text-muted">No resolution matches every word of “${esc(q)}”.</div>`;
  } catch (e) { host.innerHTML = `<div class="text-danger p-3">${esc(e.message)}</div>`; }
}

function editor(r, onSaved) {
  const v = r || { title: "", category: "General", kind: "Resolution", notice_preamble: "", minutes_preamble: "", body: "" };
  const m = D.modal(r ? (r.is_builtin ? "Edit (saves an editable copy)" : "Edit resolution") : "Add resolution", `
    ${r && r.is_builtin ? `<div class="alert alert-info py-2 small">This is a built-in resolution. Saving keeps the original and adds your edited copy to the library.</div>` : ""}
    <div class="row g-2"><div class="col-md-8"><label class="form-label small mb-0">Title</label><input class="form-control form-control-sm" data-k="title" value="${esc(v.title)}"></div>
      <div class="col-md-2"><label class="form-label small mb-0">Category</label><input class="form-control form-control-sm" data-k="category" value="${esc(v.category)}"></div>
      <div class="col-md-2"><label class="form-label small mb-0">Kind</label><select class="form-select form-select-sm" data-k="kind">
        ${["Resolution", "Noting", "Special"].map((k) => `<option ${k === v.kind ? "selected" : ""}>${k}</option>`).join("")}</select></div>
      <div class="col-md-6"><label class="form-label small mb-0">Notice preamble</label><textarea class="form-control form-control-sm" rows="5" data-k="notice_preamble">${esc(v.notice_preamble || "")}</textarea></div>
      <div class="col-md-6"><label class="form-label small mb-0">Minutes preamble</label><textarea class="form-control form-control-sm" rows="5" data-k="minutes_preamble">${esc(v.minutes_preamble || "")}</textarea></div>
      <div class="col-12"><label class="form-label small mb-0">Resolution</label><textarea class="form-control form-control-sm" rows="6" data-k="body">${esc(v.body || "")}</textarea></div></div>`, [
    { label: "Cancel" },
    { label: "Save", cls: "btn-brand", act: async () => {
      const body = {};
      m.el.querySelectorAll("[data-k]").forEach((el) => { body[el.dataset.k] = el.value; });
      try {
        const out = r ? await D.updateResolution(r.id, { ...body, updated_at: r.updated_at }) : await D.createResolution(body);
        toast(out.copied ? "Saved as an editable copy." : "Saved.");
        m.close(); onSaved();
      } catch (e) { toast(e.message); }
    } }], { size: "modal-xl" });
}

async function openOne(id, canEdit) {
  try {
    const { resolution: r } = await D.resolution(id);
    const text = [r.title, r.notice_preamble && "Notice preamble:\n" + r.notice_preamble,
      r.minutes_preamble && r.minutes_preamble !== r.notice_preamble && "Minutes preamble:\n" + r.minutes_preamble,
      r.body && "Resolution:\n" + r.body].filter(Boolean).join("\n\n");
    const buttons = [{ label: "Copy text", act: async () => { try { await navigator.clipboard.writeText(text); toast("Copied."); } catch (e) { toast("Copying is blocked by the browser."); } } }];
    if (canEdit) {
      buttons.push({ label: r.is_builtin ? "Copy and edit" : "Edit", cls: "btn-outline-brand", act: async () => { m.close(); editor(r, list); } });
      if (!r.is_builtin) buttons.push({ label: "Archive", cls: "btn-outline-danger", act: async () => {
        if (!window.confirm("Archive this resolution? It stays in the audit history.")) return;
        try { await D.archiveResolution(r.id); toast("Archived."); m.close(); list(); } catch (e) { toast(e.message); }
      } });
    }
    buttons.push({ label: "Close" });
    const m = D.modal(r.title, `<div class="small text-muted mb-2">${esc(r.category)} · ${esc(r.kind)} · ${esc(r.source)}${r.copied_from_id ? " · edited copy" : ""}</div>
      ${r.notice_preamble ? `<h6>Notice preamble</h6>${paras(r.notice_preamble)}` : ""}
      ${r.minutes_preamble ? `<h6 class="mt-3">Minutes preamble</h6>${paras(r.minutes_preamble)}` : ""}
      ${r.body ? `<h6 class="mt-3">Resolution</h6>${paras(r.body)}` : ""}${tablesHTML(r.resolution_tables)}`, buttons, { size: "modal-xl" });
  } catch (e) { toast(e.message); }
}

function importer() {
  let items = [];
  const m = D.modal("Import resolutions", `
    <p class="small">Read model resolutions from a compendium or your own Word file (PDF and scans work too). Each one is shown
      for review; items whose title is already in the library are unticked. A firm-style preamble is suggested where none was read.</p>
    ${D.dropZone("ri", ".docx,.pdf,.txt,.jpg,.jpeg,.png,.tif,.tiff", "Word, PDF, text or a scanned picture")}
    <textarea class="form-control form-control-sm mt-2" id="riText" rows="3" placeholder="…or paste the text"></textarea>
    <button type="button" class="btn btn-sm btn-outline-brand mt-2" id="riRead">Read pasted text</button>
    <div id="riNote" class="small text-muted mt-2"></div><div id="riRows"></div>`, [
    { label: "Cancel" },
    { label: "Add the ticked items", cls: "btn-brand", act: async () => {
      m.el.querySelectorAll("[data-ri]").forEach((box) => {
        const it = items[Number(box.dataset.ri)];
        box.querySelectorAll("[data-k]").forEach((el) => { it[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value; });
      });
      try {
        const out = await D.saveImports(items.filter((i) => i.apply));
        toast(`${out.added.length} added${out.skipped.length ? `, ${out.skipped.length} already in the library` : ""}.`);
        m.close(); list();
      } catch (e) { toast(e.message); }
    } }], { size: "modal-xl" });
  const draw = () => {
    m.el.querySelector("#riRows").innerHTML = items.map((it, i) => `<div class="border rounded p-2 mb-2" data-ri="${i}">
      <div class="d-flex gap-2 align-items-center"><input type="checkbox" class="form-check-input" data-k="apply" ${it.apply ? "checked" : ""}>
        <input class="form-control form-control-sm" data-k="title" value="${esc(it.title)}">
        ${it.duplicate_of ? `<span class="badge-soft bs-warn text-nowrap">already in library</span>` : ""}</div>
      <textarea class="form-control form-control-sm mt-1" rows="2" data-k="notice_preamble" aria-label="Notice preamble">${esc(it.notice_preamble)}</textarea>
      <textarea class="form-control form-control-sm mt-1" rows="3" data-k="body" aria-label="Resolution">${esc(it.body)}</textarea></div>`).join("");
  };
  const read = async (file, text) => {
    try {
      const out = await D.importResolutions(file, text);
      items = out.items;
      m.el.querySelector("#riNote").textContent = `${items.length} item(s) read from ${out.source}.${out.note ? " " + out.note : ""}`;
      draw();
    } catch (e) { toast(e.message); }
  };
  D.wireDrop(m.el, "ri", (f) => read(f[0], null));
  m.el.querySelector("#riRead").addEventListener("click", () => read(null, m.el.querySelector("#riText").value));
}

let wired = false;
export async function show() {
  $("#crumb").textContent = "Activities Dashboard · Drafting";
  $("#pageTitle").textContent = "Resolution Master";
  $("#pageSub").textContent = "The firm's library of model resolutions: insert them into an agenda from the meeting form";
  const canEdit = D.isAdmin();
  $("#regActions").innerHTML = canEdit ? `<button class="btn btn-sm btn-outline-brand" type="button" id="resImport">Import</button>
    <button class="btn btn-sm btn-brand" type="button" id="resAdd">+ Add resolution</button>` : "";
  $("#view").innerHTML = `<div class="tbl-card p-3 mb-3"><div class="d-flex gap-2 flex-wrap">
      <input class="form-control form-control-sm" style="max-width:420px" id="resQ" placeholder="Search title, preambles and text (every word must appear)" value="${esc(q)}">
      <select class="form-select form-select-sm" style="max-width:260px" id="resCat" aria-label="Category"></select></div></div>
    <div id="resList"></div>`;
  let t = null;
  $("#resQ").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { q = e.target.value; page = 0; list(); }, 250); });
  $("#resCat").addEventListener("change", (e) => { category = e.target.value; page = 0; list(); });
  if (canEdit) {
    $("#resAdd").addEventListener("click", () => editor(null, list));
    $("#resImport").addEventListener("click", importer);
  }
  if (!wired) {
    wired = true;
    document.addEventListener("click", (e) => {
      const o = e.target.closest("[data-res-open]");
      if (o && $("#resList")) openOne(Number(o.dataset.resOpen), D.isAdmin());
      const p = e.target.closest("[data-res-page]");
      if (p && $("#resList")) { page = Math.max(0, page + Number(p.dataset.resPage)); list(); }
    });
  }
  await list();
}
