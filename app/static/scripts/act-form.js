/* The edit panel for one meeting: building it from a draft, reading it back into the draft, the agenda rows (with the
   drafting text each item carries: Routine / Special / Pre-AGM type, Notice preamble, Minutes preamble, resolution)
   and the tickable roster of directors. Nothing here talks to the server. */

import { esc } from "./util.js";

export const REG30 = ["NA", "Yes", "No"];
export const ITEM_TYPES = ["Routine", "Special", "Pre-AGM"];
const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const MINS = ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"];

export function blankDraft() {
  return {
    meeting_id: null, meeting_date: "", notice_date: "", meeting_time: "", mode: "", minutes_status: "",
    meeting_number: "", venue: "", shorter_notice: false,
    chairman: "", invitees_present: "", leave_of_absence: "", attendance_sheet: "", attendance_present: "",
    attendance_total: "", entry_date: "", signing_date: "", signing_place: "", signed_documents: "",
    comments: "", updated_at: null, ticked: new Set(), agenda: [blankAgenda()],
    _presentTouched: false, _totalTouched: false, _open: new Set(),
  };
}

export const blankAgenda = () => ({ id: null, text: "", reg30: "NA", forms: "", docs: "", comments: "", item_type: "Routine",
  section_ref: "", resolution_id: null, notice_preamble: "", minutes_preamble: "", resolution_text: "", resolution_tables: [] });

/** A draft from a meeting as the server returns it. */
export function draftFrom(m) {
  const d = blankDraft();
  Object.keys(d).forEach((k) => { if (m[k] !== undefined && m[k] !== null && k in m) d[k] = m[k]; });
  d.meeting_id = m.meeting_id;
  d.shorter_notice = !!m.shorter_notice;
  d.ticked = new Set((m.attendance || []).filter((a) => a.attended).map((a) => a.directorship_id));
  d.agenda = (m.agenda || []).map((a) => ({ ...blankAgenda(), ...a, reg30: a.reg30 || "NA", item_type: a.item_type || "Routine",
    resolution_tables: a.resolution_tables || [] }));
  if (!d.agenda.length) d.agenda = [blankAgenda()];
  d._presentTouched = m.attendance_present != null && m.attendance_present !== "";
  d._totalTouched = m.attendance_total != null && m.attendance_total !== "";
  d._open = new Set();
  return d;
}

const val = (v) => (v == null ? "" : v);

function field(label, name, v, type = "text", extra = "") {
  return `<div class="rec-field"><label class="form-label small mb-0">${esc(label)}</label>
    <input class="form-control form-control-sm" type="${type}" data-f="${name}" value="${esc(val(v))}" ${extra}></div>`;
}

function select(label, name, options, v) {
  const opts = options.slice();
  if (v && !opts.includes(v)) opts.push(v);
  return `<div class="rec-field"><label class="form-label small mb-0">${esc(label)}</label>
    <select class="form-select form-select-sm" data-f="${name}"><option value="">—</option>
    ${opts.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></div>`;
}

/* ---- the hour : minute : AM/PM picker (the client's timePickerHTML) ---- */
export function parseTime(s) {
  const t = String(s || "").trim();
  let m = t.match(/(\d{1,2})[:.](\d{2})\s*([AaPp])\.?\s*[Mm]/);
  if (m) return { h: String(Number(m[1])).padStart(2, "0"), min: m[2], ap: m[3].toUpperCase() + "M" };
  m = t.match(/(\d{1,2})[:.](\d{2})/);
  if (m) { let h = Number(m[1]); const ap = h >= 12 ? "PM" : "AM"; if (h > 12) h -= 12; if (h === 0) h = 12; return { h: String(h).padStart(2, "0"), min: m[2], ap }; }
  return null;
}

export function splitTimes(text) {
  const parts = String(text || "").split(/\s+(?:to|-|–)\s+/i);
  return [parseTime(parts[0]), parseTime(parts[1])];
}

