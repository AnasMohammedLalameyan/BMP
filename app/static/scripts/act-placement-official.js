/* Private Placement, in the popup "Update company records": what the allotment will write to the company's shareholders, allotments and holdings.
   An administrator confirms it here; anyone else asks, and a second person confirms. */

import * as P from "./act-placement-api.js";
import { esc, fmtDate, fmtDateTime, fmtNumber, toast } from "./util.js";

const SHOWN = 100, ACCEPT = ".docx,.pdf,.txt";
const also = (rows, title) => (rows.length ? `<div class="tbl-card p-3 mb-3"><h6>${title}</h6><table class="table table-sm ru-changes mb-0"><thead><tr><th></th><th>In the records now</th><th>After</th></tr></thead><tbody>${rows.map((c) => `<tr><th scope="row">${esc(c.label)}</th>
  <td>${c.before == null ? '<span class="text-muted">Nothing</span>' : esc(c.before)}</td><td>${esc(c.after)}</td></tr>`).join("")}</tbody></table></div>` : "");

/** hooks: {onActed(what the server answered)} */
export function render(host, d, hooks) {
  const id = d.placement.id;
  let choice = null, returning = false, uploaded = null;

  async function draw(given) {
    let o;
    try { o = given || await P.official(id, choice); } catch (e) { host.innerHTML = `<div class="rec-note">${esc(e.message)}</div>`; return; }
    if (!host.isConnected) return;
    if (o.state === "posted") {
      host.innerHTML = posted(o);
      const go = host.querySelector("[data-do=forms]");
      if (go) go.addEventListener("click", async () => { go.disabled = true; await act("commit", {}); });
      return;
    }
    if (!o.supported) { host.innerHTML = `<div class="rec-note">${esc(o.problems[0])}</div>`; return; }
    const waiting = o.state === "asked", mine = waiting && o.asked.requested_by !== null && !o.can_confirm;
    host.innerHTML = `<div class="rec-note mb-3">Nothing here is in the company's shareholders, allotments or holdings yet. Check it, then ${o.alone ? "confirm" : "ask for a second person to confirm it"}. It is done once and then locked.</div>
      ${waiting ? `<div class="tbl-card p-3 mb-3"><strong>Waiting to be confirmed.</strong> Asked for by ${esc(o.asked.requested_by_name)}, ${esc(fmtDateTime(o.asked.created_at))}.
        ${o.changed ? `<div class="text-danger">The issue, its allottees or the company's shareholders have changed since. Return it, so that it is asked for again.</div>` : mine ? `<div class="small text-muted">Someone else must confirm it.</div>` : ""}</div>` : ""}
      ${o.returned ? `<div class="rec-error mb-3">Returned by ${esc(o.returned.by)}: ${esc(o.returned.note)}</div>` : ""}
      ${o.needs_minutes && o.can_write && !waiting ? `<div class="tbl-card p-3 mb-3"><h6>Upload the minutes of this issue</h6>
        <div class="small text-muted mb-2">Choose all of them together: the Board Meeting that approved the offer, the general meeting, and the Board Meeting that allotted the shares. Each is saved as a meeting in its own register, and the date and terms are read from it.</div>
        <button class="btn btn-brand" type="button" data-minutes>↑ Upload minutes</button><input type="file" multiple hidden accept="${ACCEPT}" aria-label="Minutes of the meetings"><span class="small ms-2" role="status"></span></div>` : ""}
      ${uploaded ? `<div class="${uploaded.refused.length ? "rec-error" : "rec-note"} mb-3"><ul class="mb-0 ps-3">${uploaded.saved.map((s) => `<li>${esc(s.label)} of ${esc(fmtDate(s.date))}: ${s.new ? "saved" : "was already saved"}.</li>`).join("")}${uploaded.refused.map((r) => `<li>${esc(r.name)}: ${esc(r.why)}</li>`).join("")}</ul>
        ${uploaded.saved.some((s) => s.new) ? `<div class="mt-1">Anything else those meetings decided is confirmed on the meeting itself.</div>` : ""}</div>` : ""}
      ${o.problems.length ? `<div class="tbl-card p-3 mb-3"><h6>To settle first</h6><ul class="mb-0">${o.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
      ${o.warnings.length ? `<div class="tbl-card p-3 mb-3"><h6>Please check</h6><ul class="mb-0">${o.warnings.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
      ${o.read && o.read.length ? `<div class="tbl-card p-3 mb-3"><h6>Read from the saved meetings</h6><table class="table table-sm mb-0"><tbody>${o.read.map((r) => `<tr><th scope="row">${esc(r.label)}</th><td>${esc(r.value)}</td>
        <td class="small text-muted">${r.quote ? `${esc(r.meeting)}: ${esc(r.quote)}` : ""}</td></tr>`).join("")}</tbody></table><div class="small text-muted mt-1">Saved under Details when you ${o.alone ? "confirm" : "ask"}.</div></div>` : ""}
      <div class="tbl-card p-3 mb-3"><h6>What will be written</h6>
        <ul class="mb-3"><li>${fmtNumber(o.people.length)} allotment(s) of ${fmtNumber(o.securities)} shares, ₹ ${esc(fmtNumber(o.total, 2))}${o.date ? `, on ${esc(fmtDate(o.date))}` : ""}</li>
          <li>${fmtNumber(o.new_shareholders)} new shareholder(s); the others are already on record</li><li>Each person's holding from the allotment date, and one capital increase</li></ul>
        <label class="small" for="ppClass">Share class</label><select class="form-select form-select-sm pp-class" id="ppClass" ${waiting || !o.can_write ? "disabled" : ""}>
          ${o.share_class_id == null && !o.new_class ? `<option value="" selected>Choose…</option>` : ""}
          ${o.classes.map((c) => `<option value="${c.id}" ${c.id === o.share_class_id ? "selected" : ""}>${esc(c.label)}, ₹ ${esc(P.plain(c.nominal_value))} each${c.description ? ` (${esc(c.description)})` : ""}</option>`).join("")}
          <option value="new" ${o.new_class ? "selected" : ""}>A new share class</option></select></div>
      ${also(o.also, "Also updated")}
      ${o.people.length ? `<div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Allottee</th><th>PAN</th><th>Folio</th><th>Shareholder record</th><th class="num">Allotted</th>
        <th class="num">Held before</th><th class="num">Held after</th></tr></thead><tbody>${o.people.slice(0, SHOWN).map((r) => `<tr><td class="cell-wrap">${esc(r.name)}</td><td>${esc(r.pan || "–")}</td><td>${esc(r.folio || "–")}</td>
        <td>${r.shareholder_id ? "On record" : "New"}</td><td class="num">${esc(fmtNumber(r.securities))}</td><td class="num">${esc(fmtNumber(r.held_before))}</td><td class="num">${esc(fmtNumber(r.held_after))}</td></tr>`).join("")}</tbody></table></div>
        ${o.people.length > SHOWN ? `<div class="pager">The first ${SHOWN} of ${fmtNumber(o.people.length)} are shown.</div>` : ""}</div>` : ""}
      ${o.can_write ? `<div class="pp-savebar">${waiting ? `${o.can_confirm ? `<button class="btn btn-brand" type="button" data-do="confirm">Confirm and post</button>` : ""}
        <button class="btn btn-outline-secondary" type="button" data-do="return">Return or withdraw</button>${returning ? `<form class="flex-grow-1"><label for="ppNote">What needs to change?</label><textarea class="form-control form-control-sm" id="ppNote" rows="2"></textarea>
          <div class="small text-muted">Optional when you withdraw your own request.</div><button class="btn btn-sm btn-brand mt-1" type="submit">Return without posting</button></form>` : ""}`
        : `<button class="btn btn-brand" type="button" data-do="commit" ${o.problems.length ? "disabled" : ""}>${o.alone ? "Confirm and update records" : "Ask for confirmation"}</button>`}</div>` : ""}`;
    const pick = host.querySelector("[data-minutes]");
    if (pick) {
      const input = pick.nextElementSibling;
      pick.addEventListener("click", () => input.click());
      input.addEventListener("change", async () => {
        if (!input.files.length) return;
        pick.disabled = true;
        input.nextElementSibling.textContent = "Reading…";
        try { uploaded = await P.uploadMinutes(id, input.files); await draw(uploaded.screen); }
        catch (e) { toast(e.message); pick.disabled = false; input.value = ""; input.nextElementSibling.textContent = ""; }
      });
    }
    host.querySelector("#ppClass").addEventListener("change", (e) => { choice = e.target.value; draw(); });
    host.querySelectorAll("[data-do]").forEach((b) => b.addEventListener("click", async () => {
      if (b.dataset.do === "return") { returning = !returning; await draw(o); if (returning) host.querySelector("#ppNote").focus(); return; }
      if ((b.dataset.do === "confirm" || (b.dataset.do === "commit" && o.alone)) && !window.confirm(`Write ${o.people.length} allotment(s) to the company's official records? The list of allottees and the terms are then locked.`)) return;
      b.disabled = true;
      await act(b.dataset.do, b.dataset.do === "commit" ? { share_class_id: o.new_class ? "new" : o.share_class_id, mark: o.mark } : {});
      b.disabled = false;
    }));
    const note = host.querySelector("#ppNote");
    if (note) note.form.addEventListener("submit", async (e) => { e.preventDefault(); await act("return", { note: note.value }); });
  }

  async function act(what, body) {
    try {
      const out = await P.officialAct(id, what, body);
      toast({ commit: out.state === "posted" ? "The company's records are updated." : "Asked for. Someone else must now confirm it.", return: "Returned.", confirm: "Posted to the official records." }[what]);
      if (out.state === "posted") d.placement.official_at = out.posted_at;
      returning = false;
      draw(out);
      if (hooks && hooks.onActed) hooks.onActed(out);
      return true;
    } catch (e) { toast(e.message); if (e.code === "changed" || e.code === "posted") draw(); return false; }
  }

  const posted = (o) => `<div class="tbl-card p-3 mb-3"><span class="badge-soft bs-ok">In the official records</span> Allotted on ${esc(fmtDate(o.date))}; confirmed by ${esc(o.posted_by)}, ${esc(fmtDateTime(o.posted_at))}.
      <div class="small text-muted mt-1">The allotments, shareholders and holdings are now under the company's Capital and Shareholders pages. Certificate numbers and stamp duty are entered there, on each allotment.</div></div>
    ${o.can_write ? also(o.also, "Changed since") + (o.also.length ? (o.alone ? `<div class="mb-3"><button class="btn btn-brand" type="button" data-do="forms">Confirm and update records</button></div>` : `<div class="rec-note mb-3">An administrator can update these.</div>`) : "") : ""}
    <div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Allottee</th><th>PAN</th><th>Folio</th><th class="num">Shares</th><th class="num">Amount ₹</th></tr></thead><tbody>
      ${o.people.slice(0, SHOWN).map((r) => `<tr><td class="cell-wrap">${esc(r.name)}</td><td>${esc(r.pan || "–")}</td><td>${esc(r.folio || "–")}</td><td class="num">${esc(fmtNumber(r.securities))}</td><td class="num">${esc(fmtNumber(r.total, 2))}</td></tr>`).join("")}</tbody></table></div>
      ${o.people.length > SHOWN ? `<div class="pager">The first ${SHOWN} of ${fmtNumber(o.people.length)} are shown.</div>` : ""}</div>`;

  host.innerHTML = `<div class="text-muted">Working it out…</div>`;
  return draw();
}
