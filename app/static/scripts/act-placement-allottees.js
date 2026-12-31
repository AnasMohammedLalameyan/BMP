/* Private Placement > Allottees: the people the offer is made to. Proposed only; nothing here touches the register of members. */

import * as P from "./act-placement-api.js";
import { modal } from "./act-drafting-api.js";
import { openImport } from "./act-placement-import.js";
import { debounce, esc, fmtNumber, toast } from "./util.js";

const SIZE = 50;
const FIELDS = [
  { name: "name", label: "Name of allottee", required: true }, { name: "pan", label: "PAN", help: "Passport or CIN for a person without a PAN." },
  { name: "folio_no", label: "Folio / DP ID and client ID" }, { name: "father_or_spouse_name", label: "Father's / spouse's name" },
  { name: "occupation", label: "Occupation" }, { name: "nationality", label: "Nationality" },
  { name: "phone", label: "Mobile" }, { name: "email", label: "E-mail" }, { name: "category", label: "Status / category" },
  { name: "number_of_securities", label: "Number of securities", type: "number" },
  { name: "amount_payable", label: "Amount payable (₹)", type: "number", help: "Blank: number of securities × issue price." },
  { name: "amount_received", label: "Amount received (₹)", type: "number" }, { name: "received_on", label: "Received on", type: "date" },
  { name: "distinctive_from", label: "Distinctive no. from", type: "number" }, { name: "distinctive_to", label: "Distinctive no. to", type: "number" },
  { name: "address", label: "Address", type: "textarea" },
  { name: "is_existing_member", label: "Already a member of the company", type: "check" },
  { name: "is_non_resident", label: "Non-resident", type: "check", help: "Form FC-GPR is then due within 30 days of allotment." },
  { name: "is_excluded_from_limit", label: "QIB or employee stock option", type: "check", help: "Not counted in the 200-person limit." },
];

