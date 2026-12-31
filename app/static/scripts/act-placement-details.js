/* Private Placement > Details: the terms of the issue, the valuation, the share capital, the bank account and the dates. */

import * as P from "./act-placement-api.js";
import * as ai from "./act-placement-ai.js";
import { openMca } from "./act-placement-import.js";
import { esc, fmtDate, fmtNumber, toast } from "./util.js";

const number = (name, label, help) => ({ name, label, type: "number", help });
const date = (name, label, help) => ({ name, label, type: "date", help });
const text = (name, label, help) => ({ name, label, help });

function meetingField(d, name, label) {
  const p = d.placement;
  const list = d.meetings[name].map((m) => [m.id, `${m.meeting_number || m.label} · ${fmtDate(m.meeting_date)} (${m.status})`]);
  if (p[name] && !d.meetings[name].some((m) => m.id === p[name])) list.unshift([p[name], (p._labels || {})[name] || `Meeting #${p[name]}`]);
  return { name, label, type: "select", options: [["", "Not linked"], ...list], help: "Its date is used below when no date is entered, once it is held." };
}

const sections = (d) => [
  ["The issue", [
    { name: "security_type", label: "Type of security", type: "select", options: P.SECURITY_TYPES, required: true },
    { name: "status", label: "Status", type: "select", options: P.STATUSES },
    { ...date("start_date", "Start date", "Changing it moves the due dates of open steps, except those set by hand."), required: true },
    date("due_date", "Target completion date"),
    number("number_of_securities", "Number of securities"),
    number("face_value", "Face value per security (₹)"),
    number("issue_price", "Issue price per security (₹)"),
    number("premium", "Premium per security (₹)"),
    number("total_amount", "Total amount (₹)"),
    number("identified_persons", "Number of persons identified", "Used until the allottees are listed."),
    { name: "consideration_type", label: "Consideration", type: "select", options: ["Cash", "Other than cash"] },
    number("offer_validity_days", "Offer open for (days)"),
    text("offer_serial_no", "Offer letter serial no."),
    text("application_no", "Application no."),
    { name: "consideration_details", label: "Details of consideration other than cash", type: "textarea" },
    { name: "security_terms", label: "Terms of the security", type: "textarea" }], "calc"],
  ["Dates of the events", [
    meetingField(d, "board_meeting_id", "Board Meeting approving the offer"),
    meetingField(d, "general_meeting_id", "General meeting"),
    meetingField(d, "allotment_meeting_id", "Board Meeting for allotment"),
    date("board_meeting_date", "Board Meeting held on"),
    date("special_resolution_date", "Special resolution passed on"),
    date("mgt14_filed_date", "Form MGT-14 filed on"),
    date("offer_letter_date", "Offer letter (PAS-4) issued on"),
    date("money_received_date", "Application money received on"),
    date("allotment_date", "Securities allotted on"),
    date("pas3_filed_date", "Form PAS-3 filed on"),
    date("certificates_issued_date", "Share certificates issued on"),
    date("fcgpr_filed_date", "Form FC-GPR filed on", "Only when an allottee is a non-resident.")]],
  ["Valuation", [
    text("valuer_name", "Registered valuer"), text("valuer_ibbi_no", "IBBI registration no."),
    text("valuer_member_body", "Valuers' organisation"), text("valuer_membership_no", "Membership no."),
    text("valuer_pan", "PAN"), text("valuer_email", "E-mail"), text("valuer_mobile", "Mobile"),
    text("valuation_method", "Valuation method"), date("valuation_report_date", "Date of the report"),
    date("valuation_relevant_date", "Relevant date"), number("value_per_security", "Value per security (₹)"),
    text("valuer_udin", "UDIN"), date("valuer_udin_issued_on", "UDIN issued on")]],
  ["Share capital before the issue", [
    number("authorised_equity_shares", "Authorised equity shares"), number("authorised_equity_value", "Equity face value (₹)"),
    number("authorised_preference_shares", "Authorised preference shares"), number("authorised_preference_value", "Preference face value (₹)"),
    number("existing_equity_shares", "Existing paid-up equity shares"), number("existing_equity_value", "Equity paid-up value per share (₹)"),
    number("existing_preference_shares", "Existing paid-up preference shares"), number("existing_preference_value", "Preference paid-up value per share (₹)"),
    number("securities_premium_before", "Securities premium before (₹)"), number("securities_premium_after", "Securities premium after (₹)")], "capital"],
  ["Separate bank account for the application money", [
    text("bank_account_no", "Account number"), text("bank_name", "Bank"), text("bank_branch", "Branch"),
    text("bank_ifsc", "IFSC"), text("bank_micr", "MICR"), text("bank_swift", "SWIFT")]],
  ["Officer named in the offer letter", [
    text("officer_name", "Name"), text("officer_designation", "Designation"), text("officer_phone", "Phone"),
    text("officer_email", "E-mail"), { name: "officer_address", label: "Address", type: "textarea" }]],
  ["Notes", [{ name: "notes", label: "Notes", type: "textarea" }]],
];

