/* Import from MCA (administrators): upload the "View Company Master Data" PDF from the MCA portal, review the company
   fields and directors that were read (anything not read stays blank - never guessed), save, then the new company is
   selected in the picker. */

import * as D from "./act-drafting-api.js";
import { esc, toast } from "./util.js";

const FIELDS = [["cin", "CIN"], ["name", "Company name"], ["date_of_incorporation", "Date of incorporation", "date"], ["roc", "ROC"],
  ["email", "E-mail"], ["registered_address", "Registered office"], ["category", "Class (Private / Public)"]];

export function openMcaImport(afterSave) {
  let parsed = null;
  const m = D.modal("Import a company from MCA master data", `
    <p class="small">Upload the company's MCA "View Company / LLP Master Data" page (PDF, Word or text). The fields and
      directors read from it are shown for you to check and correct before anything is saved.</p>
    ${D.dropZone("mca", ".pdf,.docx,.txt", "PDF, Word or text")}
    <div id="mcaOut" class="mt-3"></div>`, [
    { label: "Cancel" },
    { label: "Save company and directors", cls: "btn-brand", id: "mcaSave", act: async () => {
      if (!parsed) { toast("Upload the master data first."); return; }
      const company = {};
      m.el.querySelectorAll("[data-c]").forEach((el) => { company[el.dataset.c] = el.value.trim(); });
      company.is_listed = !!parsed.company.is_listed;
      const directors = Array.from(m.el.querySelectorAll("[data-d]")).map((tr) => {
        const o = {};
        tr.querySelectorAll("[data-k]").forEach((el) => { o[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value.trim(); });
        return o;
      });
      try {
        const out = await D.saveMca(company, directors);
        toast(`${out.company.name} added with ${out.directors.length} director(s).`);
        m.close();
        if (afterSave) afterSave(out.company);
      } catch (e) { toast(e.message + (e.fields ? " " + Object.values(e.fields).join("; ") : "")); }
    } }], { size: "modal-xl" });
  D.wireDrop(m.el, "mca", async (files) => {
    try { parsed = await D.readMca(files[0]); } catch (e) { toast(e.message); return; }
    const c = parsed.company;
    m.el.querySelector("#mcaOut").innerHTML = `
      ${parsed.existing_company ? `<div class="alert alert-warning py-2 small">A company with this CIN is already on record: ${esc(parsed.existing_company.name)}.</div>` : ""}
      ${parsed.missing.length ? `<div class="small text-muted mb-2">Not read (fill in if needed): ${parsed.missing.map(esc).join(", ")}</div>` : ""}
      <div class="row g-2">${FIELDS.map(([k, label, type]) => `<div class="col-md-${k === "registered_address" ? 12 : 4}"><label class="form-label small mb-0">${esc(label)}</label>
        <input class="form-control form-control-sm ${c[k] ? "" : "is-invalid"}" type="${type || "text"}" data-c="${k}" value="${esc(c[k] || "")}"></div>`).join("")}</div>
      <h6 class="mt-3">Directors and signatories</h6>
      <table class="table table-sm"><thead><tr><th></th><th>Name</th><th>DIN</th><th>PAN</th><th>Designation</th><th>Appointed on</th></tr></thead><tbody>
        ${parsed.directors.map((d) => `<tr data-d><td><input type="checkbox" class="form-check-input" data-k="apply" checked></td>
          <td><input class="form-control form-control-sm" data-k="name" value="${esc(d.name)}"></td>
          <td><input class="form-control form-control-sm" data-k="din" value="${esc(d.din)}"></td>
          <td><input class="form-control form-control-sm" data-k="pan" value="${esc(d.pan)}"></td>
          <td><input class="form-control form-control-sm" data-k="designation" value="${esc(d.designation)}"></td>
          <td><input class="form-control form-control-sm" type="date" data-k="appointed_on" aria-label="Appointed on"></td></tr>`).join("")
          || `<tr><td colspan="6" class="text-muted">No directors were read.</td></tr>`}</tbody></table>`;
  });
}
