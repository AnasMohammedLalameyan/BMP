/* Records what the client's own dashboard makes of a few share capital sheets, for tests/ipo/test_ipo_capital.py.
   The client's file is only read: the functions needed are cut out of it and run here.

   node tests/ipo/tools/client_capital.js "<path to the client's app.js>" > tests/ipo/fixtures/client_capital.json */
const fs = require("fs");
const src = fs.readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const part = (a, b) => { const i = src.indexOf("\nfunction " + a + "("), j = src.indexOf("\nfunction " + b + "("); if (i < 0 || j < i) throw new Error(a); return src.slice(i, j); };
const C = new Function("todayISO", [part("capNum", "pickMatrixFile"), part("capOf", "annexHtml"), part("certSlotDefs", "pickCertFile")].join("\n")
  + "\nreturn { parseCapTable, capBuilt, capDefaultBase, capNum, parseCapDate, normName, allotteesFromProse, splitMatrixCell, normName, fillDocumentXml, certSlotDefs, displayName, shareholders };")(() => "2026-06-30");

const FLAT = ["Date of allotment / Transfer", "Nature of allotment / Transfer", "Number of equity shares", "Face value", "Issue price", "Nature of consideration", "Names of allottees", "Cumulative number of equity shares", "Cumulative paid-up capital"];
const NESTED = ["Date of allotment", "Number of equity shares allotted", "Face value", "Issue price", "Nature of allotment", "Nature of consideration", "S. No.", "Shareholders", "No. of Shares", "Cumulative number of shares", "Cumulative paid-up capital"];
const SHEETS = {
  flat: [["Example Industries Limited"], ["A. Equity share capital"], FLAT,
    ["05th September 2014", "Subscription to MoA", 5000, 10, 10, "Cash", "Asha Rao", 5000, 50000], ["05th September 2014", "Subscription to MoA", 5000, 10, 10, "Cash", "Mr. Vikram Rao", 10000, 100000],
    ["31.01.2016", "Preferential allotment", "2,500", "Rs.10/-", 125.5, "Cash", "Allotment has been made to Example Ventures Private Limited.", 12500, 125000],
    ["1-Apr-17", "Transfer", 1000, 10, 50, "Cash", "Asha Rao to Meera Iyer", "", ""], ["2/5/2018", "Gift of shares", 200, 10, "", "Gift", "Vikram Rao to Asha Rao", "", ""],
    ["September 9, 2019", "Buy-back", 500, 10, 130, "Cash", "Example Ventures Pvt. Ltd", 12000, 120000],
    ["10-Oct-2020", "Rights issue", 1514, 100, 300, "Cash", "Ajay Prabhu has been allotted 514 shares, totaling 51,400; Raman S has been allotted 1,000 shares, totaling 1,00,000", 13514, ""],
    ["11-Oct-2021", "Bonus issue", 13514, 10, "", "Bonus", "In the ratio of 1:1", 27028, 270280], ["12-Oct-2021", "Private placement", 100, 10, 500, "Cash", "to Mr. Suresh Kumar", 99999, 270280],
    ["Total", "", 1, "", "", "", "", 27128, ""], ["B. Preference share capital"], ["01-02-2022", "Allotment of CCPS", 700, 100, 1000, "Cash", "Example Ventures Private Limited", 700, 70000]],
  nested: [NESTED, ["", "", "", "", "", "", "S. No.", "Shareholders", "No. of Shares"],
    ["01-01-2010", 300, 10, 10, "Initial subscription", "Cash", 1, "Asha Rao", 100, 300, 3000], ["", "", "", "", "", "", 2, "Vikram Rao", 150], ["", "", "", "", "", "", 3, "Meera Iyer", 50],
    ["02-02-2011", "", "", "", "", "", "", "", ""], ["", 90, 10, 20, "Further issue", "Cash", 1, "Asha Rao", 60, 390, 3900], ["", "", "", "", "", "", 2, "Meera Iyer", 20],
    ["Pursuant to a resolution dated March 5, 2012 the equity shares of ₹10 each were sub-divided into ₹5 each, being 780 shares"],
    ["04-04-2013", 20, 5, 30, "Further issue", "Cash", 1, "Example Ventures LLP", 20, 800, 4000]],
  register: [["Date of transfer", "Name of the transferor", "Name of the transferee", "No. of shares transferred", "Face value", "Transfer price", "Nature of consideration"],
    [41000, "Asha Rao", "Meera Iyer", 10, 10, 25, "Cash"], [41500, "Meera Iyer", "", 5, 10, "", ""]],
};
const out = { sheets: {}, numbers: {}, dates: {}, names: {}, prose: {}, matrix: {} };
for (const [name, rows] of Object.entries(SHEETS)) {
  const p = C.parseCapTable(rows, "Sheet1");
  p.events.forEach((e) => { e.srcFile = "a.xlsx"; e.src = "a"; });
  const eng = { capital: { events: p.events, roles: { "asha rao": "promoter", "vikram rao": "promoter", "meera iyer": "selling" }, aliases: { "asha rao": "Asha Rao (Founder)" }, dilutedBase: 0 } };
  eng.capital.dilutedBase = C.capDefaultBase(C.capBuilt(eng));
  const b = C.capBuilt(eng), t = (x) => x && { cols: x.cols, rows: x.rows.map((r) => ({ kind: r.kind, text: r.text, cells: r.cells, nested: r.nested && { cols: r.nested.cols, rows: r.nested.rows.map((n) => n.cells) } })) };
  out.sheets[name] = { rows, base: eng.capital.dilutedBase, issues: p.issues.filter((i) => i.level !== "info").map((i) => i.row), events: p.events.map((e) => [e.srcRow, e.cls, e.kind, e.dateISO, e.shares, e.name || "", e.from || "", e.to || ""]),
    groups: b.groups.map((g) => [g.kind, g.dateISO, g.shares, g.cumShares, g.cumCapital, !!g.cumMismatch, !!g.allotteeSumMismatch, !!(g.proseRead && g.proseTies)]),
    B: t(b.B), Bpref: t(b.Bpref), C: t(b.C), D: t(b.D), holders: b.holders.map((h) => h.key), placed: b.rec.placed };
}
for (const v of ["1,00,000", "(500)", "Rs.10/-", "₹ 12.50", "nil", "N.A.", "-", "12 shares", "", 5, 2.5, "INR 7"]) out.numbers[JSON.stringify(v)] = C.capNum(v);
for (const v of ["05th September 2014", "31st january 2018", "9-Jul-25", "Sept 3, 2011", "Aug 21, 1980", "13/12/1999", "1.2.03", "12/13/2020", "2014", "x", 41000]) out.dates[JSON.stringify(v)] = C.parseCapDate(v);
for (const v of ["M/s. Example Services Pvt.Ltd", "Example Services Private Limited", "Late Shri Raman Rao", "The Example Co.", "Mr. Prashant M", "Dr. A. B. Rao"]) out.names[v] = C.normName(v);
for (const v of ["Ajay Prabhu has been allotted 514 shares, totaling 51,400; Raman S has been allotted 1,000 shares", "Allotted to Mr. Raman Subramanian of 1,000 shares and to Asha Rao of 20 shares",
  "1,000 shares were allotted to Asha Rao, 50 shares issued to Vikram Rao", "Shares renounced in favour of M/s Example Global Limited", "Bonus in the ratio 1:2", "Allotted to Asha Rao and Vikram Rao"]) out.prose[v] = C.allotteesFromProse(v, 1520);
for (const v of ["1.Satya Rao 2.Venkata Ramana", "Example Auto Private Limited – 51.68% holding by Rohit M", "NA", "Asha Rao (deceased)", "1) Asha Rao, 2) Example & Co.", "Aggregate holding"]) out.matrix[v] = C.splitMatrixCell(v);
process.stdout.write(JSON.stringify(out, null, 1) + "\n");