function timePicker(which, t) {
  const mins = MINS.slice();
  if (t && !mins.includes(t.min)) { mins.push(t.min); mins.sort(); }
  return `<span class="time-pick" data-time="${which}">
    <select class="form-select form-select-sm" data-t="h" aria-label="${which} hour"><option value="">--</option>
      ${HOURS.map((h) => `<option ${t && t.h === h ? "selected" : ""}>${h}</option>`).join("")}</select>:
    <select class="form-select form-select-sm" data-t="m" aria-label="${which} minute">${mins.map((mm) => `<option ${t && t.min === mm ? "selected" : ""}>${mm}</option>`).join("")}</select>
    <select class="form-select form-select-sm" data-t="ap" aria-label="${which} AM or PM"><option ${!t || t.ap !== "PM" ? "selected" : ""}>AM</option><option ${t && t.ap === "PM" ? "selected" : ""}>PM</option></select></span>`;
}

function readTime(root, which) {
  const box = root.querySelector(`[data-time="${which}"]`);
  if (!box) return "";
  const h = box.querySelector('[data-t="h"]').value;
  if (!h) return "";
  return `${h}:${box.querySelector('[data-t="m"]').value} ${box.querySelector('[data-t="ap"]').value}`;
}

export function rosterHTML(roster, ticked) {
  if (!roster.length) return `<div class="text-muted small">No directors were on the board on the date of the meeting.</div>`;
  return `<div class="dir-picker">${roster.map((r) =>
    `<button type="button" class="dir-chip ${ticked.has(r.directorship_id) ? "on" : ""}" data-meet-action="tick"
       data-did="${r.directorship_id}" title="${esc(r.designation || "")}">${esc(r.full_name)}</button>`).join("")}
    <button type="button" class="dir-chip all" data-meet-action="tick-all">+ All present</button></div>`;
}

export function presentNames(roster, ticked) {
  return roster.filter((r) => ticked.has(r.directorship_id)).map((r) => r.full_name).join(", ");
}

function agendaRow(a, i, open) {
  const drafted = a.notice_preamble || a.minutes_preamble || a.resolution_text;
  return `<tr data-ag="${i}" data-id="${a.id == null ? "" : a.id}">
    <td class="ag-num">${i + 1}</td>
    <td><textarea class="form-control form-control-sm" rows="2" data-a="text">${esc(a.text)}</textarea>
      <div class="ag-tools"><div class="res-search"><input class="form-control form-control-sm" data-res-q="${i}" placeholder="🔍 Insert resolution from the library…"
        autocomplete="off" aria-label="Search the resolution library"><div class="res-results" data-res-for="${i}" hidden></div></div>
      <button type="button" class="btn btn-sm btn-link" data-meet-action="toggle-draft" data-i="${i}">${open ? "Hide" : "Drafting text"}${drafted ? " ✓" : ""}</button></div></td>
    <td style="width:110px"><select class="form-select form-select-sm" data-a="item_type" aria-label="Type">
      ${ITEM_TYPES.map((o) => `<option ${o === a.item_type ? "selected" : ""}>${o}</option>`).join("")}</select></td>
    <td style="width:84px"><select class="form-select form-select-sm" data-a="reg30">
      ${REG30.map((o) => `<option ${o === a.reg30 ? "selected" : ""}>${o}</option>`).join("")}</select></td>
    <td><input class="form-control form-control-sm" data-a="forms" value="${esc(a.forms)}" placeholder="MGT-14, DIR-12"></td>
    <td><input class="form-control form-control-sm" data-a="docs" value="${esc(a.docs)}"></td>
    <td><input class="form-control form-control-sm" data-a="comments" value="${esc(a.comments)}"></td>
    <td style="width:36px"><button type="button" class="btn btn-sm btn-link text-danger" data-meet-action="rm-agenda"
        data-i="${i}" title="Remove this item" aria-label="Remove this item">×</button></td></tr>
    <tr data-ag-d="${i}" class="ag-draft" ${open ? "" : "hidden"}><td></td><td colspan="7">
      <input type="hidden" data-a="resolution_id" value="${a.resolution_id == null ? "" : a.resolution_id}">
      <input type="hidden" data-a="section_ref" value="${esc(a.section_ref || "")}">
      <textarea hidden data-a="resolution_tables">${esc(JSON.stringify(a.resolution_tables || []))}</textarea>
      <div class="row g-2">
        <div class="col-md-6"><label class="form-label small mb-0">Notice preamble (Notes to Agenda)</label>
          <textarea class="form-control form-control-sm" rows="3" data-a="notice_preamble">${esc(a.notice_preamble || "")}</textarea></div>
        <div class="col-md-6"><label class="form-label small mb-0">Minutes preamble</label>
          <textarea class="form-control form-control-sm" rows="3" data-a="minutes_preamble">${esc(a.minutes_preamble || "")}</textarea></div>
        <div class="col-12"><label class="form-label small mb-0">Resolution (RESOLVED THAT …) — routine items carry none</label>
          <textarea class="form-control form-control-sm" rows="3" data-a="resolution_text">${esc(a.resolution_text || "")}</textarea></div>
      </div>${(a.resolution_tables || []).length ? `<div class="small text-muted mt-1">📊 ${a.resolution_tables.length} table(s) kept with this resolution.</div>` : ""}
      ${a.section_ref ? `<div class="small text-muted">Reference: ${esc(a.section_ref)}</div>` : ""}</td></tr>`;
}

