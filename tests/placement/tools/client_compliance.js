/* Records what the client's own runCompliance() says about a set of issues, for tests/placement/test_compliance.py.
   The client's file is only read: the functions needed are cut out of it and run here with a fixed "today".

   node tests/placement/tools/client_compliance.js "<path to the client's app.js>" > tests/placement/fixtures/client_compliance.json */
const fs = require("fs");
const src = fs.readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const TODAY = "2026-06-30";

function cut(name) {                     // a top-level function of the client's IIFE: from its line to the closing "  }"
  const from = src.search(new RegExp(`^  function ${name}\\(`, "m"));
  if (from < 0) throw new Error("not found: " + name);
  const line = src.slice(from, src.indexOf("\n", from));
  return /\}\s*$/.test(line) ? line : src.slice(from, src.indexOf("\n  }\n", from) + 5);
}
const RealDate = Date;
class FixedDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(TODAY + "T00:00:00"); } }
const names = ["num", "capitalPosition", "stepDue", "txnChecklist", "fmtDate", "addDays", "daysUntil", "fmtMoney", "runCompliance"];
const run = new Function("Date", "DB", "emptyMaster", "esc", "nowISO", names.map(cut).join("\n") + "\nreturn runCompliance;");

const base = () => ({ start: "2026-04-01", investors: 3, capType: "Equity",
  master: { pricePerShare: 100, faceValue: 10, premium: 90, numSecurities: 1000, totalInvestment: 100000, capType: "Equity", investorPAN: "ABCDE1234F",
    bankAccount: "TEST-ACCOUNT-1", capAuthorized: [{ type: "Equity", shares: 50000, fv: 10 }, { type: "Preference", shares: 0, fv: 0 }],
    capPrior: [{ type: "Equity", shares: 10000, fv: 10 }, { type: "Preference", shares: 0, fv: 0 }],
    valuer: { perShare: 95, pan: "FGHIJ5678K", relevantDate: "2026-03-15", reportDate: "2026-04-03" }, dates: {} },
  due: { 2: "2026-04-05", 4: "2026-04-08", 5: "2026-04-08", 6: "2026-04-09", 7: "2026-04-10", 9: "2026-04-11", 10: "2026-04-12", 11: "2026-04-16" } });
const DONE = { boardMeeting: "2026-04-05", specialResolution: "2026-04-28", mgt14Filed: "2026-04-30", offerLetter: "2026-05-02",
  moneyReceipt: "2026-05-05", allotment: "2026-05-08", pas3Filed: "2026-05-15", shareCerts: "2026-06-10" };
const CASES = {
  planned: () => {},
  all_done: (t) => { t.master.dates = { ...DONE }; },
  price_below_valuation: (t) => { t.master.valuer.perShare = 120; },
  no_valuation: (t) => { t.master.valuer = { pan: "", relevantDate: "", reportDate: "" }; },
  premium_wrong: (t) => { t.master.premium = 80; },
  total_wrong: (t) => { t.master.totalInvestment = 99000; },
  too_many_persons: (t) => { t.investors = 201; },
  capital_exceeded: (t) => { t.master.numSecurities = 45000; t.master.totalInvestment = 4500000; },
  preference: (t) => { t.master.capType = "Preference"; t.master.capAuthorized[1] = { type: "Preference", shares: 500, fv: 10 }; t.master.capPrior[1] = { type: "Preference", shares: 100, fv: 10 }; },
  valuation_old: (t) => { t.master.valuer.relevantDate = "2025-12-01"; },
  bad_pans: (t) => { t.master.investorPAN = "ABC"; t.master.valuer.pan = "123"; },
  no_bank: (t) => { t.master.bankAccount = "To be provided"; },
  mgt14_late: (t) => { t.master.dates = { ...DONE, mgt14Filed: "2026-06-10", offerLetter: "" }; },
  pas4_before_mgt14: (t) => { t.master.dates = { ...DONE, offerLetter: "2026-04-29" }; },
  pas4_overdue: (t) => { t.master.dates = { boardMeeting: "2026-04-05" }; },
  allotment_overdue: (t) => { t.master.dates = { ...DONE, moneyReceipt: "2026-04-20", allotment: "", pas3Filed: "", shareCerts: "" }; },
  allotment_pending: (t) => { t.master.dates = { ...DONE, moneyReceipt: "2026-06-20", allotment: "", pas3Filed: "", shareCerts: "" }; },
  pas3_late: (t) => { t.master.dates = { ...DONE, pas3Filed: "2026-05-24" }; },
  pas3_on_last_day: (t) => { t.master.dates = { ...DONE, pas3Filed: "2026-05-23" }; },
  report_after_board: (t) => { t.master.valuer.reportDate = "2026-04-20"; },
  fcgpr_filed: (t) => { t.master.dates = { ...DONE, fcGpr: "2026-06-01" }; },
  fcgpr_late: (t) => { t.master.dates = { ...DONE, fcGpr: "2026-06-20" }; },
  plan_too_slow: (t) => { t.due[10] = "2026-05-30"; },
};
const out = {};
for (const [name, change] of Object.entries(CASES)) {
  const t = base(); change(t); t.id = "t";
  const DB = { checklist: Object.entries(t.due).map(([sno, due]) => ({ txnId: "t", sno, due })) };
  out[name] = { issue: t, client: run(FixedDate, DB, () => ({}), String, () => TODAY)(t).map((f) => [f.level, f.title]) };
}
process.stdout.write(JSON.stringify({ today: TODAY, cases: out }, null, 1) + "\n");