export function render(host, d) {
  const id = d.placement.id, posted = !!d.placement.official_at, can = d.can_write && !posted;
  let page = 1, q = "", rows = [], turn = 0;
  host.innerHTML = `<div class="rec-note mb-3">${posted ? `This allotment is in the company's <a href="#/placements/${id}/official">official records</a>, so the list can no longer be changed.`
      : "Proposed allottees. They are kept apart from the company's shareholders until the allotment is confirmed under Official records."}</div>
    <div class="row g-2 mb-3" id="ppFig"></div>
    <div class="list-bar"><div class="left"><input class="form-control form-control-sm" id="ppQ" type="search" placeholder="Search name, PAN, e-mail, folio" aria-label="Search allottees"></div>
      <div class="right"><button class="btn btn-sm btn-outline-brand" id="ppFile" type="button" title="The list as an Excel workbook, in the columns the import reads">Download as Excel</button>
        ${can ? `<button class="btn btn-sm btn-outline-brand" id="ppImport" type="button">Import a list</button> <button class="btn btn-sm btn-brand" id="ppAdd" type="button">+ Add allottee</button>` : ""}</div></div>
    <div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>#</th><th>Name</th><th>PAN</th><th class="num">Securities</th>
      <th class="num">Payable ₹</th><th class="num">Received ₹</th><th class="num">% after issue</th><th></th></tr></thead><tbody id="ppRows"></tbody></table></div>
      <div class="pager" id="ppPager"></div></div>`;
  const $h = (s) => host.querySelector(s);

  async function draw() {
    const mine = ++turn;
    let out;
    try { out = await P.allottees(id, { q, page, size: SIZE }); } catch (e) { toast(e.message); return; }
    if (mine !== turn || !host.isConnected) return;                        // a later search has already answered
    if (!out.rows.length && page > 1) { page -= 1; draw(); return; }
    rows = out.rows;
    const f = out.figures, issue = d.placement.number_of_securities;
    $h("#ppFig").innerHTML = [["Allottees", fmtNumber(f.listed), `${f.counted} counted of 200`],
      ["Securities taken", fmtNumber(f.securities), issue == null ? "" : `of ${fmtNumber(issue)}`],
      ["Amount payable", "₹ " + fmtNumber(f.payable, 2), ""], ["Amount received", "₹ " + fmtNumber(f.received, 2), ""]]
      .map(([k, v, s]) => `<div class="col-6 col-lg-3"><div class="stat b-all"><div class="k">${k}</div><div class="v">${esc(v)} <small>${esc(s)}</small></div></div></div>`).join("");
    const first = (page - 1) * SIZE;
    $h("#ppRows").innerHTML = rows.length ? rows.map((r, i) => `<tr><td>${first + i + 1}</td><td class="cell-wrap">${esc(r.name)}
        ${r.is_non_resident ? '<span class="flag-chip">Non-resident</span>' : ""}${r.is_existing_member ? '<span class="flag-chip">Member</span>' : ""}${r.is_excluded_from_limit ? '<span class="flag-chip">QIB / ESOP</span>' : ""}
        <div class="small text-muted">${esc(r.email || "")}</div></td><td>${esc(r.pan || "") || '<span class="muted-dash">–</span>'}</td>
        <td class="num">${esc(fmtNumber(r.number_of_securities))}</td><td class="num">${esc(fmtNumber(r.due, 2))}</td><td class="num">${esc(fmtNumber(r.amount_received, 2))}</td>
        <td class="num">${r.percent_after == null ? "" : esc(r.percent_after) + "%"}</td>
        <td class="text-end text-nowrap"><button class="btn btn-link btn-sm" type="button" data-pp-open="${r.id}" aria-label="${can ? "Edit" : "View"} ${esc(r.name)}">${can ? "Edit" : "View"}</button></td></tr>`).join("")
      : `<tr><td colspan="8" class="text-center text-muted p-4">${q ? "No allottee matches." : "No allottee is listed yet."}</td></tr>`;
    const pages = Math.max(1, Math.ceil(out.total / SIZE));
    $h("#ppPager").innerHTML = `<span>${fmtNumber(out.total)} allottee(s)</span><span><button class="btn btn-sm btn-link" type="button" data-pp-page="-1" ${page <= 1 ? "disabled" : ""}>‹ Previous</button>
      Page ${page} of ${pages}<button class="btn btn-sm btn-link" type="button" data-pp-page="1" ${page >= pages ? "disabled" : ""}>Next ›</button></span>`;
  }

  function open(row) {
    const buttons = [{ label: can ? "Cancel" : "Close", cls: "btn-outline-secondary" }];
    if (can && row) buttons.push({ label: "Remove", cls: "btn-outline-danger", act: async () => {
      if (!window.confirm("Remove this allottee from the issue?")) return;
      try { await P.removeAllottee(id, row.id); m.close(); toast("Allottee removed."); draw(); } catch (e) { toast(e.message); }
    } });
    if (can) buttons.push({ label: "Save", cls: "btn-brand", act: async () => {
      const body = P.readForm(m.body), box = m.body.querySelector(".rec-error");
      box.hidden = true;
      try {
        if (row) await P.saveAllottee(id, row.id, { ...body, updated_at: row.updated_at }); else await P.addAllottee(id, body);
        m.close();
        toast("Allottee saved.");
        draw();
      } catch (e) { P.showErrors(m.body, e, box); }
    } });
    const m = modal(row ? row.name : "Add allottee", `<div class="rec-error" role="alert" hidden></div>
      <div class="rec-grid">${FIELDS.map((f) => P.fieldHTML(f, row ? row[f.name] : null, !can)).join("")}</div>`, buttons);
  }

  if (can) {
    $h("#ppAdd").addEventListener("click", () => open(null));
    $h("#ppImport").addEventListener("click", () => openImport(id, () => { q = $h("#ppQ").value = ""; page = 1; draw(); }));
  }
  $h("#ppFile").addEventListener("click", async () => { try { await P.allotteeFile(id, `${d.placement.reference} - Allottees.xlsx`); } catch (e) { toast(e.message); } });
  $h("#ppQ").addEventListener("input", debounce((e) => { q = e.target.value.trim(); page = 1; draw(); }, 250));
  $h("#ppRows").addEventListener("click", (e) => { const b = e.target.closest("[data-pp-open]"); if (b) open(rows.find((r) => r.id === Number(b.dataset.ppOpen))); });
  $h("#ppPager").addEventListener("click", (e) => { const b = e.target.closest("[data-pp-page]"); if (b) { page += Number(b.dataset.ppPage); draw(); } });
  return draw();
}
