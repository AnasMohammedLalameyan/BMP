/* FLA Return: the letters for RBI's FLAIR portal, RBI's acknowledgement, and the client's e-mails confirming that nothing is due. */

import * as F from "./act-fla-api.js";
import * as P from "./act-placement-api.js";
import { modal } from "./act-drafting-api.js";
import { esc, fmtDate, toast } from "./util.js";

const USE = {
  authority: "For registering on FLAIR. Print it on the company's letterhead, have it signed, scan it and upload the PDF.",
  verification: "For registering on FLAIR. Not signed and not scanned: upload the PDF as it is.",
  change: "Only after registration, to have RBI update a registered detail. Print it on the company's letterhead and sign it.",
};

export function render(host, d, hooks) {
  const r = d.return, L = d.letters, can = d.can_write, ack = d.papers.find((p) => p.kind === "acknowledgement"), mails = d.papers.filter((p) => p.kind === "nil_email");
  const field = (name) => ({ name, label: L.fields[name], type: name === "date" ? "date" : "text", wide: name === "address" || name === "office" });
  const row = (c) => `<div class="fla-change" data-change>${[["field", "Detail, for example E-mail"], ["from", "Registered now"], ["to", "Change to"]].map(([k, label]) => `<input class="form-control form-control-sm" data-k="${k}" value="${esc(c[k])}" placeholder="${label}" aria-label="${label}" ${can ? "" : "disabled"}>`).join("")}${can ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-less aria-label="Remove this line">✕</button>` : ""}</div>`;
  host.innerHTML = `<h5>FLAIR letters</h5>
    <form class="rec-section mb-3" novalidate><div class="rec-error mb-2" role="alert" hidden></div>
      <p class="small text-muted">The company's name, CIN and PAN come from Section 1. What is shown here is what the letters will say; save after changing it.</p>
      <div class="rec-grid">${Object.keys(L.fields).map((k) => P.fieldHTML(field(k), L.used[k], !can)).join("")}</div>
      <div class="rec-field wide mt-2" data-field="changes"><label>Details to change (for the change request only)</label><div data-changes>${(L.saved.changes || []).map(row).join("")}</div>${can ? `<button type="button" class="btn btn-sm btn-link p-0" data-more>+ add a detail</button>` : ""}<div class="err"></div></div>
      ${can ? `<button type="submit" class="btn btn-sm btn-brand mt-2">Save</button>` : ""}</form>
    ${L.letters.map((x) => `<div class="pp-finding"><div class="flex-grow-1"><strong>${esc(x.title)}</strong><div class="small text-muted">${USE[x.kind]}</div>${x.missing.length ? `<div class="small fla-was">Still blank: ${esc(x.missing.join(", "))}</div>` : ""}</div>
      <div class="d-flex gap-2 flex-wrap justify-content-end"><button type="button" class="btn btn-sm btn-outline-brand" data-letter="${x.kind}" data-as="docx">Word</button><button type="button" class="btn btn-sm btn-outline-brand" data-letter="${x.kind}" data-as="pdf">PDF</button>${x.blank ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-letter="${x.kind}" data-as="blank">RBI's blank format</button>` : ""}</div></div>`).join("")}
    <h5 class="mt-4">RBI's acknowledgement</h5>
    ${ack ? `<div class="pp-finding"><div class="flex-grow-1"><button type="button" class="btn btn-link p-0 text-start" data-doc="${ack.document_id}">${esc(ack.filename)}</button><div class="small text-muted">${ack.year_end ? `For ${ack.year_end - 1}-${ack.year_end}` : "The year could not be read"} · ${ack.dated ? `dated ${esc(fmtDate(ack.dated))}` : "no date"}</div>
      ${ack.year_end && ack.year_end !== r.year_end ? `<div class="small fla-was">This is not the year of this return.</div>` : ""}</div>${can ? `<div class="d-flex gap-2 flex-wrap justify-content-end"><button type="button" class="btn btn-sm btn-outline-brand" data-date>Change the date</button><button type="button" class="btn btn-sm btn-outline-brand" data-upload>Replace…</button><button type="button" class="btn btn-sm btn-outline-secondary" data-remove="${ack.id}">Remove</button></div>` : ""}</div>`
    : `<p class="small text-muted">Not kept yet. Its date is read from the PDF.</p>${can ? `<button type="button" class="btn btn-sm btn-outline-brand" data-upload>Add the PDF…</button>` : ""}`}
    <h5 class="mt-4">Nothing due this year</h5>
    <p class="small text-muted">If the client confirms by e-mail that no foreign investment, inward or outward, was outstanding at 31 March ${r.year_end}, keep the e-mail here and mark the return not due.</p>
    ${mails.map((p) => `<details class="tbl-card p-3 mb-2 small"><summary><strong>${esc(p.subject || "E-mail")}</strong>, ${esc(fmtDate(p.dated))} <span class="text-muted">· added by ${esc(p.created_by_name || "–")}</span></summary><div class="pp-text mt-2">${esc(p.body)}</div>
      ${can ? `<div class="d-flex gap-2 mt-2"><button type="button" class="btn btn-sm btn-outline-brand" data-mail="${p.id}">Edit</button><button type="button" class="btn btn-sm btn-outline-secondary" data-remove="${p.id}">Remove</button></div>` : ""}</details>`).join("")}
    ${can ? `<div class="d-flex gap-2 flex-wrap"><button type="button" class="btn btn-sm btn-outline-brand" data-mail="">Add an e-mail…</button>${r.status === "Draft" && mails.length ? `<button type="button" class="btn btn-sm btn-brand" data-notdue>Mark not due</button>` : ""}</div>` : ""}`;

  const form = host.querySelector("form"), box = form.querySelector(".rec-error"), list = form.querySelector("[data-changes]");
  const clean = () => { if (!hooks.isDirty()) return true; toast("Save your changes first."); return false; };
  const run = async (work) => { try { await work(); } catch (e) { toast([e.message, ...Object.values(e.fields || {})].join(" ")); } };
  form.addEventListener("input", () => hooks.setDirty(true));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const now = P.readForm(form), body = { updated_at: r.updated_at, changes: [...list.querySelectorAll("[data-change]")].map((el) => Object.fromEntries([...el.querySelectorAll("[data-k]")].map((i) => [i.dataset.k, i.value]))) };
    Object.keys(L.fields).forEach((k) => { if ((now[k] || "") !== (L.used[k] || "")) body[k] = now[k]; });          // what was not touched keeps following Section 1
    try { const saved = await F.saveLetters(r.id, body); hooks.setDirty(false); toast("Saved."); hooks.onSaved(saved); } catch (x) { P.showErrors(form, x, box); }
  });

  host.addEventListener("click", (e) => {
    const hit = (name) => e.target.closest(`[data-${name}]`);
    const letter = hit("letter"), doc = hit("doc"), less = hit("less"), mail = hit("mail"), remove = hit("remove");
    if (hit("more")) { list.insertAdjacentHTML("beforeend", row({ field: "", from: "", to: "" })); list.lastElementChild.querySelector("input").focus(); return; }
    if (less) { less.closest("[data-change]").remove(); hooks.setDirty(true); return; }
    if (doc) { run(() => F.openFile(doc.dataset.doc, doc.textContent)); return; }
    if (letter) {
      if (!clean()) return;
      letter.disabled = true;
      run(() => F.letter(r.id, letter.dataset.letter, letter.dataset.as)).finally(() => { letter.disabled = false; });
      return;
    }
    if (!(mail || remove || hit("upload") || hit("date") || hit("notdue")) || !clean()) return;
    if (hit("upload")) upload(d, hooks);
    else if (hit("date")) redate(d, ack, hooks);
    else if (mail) email(d, mails.find((p) => String(p.id) === mail.dataset.mail), hooks);
    else if (remove) { if (window.confirm("Remove this from the return?")) run(async () => { hooks.onSaved(await F.removePaper(r.id, remove.dataset.remove)); toast("Removed."); }); }
    else run(async () => { hooks.onSaved(await F.setStatus(r.id, { status: "Not due", updated_at: r.updated_at })); toast("Marked not due."); });
  });
}

