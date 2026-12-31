/* IPO Due Diligence: the list of a company's engagements, and one engagement with its tabs.
   Address: #/ipo  and  #/ipo/{id}/{tab}. */

import * as I from "./act-ipo-api.js";
import * as P from "./act-placement-api.js";
import * as ai from "./act-ipo-ai.js";
import * as capital from "./act-ipo-capital.js";
import * as tracker from "./act-ipo-tracker.js";
import { modal } from "./act-drafting-api.js";
import { renderHistory } from "./act-history.js";
import * as records from "./act-record-updates.js";
import { $, esc, fmtDate, toast } from "./util.js";

const TABS = [["overview", "Overview"], ["tracker", "Tracker"], ["followups", "Follow-ups"], ["capital", "Share capital"], ["history", "History"]];
const tabs = () => (ai.enabled() ? [...TABS, ["assistant", "Assistant"]] : TABS);
const READY = { ready: ["Ready to issue", "bs-ok"], near: ["Nearly complete", "bs-part"], blocked: ["Documents awaited", "bs-no"], na: ["Nothing applicable", "bs-na"] };
let archived = false, turn = 0;

export async function show(ctx) {
  const mine = ++turn, [, id, tab] = ctx.parts;
  $("#crumb").textContent = "Activities Dashboard";
  $("#regActions").innerHTML = "";
  $("#view").innerHTML = `<div class="text-muted p-3">Loading…</div>`;
  try {
    if (id && /^\d+$/.test(id)) {
      const d = await I.load(id);
      if (mine !== turn) return;
      if (d.company.id !== ctx.companyId()) await ctx.selectCompany(d.company.id);
      if (mine === turn) drawOne(d, tabs().some(([k]) => k === tab) ? tab : "overview", ctx);
    } else {
      const out = await I.list(ctx.companyId(), archived);
      if (mine === turn) drawList(out, ctx);
    }
  } catch (e) {
    if (mine !== turn) return;
    $("#pageTitle").textContent = "IPO Due Diligence";
    $("#pageSub").textContent = "";
    $("#view").innerHTML = `<div class="tbl-card p-5 text-center text-muted">${esc(e.message)}<br><a href="#/ipo">All IPO engagements</a></div>`;
  }
}

/* ---- the list ---- */
function drawList(out, ctx) {
  $("#pageTitle").textContent = "IPO Due Diligence";
  $("#pageSub").textContent = "Documents collected for the five PCS certificates of an IPO";
  $("#regActions").innerHTML = out.can_write ? `<button class="btn btn-brand" id="ipoNew" type="button">+ New engagement</button>` : "";
  $("#view").innerHTML = `<div class="list-bar"><div class="left"></div><div class="right"><label class="small"><input type="checkbox" id="ipoArchived" ${archived ? "checked" : ""}> Show archived</label></div></div>
    <div class="tbl-card"><div class="table-responsive"><table class="table table-sm data-table mb-0"><thead><tr><th>Reference</th><th>Requisition issued</th><th>DRHP target</th><th>Merchant banker</th><th class="num">Outstanding</th><th>Longest waiting</th>
      <th>Certificates ready</th><th>Received</th><th>Status</th></tr></thead><tbody>${out.engagements.length ? out.engagements.map((r) => `<tr data-ipo="${r.id}" class="${r.is_archived ? "row-archived" : ""}"><td><a href="#/ipo/${r.id}/overview">${esc(r.reference)}</a></td>
      <td>${esc(fmtDate(r.requested_on)) || "–"}</td><td>${esc(fmtDate(r.target_date)) || "–"}</td><td>${esc(r.merchant_banker || "–")}</td><td class="num">${r.counts.outstanding}</td><td>${I.ageChip(r.oldest) || "–"}</td>
      <td>${r.ready} of 5</td><td>${I.bar(r.counts.percent, "Documents received")}<span class="small text-muted">${r.counts.percent}%</span></td><td>${I.badge(r.status, I.STATUS_CLASS[r.status])}</td></tr>`).join("")
      : `<tr><td colspan="9" class="text-center text-muted p-5">No IPO engagement is recorded for this company.</td></tr>`}</tbody></table></div></div>`;
  $("#ipoArchived").addEventListener("change", (e) => { archived = e.target.checked; show(ctx); });
  $("#view tbody").addEventListener("click", (e) => { const tr = e.target.closest("[data-ipo]"); if (tr && !e.target.closest("a")) location.hash = `#/ipo/${tr.dataset.ipo}/overview`; });
  if (out.can_write) $("#ipoNew").addEventListener("click", () => {
    const now = new Date(), iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    engagementForm("New IPO engagement", { requested_on: iso }, false, "The firm's 35 standard requisition items are created with it.", (v) => I.start(ctx.companyId(), v), (d) => { location.hash = `#/ipo/${d.engagement.id}/tracker`; });
  });
}

