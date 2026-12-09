/* Document settings: the client's "⚙ Document settings" button at the foot of the sidebar opens this pop-up.
   Firm-wide typography of every generated document and the signing place; "Edit master document wording" shows the
   standard-wording boxes. Administrators change them; other staff see them read-only. A box left at its default is not
   stored, so later changes to the built-in wording still reach it. The letterhead is set per company (Letterhead button
   on the register), never here. */

import * as D from "./act-drafting-api.js";
import { $, esc, toast } from "./util.js";

async function draw(host) {
  let d;
  try { d = await D.settings(); } catch (e) { host.innerHTML = `<div class="text-danger">${esc(e.message)}</div>`; return; }
  const s = d.settings, can = d.can_edit, dis = can ? "" : "disabled";
  const opt = (list, cur) => list.map((v) => `<option ${Number(v) === Number(cur) || v === cur ? "selected" : ""}>${v}</option>`).join("");
  host.innerHTML = `<p class="small text-muted">These apply firm-wide to the typography of <b>all generated documents</b>. The <b>letterhead is set per client</b>, with the Letterhead button on the register.</p>
    <div class="mb-3"><h6>Typography &amp; spacing</h6><div class="row g-2">
      <div class="col-md-3"><label class="form-label small mb-0">Font</label><select class="form-select form-select-sm" id="dsFont" ${dis}>${opt(d.choices.fonts, s.font)}</select></div>
      <div class="col-md-2"><label class="form-label small mb-0">Size (pt)</label><select class="form-select form-select-sm" id="dsSize" ${dis}>${opt(d.choices.sizes, s.font_size)}</select></div>
      <div class="col-md-2"><label class="form-label small mb-0">Line spacing</label><select class="form-select form-select-sm" id="dsLine" ${dis}>${opt(d.choices.spacings, s.line_spacing)}</select></div>
      <div class="col-md-2"><label class="form-label small mb-0">Margins (mm)</label><input class="form-control form-control-sm" type="number" min="5" max="40" id="dsMargin" value="${esc(s.margin_mm)}" ${dis}></div>
      <div class="col-md-3"><label class="form-label small mb-0">Place (for signing)</label><input class="form-control form-control-sm" id="dsPlace" value="${esc(s.signing_place)}" ${dis}></div></div>
      <div class="ds-preview mt-3" id="dsPreview">Aa — this is how the body text of your documents will look.</div></div>
    <button class="btn btn-sm btn-outline-brand" type="button" id="dsWordingToggle" aria-expanded="false" aria-controls="dsWordingBox">✎ Edit master document wording (standard clauses)</button>
    <div class="small text-muted mt-1">Customise the firm's standard wording used across all documents (chairperson, quorum, disclosures, resolution lead-in, vote of thanks, etc.). Dates and names are still filled in automatically.</div>
    <div class="mt-3" id="dsWordingBox" hidden><h6>Master document wording</h6>
      ${d.wording.map((w) => `<div class="mb-2"><label class="form-label small mb-0">${esc(w.label)} ${w.customised ? `<span class="badge-soft bs-warn">customised</span>` : ""}</label>
        <textarea class="form-control form-control-sm" rows="3" data-wk="${esc(w.key)}" data-default="${esc(w.default)}" ${dis}>${esc(w.value)}</textarea></div>`).join("")}
      ${can ? `<div class="d-flex gap-2 mt-3"><button class="btn btn-brand" id="dsSave" type="button">Save settings</button>
        <button class="btn btn-outline-secondary" id="dsReset" type="button">Reset wording to the defaults</button></div>` : `<div class="small text-muted">Only an administrator can change these.</div>`}</div>`;
  const tog = host.querySelector("#dsWordingToggle");
  tog.addEventListener("click", () => {
    const box = host.querySelector("#dsWordingBox");
    box.hidden = !box.hidden;
    tog.setAttribute("aria-expanded", String(!box.hidden));
  });
  const preview = () => { const p = $("#dsPreview"); p.style.fontFamily = `'${$("#dsFont").value}', serif`; p.style.fontSize = `${$("#dsSize").value}pt`; p.style.lineHeight = $("#dsLine").value; };
  ["#dsFont", "#dsSize", "#dsLine"].forEach((sel) => $(sel).addEventListener("change", preview));
  preview();
  if (!can) return;
  const wording = () => { const w = {}; document.querySelectorAll("[data-wk]").forEach((t) => { w[t.dataset.wk] = t.value; }); return w; };
  $("#dsSave").addEventListener("click", async () => {
    try {
      await D.saveSettings({ font: $("#dsFont").value, font_size: Number($("#dsSize").value), line_spacing: Number($("#dsLine").value),
        margin_mm: Number($("#dsMargin").value), signing_place: $("#dsPlace").value, wording: wording() });
      toast("Document settings saved."); draw(host);
    } catch (e) { toast(e.message + (e.fields ? " " + Object.values(e.fields).join("; ") : "")); }
  });
  $("#dsReset").addEventListener("click", async () => {
    if (!window.confirm("Reset every standard-wording box to the firm default?")) return;
    try { await D.saveSettings({ wording: {} }); toast("Wording reset to the defaults."); draw(host); } catch (e) { toast(e.message); }
  });
}

export function openDocSettings() {
  const m = D.modal("Document settings", `<div id="dsHost"><span class="text-muted">Loading…</span></div>`, [{ label: "Close" }], { size: "modal-xl" });
  draw(m.body.querySelector("#dsHost"));
}
