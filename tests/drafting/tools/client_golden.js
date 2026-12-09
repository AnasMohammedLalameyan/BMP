/* Builds the golden documents for tests/drafting/test_golden.py from the CLIENT'S OWN generators.

   It loads Files_shared_by_bmp/supporting files/app.js (read only, never modified) in Node with a minimal stand-in
   for the browser, points its in-memory DB at the scenario below, builds each meeting's agenda with the client's own
   addGeneralAgenda / addPreAgmAgenda / addCsrAgenda / insertAgendaItem, and writes every document's HTML
   (genNotice, genAgenda, genAttendance, genMinutes, genShorterConsent, genCTC and the committee documents) to
   tests/drafting/fixtures/client_golden.json, together with the meetings exactly as the client built them.

   Run:  node tests/drafting/tools/client_golden.js
   The Python port is then checked against this file (same data in, same wording out). */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SRC = path.join(ROOT, "Files_shared_by_bmp", "supporting files");
const OUT = path.join(__dirname, "..", "fixtures", "client_golden.json");

// ---- a browser stand-in: enough for module initialisation (no DOM is touched by the generators) ----
const noop = () => {};
const el = () => ({ addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], classList: { add: noop, remove: noop, toggle: noop },
  style: {}, dataset: {}, appendChild: noop, remove: noop, setAttribute: noop });
const store = {};
const sandbox = {
  console, setTimeout, clearTimeout, Date, Math, JSON, Intl, Number, String, Array, Object, RegExp, Set, Map, Promise,
  TextEncoder, TextDecoder, Uint8Array, Int32Array, ArrayBuffer, Blob: function () {}, URL: { createObjectURL: () => "", revokeObjectURL: noop },
  performance: { now: () => 1 }, navigator: {}, location: { protocol: "file:", href: "" },
  localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  document: { addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    createElement: el, body: el(), activeElement: null },
  fetch: () => Promise.reject(new Error("offline")),
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(SRC, "resolutions-master.js"), "utf8"), sandbox, { filename: "resolutions-master.js" });

// Expose the private DB and the generators the public __bmms object does not list (text edit of the loaded copy only).
let code = fs.readFileSync(path.join(SRC, "app.js"), "utf8").replace(/^﻿/, "");
code = code.replace("window.__bmms = {",
  "window.__golden = { setDB: (d) => { DB = d; normalizeDB(); }, getDB: () => DB, genAgenda, genShorterConsent, genCTC, genCTCFor, " +
  "ctcResolutionItems, genCmtNotice, genCmtAgenda, genCmtAttendance, genCmtMinutes, genCmtShorterConsent, genCmtCTC, " +
  "genCmtAckNotice, genCmtAckDraftMinutes, genCmtAckSignedMinutes, addCsrAgenda, addCommitteeGeneralAgenda, " +
  "detectResolutionConflicts, bmDates, quorum, routineKind, CSR_COMMITTEE_ITEMS, DEFAULT_WORDING };\n  window.__bmms = {");
vm.runInContext(code, sandbox, { filename: "app.js" });
const G = sandbox.__golden, B = sandbox.__bmms;

// ---- the scenario (also mirrored in tests/drafting/test_golden.py) ----
const company = {
  id: "c1", name: "NEXAGEN SOLUTIONS PRIVATE LIMITED", cin: "U72200KA2015PTC112001",
  regdOffice: "No. 12, MG Road, Bengaluru 560001", email: "compliance@nexagen.in", csrApplicable: true,
  directors: [
    { id: "d1", name: "Anil Kumar Sharma", din: "01234567", designation: "Managing Director", address: "12 Park Street, Bengaluru" },
    { id: "d2", name: "PRIYA MENON", din: "02345678", designation: "Director", address: "" },
    { id: "d3", name: "Rahul Verma", din: "03456789", designation: "Independent Director", address: "45 Lake Road, Mysuru" },
    { id: "d4", name: "Sneha Rao", din: "", designation: "Company Secretary", address: "" },
  ],
  committees: [{ id: "k1", name: "Corporate Social Responsibility Committee", memberIds: ["d1", "d2", "d3"], chairId: "d3" }],
};

const special = {
  title: "To open a current account with HDFC Bank Limited", type: "Special",
  noticePreamble: "It is proposed to open a current account with HDFC Bank Limited, Koramangala branch, to facilitate the banking operations of the Company.",
  minutesPreamble: "The Chairperson informed the Board that it is proposed to open a current account with HDFC Bank Limited, Koramangala branch.",
  resolution: "“RESOLVED THAT a current account be opened in the name of the Company with HDFC Bank Limited, Koramangala branch.\nRESOLVED FURTHER THAT Mr. Anil Kumar Sharma, Managing Director (DIN: 01234567), be and is hereby authorised to sign the account opening forms.”",
};
const meetings = [
  { id: "m0", companyId: "c1", number: "01/2026-27", date: "2026-05-15", noticeDate: "2026-05-06", startTime: "10:00 A.M.", endTime: "11:00 A.M.",
    mode: "Physical", venue: "", chairmanId: "d1", status: "Held", attendance: [], agenda: [] },
  { id: "m1", companyId: "c1", number: "02/2026-27", date: "2026-07-08", noticeDate: "2026-06-30", startTime: "11:00 A.M.", endTime: "12:30 P.M.",
    mode: "Physical", venue: "", chairmanId: "d1", status: "Held",
    attendance: [{ directorId: "d1", present: true }, { directorId: "d2", present: true }, { directorId: "d3", present: false, leave: true }, { directorId: "d4", present: true }],
    invitees: [{ name: "Kiran Shetty", role: "Statutory Auditor" }], agenda: [] },
  { id: "m2", companyId: "c1", number: "03/2026-27", date: "2026-08-20", noticeDate: "2026-08-18", startTime: "04:30 P.M.", endTime: "05:15 P.M.",
    mode: "VC", venue: "", chairmanId: "d2", status: "Scheduled", shorterNotice: true, attendance: [], agenda: [] },
  { id: "mc0", companyId: "c1", kind: "Committee", committeeId: "k1", committeeName: "Corporate Social Responsibility Committee",
    number: "04/2025-26", date: "2026-02-10", startTime: "10:00 A.M.", endTime: "10:30 A.M.", mode: "Physical", venue: "", attendance: [], agenda: [] },
  { id: "mc1", companyId: "c1", kind: "Committee", committeeId: "k1", committeeName: "Corporate Social Responsibility Committee",
    number: "01/2026-27", date: "2026-05-08", noticeDate: "2026-04-30", startTime: "09:45 A.M.", endTime: "10:30 A.M.", mode: "Physical", venue: "",
    chairmanId: "d3", attendance: [{ directorId: "d1", present: true }, { directorId: "d2", present: false, leave: true }, { directorId: "d3", present: true }], agenda: [] },
];
G.setDB({ companies: [company], meetings, resolutions: [], users: [], audit: [], notifications: [],
  docSettings: { font: "Times New Roman", fontSize: 11, lineHeight: 1.5, margin: 18, place: "Bengaluru" } });
