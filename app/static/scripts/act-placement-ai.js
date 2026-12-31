/* Private Placement: the AI parts. They only suggest or word something: values land in the open form for the person to review
   and save, and a message is copied by hand. All of it is hidden when AI is off. */

import * as api from "./api.js";
import * as P from "./act-placement-api.js";
import { enabled } from "./act-ai.js";
import { dropZone, modal, wireDrop } from "./act-drafting-api.js";
import { esc, fmtDate, toast } from "./util.js";

export { enabled };
const OFF = "AI is unavailable right now. You can continue by hand.";
const said = (e) => (e && (e.status === 0 || e.status === 503) ? OFF : [e.message, ...Object.values(e.fields || {})].join(" "));
const shown = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v);
const TIER = { high: ["High", "bs-ok"], check: ["Please check", "bs-na"], unverified: ["Not in the quoted words", "bs-no"] };

const describeHTML = (id) => `<div class="ai-box"><label class="form-label small mb-1" for="${id}">Describe it instead</label><div class="d-flex gap-2">
    <input class="form-control form-control-sm" id="${id}" maxlength="2000" autocomplete="off" placeholder="e.g. 10,000 equity shares of face value Rs. 10 at Rs. 100 each to 12 persons, starting 5 January 2027">
    <button type="button" class="btn btn-sm btn-outline-brand" data-ai="describe">Fill the form</button></div><div class="small text-muted mt-1" data-ai-note role="status"></div>`;

