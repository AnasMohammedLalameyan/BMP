/* The popup "Update company records": opens after every save of an activity, and from its badge. It lists the changes read from the activity,
   filled in and ticked, beside what the records say now. One button writes the ticked ones (an administrator) or asks for a second person
   to confirm them (anyone else). What the activity does not say is named, never guessed; it can be entered, but need not be. */

import * as api from "./api.js";
import * as P from "./act-placement-api.js";
import * as official from "./act-placement-official.js";
import { modal } from "./act-drafting-api.js";
import { $, $$, esc, fmtDateTime, toast } from "./util.js";
import { enabled as aiEnabled } from "./act-ai.js";

const at = (type, id, rest) => `/record-updates/${type}/${id}${rest || ""}`;
const STATE = { asked: ["Waiting for a second person", "bs-prog"], returned: ["Returned", "bs-no"], open: ["Not yet posted", "bs-part"], changed: ["Edited since posting", "bs-part"], posted: ["Records updated", "bs-ok"] };
let current = null;                                            // the popup on screen
let waiting = null;                                            // what to open once other dialogs are closed
let timer = null;
let typed = 0;                                                 // when a field on the page was last typed in

/* ---- opening ---- */
window.addEventListener("bmp:activity-saved", (e) => { waiting = e.detail; clearTimeout(timer); timer = setTimeout(openWhenFree, 200); });
document.addEventListener("input", () => { typed = Date.now(); });
/** Never on top of another dialog (a form that is closing, a list of what was filled in), nor in the middle of typing in the next field. */
function openWhenFree() {
  if (!waiting) return;
  const typing = Date.now() - typed < 1500 && document.activeElement && document.activeElement.matches("textarea, input:not([type=checkbox]):not([type=radio]):not([type=date])");
  if (typing || $(".modal.show, .modal-backdrop")) { timer = setTimeout(openWhenFree, 200); return; }
  const w = waiting;
  waiting = null;
  open(w.type, w.id);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-records]");
  const link = b ? null : e.target.closest('a[href^="#/placements/"][href$="/official"]');
  if (!b && !link) return;
  e.preventDefault();
  e.stopPropagation();
  const [type, id] = b ? b.dataset.records.split(":") : ["placement", link.getAttribute("href").split("/")[2]];
  open(type, Number(id));
}, true);

/** A button for a card or a page; its badge is filled in by drawBadges. */
export const button = (type, id) => `<button type="button" class="btn btn-sm btn-link ru-open" data-records="${type}:${Number(id)}">Company records <span data-records-badge="${type}:${Number(id)}"></span></button>`;

let turn = 0;
export async function drawBadges(companyId) {
  const mine = ++turn;
  if (!companyId || !$("[data-records-badge]")) return;
  let s;
  try { s = await api.get(`/companies/${companyId}/record-updates`); } catch (e) { return; }                  // badges are a help only
  if (mine !== turn) return;
  $$("[data-records-badge]").forEach((el) => {
    const [type, id] = el.dataset.recordsBadge.split(":"), state = STATE[(s[{ meeting: "meetings", placement: "placements" }[type] || type] || {})[id]];
    el.innerHTML = state ? `<span class="badge-soft ${state[1]}">${state[0]}</span>` : "";
  });
}

export function open(type, id) {
  if (current) return;
  let changed = false;
  const m = modal("Update company records", `<div class="ru-body"><div class="text-muted">Working it out…</div></div>`, [{ label: "Not now" }], {
    size: "modal-xl", onClose: () => { current = null; if (changed) window.dispatchEvent(new CustomEvent("bmp:records-changed")); } });
  current = m;
  const host = m.body.querySelector(".ru-body"), touched = () => { changed = true; };
  if (type === "placement") {
    const place = { placement: { id } };
    official.render(host, place, { onActed: (out) => { touched(); if (out.state === "posted") closeOnly(m); } });
  } else new Popup(m, host, type, id, touched).load();
}
const closeOnly = (m) => { const b = m.el.querySelector(".modal-footer .btn"); if (b) b.textContent = "Close"; };