export function panelHTML(draft, roster, cfg) {
  const d = draft;
  const present = d.attendance_present !== "" && d._presentTouched ? d.attendance_present : d.ticked.size;
  const total = d.attendance_total !== "" && d._totalTouched ? d.attendance_total : roster.length;
  const [st, et] = splitTimes(d.meeting_time);
  const venues = cfg.venues || [];
  const regd = cfg.registered_office || "";
  const stdButtons = cfg.register === "board"
    ? `<button type="button" class="btn btn-sm btn-outline-brand" data-meet-action="std-items">Add standard items</button>
       <button type="button" class="btn btn-sm btn-outline-brand" data-meet-action="pre-agm-items">Add pre-AGM items</button>`
    : `<button type="button" class="btn btn-sm btn-outline-brand" data-meet-action="std-items">Add standard items</button>
       ${cfg.register === "csr" ? `<button type="button" class="btn btn-sm btn-outline-brand" data-meet-action="csr-items">Add CSR items</button>` : ""}`;
  return `<div class="tbl-card p-3 mb-3" id="meetPanel">
    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
      <strong>${d.meeting_id ? "Edit meeting" : "Add meeting"}</strong>
      <div><span class="small text-muted me-2" id="minutesStatus"></span>
        <button type="button" class="btn btn-sm btn-outline-brand" data-meet-action="upload">↑ Upload minutes to auto-fill</button></div></div>
    <div id="aiSlot"></div>
    <div class="rec-grid mb-2">
      ${field("Meeting number", "meeting_number", d.meeting_number, "text", 'placeholder="e.g. 02/2026-27"')}
      ${field("Date of notice", "notice_date", d.notice_date, "date")}
      ${field("Date of meeting", "meeting_date", d.meeting_date, "date")}
      ${select("Mode", "mode", cfg.modes, d.mode)}
      ${select("Minutes status", "minutes_status", cfg.statuses, d.minutes_status)}
    </div>
    <div class="rec-grid mb-2">
      <div class="rec-field"><label class="form-label small mb-0">Start time</label>${timePicker("start", st)}</div>
      <div class="rec-field"><label class="form-label small mb-0">End time</label>${timePicker("end", et)}</div>
      <div class="rec-field" style="grid-column:span 2"><label class="form-label small mb-0">Venue</label>
        <input class="form-control form-control-sm" data-f="venue" list="venueList" value="${esc(val(d.venue))}"
          placeholder="${esc(regd ? "Blank = registered office: " + regd : "Blank = the registered office")}">
        <datalist id="venueList">${venues.map((v) => `<option value="${esc(v)}">`).join("")}</datalist></div>
      <div class="rec-field"><label class="form-label small mb-0">Shorter notice</label>
        <div class="form-check mt-1"><input class="form-check-input" type="checkbox" data-f="shorter_notice" id="shorterNotice" ${d.shorter_notice ? "checked" : ""}>
          <label class="form-check-label small" for="shorterNotice">Convened at shorter notice (consents drafted)</label></div></div>
    </div>
    <div class="rec-grid mb-2">
      <div class="rec-field"><label class="form-label small mb-0">Chairman</label>
        <input class="form-control form-control-sm" data-f="chairman" list="chairList" value="${esc(val(d.chairman))}">
        <datalist id="chairList">${roster.map((r) => `<option value="${esc(r.full_name)}">`).join("")}</datalist></div>
      <div class="rec-field" style="grid-column:span 2"><label class="form-label small mb-0">Directors present</label>
        <div id="rosterBox">${rosterHTML(roster, d.ticked)}</div>
        <div class="small text-muted mt-1" id="presentText">${esc(presentNames(roster, d.ticked))}</div></div>
      ${field("Invitees present", "invitees_present", d.invitees_present)}
    </div>
    <div class="rec-grid mb-2">
      ${field("Leave of absence", "leave_of_absence", d.leave_of_absence)}
      ${field("Present", "attendance_present", present, "number", 'min="0"')}
      ${field("Total (board size)", "attendance_total", total, "number", 'min="0"')}
      ${field("Attendance sheet", "attendance_sheet", d.attendance_sheet)}
    </div>
    <div class="rec-grid mb-3">
      ${field("Date of entry", "entry_date", d.entry_date, "date")}
      ${field("Date of signing", "signing_date", d.signing_date, "date")}
      ${field("Place of signing", "signing_place", d.signing_place)}
      ${field("Signed documents", "signed_documents", d.signed_documents)}
    </div>
    <div id="conflictStrip"></div>
    <div class="table-responsive"><table class="meet-agenda" id="agendaTable"><thead><tr>
      <th class="ag-num">#</th><th>Agenda</th><th>Type</th><th>Reg 30</th><th>Forms filed</th><th>Documents to be checked</th>
      <th>BMP comments</th><th></th></tr></thead><tbody>${d.agenda.map((a, i) => agendaRow(a, i, d._open.has(i))).join("")}</tbody></table></div>
    <div class="d-flex gap-2 flex-wrap mt-2">
      <button type="button" class="btn btn-sm btn-outline-brand" data-meet-action="add-agenda">+ Agenda item</button>${stdButtons}
      <button type="button" class="btn btn-sm btn-link" data-meet-action="conflicts">Check for conflicts</button></div>
    <div class="rec-field mt-3"><label class="form-label small mb-0">Comments</label>
      <textarea class="form-control form-control-sm" rows="2" data-f="comments">${esc(val(d.comments))}</textarea></div>
    <div class="d-flex gap-2 mt-3">
      <button type="button" class="btn btn-brand" data-meet-action="save">Save</button>
      <button type="button" class="btn btn-outline-secondary" data-meet-action="cancel">Cancel</button></div>
  </div>`;
}

