/* Private Placement > Official records: what the allotment will write to the company's shareholders, allotments and holdings.
   One person asks; another confirms; only then is anything written. */

import * as P from "./act-placement-api.js";
import { modal } from "./act-drafting-api.js";
import { esc, fmtDate, fmtDateTime, fmtNumber, toast } from "./util.js";

const SHOWN = 100;

export function render(host, d) {
  const id = d.placement.id;
  let choice = null;

  async function draw(given) {
    let o;
    try { o = given || await P.official(id, choice); } catch (e) { host.innerHTML = `<div class="rec-note">${esc(e.message)}</div>`; return; }
    if (!host.isConnected) return;
    if (o.state === "posted") { host.innerHTML = posted(o); return; }
    if (!o.supported) { host.innerHTML = `<div class="rec-note">${esc(o.problems[0])}</div>`; return; }
    const waiting = o.state === "asked", mine = waiting && o.asked.requested_by !== null && !o.can_confirm;
    host.innerHTML = `<div class="rec-note mb-3">Nothing here is in the company's shareholders, allotments or holdings yet. One person asks for it to be posted and another confirms. It is done once and then locked.</div>
      ${waiting ? `<div class="tbl-card p-3 mb-3"><strong>Waiting to be confirmed.</strong> Asked for by ${esc(o.asked.requested_by_name)}, ${esc(fmtDateTime(o.asked.created_at))}.
        ${o.changed ? `<div class="text-danger">The issue, its allottees or the company's shareholders have changed since. Return it, so that it is asked for again.</div>` : mine ? `<div class="small text-muted">Someone else must confirm it.</div>` : ""}</div>` : ""}
      ${o.returned ? `<div class="rec-error mb-3">Returned by ${esc(o.returned.by)}: ${esc(o.returned.note)}</div>` : ""}
      ${o.problems.length ? `<div class="tbl-card p-3 mb-3"><h6>To settle first</h6><ul class="mb-0">${o.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
      ${o.warnings.length ? `<div class="tbl-card p-3 mb-3"><h6>Please check</h6><ul class="mb-0">${o.warnings.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
      <div class="tbl-card p-3 mb-3"><h6>What will be written</h6>
        <ul class="mb-3"><li>${fmtNumber(o.people.length)} allotment(s) of ${fmtNumber(o.securities)} shares, ₹ ${esc(fmtNumber(o.total, 2))}${o.date ? `, on ${esc(fmtDate(o.date))}` : ""}</li>
          <li>${fmtNumber(o.new_shareholders)} new shareholder(s); the others are already on record</li><li>Each person's holding from the allotment date, and one capital increase</li></ul>
        <label class="small" for="ppClass">Share class</label><select class="form-select form-select-sm pp-class" id="ppClass" ${waiting || !o.can_write ? "disabled" : ""}>
          ${o.share_class_id == null && !o.new_class ? `<option value="" selected>Choose…</option>` : ""}
          ${o.classes.map((c) => `<option value="${c.id}" ${c.id === o.share_class_id ? "selected" : ""}>${esc(c.label)}, ₹ ${esc(P.plain(c.nominal_value))} each${c.description ? ` (${esc(c.description)})` : ""}</option>`).join("")}
          <option value="new" ${o.new_class ? "selected" : ""}>A new share class</option></select></div>
      ${o.people.length ? `<div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Allottee</th><th>PAN</th><th>Folio</th><th>Shareholder record</th><th class="num">Allotted</th>
        <th class="num">Held before</th><th class="num">Held after</th></tr></thead><tbody>${o.people.slice(0, SHOWN).map((r) => `<tr><td class="cell-wrap">${esc(r.name)}</td><td>${esc(r.pan || "–")}</td><td>${esc(r.folio || "–")}</td>
        <td>${r.shareholder_id ? "On record" : "New"}</td><td class="num">${esc(fmtNumber(r.securities))}</td><td class="num">${esc(fmtNumber(r.held_before))}</td><td class="num">${esc(fmtNumber(r.held_after))}</td></tr>`).join("")}</tbody></table></div>
        ${o.people.length > SHOWN ? `<div class="pager">The first ${SHOWN} of ${fmtNumber(o.people.length)} are shown.</div>` : ""}</div>` : ""}
      ${o.can_write ? `<div class="pp-savebar">${waiting ? `${o.can_confirm ? `<button class="btn btn-brand" type="button" data-do="confirm">Confirm and post</button>` : ""}
        <button class="btn btn-outline-secondary" type="button" data-do="return">Return or withdraw</button>`
        : `<button class="btn btn-brand" type="button" data-do="ask" ${o.problems.length ? "disabled" : ""}>Ask for this to be posted</button>`}</div>` : ""}`;
    host.querySelector("#ppClass").addEventListener("change", (e) => { choice = e.target.value; draw(); });
    host.querySelectorAll("[data-do]").forEach((b) => b.addEventListener("click", async () => {
      if (b.dataset.do === "return") { giveBack(); return; }
      if (b.dataset.do === "confirm" && !window.confirm(`Write ${o.people.length} allotment(s) to the company's official records? The list of allottees and the terms are then locked.`)) return;
      b.disabled = true;
      await act(b.dataset.do, b.dataset.do === "ask" ? { share_class_id: o.new_class ? "new" : o.share_class_id } : {});
      b.disabled = false;
    }));
  }

  async function act(what, body) {
    try {
      const out = await P.officialAct(id, what, body);
      toast({ ask: "Asked for. Someone else must now confirm it.", return: "Returned.", confirm: "Posted to the official records." }[what]);
      if (out.state === "posted") d.placement.official_at = out.posted_at;
      draw(out);
      return true;
    } catch (e) { toast(e.message); if (e.code === "changed" || e.code === "posted") draw(); return false; }
  }

  function giveBack() {
    const m = modal("Return without posting", `<label for="ppNote">What needs to change?</label><textarea class="form-control" id="ppNote" rows="3"></textarea><div class="small text-muted">Optional when you withdraw your own request.</div>`,
      [{ label: "Cancel" }, { label: "Return", cls: "btn-brand", act: async () => { if (await act("return", { note: m.body.querySelector("#ppNote").value })) m.close(); } }]);
  }

  const posted = (o) => `<div class="tbl-card p-3 mb-3"><span class="badge-soft bs-ok">In the official records</span> Allotted on ${esc(fmtDate(o.date))}; confirmed by ${esc(o.posted_by)}, ${esc(fmtDateTime(o.posted_at))}.
      <div class="small text-muted mt-1">The allotments, shareholders and holdings are now under the company's Capital and Shareholders pages. Certificate numbers and stamp duty are entered there, on each allotment.</div></div>
    <div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Allottee</th><th>PAN</th><th>Folio</th><th class="num">Shares</th><th class="num">Amount ₹</th></tr></thead><tbody>
      ${o.people.slice(0, SHOWN).map((r) => `<tr><td class="cell-wrap">${esc(r.name)}</td><td>${esc(r.pan || "–")}</td><td>${esc(r.folio || "–")}</td><td class="num">${esc(fmtNumber(r.securities))}</td><td class="num">${esc(fmtNumber(r.total, 2))}</td></tr>`).join("")}</tbody></table></div>
      ${o.people.length > SHOWN ? `<div class="pager">The first ${SHOWN} of ${fmtNumber(o.people.length)} are shown.</div>` : ""}</div>`;

  host.innerHTML = `<div class="text-muted">Working it out…</div>`;
  return draw();
}