function engagementForm(title, values, withStatus, note, save, done) {
  const fields = [...(withStatus ? [{ name: "status", label: "Status", type: "select", options: I.STATUSES }] : []),
    { name: "requested_on", label: "Requisition issued on", type: "date", help: "How long each document has been awaited is counted from this date." }, { name: "target_date", label: "DRHP / filing target", type: "date" },
    { name: "merchant_banker", label: "Merchant banker (BRLM)" }, { name: "contact_name", label: "Client contact" }, { name: "contact_email", label: "Contact e-mail" }, { name: "notes", label: "Notes", type: "textarea" }];
  const m = modal(title, `<div class="rec-error" role="alert" hidden></div><div class="rec-grid">${fields.map((f) => P.fieldHTML(f, values[f.name])).join("")}</div>${note ? `<div class="small text-muted mt-2">${note}</div>` : ""}`, [
    { label: "Cancel", cls: "btn-outline-secondary" },
    { label: withStatus ? "Save" : "Create", cls: "btn-brand", act: async () => {
      const box = m.body.querySelector(".rec-error");
      box.hidden = true;
      try { const d = await save(P.readForm(m.body)); m.close(); done(d); } catch (e) { P.showErrors(m.body, e, box); }
    } }]);
}

/* ---- one engagement ---- */
const summary = (d) => `<div class="d-flex justify-content-between align-items-center gap-2 flex-wrap"><div>${I.badge(d.engagement.status, I.STATUS_CLASS[d.engagement.status])} ${d.engagement.is_archived ? '<span class="badge-soft bs-part">Archived</span>' : ""}
    <span class="small text-muted ms-1">${d.engagement.requested_on ? `Requisition issued ${esc(fmtDate(d.engagement.requested_on))}` : "Requisition date not set"}${d.engagement.target_date ? `, DRHP target ${esc(fmtDate(d.engagement.target_date))}` : ""}</span></div>
    <div class="small text-muted">${d.counts.received} of ${d.counts.applicable} applicable documents received</div></div>${I.bar(d.counts.percent, "Documents received")}`;

