/* Records the documents the client's own generators draft for a few issues, for tests/placement/test_placement_documents.py.
   The client's file is only read: the functions needed are cut out of it and run here with a fixed "today".

   node tests/placement/tools/client_documents.js "<path to the client's app.js>" > tests/placement/fixtures/client_documents.json */
const fs = require("fs");
const src = fs.readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const TODAY = "2026-06-30";
function cut(name) {
  const from = src.search(new RegExp(`^  function ${name}\\(`, "m"));
  if (from < 0) throw new Error("not found: " + name);
  const line = src.slice(from, src.indexOf("\n", from));
  return /\}\s*$/.test(line) ? line : src.slice(from, src.indexOf("\n  }\n", from) + 5);
}
const DOCS = { pas4: "genPAS4", covering_letter: "genCoveringLetter", board_offer: "genBoardOffer", egm_notice: "genEGMNotice", board_allotment: "genBoardAllotment",
  pas5: "genPAS5", allottee_list: "genListAllottees", capital_statement: "genShareholding", mgt1: "genMGT1" };
const names = ["num", "capitalPosition", "fyOf", "inWords", "emptyMaster", "fmtDate", "fmtMoney", "masterValues", ...Object.values(DOCS)];
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const G = new Function("esc", "nowISO", "userName", names.map(cut).join("\n") + `\nreturn { emptyMaster, ${Object.values(DOCS).join(", ")} };`)(esc, () => TODAY, () => "");

const person = { name: "Asha <Rao> & Co", address: "4 Lake Road, Mysuru", email: "asha@example.com", pan: "ABCDE1234F", phone: "9000000001", fatherSpouse: "K. Rao", occupation: "Business",
  nationality: "Indian", cls: "Equity", numSecurities: 1000, faceValue: 10, premium: 90, amount: 100000, pctPost: "9.0909" };
function issue(change) {
  const m = { ...G.emptyMaster(), regdOffice: "12 MG Road, Bengaluru", proposedIssue: "Equity Shares", numSecurities: 1000, capType: "Equity", pricePerShare: 100, faceValue: 10,
    premium: 90, totalInvestment: 100000, investorName: person.name, investorAddress: person.address, investorEmail: person.email, investorPAN: person.pan, bankAccount: "TEST-1", authCapital: 500000,
    email: "cs@example.com", website: "example.com", contact: "080-1", incorporationDate: "2015-04-09", business: "Software", serialNo: "7", applicationNo: "A-1", securityTerms: "Rank pari passu",
    premiumPre: 0, premiumPost: 90000, bank: { acctNo: "TEST-1", swift: "TESTSWFT", name: "Test Bank", branch: "Bengaluru", ifsc: "TEST0000001", micr: "560000001" },
    officer: { name: "S. Officer", designation: "Company Secretary", address: "12 MG Road", phone: "080-2", email: "so@example.com" },
    directors: [{ name: "Anil Sharma", designation: "Managing Director", address: "1 Park Street", din: "01234567", occupation: "Business" }],
    shareholders: [{ cls: "Equity", category: "Promoter", preShares: 10000, prePct: "100", postShares: 10000, postPct: "90.91" }, { cls: "Equity", category: "Proposed allottees", preShares: 0, prePct: "0", postShares: 1000, postPct: "9.09" }],
    members: [{ cls: "Equity", folio: "1", name: "Founder", address: "1 Park Street", status: "Promoter", pan: "FGHIJ5678K", dateBecomingMember: "2015-04-09", sharesHeld: 10000, nominalValue: 10, distFrom: "1", distTo: "10000" }],
    allottees: [{ ...person }], capAuthorized: [{ type: "Equity", shares: 50000, fv: 10 }, { type: "Preference", shares: 0, fv: 0 }], capPrior: [{ type: "Equity", shares: 10000, fv: 10 }, { type: "Preference", shares: 0, fv: 0 }],
    valuer: { name: "V. Valuer", ibbi: "IBBI/1", pan: "KLMNO1234P", method: "Discounted Cash Flow method", reportDate: "2026-04-03", relevantDate: "2026-03-15", perShare: 95 },
    dates: { boardMeeting: "2026-04-05", specialResolution: "2026-04-28", allotment: "2026-05-08" } };
  const t = { id: "t", company: "TEST PRIVATE LIMITED", cin: "U72200KA2015PTC000001", securityType: "Equity Shares", start: "2026-04-01", master: m };
  change(t);
  return t;
}
const CASES = { full: () => {}, crores: (t) => { t.master.numSecurities = 1234567; t.master.totalInvestment = 123456700; Object.assign(t.master.allottees[0], { numSecurities: 1234567, amount: 123456700 }); },
  empty: (t) => { t.master = { ...G.emptyMaster(), capType: "Equity", proposedIssue: "Equity Shares" }; t.cin = ""; } };
const out = {};
for (const [name, change] of Object.entries(CASES)) {
  const t = issue(change), who = t.master.allottees[0];
  out[name] = { issue: t, documents: Object.fromEntries(Object.entries(DOCS).map(([k, fn]) => [k, G[fn](t, who)])) };
}
process.stdout.write(JSON.stringify({ today: TODAY, cases: out }, null, 1) + "\n");
