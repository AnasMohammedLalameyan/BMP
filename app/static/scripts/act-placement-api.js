/* Private Placement: the calls to /api, and the small pieces its screens share. */

import * as api from "./api.js";
import { announce, saved } from "./act-after-save.js";
import { esc, toast } from "./util.js";

const at = (id, rest) => `/placements/${id}${rest || ""}`;
export const list = (companyId, archived) => api.get(`/companies/${companyId}/placements`, { archived: archived ? "true" : "" });
export const start = saved("placement", (companyId, body) => api.post(`/companies/${companyId}/placements`, body), (d) => d.placement.id);
export const load = (id) => api.get(at(id));
export const save = saved("placement", (id, body) => api.patch(at(id), body));
export const archive = (id) => api.post(at(id, "/archive"));
export const restore = saved("placement", (id) => api.post(at(id, "/restore")));
export const editStep = saved("placement", (id, task, body) => api.patch(at(id, `/steps/${task}`), body));
export const moveStep = saved("placement", (id, task, body) => api.post(at(id, `/steps/${task}/status`), body));
export const askApproval = (task) => api.post(`/activities/tasks/${task}/confirmations`);
export const decideApproval = (confirmation, decision) => api.post(`/confirmations/${confirmation}/${decision}`);
export const saveRequired = saved("placement", (id, doc, body) => api.patch(at(id, `/required-documents/${doc}`), body));
export const files = (companyId, q) => api.get("/options/document", { company_id: companyId, q });
export const allottees = (id, params) => api.get(at(id, "/allottees"), params);
export const addAllottee = saved("placement", (id, body) => api.post(at(id, "/allottees"), body));
export const saveAllottee = saved("placement", (id, a, body) => api.patch(at(id, `/allottees/${a}`), body));
export const removeAllottee = saved("placement", (id, a) => api.post(at(id, `/allottees/${a}/archive`)));
export const allotteeFile = (id, name) => api.download(at(id, "/allottees/file"), {}, name);
export async function importAllottees(id, file, options) {
  const f = new FormData();
  f.append("file", file);
  Object.entries(options || {}).forEach(([k, v]) => { if (v != null) f.append(k, Array.isArray(v) ? JSON.stringify(v) : String(v)); });
  const out = await api.upload(at(id, "/allottees/import"), f);
  if (options && options.mode) announce("placement", id);                         // without a mode the file is only read
  return out;
}
export function readMca(id, file) {
  const f = new FormData();
  f.append("file", file);
  return api.upload(at(id, "/mca"), f);
}
export const applyMca = saved("placement", (id, body) => api.put(at(id, "/mca"), body));
export const official = (id, shareClass) => api.get(at(id, "/official"), { share_class: shareClass });
export const officialAct = (id, action, body) => api.post(at(id, `/official/${action}`), body);
export function uploadMinutes(id, files) {
  const f = new FormData();
  [...files].forEach((x) => f.append("files", x));
  return api.upload(at(id, "/minutes"), f);
}
export const compliance = (id) => api.get(at(id, "/compliance"));
export const history = (id, offset) => api.get(at(id, "/history"), { offset });

export const SECURITY_TYPES = ["Equity Shares", "Preference Shares (CCPS)", "Compulsorily Convertible Debentures (CCD)",
  "Optionally Convertible Debentures (OCD)", "Non-Convertible Debentures (NCD)", "Warrants", "Other"];
export const STATUSES = ["Open", "In Progress", "On Hold", "Completed", "Cancelled"];
export const STATUS_CLASS = { Open: "bs-na", "In Progress": "bs-prog", "On Hold": "bs-part", Completed: "bs-ok", Cancelled: "bs-no" };

/** "10.0000" -> "10", "12.5000" -> "12.5" (as text: large amounts must not pass through a JavaScript number). */
export const plain = (v) => v == null ? "" : String(v).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

/* ---- one form field: {name, label, type, options, help, required, wide} ---- */
export function fieldHTML(f, value, disabled) {
  const id = `pp_${f.name}`, off = disabled ? "disabled" : "";
  let box;
  if (f.type === "select") {
    box = `<select class="form-select form-select-sm" id="${id}" name="${f.name}" ${off}>${f.options.map((o) => {
      const [v, label] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(v)}" ${String(value ?? "") === String(v) ? "selected" : ""}>${esc(label)}</option>`;
    }).join("")}</select>`;
  } else if (f.type === "textarea") {
    box = `<textarea class="form-control form-control-sm" rows="3" id="${id}" name="${f.name}" ${off}>${esc(value)}</textarea>`;
  } else if (f.type === "check") {
    return `<div class="rec-field" data-field="${f.name}"><div class="form-check"><input class="form-check-input" type="checkbox" id="${id}" name="${f.name}"
      ${value ? "checked" : ""} ${off}><label class="form-check-label" for="${id}">${esc(f.label)}</label></div>
      ${f.help ? `<div class="help">${esc(f.help)}</div>` : ""}<div class="err"></div></div>`;
  } else {
    const number = f.type === "number";
    box = `<input class="form-control form-control-sm" id="${id}" name="${f.name}" type="${number ? "text" : f.type || "text"}"
      ${number ? 'inputmode="decimal"' : ""} value="${esc(number ? plain(value) : value)}" autocomplete="off" ${off}>`;
  }
  return `<div class="rec-field${f.wide || f.type === "textarea" ? " wide" : ""}" data-field="${f.name}"><label for="${id}">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ""}</label>
    ${box}${f.help ? `<div class="help">${esc(f.help)}</div>` : ""}<div class="err"></div></div>`;
}

export function readForm(root) {
  const out = {};
  root.querySelectorAll("[name]").forEach((el) => {
    const v = el.type === "checkbox" ? el.checked : el.value.trim();
    out[el.name] = v === "" ? null : v;
  });
  return out;
}

/** Show the server's per-field messages under their fields; anything else in `box` (or a toast). */
export function showErrors(root, e, box) {
  root.querySelectorAll(".rec-field").forEach((f) => { f.classList.remove("has-error"); const m = f.querySelector(".err"); if (m) m.textContent = ""; });
  const left = [];
  Object.entries(e.fields || {}).forEach(([name, msg]) => {
    const f = root.querySelector(`[data-field="${CSS.escape(name)}"]`);
    if (!f) { left.push(msg); return; }
    f.classList.add("has-error");
    f.querySelector(".err").textContent = msg;
  });
  const text = [e.message, ...left].join(" ");
  if (box) { box.textContent = text; box.hidden = false; } else toast(text);
  const first = root.querySelector(".has-error [name]");
  if (first) first.focus();
}