const DB = G.getDB();
const M = (id) => DB.meetings.find((x) => x.id === id);

// m0: the first BM of the FY -> standard items incl. disclosure; plus a docket resolution
B.addGeneralAgenda(M("m0"));
for (const r of [B.RESOLUTION_MASTER.find((x) => /^To Consider and Approve the Appointment of the Statutory Auditor of the Company$/i.test(x.title)),
  B.RESOLUTION_MASTER.find((x) => x.cat !== "CSR Committee" && (x.resolutionTables || []).length)]) {
  B.insertAgendaItem(M("m0"), { title: r.title, type: "Special", noticePreamble: r.noticePreamble, minutesPreamble: r.minutesPreamble,
    preamble: r.preamble, resolution: r.body, resolutionTables: r.resolutionTables || [] });
}
// m1: standard items, a circular-resolutions note, a special item; then the pre-AGM items
B.addGeneralAgenda(M("m1"));
const circ = M("m1").agenda.find((a) => G.routineKind(a.title) === "circular");
circ.circularResolutions = [{ ref: "01/2026-27", date: "16th June 2026", subject: "Approval of the quarterly MIS",
  resolution: "“RESOLVED THAT the MIS for the quarter ended 31st March 2026 as circulated be and is hereby noted.”", passing: "unanimous" }];
B.insertAgendaItem(M("m1"), special);
B.addPreAgmAgenda(M("m1"));
// m2: VC + shorter notice, standard items only
B.addGeneralAgenda(M("m2"));
// mc1: committee general agenda + the CSR pack
G.addCommitteeGeneralAgenda(M("mc1"));
G.addCsrAgenda(M("mc1"));

const out = { scenario: { company, meetings: JSON.parse(JSON.stringify(DB.meetings)), docSettings: DB.docSettings }, docs: {}, extra: {} };
const c = DB.companies[0];
for (const id of ["m0", "m1", "m2"]) {
  const m = M(id);
  const ctcs = G.ctcResolutionItems(m).map((a) => ({ agenda_id: a.id, title: a.title, html: G.genCTCFor(c, m, a) }));
  out.docs[id] = { notice: B.genNotice(c, m), agenda: G.genAgenda(c, m), attendance: B.genAttendance(c, m), minutes: B.genMinutes(c, m),
    shorter_consent: G.genShorterConsent(c, m), ctc: ctcs };
  const bd = G.bmDates(m);
  out.extra[id] = { conflicts: G.detectResolutionConflicts(m), first_bm: B.isFirstBMofFY(m), dates: { ...bd, prev: bd.prev ? bd.prev.date : null } };
}
const mc = M("mc1");
out.docs.mc1 = { notice: G.genCmtNotice(c, mc), agenda: G.genCmtAgenda(c, mc), attendance: G.genCmtAttendance(c, mc),
  minutes: G.genCmtMinutes(c, mc), shorter_consent: G.genCmtShorterConsent(c, mc),
  ctc: G.ctcResolutionItems(mc).map((a) => ({ agenda_id: a.id, title: a.title, html: G.genCmtCTC(c, mc, a.id) })),
  ack_notice: G.genCmtAckNotice(c, mc), ack_draft_minutes: G.genCmtAckDraftMinutes(c, mc), ack_signed_minutes: G.genCmtAckSignedMinutes(c, mc) };
// genDoc: what the client's Drafting tab actually produces (firm template if present, else the built-in generator)
out.gen_doc = {};
for (const id of ["m0", "m1", "m2", "mc1"]) {
  const m = M(id), keys = ["notice", "attendance", "minutes", "shorter", "ctc"].concat(id === "mc1" ? ["ackNotice", "ackDraft", "ackSigned"] : []);
  out.gen_doc[id] = {};
  for (const k of keys) out.gen_doc[id][k] = B.genDoc(k, c, m);
}
out.default_templates = B.DEFAULT_DOC_TEMPLATES;
out.extra.quorum = G.quorum(c);
out.default_wording = G.DEFAULT_WORDING;
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), "utf8");
console.log("wrote", OUT, Object.keys(out.docs).map((k) => k + ":" + Object.keys(out.docs[k]).length).join(" "));