export function conflictHTML(warnings) {
  if (!warnings || !warnings.length) return "";
  return `<div class="alert alert-warning py-2 small mb-2" role="status"><strong>Check these agenda items:</strong>
    <ul class="mb-0">${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>`;
}

/** Read the form's DOM back into the draft, so a re-render (adding or removing a row) never loses typed text. */
export function captureDraft(root, draft) {
  if (!root) return draft;
  root.querySelectorAll("[data-f]").forEach((el) => { draft[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value; });
  const s = readTime(root, "start"), e = readTime(root, "end");
  if (root.querySelector('[data-time="start"]')) draft.meeting_time = s ? (e ? `${s} to ${e}` : s) : "";
  draft.agenda = Array.from(root.querySelectorAll("tr[data-ag]")).map((tr) => {
    const row = { id: tr.dataset.id ? Number(tr.dataset.id) : null };
    const detail = root.querySelector(`tr[data-ag-d="${tr.dataset.ag}"]`);
    [tr, detail].forEach((part) => part && part.querySelectorAll("[data-a]").forEach((el) => { row[el.dataset.a] = el.value; }));
    row.resolution_id = row.resolution_id ? Number(row.resolution_id) : null;
    try { row.resolution_tables = JSON.parse(row.resolution_tables || "[]"); } catch (err) { row.resolution_tables = []; }
    return row;
  });
  return draft;
}

/* ---- matching names from the minutes to the roster (deliberately conservative) ---- */

const TITLES = /\b(?:mr|mrs|ms|dr|shri|smt|sri|sh|m\/s|ca|cs|justice)\b\.?/gi;

function tokens(name) {
  return String(name || "").toLowerCase().replace(TITLES, " ").split(/[^a-z]+/).filter((t) => t.length > 1);
}

export function namesMatch(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return false;
  if (ta.includes(tb[tb.length - 1]) || tb.includes(ta[ta.length - 1])) return true;
  return ta.filter((t) => tb.includes(t)).length >= 2;
}

/** {matched: [directorship_id], unmatched: [name]} for a comma separated list of names. */
export function matchRoster(namesCsv, roster) {
  const matched = [], unmatched = [];
  String(namesCsv || "").split(",").map((s) => s.trim()).filter(Boolean).forEach((n) => {
    const hit = roster.find((r) => namesMatch(n, r.full_name));
    if (hit) { if (!matched.includes(hit.directorship_id)) matched.push(hit.directorship_id); }
    else unmatched.push(n);
  });
  return { matched, unmatched };
}

const AGENDA_KEYS = ["id", "text", "reg30", "forms", "docs", "comments", "item_type", "section_ref", "resolution_id",
  "notice_preamble", "minutes_preamble", "resolution_text", "resolution_tables"];

/** Agenda rows as the server's agenda helpers take them. */
export function agendaPayload(draft) {
  return draft.agenda.filter((a) => String(a.text || "").trim()).map((a) => {
    const o = {};
    AGENDA_KEYS.forEach((k) => { o[k] = a[k] === undefined ? blankAgenda()[k] : a[k]; });
    o.text = String(o.text).trim();
    return o;
  });
}

/** The request body for a save: only what the server stores, agenda rows with no text dropped. */
export function bodyFrom(draft, roster) {
  const num = (v) => (v === "" || v == null ? null : Number(v));
  const body = {};
  ["meeting_date", "notice_date", "meeting_time", "mode", "minutes_status", "chairman", "invitees_present",
    "leave_of_absence", "attendance_sheet", "entry_date", "signing_date", "signing_place", "signed_documents",
    "comments", "meeting_number", "venue"].forEach((k) => { body[k] = draft[k] === "" ? null : draft[k]; });
  body.shorter_notice = !!draft.shorter_notice;
  body.attendance_present = draft._presentTouched ? num(draft.attendance_present) : null;
  body.attendance_total = draft._totalTouched ? num(draft.attendance_total) : null;
  body.attendance = roster.map((r) => ({ directorship_id: r.directorship_id, attended: draft.ticked.has(r.directorship_id) }));
  body.agenda = agendaPayload(draft).map((a) => ({ ...a, reg30: a.reg30 || "NA", forms: a.forms || "", docs: a.docs || "", comments: a.comments || "" }));
  if (draft.updated_at) body.updated_at = draft.updated_at;
  return body;
}
