/* Private Placement > Documents: the statements of fact to answer, the documents of the issue, and a PAS-4 and covering letter for
   each allottee. Generate, preview, Word / PDF, upload an edited version, versions and changes, and maker-checker. */

import * as api from "./api.js";
import { modal, diffHTML, isAdmin } from "./act-drafting-api.js";
import { showErrors } from "./act-placement-api.js";
import { state } from "./state.js";
import { debounce, esc, fmtDateTime, fmtNumber, toast } from "./util.js";

const SIZE = 25, BATCH = 10;
const STATUS = { Draft: "bs-info", "Under review": "bs-warn", Approved: "bs-ok", Signed: "bs-ok" };
const LETTERS = [["pas4", "Form PAS-4"], ["covering_letter", "Covering letter"]];
const doc = (id, rest) => `/placement-documents/${id}${rest}`;
const link = (act, label) => `<button class="btn btn-sm btn-link" type="button" data-doc="${act}">${label}</button>`;

function pickFile() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: ".docx" });
    input.addEventListener("change", () => resolve(input.files[0] || null));
    input.click();
  });
}

function actionsHTML(s, can) {
  const v = s.current, out = [];
  if (can && (!v || v.status !== "Under review")) out.push(`<button class="btn btn-sm btn-outline-brand" type="button" data-doc="generate">${v ? "Generate again" : "Generate"}</button>`);
  if (!v) return out.join(" ");
  out.push(link("preview", "Preview"), link("docx", "Word"), link("pdf", "PDF"));
  if (can && v.status !== "Under review") out.push(link("upload", "Upload edited version"));
  if (s.versions.length > 1) out.push(link("versions", `Versions (${s.versions.length})`));
  if (can && v.status === "Draft") out.push(link("send", "Send for review"));
  if (can && v.status === "Under review" && (v.requested_by !== state.user.id || isAdmin())) out.push(link("decide", "Approve / return"));
  if (can && v.status === "Approved") out.push(link("signed", "Mark signed"));
  return out.join(" ");
}

function stateHTML(s) {
  const v = s.current;
  if (!v) return `<span class="text-muted small">Not drafted</span>`;
  return `<span class="badge-soft ${STATUS[v.status]}">${esc(v.status)}</span> <span class="small text-muted">v${v.version}${v.origin === "uploaded" ? ", uploaded" : ""}</span>
    ${s.outdated ? `<div class="small text-danger">Details changed since. Generate again.</div>` : ""}
    ${v.status === "Under review" ? `<div class="small text-muted">Sent by ${esc(v.requested_by_name)}</div>` : ""}
    ${v.review_note ? `<div class="small ${v.status === "Draft" ? "text-danger" : "text-muted"}">${v.status === "Draft" ? "Returned: " : "Note: "}${esc(v.review_note)}</div>` : ""}`;
}

const blanksHTML = (s) => s.missing.length ? `<details class="small"><summary>${s.missing.length} detail(s) ${s.current ? "left blank" : "not recorded yet"}</summary><ul class="mb-0 ps-3">${s.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></details>` : "";

/* ---- statements ---- */
function statementsHTML(st, can) {
  const left = st.items.filter((s) => !s.answered).length;
  return `<div class="tbl-card p-3 mb-3"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2"><div><h5 class="mb-1">Statements to confirm</h5>
      <div class="small text-muted">Form PAS-4 and the EGM notice state these as facts about the company. Say what is true for this issue; they cannot be approved until every one is answered.</div></div>
      <div><span class="badge-soft ${left ? "bs-warn" : "bs-ok"}">${left ? `${left} of ${st.items.length} to answer` : "All answered"}</span>
      <button class="btn btn-sm ${can && left ? "btn-brand" : "btn-outline-brand"}" type="button" data-doc="statements">${can ? "Answer" : "View"}</button></div></div>
    ${st.confirmed_at ? `<div class="small text-muted mt-1">Last answered by ${esc(st.confirmed_by_name)}, ${esc(fmtDateTime(st.confirmed_at))}</div>` : ""}</div>`;
}