function drawOne(d, tab, ctx) {
  const e = d.engagement;
  $("#crumb").textContent = "Activities Dashboard · IPO Due Diligence";
  $("#pageTitle").textContent = e.reference;
  $("#pageSub").textContent = `${d.company.name} · ${d.company.cin}`;
  $("#regActions").innerHTML = `<a class="btn btn-outline-brand" href="#/ipo">All IPO engagements</a>${records.button("ipo", e.id)}${d.can_write ? `<button class="btn btn-outline-brand" id="ipoEdit" type="button">Edit details</button>
    <button class="btn btn-outline-secondary" id="ipoArchive" type="button">Archive</button>` : ""}${d.can_restore ? `<button class="btn btn-brand" id="ipoRestore" type="button">Restore</button>` : ""}`;
  $("#view").innerHTML = `<div class="tbl-card p-3 mb-3" id="ipoSummary">${summary(d)}</div>
    <nav class="rec-tabs mb-3" aria-label="Sections of this engagement">${tabs().map(([k, l]) => `<a class="rec-tab${k === tab ? " active" : ""}" href="#/ipo/${e.id}/${k}" ${k === tab ? 'aria-current="page"' : ""}>${l}</a>`).join("")}</nav><div id="ipoBody"></div>`;
  records.drawBadges(d.company.id);
  const host = $("#ipoBody"), top = $("#ipoSummary");
  let cur = d;
  if (tab === "tracker") tracker.render(host, d, (saved) => { cur = saved; top.innerHTML = summary(saved); });
  else if (tab === "followups") followups(host, d);
  else if (tab === "capital") capital.render(host, e.id);
  else if (tab === "assistant") ai.render(host, d);
  else if (tab === "history") renderHistory(host, (offset) => I.history(e.id, offset));
  else overview(host, d);
  if (d.can_write) {
    $("#ipoEdit").addEventListener("click", () => engagementForm("Edit details", cur.engagement, true, "", (v) => I.save(e.id, { ...v, updated_at: cur.engagement.updated_at }), (s) => drawOne(s, tab, ctx)));
    $("#ipoArchive").addEventListener("click", async () => {
      if (!window.confirm(`Archive ${e.reference}? You can restore it later from "Show archived".`)) return;
      try { await I.archive(e.id); toast(`${e.reference} archived.`); location.hash = "#/ipo"; } catch (x) { toast(x.message); }
    });
  }
  if (d.can_restore) $("#ipoRestore").addEventListener("click", async () => {
    try { await I.restore(e.id); toast(`${e.reference} restored.`); show(ctx); } catch (x) { toast(x.message); }
  });
}

function overview(host, d) {
  const c = d.counts, e = d.engagement, who = [["Merchant banker", e.merchant_banker], ["Client contact", [e.contact_name, e.contact_email].filter(Boolean).join(", ")], ["Notes", e.notes]].filter(([, v]) => v);
  const figure = (label, n) => `<div class="tbl-card p-3"><div class="small text-muted">${label}</div><div class="ipo-figure">${n}</div></div>`;
  host.innerHTML = `${d.notes.map((n) => `<div class="rec-note mb-2">${esc(n)}</div>`).join("")}
    <div class="ipo-figures mb-3">${figure("Documents asked for", c.total)}${figure("Received", c.received)}${figure("Partially received", c.partial)}${figure("Pending", c.pending)}${figure("Not applicable", c.not_applicable)}</div>
    ${who.length ? `<div class="tbl-card p-3 mb-3 small">${who.map(([l, v]) => `<div>${l}: <strong class="pp-text">${esc(v)}</strong></div>`).join("")}</div>` : ""}
    <h5>Certificates</h5>${d.certificates.map((x) => { const left = x.items.filter(I.open), [label, cls] = READY[x.state]; return `<details class="tbl-card p-3 mb-2"><summary><strong>${esc(x.code)}. ${esc(x.title)}</strong>
      <span class="badge-soft ${cls} ms-1">${label}</span> <span class="small text-muted">${x.counts.received} of ${x.counts.applicable}</span></summary>${left.length ? `<ul class="small mt-2 mb-0">${left.map((i) => `<li><strong>${esc(i.ref)}</strong> ${esc(i.description)}
      ${i.status === "Partially Received" ? I.badge("Partial", "bs-part") : ""} ${I.ageChip(i.age)}</li>`).join("")}</ul>` : `<div class="small text-muted mt-2">${x.state === "ready" ? "Every document that applies has been received." : "No document applies to this company."}</div>`}</details>`; }).join("")}
    <p class="small text-muted mt-2">"Ready to issue" means every document that applies has been received. Whether the certificate can be given remains the signing professional's decision.</p>`;
}