function capitalHTML(c) {
  const row = (label, r) => `<tr><td>${label}</td>${["authorised_shares", "authorised_amount", "before_shares", "before_amount", "after_shares", "after_amount"]
    .map((k) => `<td class="num">${esc(fmtNumber(r[k]))}</td>`).join("")}</tr>`;
  return `<div class="table-responsive mt-3"><table class="table table-sm data-table mb-0"><thead><tr><th>Capital position (saved)</th><th class="num">Authorised shares</th>
      <th class="num">Authorised ₹</th><th class="num">Before: shares</th><th class="num">Before ₹</th><th class="num">After: shares</th><th class="num">After ₹</th></tr></thead>
    <tbody>${row("Equity", c.classes[0])}${row("Preference", c.classes[1])}${row("<strong>Total</strong>", c)}</tbody></table></div>`;
}

/** Multiply two decimal strings exactly (up to 4 places each) -> text with 2 places. */
function times(price, count) {
  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(price);
  if (!m || !/^\d+$/.test(count)) return null;
  const paise = BigInt(m[1] + (m[2] || "").padEnd(4, "0")) * BigInt(count);         // in 1/10000 of a rupee
  const rounded = (paise + 50n) / 100n;
  return P.plain(`${rounded / 100n}.${String(rounded % 100n).padStart(2, "0")}`);
}

/** hooks: {onSaved(detail), setDirty(bool), reload()} */
export function render(host, d, hooks) {
  const off = !d.can_write, p = d.placement;
  host.innerHTML = `${p.official_at ? `<div class="rec-note mb-3">This allotment is in the company's <a href="#/placements/${p.id}/official">official records</a>. The security, number, price and allotment date can no longer be changed.</div>` : ""}
    ${off ? "" : `<div class="list-bar"><div class="left"></div><div class="right"><button type="button" class="btn btn-sm btn-outline-brand" id="ppMca">Check the company against MCA data</button></div></div>`}
    <form id="ppForm" novalidate><div class="rec-error" id="ppErr" role="alert" hidden></div>
    ${sections(d).map(([title, fields, extra]) => `<div class="rec-section"><h4>${esc(title)}</h4>
      ${extra === "calc" && !off ? `<button type="button" class="btn btn-sm btn-outline-brand mb-2" id="ppCalc">Work out premium and total</button>` : ""}
      <div class="rec-grid">${fields.map((f) => P.fieldHTML(f, p[f.name], off)).join("")}</div>${extra === "capital" ? capitalHTML(d.capital) : ""}</div>`).join("")}
    ${off ? "" : `<div class="pp-savebar"><button type="submit" class="btn btn-brand" id="ppSave">Save details</button><span class="small text-muted" id="ppState"></span></div>`}</form>`;
  if (off) return;
  const form = host.querySelector("#ppForm"), box = host.querySelector("#ppErr"), before = P.readForm(form);
  const dirty = (on) => { hooks.setDirty(on); host.querySelector("#ppState").textContent = on ? "Changes not saved" : ""; };
  form.addEventListener("input", () => dirty(true));
  if (!p.official_at) ai.mountDetails(host, d, form, () => dirty(true));
  host.querySelector("#ppMca").addEventListener("click", () => openMca(p.id));
  host.querySelector("#ppCalc").addEventListener("click", () => {
    const get = (n) => (form.elements[n].value || "").replace(/,/g, "").trim();
    const price = get("issue_price"), face = get("face_value"), total = times(price, get("number_of_securities"));
    if (price && face && Number(price) >= Number(face)) form.elements.premium.value = String(Math.round((Number(price) - Number(face)) * 10000) / 10000);
    if (total != null) form.elements.total_amount.value = total;
    if (total == null && !(price && face)) { toast("Enter the issue price with the face value or the number of securities first."); return; }
    dirty(true);
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const now = P.readForm(form), body = {};
    Object.keys(now).forEach((k) => { if (now[k] !== before[k]) body[k] = now[k]; });
    if (!Object.keys(body).length) { dirty(false); toast("Nothing to save."); return; }
    const btn = host.querySelector("#ppSave");
    btn.disabled = true;
    box.hidden = true;
    try {
      const saved = await P.save(p.id, { ...body, updated_at: p.updated_at });
      dirty(false);
      toast("Details saved.");
      hooks.onSaved(saved);
    } catch (err) {
      P.showErrors(form, err, box);
      if (err.code === "stale") {
        const b = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline-brand ms-2", textContent: "Reload (your changes here are lost)" });
        b.addEventListener("click", () => { dirty(false); hooks.reload(); });
        box.append(b);
      }
      box.scrollIntoView({ block: "center" });
    } finally { btn.disabled = false; }
  });
}