/* ---- the popup of a meeting, an IPO engagement or an FLA return ---- */
const changesHTML = (rows) => `<table class="table table-sm ru-changes mb-0"><thead><tr><th></th><th>In the records now</th><th>After</th></tr></thead><tbody>
  ${rows.map((c) => `<tr><th scope="row">${esc(c.label)}</th><td class="pp-text">${c.before == null ? '<span class="text-muted">Nothing</span>' : esc(c.before)}</td><td class="pp-text">${c.after == null ? '<span class="text-muted">Nothing</span>' : esc(c.after)}</td></tr>`).join("")}</tbody></table>`;
const list = (rows, cls) => (rows && rows.length ? `<ul class="small mb-1 mt-1 ${cls}">${rows.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
const section = (title, note, body) => (body ? `<section class="mb-3"><h6 class="mb-1">${title}</h6>${note ? `<div class="small text-muted mb-2">${note}</div>` : ""}${body}</section>` : "");

function fieldHTML(f, value) {
  if (f.type !== "multi") return P.fieldHTML({ ...f, type: f.type === "int" || f.type === "decimal" ? "number" : f.type }, value);
  const on = new Set(value || []);
  return `<div class="rec-field wide" data-field="${f.name}" data-multi="${f.name}"><span class="ru-label">${esc(f.label)}</span>${f.options.length ? f.options.map(([v, l]) => `<div class="form-check"><label class="form-check-label"><input class="form-check-input" type="checkbox" value="${esc(v)}" ${on.has(v) ? "checked" : ""}> ${esc(l)}</label></div>`).join("")
    : `<div class="help">Nobody is recorded as being in office.</div>`}<div class="err"></div></div>`;
}

class Popup {
  constructor(m, host, type, id, touched) { Object.assign(this, { m, host, type, id, touched, form: null, returning: false, d: null, off: new Set(), read: {}, reading: false }); }

  async load() {
    try { this.d = await api.get(at(this.type, this.id)); this.draw(); } catch (e) { this.host.innerHTML = `<div class="rec-note">${esc(e.message)}</div>`; closeOnly(this.m); return; }
    this.readMore();
  }

  /** Details the rules could not find in the minutes are looked for by AI, when it is on. Shown and checked like the rest; nothing is saved. */
  async readMore() {
    const d = this.d;
    if (this.asked || this.type !== "meeting" || !d.can_write || !aiEnabled() || !d.incomplete.some((x) => x.read && x.missing.length)) return;
    this.asked = this.reading = true;
    this.draw();
    let out = null;
    try { out = await api.post(`/ai/record-updates/${this.id}`); } catch (e) { /* the list stands as it is */ }
    this.reading = false;
    if (!this.host.isConnected || this.form || this.d !== d) { if (this.host.isConnected && !this.form) this.draw(); return; }
    if (out) { this.read = out.values; this.d = out.screen; }
    this.draw();
  }

  /** One call to the server; the popup is drawn again from its answer. */
  async send(call, done, root, box) {
    try {
      this.d = await call();
      this.touched();
      this.form = null;
      this.returning = false;
      this.draw();
      if (done) toast(done);
    } catch (e) {
      if (root) P.showErrors(root, e, box); else toast(e.message);
      if (e.code === "changed") { this.read = {}; this.load(); }
    }
  }

  /** Ticked unless the person has cleared it. A line already prepared has an id, a proposal a key. */
  line(x, tools, tick) {
    const name = x.id || x.key;
    const head = `<strong>${esc(x.label)}</strong>${x.agenda ? `<div class="small text-muted">Agenda: ${esc(x.agenda)}</div>` : x.from ? `<div class="small text-muted">${esc(x.from)}</div>` : ""}`;
    return `<div class="ru-line" ${x.id ? `data-line="${x.id}"` : `data-hint="${esc(x.key)}"`}><div class="d-flex justify-content-between gap-2 flex-wrap"><div>${tick
      ? `<label class="ru-tick"><input type="checkbox" class="form-check-input" data-tick="${esc(name)}" ${this.off.has(String(name)) ? "" : "checked"}><span>${head}</span></label>` : head}</div>
      <div class="text-nowrap">${tools || ""}</div></div>
      ${x.returned ? `<div class="rec-error my-1">Returned by ${esc(x.returned.by)}: ${esc(x.returned.note)}</div>` : ""}
      ${x.missing && x.missing.length ? `<div class="small text-danger mt-1">${x.read === false ? "No minutes text is recorded under this item. Not known" : "Not found in the text"}: ${x.missing.map((k) => esc(k.toLowerCase())).join(", ")}.</div>` : ""}
      ${list(x.problems, "text-danger")}${x.changes.length ? changesHTML(x.changes) : ""}${list(x.warnings, "ru-warn")}
      ${x.quotes && x.quotes.length ? `<div class="ru-quote small">${x.quotes.map((q) => `<div>${esc(q)}</div>`).join("")}</div>` : ""}</div>`;
  }

  /** The changes that would be written now. */
  ticked() {
    const on = (x) => !this.off.has(String(x.id || x.key));
    return { picks: this.d.proposed.filter(on).map((x) => ({ key: x.key, mark: x.mark, ...(this.read[x.key] ? { values: this.read[x.key] } : {}) })), lines: this.d.ready.filter(on).map((x) => ({ id: x.id, mark: x.mark })) };
  }

  draw() {
    const d = this.d, w = d.can_write && !d.asked, meeting = d.source_type === "meeting";
    this.m.el.querySelector(".modal-title").textContent = `Update company records: ${d.title}`;
    if (d.nothing) { this.host.innerHTML = `<p class="mb-2"><strong>No company records to update.</strong></p><p class="mb-0">${esc(d.nothing)}</p>`; closeOnly(this.m); return; }
    const b = (act, text, cls) => `<button type="button" class="btn btn-sm btn-link ${cls || ""}" data-do="${act}">${text}</button>`;
    const draft = (x, tick) => (this.form && this.form.line === x.id ? this.formHTML() : this.line(x, d.can_write && meeting ? b("edit", "Edit") + b("remove", "Remove", "text-danger") : "", tick));
    const hint = (x, tick) => (this.form && this.form.hint === x.key ? this.formHTML() : this.line(x, d.can_write && meeting ? b("fill", tick ? "Edit" : "Enter it") + b("aside", "Nothing to record") : "", tick));
    const adding = this.form && this.form.line == null && this.form.hint == null;
    const ready = d.proposed.length + d.ready.length, open = d.incomplete.length + d.not_ready.length;
    const empty = !d.waiting.length && !ready && !open && !d.posted.length;
    this.host.innerHTML = `<div class="small text-muted mb-2">${esc(d.company)}</div>${d.wait ? `<div class="rec-note mb-3">${esc(d.wait)}${meeting ? " The changes can be posted once it has been held." : ""}</div>` : ""}
      ${this.reading ? `<div class="rec-note mb-3" role="status">Reading the minutes for the details still missing…</div>` : ""}
      ${meeting && d.can_write && d.incomplete.some((x) => x.read === false && x.missing.length) ? `<div class="rec-note mb-3">This meeting was saved without the text of its minutes, so some details are not known. To fill them in, close this, choose <strong>Edit</strong> on the meeting, upload the minutes again and save.</div>` : ""}
      ${empty && !adding ? `<p><strong>No company records to update.</strong> The agenda does not point to a change.</p>` : ""}
      ${!meeting && !ready && !open && d.posted.length ? `<p><strong>The company's records are up to date.</strong> Nothing differs from this activity.</p>` : ""}
      ${d.asked ? `<div class="tbl-card p-3 mb-3"><strong>Waiting to be confirmed.</strong> Asked for by ${esc(d.asked.requested_by_name)}, ${esc(fmtDateTime(d.asked.created_at))}.
        ${d.changed ? `<div class="text-danger">The activity or the company's records have changed since. ${d.mine ? "Withdraw it and ask again." : "Return it, so that it is asked for again."}</div>` : d.mine && !d.can_confirm ? `<div class="small text-muted">Someone else must confirm it.</div>` : ""}</div>` : ""}
      ${section("To be confirmed", "", d.waiting.map((x) => this.line(x)).join(""))}
      ${section(`Ready to update (${ready})`, d.asked ? "These can be asked for after the present request is settled." : meeting ? "Read from this meeting. Check them, and clear any you do not want." : esc(d.note || ""), d.ready.map((x) => draft(x, w)).join("") + d.proposed.map((x) => hint(x, w)).join(""))}
      ${section(`Left out for now (${open})`, meeting ? "A detail is missing, or something has to be settled first. The others can be updated without these." : "Something has to be settled first. The others can be updated without these.", d.not_ready.map((x) => draft(x)).join("") + d.incomplete.map((x) => hint(x)).join(""))}
      ${section("Already in the records", "", d.posted.map((x) => `<details class="ru-line"><summary><strong>${esc(x.label)}${x.values.form_name ? `: ${esc(x.values.form_name)}` : ""}</strong> <span class="badge-soft bs-ok">Posted</span> <span class="small text-muted">${esc(x.posted_by)}, ${esc(fmtDateTime(x.posted_at))}</span>
        ${x.since.length ? `<div class="small ru-warn">The meeting was edited afterwards. ${x.since.map(esc).join(" ")} If the record has to change too, add a change or correct it in the company's pages.</div>` : ""}</summary>${changesHTML(x.changes)}</details>`).join(""))}
      ${d.set_aside.length ? `<details class="small"><summary>${d.set_aside.length} marked as nothing to record</summary>${d.set_aside.map((x) => `<div data-line="${x.id}">${esc(x.label)}${x.values.form_name ? `: ${esc(x.values.form_name)}` : ""}${x.agenda ? ` (${esc(x.agenda)})` : ""}
        ${d.can_write ? `<button type="button" class="btn btn-sm btn-link" data-do="remove">Bring back</button>` : ""}</div>`).join("")}</details>` : ""}
      ${d.kinds.length ? (adding ? section("Add a change", "", this.formHTML()) : `<details class="small mt-2"><summary>Add a change that is not listed</summary><select class="form-select form-select-sm ru-kind mt-1" aria-label="What changed"><option value="">Choose what changed…</option>${d.kinds.map((k) => `<option value="${k.key}">${esc(k.label)}</option>`).join("")}</select>
        <p class="text-muted mt-1 mb-0">Charges, ESOPs and debenture holders have no register in this system yet, so they cannot be posted.</p></details>`) : ""}
      ${this.returning ? `<div class="mt-3 ru-return"><label for="ruNote">What needs to change?</label><textarea class="form-control form-control-sm" id="ruNote" rows="2"></textarea></div>` : ""}`;
    this.foot(w);
    this.wire();
    const f = this.host.querySelector(".ru-form");
    if (f) { f.scrollIntoView({ block: "nearest" }); const first = f.querySelector("[name]"); if (first) first.focus({ preventScroll: true }); }
    if (this.returning) this.host.querySelector("#ruNote").focus();
  }

  foot(w) {
    const d = this.d, b = [], foot = this.m.el.querySelector(".modal-footer");
    const chosen = this.ticked(), n = chosen.picks.length + chosen.lines.length;
    if (w && d.ready.length + d.proposed.length && !this.form && !this.reading)
      b.push([d.alone ? `Confirm and update records (${n})` : `Ask for confirmation (${n})`, "btn-brand", () => this.send(() => api.post(at(this.type, this.id, "/commit"), this.ticked()), d.alone ? "The company's records are updated." : "Asked for. Someone else must now confirm it."), !n]);
    if (d.can_write && d.asked) {
      if (this.returning) b.push(["Return", "btn-brand", () => this.send(() => api.post(at(this.type, this.id, "/return"), { note: this.host.querySelector("#ruNote").value }), "Returned.")]);
      else {
        b.push([d.mine ? "Withdraw the request" : "Return…", "btn-outline-secondary", d.mine ? () => this.send(() => api.post(at(this.type, this.id, "/return")), "Withdrawn.") : () => { this.returning = true; this.draw(); }]);
        if (d.can_confirm) b.push(["Confirm and update records", "btn-brand", () => this.send(() => api.post(at(this.type, this.id, "/confirm")), "The company's records are updated.")]);
      }
    }
    foot.querySelectorAll(".ru-act").forEach((x) => x.remove());
    foot.querySelector(".btn").textContent = w && (d.ready.length || d.proposed.length || d.not_ready.length || d.incomplete.length) ? "Not now" : "Close";
    b.forEach(([label, cls, act, none]) => {
      const x = Object.assign(document.createElement("button"), { type: "button", className: `btn ${cls} ru-act`, textContent: label, disabled: !!none });
      x.addEventListener("click", async () => { x.disabled = true; try { await act(); } finally { x.disabled = false; } });
      foot.append(x);
    });
  }

  /* ---- entering a change ---- */
  formHTML() {
    const f = this.form, kind = this.d.kinds.find((k) => k.key === f.kind);
    const value = (x) => (f.values[x.name] !== undefined && f.values[x.name] !== null ? f.values[x.name] : f.line ? null : x.default);
    return `<form class="ru-line ru-form" novalidate><strong>${esc(kind.label)}</strong><div class="rec-error my-2" role="alert" hidden></div>
      <div class="rec-grid mt-2">${kind.fields.map((x) => fieldHTML(x, value(x))).join("")}</div>
      ${f.hint == null && f.line == null && this.d.agenda.length ? `<div class="rec-field mt-2"><label for="ruItem">Agenda item</label><select class="form-select form-select-sm" id="ruItem"><option value="">None in particular</option>${this.d.agenda.map((a) => `<option value="${a.id}">${esc(a.text)}</option>`).join("")}</select></div>` : ""}
      <div class="d-flex gap-2 mt-2"><button type="submit" class="btn btn-sm btn-brand">Save this change</button><button type="button" class="btn btn-sm btn-outline-secondary" data-do="cancel">Cancel</button></div></form>`;
  }

  wire() {
    const pick = this.host.querySelector(".ru-kind"), form = this.host.querySelector(".ru-form");
    if (pick) pick.addEventListener("change", () => { if (pick.value) { this.form = { kind: pick.value, values: {} }; this.draw(); } });
    if (form) form.addEventListener("submit", (e) => { e.preventDefault(); this.save(form); });
    this.host.onchange = (e) => {
      const t = e.target.closest("[data-tick]");
      if (!t) return;
      if (t.checked) this.off.delete(t.dataset.tick); else this.off.add(t.dataset.tick);
      this.foot(this.d.can_write && !this.d.asked);
    };
    this.host.onclick = async (e) => {
      const b = e.target.closest("[data-do]");
      if (!b) return;
      const what = b.dataset.do, line = b.closest("[data-line]"), hint = b.closest("[data-hint]"), s = hint && [...this.d.proposed, ...this.d.incomplete].find((x) => x.key === hint.dataset.hint);
      if (what === "cancel") { this.form = null; this.draw(); return; }
      if (what === "fill") { this.form = { kind: s.kind, values: s.values, hint: s.key, item: s.agenda_item_id }; this.draw(); return; }
      if (what === "edit") { const x = [...this.d.ready, ...this.d.not_ready].find((y) => y.id === Number(line.dataset.line)); this.form = { kind: x.kind, values: x.values, line: x.id }; this.draw(); return; }
      b.disabled = true;
      if (what === "aside") await this.send(() => api.post(at(this.type, this.id, "/lines"), { kind: s.kind, agenda_item_id: s.agenda_item_id, set_aside: true, form_name: s.values.form_name, who: s.key.split(":").slice(2).join(":") }));
      if (what === "remove") await this.send(() => api.post(at(this.type, this.id, `/lines/${line.dataset.line}/archive`)));
      b.disabled = false;
    };
  }

  async save(form) {
    const values = P.readForm(form), f = this.form, item = form.querySelector("#ruItem"), go = form.querySelector("[type=submit]");
    form.querySelectorAll("[data-multi]").forEach((x) => { values[x.dataset.multi] = [...x.querySelectorAll("input:checked")].map((i) => i.value); });
    go.disabled = true;
    await this.send(() => (f.line ? api.patch(at(this.type, this.id, `/lines/${f.line}`), { values })
      : api.post(at(this.type, this.id, "/lines"), { kind: f.kind, values, agenda_item_id: f.item || (item && item.value ? Number(item.value) : null) })), "", form, form.querySelector(".rec-error"));
    go.disabled = false;
  }
}