async function followups(host, d) {
  const id = d.engagement.id, rows = I.outstanding(d);
  host.innerHTML = `${d.notes.map((n) => `<div class="rec-note mb-2">${esc(n)}</div>`).join("")}${rows.length ? `<div class="tbl-card mb-3"><div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Ref</th><th>Document / information</th><th>Status</th><th>Asked on</th><th>Waiting</th><th>Remarks</th><th></th></tr></thead>
    <tbody>${rows.map((i) => `<tr data-item="${i.id}"><td class="text-nowrap">${i.is_flagged ? '<span title="Marked for follow-up">★</span> ' : ""}${esc(i.ref)}</td><td>${esc(i.description)}</td><td>${I.badge(i.status, I.ITEM_CLASS[i.status])}</td>
      <td class="text-nowrap">${esc(fmtDate(i.requested_on || d.engagement.requested_on)) || "–"}${i.first_requested_on ? `<div class="small text-muted">first ${esc(fmtDate(i.first_requested_on))}</div>` : ""}</td><td>${I.ageChip(i.age) || "–"}</td><td class="small">${esc(i.remarks || "")}</td>
      <td class="text-nowrap">${d.can_write ? `<button type="button" class="btn btn-sm btn-outline-brand" data-do="got">Received today</button> <button type="button" class="btn btn-sm btn-link" data-do="again">Asked again…</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>`
    : `<div class="tbl-card p-4 mb-3 text-center text-muted">Nothing is outstanding.</div>`}
    <h5>List to send to the client</h5><p class="small text-muted">Only what is outstanding, with your remarks. Check it before you send it: edits made here are not kept. Nothing is sent from here.</p>
    <textarea class="form-control ipo-letter" id="ipoText" rows="18" spellcheck="false" aria-label="List to send to the client"></textarea>
    <div class="d-flex gap-2 mt-2"><button type="button" class="btn btn-sm btn-brand" id="ipoCopy">Copy</button><button type="button" class="btn btn-sm btn-outline-brand" id="ipoTxt">Download as text</button></div>`;
  const box = host.querySelector("#ipoText");
  const save = async (i, body, done) => {
    try { const s = await I.saveItem(id, i.id, { ...body, updated_at: i.updated_at }); toast(done); if (host.isConnected) { $("#ipoSummary").innerHTML = summary(s); followups(host, s); } return true; }
    catch (e) { toast([e.message, ...Object.values(e.fields || {})].join(" ")); return false; }
  };
  host.onclick = (e) => {
    const b = e.target.closest("[data-do]");
    if (!b) return;
    const i = rows.find((x) => x.id === Number(b.closest("[data-item]").dataset.item));
    if (b.dataset.do === "got") { b.disabled = true; save(i, { status: "Received", date_received: null }, `${i.ref} received.`).then(() => { b.disabled = false; }); return; }
    const m = modal(`Ask again for ${i.ref}`, `<div class="rec-grid">${P.fieldHTML({ name: "requested_on", label: "Asked again on", type: "date", required: true, help: "Days waiting are counted from this date; the first date is kept." }, null)}</div>`, [{ label: "Cancel", cls: "btn-outline-secondary" },
      { label: "Save", cls: "btn-brand", act: async () => { const v = P.readForm(m.body); if (!v.requested_on) { toast("Choose the date."); return; } if (await save(i, v, "Date saved.")) m.close(); } }], { size: "" });
  };
  host.querySelector("#ipoCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(box.value); toast("Copied."); } catch (e) { box.select(); toast("Press Ctrl+C to copy the selected text."); }
  });
  host.querySelector("#ipoTxt").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([box.value], { type: "text/plain;charset=utf-8" })), a = document.createElement("a");
    a.href = url;
    a.download = `Requisition list - ${d.engagement.reference}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  });
  try { const { text } = await I.requestList(id); if (box.isConnected) box.value = text; } catch (e) { toast(e.message); }
}