function openStatements(id, data, done) {
  const can = data.can_write, off = can ? "" : "disabled";
  const m = modal("Statements to confirm", `<div class="rec-error" role="alert" hidden></div>${data.statements.items.map((s) => `<fieldset class="rec-field mb-3" data-field="${s.key}"><legend class="fs-6 fw-semibold mb-1">${esc(s.label)}</legend>
      ${s.standard ? `<label class="d-block small text-body fw-normal"><input type="radio" name="st_${s.key}" value="standard" ${s.uses_standard ? "checked" : ""} ${off}> ${esc(s.standard)}</label>
      <label class="d-block small text-body fw-normal"><input type="radio" name="st_${s.key}" value="text" ${s.text ? "checked" : ""} ${off}> Something else:</label>` : ""}
      <textarea class="form-control form-control-sm" rows="2" aria-label="${esc(s.label)}" ${s.standard && !s.text ? "hidden" : ""} ${off}>${esc(s.text)}</textarea><div class="err"></div></fieldset>`).join("")}`,
  can ? [{ label: "Cancel", cls: "btn-outline-secondary" }, { label: "Save answers", cls: "btn-brand", act: async () => {
    const answers = {}, box = m.body.querySelector(".rec-error");
    data.statements.items.forEach((s) => {
      const f = m.body.querySelector(`[data-field="${s.key}"]`), text = f.querySelector("textarea").value.trim(), pick = f.querySelector("input:checked");
      if (pick && pick.value === "standard") answers[s.key] = { standard: true };
      else if (text) answers[s.key] = { text };
      else if (pick) answers[s.key] = { text: "" };                       // "Something else" with nothing typed: the server asks for it
      else if (s.answered) answers[s.key] = null;
    });
    if (!Object.keys(answers).length) { m.close(); return; }
    box.hidden = true;
    try { await api.put(`/placements/${id}/statements`, { answers, updated_at: data.updated_at }); m.close(); toast("Answers saved."); done(); }
    catch (e) { showErrors(m.body, e, box); }
  } }] : null);
  m.body.addEventListener("change", (e) => {
    if (e.target.type !== "radio") return;
    const t = e.target.closest("fieldset").querySelector("textarea");
    t.hidden = e.target.value !== "text";
    if (!t.hidden) t.focus();
  });
}

/* ---- dialogs for one document ---- */
async function preview(s) {
  const p = await api.get(doc(s.current.id, "/preview"));
  modal(`${s.label}, version ${p.version}`, `<div class="doc-preview">${p.html}</div>`, null, { size: "modal-xl" });
}

function showVersions(s) {
  const vs = s.versions, options = vs.map((v) => `<option value="${v.id}">Version ${v.version}</option>`).join("");
  const m = modal(`${s.label}: versions`, `<table class="table table-sm"><thead><tr><th>Version</th><th>How</th><th>When</th><th>By</th><th>Status</th><th></th></tr></thead><tbody>
      ${vs.map((v) => `<tr><td>${v.version}</td><td>${esc(v.origin)}</td><td>${esc(fmtDateTime(v.created_at))}</td><td>${esc(v.created_by_name || "")}</td><td>${esc(v.status)}</td>
        <td><button class="btn btn-sm btn-link" type="button" data-dl="${v.id}">Word</button></td></tr>`).join("")}</tbody></table>
    <div class="d-flex gap-2 align-items-end flex-wrap"><label class="small">Compare<select class="form-select form-select-sm" data-from>${options}</select></label>
      <label class="small">with<select class="form-select form-select-sm" data-to>${options}</select></label></div>
    <div class="small my-2"><span class="diff-ins">added</span> <span class="diff-del">removed</span></div><div data-out></div>`, null, { size: "modal-xl" });
  const $m = (x) => m.body.querySelector(x), from = $m("[data-from]"), to = $m("[data-to]");
  from.value = String(vs[vs.length - 2].id); to.value = String(vs[vs.length - 1].id);
  const run = async () => {
    if (from.value === to.value) { $m("[data-out]").textContent = "Choose two different versions."; return; }
    try { $m("[data-out]").innerHTML = diffHTML(await api.get(doc(to.value, "/diff"), { against: from.value })); } catch (e) { $m("[data-out]").textContent = e.message; }
  };
  from.addEventListener("change", run); to.addEventListener("change", run);
  m.body.querySelectorAll("[data-dl]").forEach((b) => b.addEventListener("click", () => api.download(doc(b.dataset.dl, "/download"), { format: "docx" }).catch((e) => toast(e.message))));
  run();
}

