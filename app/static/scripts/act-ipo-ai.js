/* IPO Due Diligence: the AI parts. They suggest which items a file answers, answer questions and word a reminder. Nothing is
   saved until the person ticks it; a message is copied by hand. All of it is hidden when AI is off. */

import * as api from "./api.js";
import * as I from "./act-ipo-api.js";
import { enabled } from "./act-ai.js";
import { assistant } from "./act-placement-ai.js";
import { dropZone, modal, wireDrop } from "./act-drafting-api.js";
import { esc, toast } from "./util.js";

export { enabled };
const said = (e) => (e && (e.status === 0 || e.status === 503) ? "AI is unavailable right now. You can attach the file by hand with \"Attach file\"." : [e.message, ...Object.values(e.fields || {})].join(" "));

export const render = (host, d) => assistant(host, { at: `/ai/ipo/${d.engagement.id}`, kinds: "/ai/ipo-messages", canWrite: d.can_write, title: "Ask about this engagement",
  about: "Answers come from the tracker, the share capital totals and the files attached to its items. The names of holders in the share capital workbook are not sent, so look those up under Share capital. Names that stand in the attached files or in remarks can be sent.",
  example: "e.g. Which items for the ESOP certificate are still awaited, and for how long?",
  messageAbout: "Drafts a reminder with the list of what is outstanding, remarks included, for you to check and copy. Nothing is sent from here.", rows: 18,
  after: "Check the list and the remarks before you send it. Replace {recipient_name} if it is still there." });

/** now(): the engagement as last saved; fresh(detail): draw it again */
export async function matchFile(now, fresh) {
  const id = now().engagement.id, companyId = now().company.id;
  let docs = [], source = null, found = [], turn = 0, busy = false;
  try { docs = (await api.get("/ai/documents", { company_id: companyId })).documents; } catch (e) { toast(said(e)); return; }
  const m = modal("Match a file", `<p class="small">The assistant reads the file and suggests which items it answers, with the words it goes by. Nothing is stored or changed until you tick items and press "Attach to ticked items".
      The beginning of each page is sent to the AI service. PAN, Aadhaar, e-mail, phone and other long numbers are hidden first; names of people in it are not.</p>
    ${dropZone("ipoAiDoc", ".docx,.pdf,.xlsx,.csv,.txt,.jpg,.jpeg,.png,.tif,.tiff", "PDF, Word, Excel, text or a scan")}
    ${docs.length ? `<select class="form-select form-select-sm mt-2" id="ipoAiStored" aria-label="A stored document"><option value="">or a document already stored for the company…</option>
      ${docs.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select>` : ""}<div id="ipoAiOut" class="mt-3" role="status"></div>`, [
    { label: "Close" }, { label: "Attach to ticked items", cls: "btn-brand", id: "ipoAiPut", act: () => put() }], { size: "modal-xl" });
  const out = m.body.querySelector("#ipoAiOut"), go = m.el.querySelector("#ipoAiPut"), stored = m.body.querySelector("#ipoAiStored");
  go.disabled = true;

  async function read(src, name) {
    if (busy) return;
    const mine = ++turn, f = new FormData();
    if (src.file) f.append("file", src.file); else f.append("document_id", src.documentId);
    go.disabled = true;
    out.innerHTML = `<div class="text-muted">Reading ${esc(name)}… a long file can take a minute.</div>`;
    let res;
    try { res = await api.upload(`/ai/ipo/${id}/match`, f); } catch (e) { if (mine === turn) out.innerHTML = `<div class="rec-error">${esc(said(e))}</div>`; return; }
    if (mine !== turn) return;
    source = src;
    found = res.matches;
    const notes = [res.limited && "The AI service reached its limit for this minute, so the reading is incomplete. Try again in a minute.",
      res.pages_read.length < res.pages && !res.limited && `This file has ${res.pages} pages. Only pages ${res.pages_read[0]} to ${res.pages_read[res.pages_read.length - 1]} were looked at.`,
      res.beginnings && "Only the beginning of each page was looked at.", res.ocr_pages.length && `Page(s) ${res.ocr_pages.join(", ")} are scans, which can be misread.`].filter(Boolean);
    out.innerHTML = `${notes.map((n) => `<div class="rec-note mb-2">${esc(n)}</div>`).join("")}${found.length ? `<div class="table-responsive"><table class="table table-sm align-middle ipo-match"><thead><tr><th>Attach</th><th>Item</th><th>From the file</th><th>Status now</th><th>Set status to</th></tr></thead>
      <tbody>${found.map((x, n) => `<tr data-n="${n}"><td><input type="checkbox" class="form-check-input" data-use ${x.attached ? "disabled" : ""} aria-label="Attach to ${esc(x.ref)}"></td>
        <td><strong>${esc(x.ref)}</strong> ${esc(x.description)}${x.attached ? '<div class="small text-muted">This file is already attached here.</div>' : ""}</td><td class="small text-muted">“${esc(x.quote)}”, page ${x.page}
        <div>${x.complete ? "Seems to give all that was asked for." : "Seems to give only part of what was asked for."}</div></td><td>${I.badge(x.status, I.ITEM_CLASS[x.status])}</td>
        <td><select class="form-select form-select-sm" data-status aria-label="New status of ${esc(x.ref)}" ${x.attached ? "disabled" : ""}><option value="">Leave as it is</option><option>Partially Received</option><option>Received</option></select></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="text-muted">No item could be matched to this file. You can attach it by hand with "Attach file" on an item.</div>`}`;
    go.disabled = !found.some((x) => !x.attached);
  }

  async function put() {
    const picked = Array.from(out.querySelectorAll("tr[data-n]")).filter((tr) => tr.querySelector("[data-use]").checked).map((tr) => ({ tr, x: found[Number(tr.dataset.n)], status: tr.querySelector("[data-status]").value }));
    if (!picked.length) { toast("Tick the items first."); return; }
    if (busy) return;
    busy = true;
    go.disabled = true;
    let d = null, done = 0;
    const failed = [];
    try {
      if (!source.documentId) source = { documentId: (await I.storeFile(companyId, source.file)).id };          // stored once, also when it is tried again
      for (const p of picked) {
        try {
          if (!p.x.attached) { d = await I.attach(id, p.x.item_id, source.documentId); p.x.attached = true; }
          if (p.status) {
            const item = (d || now()).certificates.flatMap((c) => c.items).find((i) => i.id === p.x.item_id);
            d = await I.saveItem(id, item.id, { status: p.status, updated_at: item.updated_at });
          }
          done += 1;
          p.tr.querySelectorAll("input, select").forEach((el) => { el.disabled = true; });
          p.tr.querySelector("[data-use]").checked = false;
        } catch (e) { failed.push(`${p.x.ref}: ${e.message}`); }
      }
    } catch (e) { failed.push(e.message); }
    busy = false;
    if (d) fresh(d);
    if (!failed.length) { m.close(); toast(`Attached to ${done} item(s).`); return; }
    out.insertAdjacentHTML("afterbegin", `<div class="rec-error mb-2">${esc(`${done ? `Attached to ${done} item(s). ` : ""}Not done: ${failed.join(" ")}`)}</div>`);
    go.disabled = false;
  }

  wireDrop(m.body, "ipoAiDoc", (files) => { if (stored) stored.value = ""; read({ file: files[0] }, files[0].name); });
  if (stored) stored.addEventListener("change", () => { if (stored.value) read({ documentId: Number(stored.value) }, stored.selectedOptions[0].textContent); });
}
