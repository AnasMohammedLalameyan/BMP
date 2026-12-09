/* Compliance Calendar: a month grid of meetings and the dates that hang off them (notice due, draft minutes due,
   signing due, next Board meeting due) across every company the user can see. Click an entry to open its register. */

import * as D from "./act-drafting-api.js";
import { $, esc, fmtDate, toast } from "./util.js";

const KIND = { meeting: ["cal-meeting", "Meeting"], notice_due: ["cal-notice", "Notice due"], draft_minutes_due: ["cal-draft", "Draft minutes due"],
  signing_due: ["cal-sign", "Signing due"], next_meeting_due: ["cal-next", "Next meeting due"] };
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let month = null;           // Date at the 1st of the month shown
let onlyCompany = false;

const tipOf = (e) => [e.company, KIND[e.kind][1] + ": " + e.label, "Meeting " + (e.number || "") + " on " + fmtDate(e.meeting_date)].join("\n");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function draw(companyId) {
  const first = month, last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  $("#calTitle").textContent = first.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  let events = [];
  try { events = (await D.calendar({ from: iso(first), to: iso(last), company_id: onlyCompany ? companyId : undefined })).events; }
  catch (e) { toast(e.message); }
  const byDay = {};
  events.forEach((e) => { (byDay[String(e.date).slice(0, 10)] = byDay[String(e.date).slice(0, 10)] || []).push(e); });
  const today = iso(new Date());
  let cells = "";
  for (let i = 0; i < first.getDay(); i++) cells += `<div class="cal-cell cal-empty"></div>`;
  for (let d = 1; d <= last.getDate(); d++) {
    const day = iso(new Date(first.getFullYear(), first.getMonth(), d));
    const evs = byDay[day] || [];
    cells += `<div class="cal-cell${day === today ? " cal-today" : ""}"><div class="cal-dnum">${d}</div>
      ${evs.slice(0, 4).map((e) => `<a class="cal-ev ${KIND[e.kind][0]}" href="#/${e.register}" data-cal-co="${e.company_id}" data-cal-fy="${e.fy}"
        title="${esc(tipOf(e))}">${esc(e.company)}: ${esc(e.label)}</a>`).join("")}
      ${evs.length > 4 ? `<div class="small text-muted">+${evs.length - 4} more</div>` : ""}</div>`;
  }
  $("#calGrid").innerHTML = DOW.map((x) => `<div class="cal-dow">${x}</div>`).join("") + cells;
  const upcoming = events.filter((e) => String(e.date).slice(0, 10) >= today);
  $("#calList").innerHTML = upcoming.length ? `<table class="table table-sm"><tbody>${upcoming.map((e) => `<tr><td class="text-nowrap">${esc(fmtDate(e.date))}</td>
      <td><span class="cal-ev ${KIND[e.kind][0]} d-inline-block">${esc(KIND[e.kind][1])}</span></td><td>${esc(e.company)}</td><td>${esc(e.label)}</td></tr>`).join("")}</tbody></table>`
    : `<div class="text-muted small">Nothing due for the rest of this month.</div>`;
}

export async function show(ctx) {
  $("#crumb").textContent = "Activities Dashboard · Drafting";
  $("#pageTitle").textContent = "Compliance Calendar";
  $("#pageSub").textContent = "Meetings, notice, draft-minutes, signing and next-meeting dates (SS-1 / Sec 173)";
  $("#regActions").innerHTML = "";
  if (!month) { const n = new Date(); month = new Date(n.getFullYear(), n.getMonth(), 1); }
  $("#view").innerHTML = `<div class="tbl-card p-3 mb-3"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2">
      <div class="d-flex gap-2 align-items-center"><button class="btn btn-sm btn-outline-brand" id="calPrev" type="button" aria-label="Previous month">‹</button>
        <strong id="calTitle"></strong><button class="btn btn-sm btn-outline-brand" id="calNext" type="button" aria-label="Next month">›</button>
        <button class="btn btn-sm btn-link" id="calToday" type="button">Today</button></div>
      <label class="small"><input type="checkbox" id="calOne" ${onlyCompany ? "checked" : ""}> Only the company in the picker</label></div>
      <div class="small mt-2">${Object.values(KIND).map(([c, l]) => `<span class="cal-ev ${c} d-inline-block me-1">${l}</span>`).join("")}</div>
      <div class="cal-grid mt-2" id="calGrid"></div></div>
    <div class="tbl-card p-3"><h6>Coming up this month</h6><div id="calList"></div></div>`;
  const go = (delta) => { month = new Date(month.getFullYear(), month.getMonth() + delta, 1); draw(ctx.companyId()); };
  $("#calPrev").addEventListener("click", () => go(-1));
  $("#calNext").addEventListener("click", () => go(1));
  $("#calToday").addEventListener("click", () => { const n = new Date(); month = new Date(n.getFullYear(), n.getMonth(), 1); draw(ctx.companyId()); });
  $("#calOne").addEventListener("change", (e) => { onlyCompany = e.target.checked; draw(ctx.companyId()); });
  $("#calGrid").addEventListener("click", (e) => {
    const a = e.target.closest("[data-cal-co]");
    if (!a) return;
    e.preventDefault();
    ctx.openRegister(Number(a.dataset.calCo), a.dataset.calFy, a.getAttribute("href"));
  });
  await draw(ctx.companyId());
}