function decide(s, done) {
  const go = (decision) => async () => {
    try { await api.post(doc(s.current.id, "/decision"), { decision, note: m.body.querySelector("textarea").value }); m.close(); toast(decision === "approve" ? "Approved." : "Returned."); done(); }
    catch (e) { toast(e.message); }
  };
  const m = modal(`Check: ${s.label}, version ${s.current.version}`, `<label class="small" for="ppNote">Note (needed when you return it)</label><textarea class="form-control" id="ppNote" rows="3"></textarea>`,
    [{ label: "Cancel", cls: "btn-outline-secondary" }, { label: "Return", cls: "btn-outline-danger", act: go("return") }, { label: "Approve", cls: "btn-brand", act: go("approve") }]);
}

/* ---- the tab ---- */
export async function render(host, d) {
  const id = d.placement.id;
  let data, letters, page = 1, q = "", turn = 0, busy = false;
  host.innerHTML = `<div class="text-muted">Loading documents…</div>`;
  host.onclick = null; host.onchange = null;

  const loadAll = async () => {
    try { data = await api.get(`/placements/${id}/documents`); } catch (e) { host.innerHTML = `<div class="rec-error">${esc(e.message)}</div>`; return; }
    if (!host.isConnected) return;
    host.innerHTML = `${statementsHTML(data.statements, data.can_write)}
      <div class="tbl-card mb-3"><div class="table-responsive"><table class="table table-sm align-middle doc-table mb-0"><thead><tr><th>Document</th><th>Status</th><th></th></tr></thead><tbody>
        ${data.documents.map((s, i) => `<tr data-slot="d${i}"><td><strong>${esc(s.label)}</strong>${blanksHTML(s)}</td><td>${stateHTML(s)}</td><td>${actionsHTML(s, data.can_write)}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="small text-muted mb-3">To attach to each PAS-4 by hand: ${data.to_attach.map(esc).join("; ")}.</div>
      <h5>Letters to allottees</h5><div class="list-bar"><div class="left"><input class="form-control form-control-sm" type="search" placeholder="Search name, PAN, e-mail" aria-label="Search letters" value="${esc(q)}" data-q></div></div><div data-letters></div>`;
    host.querySelector("[data-q]").addEventListener("input", debounce((e) => { q = e.target.value.trim(); page = 1; loadLetters(); }, 250));
    await loadLetters();
  };

  const loadLetters = async () => {
    const mine = ++turn, box = host.querySelector("[data-letters]");
    let out;
    try { out = await api.get(`/placements/${id}/letters`, { q, page, size: SIZE }); } catch (e) { toast(e.message); return; }
    if (mine !== turn || !box.isConnected) return;
    letters = out;
    if (!out.listed) { box.innerHTML = `<div class="tbl-card p-4 text-center text-muted">List the allottees first; each then gets a PAS-4 and a covering letter.</div>`; return; }
    const can = data.can_write, pages = Math.max(1, Math.ceil(out.total / SIZE));
    const bulk = ([k, name]) => {
      const c = out.counts[k];
      return `<div class="d-flex gap-2 align-items-center flex-wrap mb-2"><strong>${name}</strong><span class="small text-muted">${c.drafted} of ${fmtNumber(out.listed)} drafted, ${c.under_review} under review, ${c.approved} approved</span>
        ${can ? `<button class="btn btn-sm btn-outline-brand" type="button" data-all="generate" data-kind="${k}">Generate for all</button>` : ""}
        ${can && c.draft ? `<button class="btn btn-sm btn-link" type="button" data-all="send" data-kind="${k}">Send all drafts for review</button>` : ""}
        ${can && c.to_check ? `<button class="btn btn-sm btn-link" type="button" data-all="approve" data-kind="${k}">Approve all waiting</button>` : ""}
        ${c.drafted ? `<button class="btn btn-sm btn-link" type="button" data-all="zip" data-kind="${k}">Download all (ZIP)</button>` : ""}</div>`;
    };
    box.innerHTML = `${LETTERS.map(bulk).join("")}<div class="small mb-2" data-progress role="status"></div>
      <div class="tbl-card"><div class="table-responsive"><table class="table table-sm align-middle doc-table mb-0"><thead><tr><th>Allottee</th><th>Letter</th><th>Status</th><th></th></tr></thead><tbody>
      ${out.rows.map((r, i) => LETTERS.map(([k, name], n) => `<tr data-slot="${k}|${i}">${n ? "" : `<td rowspan="2">${esc(r.name)}</td>`}<td>${name}${blanksHTML(r[k])}</td><td>${stateHTML(r[k])}</td><td>${actionsHTML(r[k], can)}</td></tr>`).join("")).join("")
      || `<tr><td colspan="4" class="text-center text-muted p-4">No allottee matches.</td></tr>`}</tbody></table></div>
      <div class="pager"><span>${fmtNumber(out.total)} allottee(s)</span><span><button class="btn btn-sm btn-link" type="button" data-page="-1" ${page <= 1 ? "disabled" : ""}>‹ Previous</button>
        Page ${page} of ${pages}<button class="btn btn-sm btn-link" type="button" data-page="1" ${page >= pages ? "disabled" : ""}>Next ›</button></span></div></div>`;
  };

  async function generateAll(kind) {
    const c = letters.counts[kind];
    if (c.under_review) { toast("Some of these letters are with a checker. Wait for the decision first."); return; }
    if (c.drafted && !window.confirm("This makes a new draft version of every letter, including those already approved or edited. Go on?")) return;
    const ids = letters.ids, note = host.querySelector("[data-progress]");
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        note.textContent = `Drafting ${i + 1} to ${Math.min(i + BATCH, ids.length)} of ${ids.length}…`;
        await api.post(`/placements/${id}/documents/${kind}/generate`, { allottee_ids: ids.slice(i, i + BATCH) });
        if (!host.isConnected) return;
      }
      toast(`${ids.length} letter(s) drafted.`);
    } finally { if (host.isConnected) await loadLetters(); }
  }

  async function bulk(kind, action) {
    if (action === "generate") return generateAll(kind);
    if (action === "zip") return api.download(`/placements/${id}/letters/${kind}/zip`, {}, "letters.zip");
    if (action === "approve" && !window.confirm(`Approve all ${letters.counts[kind].to_check} letters waiting? You confirm that you have checked them.`)) return null;
    const out = await api.post(`/placements/${id}/letters/${kind}/${action}`);
    if (out.refused.length) modal(`${out.done} done, ${out.refused.length} not`, `<ul>${out.refused.map((r) => `<li><strong>${esc(r.name)}</strong>: ${esc(r.why)}</li>`).join("")}</ul>`);
    else toast(action === "send" ? `${out.done} sent for review.` : `${out.done} approved.`);
    return loadLetters();
  }

  async function act(key, action) {
    const [kind, i] = key.split("|"), letter = i !== undefined, s = letter ? letters.rows[Number(i)][kind] : data.documents[Number(key.slice(1))];
    const again = () => (letter ? loadLetters() : loadAll()), v = s.current;
    if (action === "generate") {
      if (v && v.status !== "Draft" && !window.confirm(`Version ${v.version} is ${v.status.toLowerCase()}. Make a new draft version?`)) return;
      await api.post(`/placements/${id}/documents/${s.doc_kind}/generate`, letter ? { allottee_ids: [s.allottee_id] } : {});
      toast("Drafted.");
      await again();
    } else if (action === "preview") await preview(s);
    else if (action === "docx" || action === "pdf") { if (action === "pdf") toast("Making the PDF…"); await api.download(doc(v.id, "/download"), { format: action }); }
    else if (action === "upload") {
      const file = await pickFile();
      if (!file) return;
      const form = new FormData();
      form.append("file", file);
      await api.upload(doc(v.id, "/upload-version"), form);
      toast("Uploaded as a new version.");
      await again();
    } else if (action === "versions") showVersions(s);
    else if (action === "decide") decide(s, again);
    else { await api.post(doc(v.id, action === "send" ? "/send-for-review" : "/signed")); toast(action === "send" ? "Sent for review." : "Marked as signed."); await again(); }
  }

  host.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.page) { page += Number(b.dataset.page); loadLetters(); return; }
    if (b.dataset.doc === "statements") { openStatements(id, data, loadAll); return; }
    if (busy || !(b.dataset.doc || b.dataset.all)) return;
    busy = b.disabled = true;
    try { await (b.dataset.all ? bulk(b.dataset.kind, b.dataset.all) : act(b.closest("[data-slot]").dataset.slot, b.dataset.doc)); }
    catch (err) { toast(err.message); } finally { busy = b.disabled = false; }
  };
  await loadAll();
}
