/* FLA Return: the calls to /api, and the small pieces its screens share. */

import * as api from "./api.js";
import { saved } from "./act-after-save.js";
import { modal } from "./act-drafting-api.js";
import { esc } from "./util.js";

const at = (id, rest) => `/fla/${id}${rest || ""}`;
let shape = null;
/** The fields, the rows and the guidance: the same for every return, so asked for once. */
export const form = async () => { shape = shape || await api.get("/fla/form"); return shape; };
export const list = (companyId, archived) => api.get(`/companies/${companyId}/fla`, { archived: archived ? "true" : "" });
export const start = saved("fla", (companyId, body) => api.post(`/companies/${companyId}/fla`, body), (d) => d.return.id);
export const load = (id) => api.get(at(id));
export const save = saved("fla", (id, body) => api.patch(at(id), body));
export const workOut = (id, body) => api.post(at(id, "/work-out"), body);
export const fill = saved("fla", (id) => api.post(at(id, "/fill")));
export const setStatus = saved("fla", (id, body) => api.post(at(id, "/status"), body));
export const archive = (id) => api.post(at(id, "/archive"));
export const restore = saved("fla", (id) => api.post(at(id, "/restore")));
export const addParty = saved("fla", (id, body) => api.post(at(id, "/parties"), body));
export const saveParty = saved("fla", (id, party, body) => api.patch(at(id, `/parties/${party}`), body));
export const removeParty = saved("fla", (id, party) => api.post(at(id, `/parties/${party}/archive`)));
export const workbook = (id) => api.download(at(id, "/workbook"), {}, "FLA information.xlsx");
const form_ = (kind, file, party, more) => { const f = new FormData(); Object.entries({ kind, ...(party ? { party_id: party } : {}), ...more }).forEach(([k, v]) => f.append(k, v)); f.append("file", file); return f; };
export const readFile = (id, kind, file, party) => api.upload(at(id, "/import/read"), form_(kind, file, party));
export const applyFile = saved("fla", (id, kind, file, party, choices) => api.upload(at(id, "/import"), form_(kind, file, party, { choices: JSON.stringify(choices) })));
export const saveLetters = saved("fla", (id, body) => api.patch(at(id, "/letters"), body));
export const letter = (id, kind, as) => api.download(at(id, `/letters/${kind}`), as === "blank" ? { blank: "true" } : { format: as }, `FLAIR letter.${as === "pdf" ? "pdf" : "docx"}`);
export const addAcknowledgement = saved("fla", (id, file) => { const f = new FormData(); f.append("file", file); return api.upload(at(id, "/acknowledgement"), f); });
export const addEmail = saved("fla", (id, body) => api.post(at(id, "/emails"), body));
export const savePaper = saved("fla", (id, paper, body) => api.patch(at(id, `/papers/${paper}`), body));
export const removePaper = saved("fla", (id, paper) => api.post(at(id, `/papers/${paper}/archive`)));
export const openFile = (documentId, name) => api.download(`/documents/${documentId}/download`, {}, name);
export const history = (id, offset) => api.get(at(id, "/history"), { offset });

export const STATUS_CLASS = { Draft: "bs-prog", Ready: "bs-part", Filed: "bs-ok", "Not due": "bs-na" };
export const LEVEL = { error: ["To put right", "bs-no"], warning: ["To check", "bs-warn"], note: ["Note", "bs-info"] };
export const badge = (s, cls) => `<span class="badge-soft ${cls}">${esc(s)}</span>`;
export const count = (findings, level, section) => findings.filter((f) => f.level === level && (!section || f.section === section)).length;

/** "8 days left", "12 days late"; nothing once it is filed. */
export function dueChip(days) {
  if (days == null) return "";
  const n = Math.abs(days), unit = `day${n === 1 ? "" : "s"}`;
  return badge(days < 0 ? `${n} ${unit} late` : days === 0 ? "Due today" : `${n} ${unit} left`, days < 0 ? "bs-no" : days <= 30 ? "bs-part" : "bs-na");
}

/** Decimal text with Indian commas, two places or more if it has them: "1234567.5" -> "12,34,567.50". Never through a JavaScript number. */
export function money(v, whole) {
  if (v == null || v === "") return "";
  const [, sign, int, frac = ""] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v)) || [null, "", String(v)];
  const grouped = int.length > 3 ? int.slice(0, -3).replace(/\B(?=(\d\d)+$)/g, ",") + "," + int.slice(-3) : int;
  return `${sign ? "−" : ""}${grouped}${whole ? "" : `.${frac.slice(0, 4).replace(/0+$/, "").padEnd(2, "0")}`}`;
}

/* ---- guidance ---- */
export const helpButton = (guidance, key) => (guidance[key] ? `<button type="button" class="fla-help" data-help="${esc(key)}" aria-label="Guidance: ${esc(guidance[key].title)}">?</button>` : "");
const PARTS = [["what", ""], ["calc", "Worked out as"], ["how", "What to enter"], ["example", "Example"], ["avoid", "Avoid"], ["source", "Source (RBI's FAQs)"]];
export const guidanceHTML = (g) => PARTS.filter(([k]) => g[k]).map(([k, label]) => `<p class="pp-text">${label ? `<strong>${label}:</strong> ` : ""}${esc(g[k])}</p>`).join("");
export function openHelp(guidance, key) { modal(guidance[key].title, guidanceHTML(guidance[key]), null, { size: "" }); }

/* ---- where a figure was read from ---- */
export const sourceButton = (sources, key) => (sources[key] ? `<button type="button" class="fla-src" data-src="${esc(key)}" aria-label="Where this figure comes from" title="${esc(sources[key].from)}"></button>` : "");
export function openSource(source) { modal("Where this figure comes from", `<p class="pp-text">${esc(source.from)}</p><p class="pp-text"><strong>File:</strong> ${esc(source.file)}</p>`, null, { size: "" }); }

/* ---- errors: the server names the field or the cell ---- */
export function showErrors(root, e, box) {
  root.querySelectorAll(".is-invalid").forEach((el) => { el.classList.remove("is-invalid"); el.removeAttribute("title"); });
  const text = [e.message];
  let first = null;
  Object.entries(e.fields || {}).forEach(([name, message]) => {
    const el = root.querySelector(`[name="${CSS.escape(name)}"]`);
    if (!el) { if (message) text.push(message); return; }
    el.classList.add("is-invalid");
    el.title = message;
    text.push(`${el.getAttribute("aria-label") || name}: ${message}.`);
    first = first || el;
  });
  box.textContent = text.join(" ");
  box.hidden = false;
  (first || box).scrollIntoView({ block: "center" });
  if (first) first.focus({ preventScroll: true });
}