async function describe(root, companyId, put) {
  const input = root.querySelector(".ai-box input"), note = root.querySelector("[data-ai-note]"), text = input.value.trim(), btn = root.querySelector("[data-ai=describe]");
  if (!text) { toast("Describe the issue first."); return; }
  btn.disabled = true;
  note.textContent = "Reading…";
  try {
    const { fields } = await api.post("/ai/placements/describe", { company_id: companyId, text });
    if (!root.isConnected) return;
    fields.forEach(put);
    note.textContent = fields.length ? `Filled in for you to check: ${fields.map((f) => `${f.label} ${shown(f.proposed)}`).join("; ")}. Nothing is saved yet.`
      : "Nothing in this description could be used. Please fill in the form by hand.";
  } catch (e) { note.textContent = said(e); } finally { btn.disabled = false; }
}
function onDescribe(root, run) {
  root.querySelector("[data-ai=describe]").addEventListener("click", run);
  root.querySelector(".ai-box input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
}

/** In "New private placement": fills the form there; a value the short form has no field for gets one. */
export function mountStart(root, companyId) {
  if (!enabled()) return;
  root.querySelector(".rec-grid").insertAdjacentHTML("beforebegin", `${describeHTML("ppAiNew")}</div>`);
  onDescribe(root, () => describe(root, companyId, (f) => {
    if (!root.querySelector(`[name="${f.key}"]`)) {
      const type = f.key === "security_terms" ? "textarea" : /_date$|_on$/.test(f.key) ? "date" : "text";
      root.querySelector(".rec-grid").insertAdjacentHTML("beforeend", P.fieldHTML({ name: f.key, label: f.label, type }, ""));
    }
    root.querySelector(`[name="${f.key}"]`).value = f.proposed;
  }));
}

/** On the Details tab: describe, or read a document. changed(): the form now has changes that are not saved. */
export function mountDetails(host, d, form, changed) {
  if (!enabled()) return;
  const put = (f) => { const el = form.elements[f.key]; if (el) { el.value = f.proposed; changed(); } };
  form.insertAdjacentHTML("beforebegin", `${describeHTML("ppAiText")}<button type="button" class="btn btn-sm btn-outline-brand mt-2" data-ai="read">Suggest from a document</button>
    <span class="small text-muted ms-2">A valuation report, a resolution or a term sheet</span></div>`);
  onDescribe(host, () => describe(host, d.company.id, put));
  host.querySelector("[data-ai=read]").addEventListener("click", () => fromDocument(d, form, put));
}

async function fromDocument(d, form, put) {
  let docs = [], found = null;
  try { docs = (await api.get("/ai/documents", { company_id: d.company.id })).documents; } catch (e) { toast(said(e)); return; }
  const m = modal("Suggest from a document", `<p class="small">The assistant reads the document and suggests details, each with the words and page it comes from. Nothing changes until you apply them and save the page.
      A file you upload here is read and not kept. PAN, e-mail, phone and account numbers are hidden before anything is sent to the AI service.</p>
    ${dropZone("ppAiDoc", ".docx,.pdf,.txt,.jpg,.jpeg,.png,.tif,.tiff", "PDF, Word, text or a scan")}
    ${docs.length ? `<div class="d-flex gap-2 mt-2"><select class="form-select form-select-sm" id="ppAiStored" aria-label="A stored document"><option value="">or a document already stored for the company…</option>
      ${docs.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></div>` : ""}<div id="ppAiOut" class="mt-3"></div>`, [
    { label: "Cancel" },
    { label: "Apply selected to the form", cls: "btn-brand", id: "ppAiApply", act: () => {
      const picked = Array.from(m.body.querySelectorAll("[data-use]:checked")).map((c) => found.fields[Number(c.dataset.use)]);
      if (!picked.length) { toast("Tick what to use first."); return; }
      picked.forEach(put);
      m.close();
      toast(`${picked.length} detail(s) filled in. Check them, then press Save details.`);
    } }], { size: "modal-xl" });
  const out = m.body.querySelector("#ppAiOut"), apply = m.el.querySelector("#ppAiApply");
  let turn = 0;
  apply.disabled = true;
  const read = async (body, name) => {
    const mine = ++turn, f = new FormData();
    Object.entries(body).forEach(([k, v]) => f.append(k, v));
    apply.disabled = true;
    out.innerHTML = `<div class="text-muted">Reading ${esc(name)}… a long report can take a minute.</div>`;
    let res;
    try { res = await api.upload(`/ai/placements/${d.placement.id}/suggest`, f); } catch (e) { if (mine === turn) out.innerHTML = `<div class="rec-error">${esc(said(e))}</div>`; return; }
    if (mine !== turn) return;
    found = res;
    // "Now" is what the open form holds, which may be newer than what is saved
    res.fields.forEach((x) => { const v = P.plain(form.elements[x.key] ? form.elements[x.key].value.trim() : ""); x.now = v; x.same = v === x.proposed; x.differs = !!v && !x.same; });
    const fresh = res.fields.filter((x) => !x.same);
    const notes = [res.limited && "The AI service reached its limit for this minute, so the reading is incomplete. Check these values with care, or try again in a minute.",
      res.pages_read.length < res.pages && `This document has ${res.pages} pages. Pages ${res.pages_read.join(", ")} were read, the others were not.`,
      res.ocr_pages.length && `Page(s) ${res.ocr_pages.join(", ")} are scans. Names, dates and numbers can be misread there.`].filter(Boolean);
    out.innerHTML = `${notes.map((n) => `<div class="rec-note mb-2">${esc(n)}</div>`).join("")}${fresh.length ? `<div class="table-responsive"><table class="table table-sm align-middle"><thead><tr><th>Use</th><th>Detail</th><th>In the form</th><th>Suggested</th><th>Confidence</th><th>From the document</th></tr></thead><tbody>
      ${res.fields.map((x, i) => x.same ? "" : `<tr><td><input type="checkbox" class="form-check-input" data-use="${i}" ${!x.differs && x.tier === "high" ? "checked" : ""} aria-label="Use ${esc(x.label)}"></td><td>${esc(x.label)}</td>
        <td class="text-muted">${esc(shown(x.now)) || "–"}</td><td><strong>${esc(shown(x.proposed))}</strong>${x.differs ? '<div class="small text-danger">Different from the form</div>' : ""}
        ${x.others.length ? `<div class="small text-danger">The document also says: ${esc(x.others.map(shown).join("; "))}</div>` : ""}</td>
        <td><span class="badge-soft ${TIER[x.tier][1]}">${TIER[x.tier][0]}</span></td><td class="small text-muted">“${esc(x.quote)}”, page ${x.page}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${fresh.length ? "" : `<div class="text-muted">${res.fields.length ? "Everything read from this document is already in the form." : "Nothing could be read with confidence from this document."}</div>`}`;
    apply.disabled = !fresh.length;
  };
  wireDrop(m.body, "ppAiDoc", (files) => read({ file: files[0] }, files[0].name));
  const stored = m.body.querySelector("#ppAiStored");
  if (stored) stored.addEventListener("change", () => { if (stored.value) read({ document_id: stored.value }, stored.selectedOptions[0].textContent); });
}

/* ---- the Assistant tab: ask, and covering messages ---- */
export const render = (host, d) => assistant(host, { at: `/ai/placements/${d.placement.id}`, kinds: "/ai/placement-messages", canWrite: d.can_write, title: "Ask about this issue",
  about: "Answers come from what is recorded here: the details, dates, checklist, totals and compliance check. Allottees' names, PAN and bank details are not sent, so look those up under Allottees.",
  example: "e.g. What is still open, and is anything late?", messageAbout: "Drafts the text of an e-mail for you to copy. Nothing is sent from here. The formal covering letters are under Documents.", rows: 13,
  after: "Replace {recipient_name} with the person's name, and attach the documents yourself." });

/** The same page for a private placement and for an IPO engagement. o: {at, kinds, canWrite, title, about, example, messageAbout, rows, after} */
export async function assistant(host, o) {
  host.innerHTML = `<div class="tbl-card p-3 mb-3"><h6>${esc(o.title)}</h6><p class="small text-muted">${esc(o.about)}</p>
      <div class="d-flex gap-2"><input class="form-control form-control-sm" id="ppAsk" maxlength="500" aria-label="Your question" placeholder="${esc(o.example)}"><button type="button" class="btn btn-sm btn-brand" id="ppAskGo">Ask</button></div>
      <div class="mt-3" id="ppAnswer" role="status"></div></div>
    ${o.canWrite ? `<div class="tbl-card p-3"><h6>Covering message</h6><p class="small text-muted">${esc(o.messageAbout)}</p>
      <div class="d-flex gap-2"><select class="form-select form-select-sm" id="ppMsgKind" aria-label="Who the message is for"></select><button type="button" class="btn btn-sm btn-brand" id="ppMsgGo">Draft</button></div><div class="mt-3" id="ppMsg"></div></div>` : ""}`;
  const $h = (s) => host.querySelector(s);
  const ask = async () => {
    const q = $h("#ppAsk").value.trim(), out = $h("#ppAnswer");
    if (!q) return;
    $h("#ppAskGo").disabled = true;
    out.textContent = "Looking…";
    try {
      const r = await api.post(`${o.at}/ask`, { question: q });
      out.innerHTML = r.declined ? esc(r.message) : r.answer.map((c) => `<div class="mb-1">${esc(c.text)} <span class="small text-muted">[${esc(c.citation)}]</span></div>`).join("") + (r.note ? `<div class="small text-muted mt-1">${esc(r.note)}</div>` : "");
    } catch (e) { out.innerHTML = `<span class="text-danger">${esc(said(e))}</span>`; } finally { $h("#ppAskGo").disabled = false; }
  };
  $h("#ppAskGo").addEventListener("click", ask);
  $h("#ppAsk").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ask(); } });
  if (!o.canWrite) return;
  $h("#ppMsgGo").addEventListener("click", async () => {
    const out = $h("#ppMsg");
    $h("#ppMsgGo").disabled = true;
    out.innerHTML = `<div class="text-muted">Drafting…</div>`;
    try {
      const r = await api.post(`${o.at}/message`, { kind: $h("#ppMsgKind").value });
      out.innerHTML = `${r.standard ? '<div class="rec-note mb-2">The standard wording is used: the drafted one did not keep to the rules.</div>' : ""}<label class="small" for="ppMsgSubject">Subject</label>
        <input class="form-control form-control-sm mb-2" id="ppMsgSubject" value="${esc(r.subject)}"><label class="small" for="ppMsgText">Message (you can edit it)</label><textarea class="form-control form-control-sm" id="ppMsgText" rows="${o.rows}">${esc(r.text)}</textarea>
        <div class="small text-muted my-2">${esc(o.after)}</div><button type="button" class="btn btn-sm btn-outline-brand" id="ppMsgCopy">Copy subject and message</button>`;
      $h("#ppMsgCopy").addEventListener("click", async () => {
        const text = $h("#ppMsgText");
        try { await navigator.clipboard.writeText(`${$h("#ppMsgSubject").value}\n\n${text.value}`); toast("Copied."); } catch (e) { text.select(); toast("Press Ctrl+C to copy the selected message."); }
      });
    } catch (e) { out.innerHTML = `<div class="rec-error">${esc(said(e))}</div>`; } finally { $h("#ppMsgGo").disabled = false; }
  });
  try {
    const { kinds } = await api.get(o.kinds);
    if (host.isConnected) $h("#ppMsgKind").innerHTML = kinds.map((k) => `<option value="${esc(k.key)}">${esc(k.label)}</option>`).join("");
  } catch (e) { toast(said(e)); }
}