function ask(title, body, label, act) {
  const m = modal(title, `<div class="rec-error mb-2" role="alert" hidden></div>${body}`, [{ label: "Cancel", cls: "btn-outline-secondary" }, { label, cls: "btn-brand", act: async () => {
    const box = m.body.querySelector(".rec-error");
    box.hidden = true;
    try { await act(m); } catch (e) { P.showErrors(m.body, e, box); }
  } }], { size: "" });
}

function upload(d, hooks) {
  ask("RBI's acknowledgement", `<p class="small text-muted">The PDF from FLAIR. Its year and date are read from it.</p><input type="file" class="form-control" accept=".pdf" aria-label="PDF file">`, "Keep it", async (m) => {
    const file = m.body.querySelector("input").files[0], box = m.body.querySelector(".rec-error");
    if (!file) { box.textContent = "Choose a file."; box.hidden = false; return; }
    const saved = await F.addAcknowledgement(d.return.id, file);
    m.close();
    hooks.onSaved(saved);
    if (saved.check.length) modal("Please check", `<ul class="mb-0">${saved.check.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`, null, { size: "" });
    else toast("Kept with the return.");
  });
}

function redate(d, ack, hooks) {
  ask("Date of the acknowledgement", P.fieldHTML({ name: "dated", label: "Date", type: "date" }, ack.dated), "Save", async (m) => {
    const saved = await F.savePaper(d.return.id, ack.id, { ...P.readForm(m.body), updated_at: ack.updated_at });
    m.close();
    hooks.onSaved(saved);
  });
}

function email(d, old, hooks) {
  ask(old ? "Edit the e-mail" : "The client's e-mail", `<div class="rec-grid">${P.fieldHTML({ name: "dated", label: "Date of the e-mail", type: "date", required: true }, old && old.dated)}${P.fieldHTML({ name: "subject", label: "Subject", wide: true }, old && old.subject)}${P.fieldHTML({ name: "body", label: "Text of the e-mail", type: "textarea", required: true }, old && old.body)}</div>`, "Save", async (m) => {
    const v = P.readForm(m.body), saved = old ? await F.savePaper(d.return.id, old.id, { ...v, updated_at: old.updated_at }) : await F.addEmail(d.return.id, v);
    m.close();
    hooks.onSaved(saved);
    toast("Saved.");
  });
}
