/* Import circular resolutions (Board register): read a document, review each resolution's reference, date, subject
   and text, then save them to the company's circular resolutions and the resolution library. Saved items are listed
   under the "noting circular resolutions" agenda item of the next Board meeting. Nothing is saved without review. */

import * as D from "./act-drafting-api.js";
import { esc, toast } from "./util.js";

export function openCircularImport(companyId, afterSave) {
  let rows = [];
  const m = D.modal("Import circular resolutions", `
    <p class="small">Upload the circular resolutions (Word, PDF or a scan) or paste their text. Each resolution's reference,
      date, subject and RESOLVED THAT text are read for you to check. Saved items go to this company's circular
      resolutions and to the firm's resolution library, and are listed for noting at the next Board meeting.</p>
    ${D.dropZone("cr", ".docx,.pdf,.txt,.jpg,.jpeg,.png,.tif,.tiff", "Word, PDF, text or a scanned picture")}
    <textarea class="form-control form-control-sm mt-2" id="crText" rows="4" placeholder="…or paste the text here"></textarea>
    <button class="btn btn-sm btn-outline-brand mt-2" type="button" id="crRead">Read pasted text</button>
    <div id="crNote" class="small text-muted mt-2"></div><div id="crRows" class="mt-2"></div>`, [
    { label: "Cancel" },
    { label: "Save the ticked resolutions", cls: "btn-brand", act: async () => {
      sync();
      const picked = rows.filter((r) => r.apply);
      if (!picked.length) { toast("Tick at least one resolution."); return; }
      try {
        const out = await D.saveCirculars(companyId, picked);
        toast(`${out.saved.length} saved${out.skipped.length ? `, ${out.skipped.length} already on record` : ""}.`);
        m.close();
        if (afterSave) afterSave();
      } catch (e) { toast(e.message + (e.fields ? " " + Object.values(e.fields).join("; ") : "")); }
    } }]);
  const sync = () => {
    m.el.querySelectorAll("[data-cr]").forEach((box) => {
      const r = rows[Number(box.dataset.cr)];
      box.querySelectorAll("[data-k]").forEach((el) => { r[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value; });
    });
  };
  const draw = () => {
    m.el.querySelector("#crRows").innerHTML = rows.length ? rows.map((r, i) => `<div class="border rounded p-2 mb-2" data-cr="${i}">
        <div class="d-flex gap-2 align-items-center flex-wrap"><input type="checkbox" class="form-check-input" data-k="apply" ${r.apply ? "checked" : ""}>
          <input class="form-control form-control-sm" style="max-width:130px" data-k="ref" value="${esc(r.ref)}" placeholder="Reference">
          <input class="form-control form-control-sm" style="max-width:150px" type="date" data-k="date_iso" value="${esc(r.date_iso || "")}" aria-label="Date passed">
          <input class="form-control form-control-sm flex-grow-1" data-k="subject" value="${esc(r.subject)}" placeholder="Subject">
          ${r.exists ? `<span class="badge-soft bs-warn">already on record</span>` : ""}</div>
        <textarea class="form-control form-control-sm mt-1" rows="3" data-k="resolution">${esc(r.resolution)}</textarea></div>`).join("")
      : `<div class="text-muted small">No circular resolution read yet.</div>`;
  };
  const read = async (file, text) => {
    try {
      const out = await D.readCirculars(companyId, file, text);
      rows = out.rows;
      m.el.querySelector("#crNote").textContent = `${rows.length} resolution(s) read from ${out.source}${out.ocr ? " (by OCR — check the text carefully)" : ""}.`;
      draw();
    } catch (e) { toast(e.message); }
  };
  D.wireDrop(m.el, "cr", (files) => read(files[0], null));
  m.el.querySelector("#crRead").addEventListener("click", () => read(null, m.el.querySelector("#crText").value));
  draw();
}
