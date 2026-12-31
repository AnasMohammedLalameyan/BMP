/* Records what the client's own dashboard reads from a few invented financial statements, for tests/fla/test_fla_statements.py.
   The client's files are only read: its reading functions are cut out of app.js and run here with its own copy of the xlsx library.

   node tests/fla/tools/client_statements.js "<path to the client's app.js>" > tests/fla/fixtures/client_statements.json */
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const XLSX = require(path.resolve(path.dirname(process.argv[2]), "vendor", "xlsx.full.min.js"));
const from = src.indexOf("/* ---- sheet classification"), to = src.indexOf("/* ---- import review wizard");
const C = new Function("XLSX", "var DB={}; function round4(n){return n==null?null:Math.round(n*1e4)/1e4;} function fmt(n){return String(n);}\n" + src.slice(from, to)
  + "\nreturn { classifySheets, extractCandidates, extractForeignOutflow, extractForeignEarnings, extractAssetAdditions, extractShareCapitalBreakdown, extractCCPS, extractFaceValue, extractEquityShareCount, extractRelatedPartyBalances, extractShareholders, extractRetainedEarnings, looksForeign };")(XLSX);

const N = null, two = ["As at 31 March 2026", "As at 31 March 2025"], year = ["For the year ended 31 March 2026", "For the year ended 31 March 2025"];
const books = {
  "Ind AS, rupees": {
    "Balance Sheet": [["Example Industries Private Limited"], ["(Amount in ₹)"], ["Particulars", "Note", ...two], ["ASSETS"], ["Property, plant and equipment", 3, 41000000, 39000000], ["Total assets", N, 98000000, 81000000], ["EQUITY AND LIABILITIES"],
      ["(a) Equity share capital", 11, 15000000, 15000000], ["(b) Other equity", 12, 41234567.89, 30123456.5], ["Total equity", N, 56234567.89, 45123456.5]],
    "Profit and Loss": [["Statement of Profit and Loss"], ["(Amount in ₹)"], ["Particulars", "Note", ...year], ["I. Revenue from operations", 20, 120000000, 100000000], ["II. Other income", 21, 500000, 400000], ["III. Total income", N, 120500000, 100400000],
      ["Cost of materials", 22, 60000000, 52000000], ["Depreciation and amortisation expense", 23, 4500000, 4100000], ["IV. Total expenses", N, 105000000, 91000000], ["V. Profit before tax", N, 15500000, 9400000], ["VI. Tax expense", N, 4388888.61, 2400000],
      ["VII. Profit for the year", N, 11111111.39, 7000000]],
    "Notes": [["Notes to the financial statements"], ["(Amount in ₹)"], ["Particulars", N, "31 March 2026", "31 March 2025"], ["11. Equity share capital"], ["Authorised"], ["20,00,000 equity shares of ₹10 each", N, 20000000, 20000000],
      ["Issued, subscribed and fully paid up"], ["15,00,000 (31 March 2025 - 15,00,000) equity shares of ₹10 each", N, 15000000, 15000000], [N],
      ["Details of shareholders holding more than 5% shares"], ["Name", N, "% of holding", "% of holding"], ["Example Parent GmbH", N, 0.6, 0.55], ["A Resident", N, 0.4, 0.45], [N],
      ["Retained earnings"], ["Balance at the beginning of the year", N, 20000000, 13000000], ["Profit for the year", N, 11111111.39, 7000000], ["Balance as at the end of the year", N, 31111111.39, 20000000], [N],
      ["CIF value of imports"], ["Raw materials", N, 8000000, 7000000], ["Capital goods", N, 1000000, 500000], ["Total", N, 9000000, 7500000], [N],
      ["Earnings in foreign currency"], ["Export of goods", N, 30000000, 20000000], [N], ["Dividend paid on equity", N, 0, 0]] },
  "Schedule III, lakh": {
    "BS": [["Balance Sheet as at March 31, 2026"], ["(₹ in lakhs)"], ["Particulars", "Note", "March 31, 2026", "March 31, 2025"], ["I. EQUITY AND LIABILITIES"], ["Share capital", 1, 250, 200], ["Reserves and surplus", 2, -125.5, 40.25], ["Total assets", N, 900, 800]],
    "PL": [["Statement of Profit and Loss"], ["(₹ in lakhs)"], ["Particulars", "Note", "2025-26", "2024-25"], ["Revenue from operations", 3, 800, 760], ["Total expenses", N, 965.75, 700], ["Loss before tax", N, -165.75, 60], ["Loss for the year", N, -165.75, 45],
      ["Depreciation", 4, 31, 30]],
    "Note 1": [["Notes forming part of accounts"], ["Particulars", N, "March 31, 2026", "March 31, 2025"], ["Share capital"], ["Equity shares of ₹10 each", N, 250, 200], ["Reconciliation of number of equity shares"], [N, N, "March 31, 2026"], [N, N, "Number of shares", "Amount"]],
    "Trial Balance": [["Revenue from operations", N, 1, 2]] },
  "Capital in two kinds": {
    "Balance Sheet": [["(₹ in lakhs)"], ["Particulars", "Note", ...two], ["Equity share capital", 3, 180, 100], ["Instruments entirely equity in nature", 3, 70, 50], ["Other equity", 4, 900, 500], ["Total equity and liabilities", N, 2000, 1500], ["Total assets", N, 2000, 1500]],
    "Statement of Profit and Loss": [["(₹ in lakhs)"], ["Particulars", "Note", ...year], ["Revenue from operations", N, 3000, 2500], ["Total income", N, 3010, 2520], ["Profit before tax", N, 300, 200], ["Profit for the period", N, 225, 150]],
    "Notes 3": [["Notes to the financial statements"], ["Particulars", N, ...two], ["3. Equity share capital"], ["Authorised"], ["Equity shares of ₹10 each", N, 500, 500], ["Issued, subscribed and paid up"], ["Equity shares"], ["17,00,000 equity shares of ₹10 each, fully paid", N, 170, 100],
      ["2,00,000 equity shares of ₹10 each, ₹5 paid", N, 10, N], ["Instruments entirely equity in nature"], ["Series A compulsorily convertible preference shares of ₹100 each", N, 50, 50], ["Series B compulsorily convertible preference shares of ₹100 each", N, 20, N]] },
  "Fixed assets and related parties": {
    "Balance Sheet": [["(₹ in lakhs)"], ["Particulars", "Note", ...two], ["Equity share capital", 3, 100, 100], ["Other equity", 4, 500, 400], ["Total assets", N, 2000, 1500]],
    "Statement of Profit and Loss": [["(₹ in lakhs)"], ["Particulars", "Note", ...year], ["Revenue from operations", N, 3000, 2500], ["Total expenses", N, 2800, 2400], ["Profit before tax", N, 200, 100], ["Profit after tax", N, 150, 75]],
    "Note 5 PPE": [["Notes to the financial statements"], ["Property, plant and equipment: reconciliation of carrying amount"], ["Particulars", "Buildings", "Plant", "Total"], ["Gross carrying amount"], ["As at 1 April", 100, 200, 300], ["Additions", 10, 15, 25], ["As at 31 March", 110, 215, 325],
      ["Additions", 20, 22.5, 42.5], ["Accumulated depreciation"], ["Additions", 1, 2, 3]],
    "Note 30": [["Notes to the financial statements"], ["Related party disclosures"], ["Particulars", "Holding company", N, "Fellow subsidiaries", N], [N, "31 March 2026", "31 March 2025", "31 March 2026", "31 March 2025"], ["Transactions during the year"], ["Purchase of goods", 90, 80, 5, 5],
      ["Balances as at the year end"], ["Trade payables", 55.5, 44, 3, 2], ["Loan taken from holding company", 100, 100, N, N], ["Trade receivables", 12, 9, 1, 1]] },
  "Accounting export": {
    "Balance Sheet": [["Example Services Private Limited"], ["Account", "Account Code", "Total"], ["Assets", N, N], ["  Current Assets", N, 0], ["    Bank", 1001, 400000], ["    Debtors", 1002, 600000], ["Total for Assets", N, 0], ["Liabilities & Equities", N, N], ["  Reserves and surplus", N, 0],
      ["    General reserve", 2001, 150000], ["    Current year earnings", 2002, 250000], ["Total equity", N, 0]],
    "Profit and Loss": [["Account", "Account Code", "Total"], ["Sales", N, 0], ["  Consulting", 3001, 900000], ["  Support", 3002, 300000], ["Gross Profit", N, 1200000], ["Total expenses", N, 700000], ["Net Profit before tax", N, 500000]] },
  "No dates": {
    "Balance Sheet": [["(₹ in lakhs)"], ["Particulars", "Note", "Current", "Previous"], ["Equity share capital", 3, 150, 140], ["Other equity", 4, 220.5, 210], ["Total assets", N, 900, 800]],
    "P&L": [["(₹ in lakhs)"], ["Particulars", "Note", "Current", "Previous"], ["Turnover", 12, 640, 600], ["Total expenditure", N, 600, 580], ["Profit before tax", N, 40, 20], ["Profit after tax", N, 30, 15], ["Number of employees", N, 120, 110]] }
};
const pair = (x) => (x ? [x.cur == null ? null : x.cur.v ?? x.cur, x.prev == null ? null : x.prev.v ?? x.prev] : null), out = {};
for (const [name, sheets] of Object.entries(books)) {
  const wb = XLSX.utils.book_new();
  Object.entries(sheets).forEach(([t, rows]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), t));
  const s = C.classifySheets(wb), found = C.extractCandidates(wb, s, "x.xlsx", {}, {}), split = C.extractShareCapitalBreakdown(wb, s), rp = C.extractRelatedPartyBalances(wb, s);
  out[name] = { sheets, client: { kinds: Object.fromEntries(s.map((x) => [x.name, x.kind])), units: Object.fromEntries(s.filter((x) => /^(bs|pl)$/.test(x.kind)).map((x) => [x.name, x.scale])),
    items: Object.fromEntries(Object.entries(found).map(([k, x]) => [k, pair(x)])), imports: pair(C.extractForeignOutflow(wb, s)), exports: pair(C.extractForeignEarnings(wb, s)), additions: pair(C.extractAssetAdditions(wb, s)),
    split: split && { equity: pair(split.equity), pps: pair(split.pps) }, face: C.extractFaceValue(wb, s), shares: pair(C.extractEquityShareCount(wb, s)), payable: rp && pair(rp.liab), receivable: rp && pair(rp.claims), retained: pair(C.extractRetainedEarnings(wb, s)),
    holders: C.extractShareholders(wb, s).map((h) => [h.name, h.pct, C.looksForeign(h.name)]) } };
}
process.stdout.write(JSON.stringify(out, null, 1));
