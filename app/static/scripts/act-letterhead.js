/* Letterhead of one company (the client's app sets it on that client's own page; here the Letterhead button on the
   register opens it for the company in the picker): header and footer images, or a Word file whose header and footer
   are copied into generated documents exactly. Applied to the Notice, Agenda and Attendance Sheet only - never to
   Minutes, Consents or Certified True Copies. */

import * as D from "./act-drafting-api.js";
import { state } from "./state.js";
import { $, esc, toast } from "./util.js";

async function draw(host, cid) {
  let lh;
  try { lh = await D.letterhead(cid); } catch (e) { host.innerHTML = `<div class="text-danger">${esc(e.message)}</div>`; return; }
  const row = lh.letterhead || {};
  const can = lh.can_edit;
  const img = (which, id) => id || row.docx_document_id
    ? `<img class="lh-img" alt="${which} of the letterhead" src="/api/companies/${cid}/letterhead/${which}?v=${id || row.docx_document_id}">`
    : `<div class="text-muted small">No ${which} set.</div>`;
  host.innerHTML = `<div class="mb-3">
      <p class="small">Used on: <strong>${lh.applies_to.map((k) => ({ notice: "Notice & Agenda", agenda: "Notes to Agenda", attendance: "Attendance Sheet" })[k]).join(", ")}</strong>.
        Never on Minutes, Shorter-Notice Consents or Certified True Copies.</p>
      ${row.docx_document_id ? `<div class="alert alert-info py-2 small">The header and footer of <b>${esc((lh.documents.docx_document_id || {}).filename || "the Word file")}</b> are copied into documents as they are (text and images).</div>` : ""}
      <div class="row g-3"><div class="col-md-6"><h6>Header</h6>${img("header", row.header_document_id)}</div>
        <div class="col-md-6"><h6>Footer</h6>${img("footer", row.footer_document_id)}</div></div></div>
    ${can ? `<div class="border-top pt-3"><h6>Change the letterhead</h6>
      <div class="row g-3"><div class="col-md-4"><label class="form-label small">Header image (PNG / JPG)</label><input class="form-control form-control-sm" type="file" id="lhHeader" accept=".png,.jpg,.jpeg,.gif"></div>
        <div class="col-md-4"><label class="form-label small">Footer image (PNG / JPG)</label><input class="form-control form-control-sm" type="file" id="lhFooter" accept=".png,.jpg,.jpeg,.gif"></div>
        <div class="col-md-4"><label class="form-label small">…or a Word file with the letterhead in its header / footer</label><input class="form-control form-control-sm" type="file" id="lhDocx" accept=".docx"></div></div>
      <div class="d-flex gap-2 mt-3"><button class="btn btn-sm btn-brand" id="lhSave" type="button">Save letterhead</button>
        <button class="btn btn-sm btn-outline-danger" id="lhClear" type="button">Remove letterhead</button></div></div>` : `<div class="small text-muted">You have read-only access to this company.</div>`}`;
  if (!can) return;
  const send = async (form) => {
    try { await D.putForm(`/companies/${cid}/letterhead`, form); toast("Letterhead saved."); draw(host, cid); } catch (e) { toast(e.message); }
  };
  $("#lhSave").addEventListener("click", () => {
    const f = new FormData();
    [["header", "#lhHeader"], ["footer", "#lhFooter"], ["docx", "#lhDocx"]].forEach(([k, sel]) => { const el = $(sel); if (el.files[0]) f.append(k, el.files[0]); });
    if (![...f.keys()].length) { toast("Choose an image or a Word file first."); return; }
    send(f);
  });
  $("#lhClear").addEventListener("click", () => {
    if (!window.confirm("Remove this company's letterhead from new documents? The files stay on record.")) return;
    const f = new FormData(); f.append("clear", "all"); send(f);
  });
}

export function openLetterhead(cid) {
  const co = state.companies.find((c) => c.id === cid);
  const m = D.modal(`Letterhead — ${co ? co.name : ""}`, `<div id="lhHost"><span class="text-muted">Loading…</span></div>`, [{ label: "Close" }]);
  draw(m.body.querySelector("#lhHost"), cid);
}
