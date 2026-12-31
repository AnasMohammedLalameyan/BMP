/* "Draft notice" on a Board or committee meeting card: send the firm's own Notice & Agenda to the directors / members.
   The pop-up shows exactly what will go: the approved Notice & Agenda (PDF and / or Word), each director's own
   Shorter-Notice Consent at shorter notice, the members' acknowledgement form for a committee, the covering message
   (standard wording, or the AI's paragraph when AI is on - editable), the recipients and any missing e-mail address.
   Nothing is sent without the approval tick. Each send is recorded as proof of dispatch. Works with AI off. */

import * as api from "./api.js";
import * as D from "./act-drafting-api.js";
import { announce } from "./act-after-save.js";
import { esc, fmtDate, fmtDateTime, toast } from "./util.js";

const prepare = (mid, body) => api.post(`/meetings/${mid}/notice/prepare`, body);
const sendNotice = (mid, body) => api.post(`/meetings/${mid}/notice/send`, body);
const LABEL = { sent: "Sent", no_email: "No e-mail address on record", failed: "Could not be sent" };

export function openNoticeSend(meetingId, afterSend) {
  const opts = { formats: ["pdf"], include_forms: true };
  let res = null, cover = null, sent = false;
  const m = D.modal("Send the notice", `<div id="nsBody"><span class="text-muted">Preparing the notice…</span></div>`, [
    { label: "Close" },
    { label: "Approve and send", cls: "btn-brand", id: "nsSend", act: () => doSend() }]);
  const body = () => m.el.querySelector("#nsBody");
  const sendBtn = () => m.el.querySelector("#nsSend");

  async function load(keepCover) {
    if (keepCover && m.el.querySelector("#nsCover")) cover = m.el.querySelector("#nsCover").value;
    try { res = await prepare(meetingId, { ...opts, ai_cover: !keepCover }); }
    catch (e) { body().innerHTML = `<div class="text-danger">${esc(e.message)}</div>`; sendBtn().disabled = true; return; }
    if (!keepCover) cover = res.cover;
    draw();
  }

  function draw() {
    const blocked = res.blocked.length > 0;
    const mustAck = res.warnings.some((w) => w.needs_ack);
    const showForms = res.meeting.shorter_notice || res.meeting.committee;
    const notice = res.notice ? `Notice &amp; Agenda <b>v${res.notice.version}</b> <span class="badge-soft ${["Approved", "Signed"].includes(res.notice.status) ? "bs-yes" : "bs-warn"}">${esc(res.notice.status)}</span>` : "";
    body().innerHTML = `
      ${res.sandbox ? `<div class="alert alert-info py-2 small">Test mode: messages go to the local test mail server only, not to real inboxes.</div>` : ""}
      ${res.recorded ? "" : `<div class="alert alert-secondary py-2 small">Proof-of-dispatch records are not switched on yet (migration 019); the send is noted in the server log only.</div>`}
      ${res.blocked.map((b) => `<div class="alert alert-warning py-2 small mb-2">${esc(b.message)}
        ${b.code === "no_notice" ? `<button type="button" class="btn btn-sm btn-brand ms-2" id="nsGenerate">Generate the Notice &amp; Agenda now</button>` : ""}
        ${b.code === "not_approved" ? `<div class="mt-1">Open <b>Documents</b> on the meeting card: <b>Send for review</b>, and a colleague approves it.</div>` : ""}</div>`).join("")}
      ${res.warnings.map((w) => `<div class="alert ${w.needs_ack ? "alert-danger" : "alert-secondary"} py-2 small mb-2">${esc(w.message)}
        ${w.needs_ack ? `<div class="form-check mt-1"><input class="form-check-input" type="checkbox" id="nsAck">
          <label class="form-check-label" for="nsAck">I understand and want to send it anyway.</label></div>` : ""}</div>`).join("")}
      <div class="d-flex gap-3 flex-wrap align-items-center mb-2 small"><span>${notice}</span>
        <span>Attach as: <label class="ms-1"><input type="checkbox" data-fmt="pdf" ${res.formats.includes("pdf") ? "checked" : ""}> PDF</label>
          <label class="ms-2"><input type="checkbox" data-fmt="docx" ${res.formats.includes("docx") ? "checked" : ""}> Word</label></span>
        ${showForms ? `<label><input type="checkbox" id="nsForms" ${res.include_forms ? "checked" : ""}> Include the forms to sign
          (${res.meeting.shorter_notice ? "each director's shorter-notice consent" : ""}${res.meeting.shorter_notice && res.meeting.committee ? "; " : ""}${res.meeting.committee ? "acknowledgement of the notice" : ""})</label>` : ""}</div>
      <div class="small text-muted">Subject</div><div class="mb-2"><strong>${esc(res.subject)}</strong></div>
      <label class="form-label small mb-1" for="nsCover">Covering message — ${res.cover_by === "ai" ? "written by AI, " : ""}you can edit it; the name is filled in for each person</label>
      <textarea class="form-control form-control-sm mb-2" rows="4" id="nsCover">${esc(cover)}</textarea>
      <div class="small text-muted">Then, in every message</div><pre class="ai-notice">${esc(res.summary)}</pre>
      <div class="small text-muted mt-2">Recipients (${res.recipients.length})</div>
      <table class="table table-sm"><tbody>${res.recipients.map((r) => `<tr><td>${esc(r.name)}<div class="small text-muted">${esc(r.role)}</div></td>
        <td>${r.has_email ? esc(r.email) : `<span class="text-danger">no e-mail address</span>`}</td>
        <td class="small">${r.attachments.map(esc).join("<br>")}</td></tr>`).join("")}</tbody></table>
      ${res.history.length ? `<div class="small text-muted">Sent before</div><ul class="small">${res.history.map((h) => `<li>${esc(fmtDateTime(h.sent_at))}:
        notice v${h.notice_version}, ${h.sent} of ${h.total} sent${h.not_reached.length ? ` (not reached: ${esc(h.not_reached.join(", "))})` : ""}${h.sandbox ? " · test mode" : ""}${h.sent_by ? ` · by ${esc(h.sent_by)}` : ""}</li>`).join("")}</ul>` : ""}
      <div class="form-check mt-2"><input type="checkbox" class="form-check-input" id="nsApprove" ${blocked ? "disabled" : ""}>
        <label class="form-check-label" for="nsApprove">I have checked the notice, the attachments and the recipients, and approve sending it.</label></div>
      <div id="nsOut" class="mt-2 small"></div>`;
    const sync = () => {
      const ok = !blocked && !sent && m.el.querySelector("#nsApprove").checked && (!mustAck || (m.el.querySelector("#nsAck") || {}).checked);
      sendBtn().disabled = !ok;
    };
    sync();
    body().querySelectorAll("#nsApprove, #nsAck").forEach((el) => el.addEventListener("change", sync));
    body().querySelectorAll("[data-fmt]").forEach((el) => el.addEventListener("change", () => {
      const f = Array.from(body().querySelectorAll("[data-fmt]:checked")).map((x) => x.dataset.fmt);
      if (!f.length) { el.checked = true; toast("Attach the notice in at least one format."); return; }
      opts.formats = f; load(true);
    }));
    const forms = body().querySelector("#nsForms");
    if (forms) forms.addEventListener("change", () => { opts.include_forms = forms.checked; load(true); });
    const gen = body().querySelector("#nsGenerate");
    if (gen) gen.addEventListener("click", async () => {
      gen.disabled = true;
      try { await D.generate(meetingId, "notice", {}); toast("Notice & Agenda drafted. It must be approved before sending."); load(true); }
      catch (e) { toast(e.message); gen.disabled = false; }
    });
  }

  async function doSend() {
    const out = m.el.querySelector("#nsOut");
    sendBtn().disabled = true;
    out.textContent = opts.formats.includes("pdf") ? "Sending… (making the PDF can take a minute the first time)" : "Sending…";
    try {
      const r = await sendNotice(meetingId, { approve: true, cover: m.el.querySelector("#nsCover").value, formats: res.formats,
        include_forms: res.include_forms, fingerprint: res.fingerprint, acknowledge_short_notice: !!(m.el.querySelector("#nsAck") || {}).checked });
      sent = true;
      m.el.querySelector("#nsApprove").disabled = true;
      out.innerHTML = `<div class="alert alert-success py-2"><strong>${r.sent} of ${r.total} sent</strong> with notice v${r.notice_version}${r.sandbox ? " (test mode)" : ""}.
        ${r.recorded ? "Recorded as proof of dispatch." : "Not recorded (migration 019 not applied yet)."}
        ${r.notice_date_set ? ` Date of notice set to ${esc(fmtDate(r.notice_date_set))}.` : ""}</div>
        <ul class="mb-0">${r.results.map((x) => `<li>${esc(x.name)}: ${esc(LABEL[x.status] || x.status)}</li>`).join("")}</ul>`;
      sendBtn().remove();                                            // one send per review; reopen to send again
      if (afterSend) afterSend();
      if (r.notice_date_set) announce("meeting", meetingId);          // sending set the date of notice: the meeting was edited
    } catch (e) {
      out.innerHTML = `<div class="text-danger">${esc(e.message)}</div>`;
      if (e.code === "changed") load(true);
      else sendBtn().disabled = false;
    }
  }

  load(false);
}

