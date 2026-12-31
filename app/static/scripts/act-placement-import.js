/* Private Placement: import a list of allottees from a file, and check the company against its MCA master data page.
   Both read the file first and show what was found; nothing is saved until the person presses the button. */

import * as P from "./act-placement-api.js";
import { dropZone, modal, wireDrop } from "./act-drafting-api.js";
import { esc, fmtDate, fmtNumber, toast } from "./util.js";

const SAMPLE = ["name", "pan", "email", "number_of_securities", "amount_payable", "amount_received"];

export function openImport(id, done) {
  let file = null, found = null, turn = 0;
  const m = modal("Import a list of allottees", `<p class="small">Choose an Excel (.xlsx), CSV or Word (.docx) file with a heading row. “Download as Excel” on the Allottees tab gives a form with the right columns.
      Read by fixed rules on this server; no AI is used. A value that cannot be read is shown to you, never guessed.</p>
    ${dropZone("ppList", ".xlsx,.csv,.docx", "Excel, CSV or Word")}<div class="rec-error mt-3" role="alert" hidden></div><div id="ppFound" class="mt-3"></div>`, [
    { label: "Cancel", cls: "btn-outline-secondary" },
    { label: "Import", cls: "btn-brand", id: "ppImportGo", act: async () => {
      if (!found) { toast("Choose a file first."); return; }
      const mode = (m.body.querySelector("[name=ppMode]:checked") || {}).value || "add", skip = m.body.querySelector("#ppSkip");
      if (mode === "replace" && found.missing && !window.confirm(`${found.missing} allottee(s) now on the list are not in this file and will be removed. Continue?`)) return;
      try {
        const out = await P.importAllottees(id, file, { mode, columns: found.columns, table: found.table, skip_problems: !!(skip && skip.checked) });
        m.close();
        toast([`${out.added} added`, out.updated && `${out.updated} updated`, out.removed && `${out.removed} removed`, out.skipped && `${out.skipped} already listed`, out.left_out && `${out.left_out} left out`].filter(Boolean).join(", ") + ".");
        done();
      } catch (e) { fail(e); }
    } }], { size: "modal-xl" });
  const box = m.body.querySelector(".rec-error"), host = m.body.querySelector("#ppFound"), go = m.el.querySelector("#ppImportGo");
  go.disabled = true;
  const fail = (e) => { box.textContent = e.message; box.hidden = false; box.scrollIntoView({ block: "nearest" }); };

  async function read(options) {
    const mine = ++turn;
    box.hidden = true;
    go.disabled = true;
    try {
      const out = await P.importAllottees(id, file, options);
      if (mine === turn) { found = out; draw(); }
    } catch (e) { if (mine === turn) { if (!options) { found = null; host.innerHTML = ""; } fail(e); } }
  }

  function draw() {
    const f = found, named = f.columns.includes("name"), bad = f.total - f.good, label = Object.fromEntries(f.fields.map((x) => [x.key, x.label]));
    const mode = (m.body.querySelector("[name=ppMode]:checked") || {}).value || "add";
    host.innerHTML = `${f.tables.length > 1 ? `<label class="small" for="ppTable">Sheet or table</label><select class="form-select form-select-sm mb-3" id="ppTable">${f.tables.map((t, i) => `<option value="${i}" ${i === f.table ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>` : ""}
      <h6>Columns</h6><p class="small text-muted">Check what each column of the file holds.</p>
      <div class="row g-2">${f.headings.map((h, i) => h || f.columns[i] ? `<div class="col-6 col-lg-3"><label class="small" for="ppCol${i}">${esc(h || `Column ${i + 1}`)}</label>
        <select class="form-select form-select-sm" id="ppCol${i}" data-col="${i}"><option value="">Leave out</option>${f.fields.map((x) => `<option value="${x.key}" ${x.key === f.columns[i] ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select></div>` : "").join("")}</div>
      ${!named ? `<div class="rec-error mt-3">Choose the column that holds the name.</div>` : `
      <h6 class="mt-4">What will be imported</h6>
      <p>${fmtNumber(f.good)} of ${fmtNumber(f.total)} row(s) can be imported, with ${fmtNumber(f.securities)} securities. ${f.matched ? `${fmtNumber(f.matched)} of them are already on the list.` : ""}</p>
      ${f.sample.length ? `<div class="table-responsive"><table class="table table-sm data-table"><thead><tr><th>Row</th>${SAMPLE.map((k) => `<th>${esc(label[k])}</th>`).join("")}</tr></thead><tbody>
        ${f.sample.map((r) => `<tr><td>${r.row}</td>${SAMPLE.map((k) => `<td>${esc(k.startsWith("amount") ? fmtNumber(r[k], 2) : k === "number_of_securities" ? fmtNumber(r[k]) : r[k])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
        ${f.good > f.sample.length ? `<p class="small text-muted">The first ${f.sample.length} are shown.</p>` : ""}` : ""}
      ${f.flagged.length ? `<h6 class="mt-3">To check</h6><div class="pp-flagged">${f.flagged.map((r) => `<div class="small"><strong>Row ${r.row}</strong> ${esc(r.name || "")}
        ${r.problems.map((x) => `<div class="text-danger">${esc(x)}</div>`).join("")}${r.notes.map((x) => `<div class="text-muted">${esc(x)}</div>`).join("")}</div>`).join("")}</div>
        ${f.flagged_total > f.flagged.length ? `<p class="small text-muted">The first ${f.flagged.length} of ${f.flagged_total} are shown.</p>` : ""}` : ""}
      ${bad ? `<div class="form-check mt-2"><input class="form-check-input" type="checkbox" id="ppSkip"><label class="form-check-label" for="ppSkip">Leave out the ${bad} row(s) with problems (in red)</label></div>` : ""}
      ${f.listed ? `<fieldset class="mt-3"><legend class="h6">The ${fmtNumber(f.listed)} allottee(s) already listed</legend>${[["add", "Keep them as they are; add only new people"],
        ["update", "Update people found in the file (a blank cell changes nothing); add new people"], ["replace", `Make the list match the file: update, add, and remove the ${fmtNumber(f.missing)} not in it`]]
        .map(([v, t]) => `<div class="form-check"><input class="form-check-input" type="radio" name="ppMode" id="ppMode_${v}" value="${v}" ${v === mode ? "checked" : ""}><label class="form-check-label" for="ppMode_${v}">${esc(t)}</label></div>`).join("")}</fieldset>` : ""}`}`;
    const table = host.querySelector("#ppTable"), skip = host.querySelector("#ppSkip");
    const ready = () => { go.disabled = !named || !f.good || (bad > 0 && !(skip && skip.checked)); };
    if (table) table.addEventListener("change", () => read({ table: table.value }));
    if (skip) skip.addEventListener("change", ready);
    host.querySelectorAll("[data-col]").forEach((el) => el.addEventListener("change", () => {
      const columns = f.columns.slice(), many = ["address", "folio_no"].includes(el.value);
      if (!many) columns.forEach((c, i) => { if (c === el.value) columns[i] = ""; });          // one column for each field
      columns[Number(el.dataset.col)] = el.value;
      read({ columns, table: f.table });
    }));
    ready();
  }
  wireDrop(m.body, "ppList", (files) => { file = files[0]; read(null); });
}

/* ---- the company against its MCA page ---- */
export function openMca(id) {
  let found = null;
  const m = modal("Check the company against MCA data", `<p class="small">Upload the company's “View Company Master Data” page from the MCA portal (PDF, a scan, Word or text). It is shown beside what is on record;
      tick what should replace it in the company's record.</p>${dropZone("ppMcaF", ".pdf,.docx,.txt", "PDF, Word or text")}<div class="rec-error mt-3" role="alert" hidden></div><div id="ppMcaOut" class="mt-3"></div>`, [
    { label: "Close", cls: "btn-outline-secondary" },
    { label: "Update the company's record", cls: "btn-brand", id: "ppMcaGo", act: async () => {
      const values = {};
      m.body.querySelectorAll("[data-use]:checked").forEach((c) => { values[c.dataset.use] = m.body.querySelector(`[data-new="${c.dataset.use}"]`).value.trim(); });
      if (!Object.keys(values).length) { toast("Tick what to update first."); return; }
      if (Object.values(values).some((v) => !v)) { toast("A ticked value is empty."); return; }
      try { await P.applyMca(id, { values, updated_at: found.updated_at }); m.close(); toast("The company's record is updated."); } catch (e) { fail(e); }
    } }], { size: "modal-xl" });
  const box = m.body.querySelector(".rec-error"), host = m.body.querySelector("#ppMcaOut"), go = m.el.querySelector("#ppMcaGo");
  const fail = (e) => { box.textContent = [e.message, ...Object.values(e.fields || {})].join(" "); box.hidden = false; };
  go.disabled = true;
  wireDrop(m.body, "ppMcaF", async (files) => {
    box.hidden = true;
    go.disabled = true;
    host.innerHTML = `<div class="text-muted">Reading…</div>`;
    try { found = await P.readMca(id, files[0]); } catch (e) { host.innerHTML = ""; fail(e); return; }
    const show = (key, v) => key === "date_of_incorporation" ? fmtDate(v) : v;
    host.innerHTML = `<div class="table-responsive"><table class="table table-sm"><thead><tr><th>Use</th><th></th><th>On record</th><th>In the MCA page</th></tr></thead><tbody>${found.rows.map((r) => `<tr>
        <td>${r.same ? '<span class="badge-soft bs-ok">Same</span>' : `<input class="form-check-input" type="checkbox" data-use="${r.key}" ${r.suggest ? "checked" : ""} aria-label="Use the MCA value for ${esc(r.label)}">`}</td>
        <td>${esc(r.label)}</td><td>${esc(show(r.key, r.recorded) || "") || '<span class="muted-dash">–</span>'}</td>
        <td>${r.same ? esc(show(r.key, r.found)) : `<input class="form-control form-control-sm" type="${r.key === "date_of_incorporation" ? "date" : "text"}" data-new="${r.key}" value="${esc(r.found)}" aria-label="${esc(r.label)}">`}</td></tr>`).join("")}</tbody></table></div>
      ${found.not_read.length ? `<p class="small text-muted">Not found in the page: ${esc(found.not_read.join(", "))}.</p>` : ""}
      ${found.capital.length ? `<h6>Share capital</h6><p class="small text-muted">For comparison with “Share capital before the issue”. MCA gives one figure for all classes, so correct the classes under Details by hand.</p>
        <table class="table table-sm"><thead><tr><th></th><th class="num">In this issue ₹</th><th class="num">In the MCA page ₹</th><th></th></tr></thead><tbody>${found.capital.map((c) => `<tr><td>${esc(c.label)}</td>
        <td class="num">${c.recorded == null ? "–" : esc(fmtNumber(c.recorded, 2))}</td><td class="num">${esc(fmtNumber(c.found, 2))}</td><td><span class="badge-soft ${c.same ? "bs-ok" : "bs-part"}">${c.same ? "Same" : "Different"}</span></td></tr>`).join("")}</tbody></table>` : ""}
      ${found.directors.length ? `<h6>Directors and signatories in the page</h6><ul class="small mb-0">${found.directors.map((d) => `<li>${esc(d.name)}${d.din ? `, DIN ${esc(d.din)}` : ""}, ${esc(d.designation)}
        ${d.din ? (d.recorded ? "" : ' <span class="badge-soft bs-part">Not among the present directors on record</span>') : ""}</li>`).join("")}</ul>` : ""}`;
    go.disabled = found.rows.every((r) => r.same);
  });
}
