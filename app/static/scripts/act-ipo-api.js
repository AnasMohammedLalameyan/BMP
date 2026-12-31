/* IPO Due Diligence: the calls to /api, and the small pieces its screens share. */

import * as api from "./api.js";
import { esc } from "./util.js";

const at = (id, rest) => `/ipo/${id}${rest || ""}`;
export const list = (companyId, archived) => api.get(`/companies/${companyId}/ipo`, { archived: archived ? "true" : "" });
export const start = (companyId, body) => api.post(`/companies/${companyId}/ipo`, body);
export const load = (id) => api.get(at(id));
export const save = (id, body) => api.patch(at(id), body);
export const archive = (id) => api.post(at(id, "/archive"));
export const restore = (id) => api.post(at(id, "/restore"));
export const addItem = (id, body) => api.post(at(id, "/items"), body);
export const saveItem = (id, item, body) => api.patch(at(id, `/items/${item}`), body);
export const removeItem = (id, item) => api.post(at(id, `/items/${item}/archive`));
export const restoreItem = (id, item) => api.post(at(id, `/items/${item}/restore`));
export const files = (companyId, q) => api.get("/options/document", { company_id: companyId, q });
export const attach = (id, item, documentId) => api.post(at(id, `/items/${item}/files`), { document_id: documentId });
export const detach = (id, item, link) => api.post(at(id, `/items/${item}/files/${link}/archive`));
export async function storeFile(companyId, file) {
  const f = new FormData();
  f.append("company_id", companyId);
  f.append("file", file);
  return (await api.upload("/documents/upload", f)).document;
}
export const uploadFile = async (id, companyId, item, file) => attach(id, item, (await storeFile(companyId, file)).id);
export const openFile = (documentId, name) => api.download(`/documents/${documentId}/download`, {}, name);
export const requestList = (id) => api.get(at(id, "/request-list"));
export const workbook = (id) => api.download(at(id, "/workbook"), {}, "PCS Certificate DD Tracker.xlsx");
export function readWorkbook(id, file, keys, token) {
  const f = new FormData();
  f.append("file", file);
  if (keys) { f.append("keys", JSON.stringify(keys)); f.append("token", token); }
  return api.upload(at(id, "/workbook"), f);
}
export const history = (id, offset) => api.get(at(id, "/history"), { offset });

export const STATUSES = ["Active", "On Hold", "Completed", "Withdrawn"];
export const STATUS_CLASS = { Active: "bs-prog", "On Hold": "bs-part", Completed: "bs-ok", Withdrawn: "bs-na" };
export const ITEM_STATUSES = ["Pending", "Partially Received", "Received", "Not Applicable"];
export const ITEM_CLASS = { Pending: "bs-no", "Partially Received": "bs-part", Received: "bs-ok", "Not Applicable": "bs-na" };
export const badge = (s, cls) => `<span class="badge-soft ${cls}">${esc(s)}</span>`;
export const bar = (n, label) => `<div class="progress pp-bar" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${n}" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" style="width:${n}%"></div></div>`;
/** Days waiting: amber from 10, red from 21 (the firm's own limits). */
export const ageChip = (d) => (d == null ? "" : `<span class="badge-soft ${d >= 21 ? "bs-no" : d >= 10 ? "bs-part" : "bs-na"}" title="Days since it was asked for">${d} day${d === 1 ? "" : "s"}</span>`);
export const open = (i) => i.status === "Pending" || i.status === "Partially Received";
/** Everything outstanding: marked for follow-up first, then the longest waiting. */
export const outstanding = (d) => d.certificates.flatMap((c) => c.items).filter(open).sort((a, b) => b.is_flagged - a.is_flagged || (b.age ?? -1) - (a.age ?? -1));

/* ---- share capital ---- */
const one = (file) => { const f = new FormData(); if (file) f.append("file", file); return f; };
export const capital = (id, related) => api.get(at(id, "/capital"), { related_only: related ? "true" : "" });
export const capitalUpload = (id, kind, file) => api.upload(at(id, `/capital/${kind}`), one(file));
export const capitalUse = (id, fileId, on) => api.post(at(id, `/capital/files/${fileId}/${on ? "use" : "stop"}`));
export const capitalSave = (id, body) => api.patch(at(id, "/capital"), body);
export function capitalCertificate(id, file, related) {
  const f = one(file);
  f.append("related_only", related ? "true" : "false");
  return api.upload(at(id, "/capital/certificate"), f);
}
