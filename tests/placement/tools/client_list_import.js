/* Records which field, heading row and data rows the client's own list import finds, for tests/placement/test_placement_import.py.
   node tests/placement/tools/client_list_import.js "<path to the client's app.js>" > tests/placement/fixtures/client_list_import.json */
const fs = require("fs");
const src = fs.readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n");
const cut = (start) => { const a = src.indexOf(start); if (a < 0) throw new Error(start); return src.slice(a, src.indexOf("\n  }", a) + 4) + (start.startsWith("const") ? ";" : ""); };
const { F, pick, auto, rows } = new Function(["const LIST_FIELDS", "function pickGrid", "function autoMapColumns", "function dataRowsOf"].map(cut).join("\n")
  + "\nreturn {F: LIST_FIELDS.allottees, pick: pickGrid, auto: autoMapColumns, rows: dataRowsOf};")();

const HEADINGS = ["Sr. No.", "Name of Allottee", "Name", "Shareholder Name", "Name of the Investor", "Father's / Husband's Name", "PAN", "PAN / Passport", "CIN", "Address", "City", "Pin Code",
  "Bank Address", "Mobile No.", "Contact No", "E-mail ID", "Email", "Occupation", "Nationality", "Folio No.", "DP ID", "Client ID", "Status", "Category", "Nature of holder", "Date of Allotment",
  "No. of Shares", "No. of securities allotted", "Shares", "Quantity", "Nominal Value", "Face value per share", "Premium per share", "Premium", "Amount to be paid", "Distinctive No. From", "Distinctive No. To",
  "Whether allotment made in cash", "% of post issue holding", "Remarks"];
const GRIDS = {
  plain: [["Name", "PAN", "No. of shares"], ["A One", "ABCDE1234F", "10"], ["B Two", "", "20"]],
  titled: [["Example Private Limited"], ["List of allottees", "", ""], ["Sr", "Name of Allottee", "PAN", "No. of Shares"], ["1", "A One", "ABCDE1234F", "10"], ["", "", "", ""], ["2", "B Two", "", "20"], ["Total", "", "", "30"], ["9", "After Total", "", "1"]],
  sections: [["Name", "E-mail"], ["A One", "a@example.com"], ["TABLE B", ""], ["C Three", "c@example.com"]],
};
const out = { headings: {}, grids: {} };
HEADINGS.forEach((h) => { out.headings[h] = auto([h], F)[0]; });
Object.entries(GRIDS).forEach(([k, g]) => { const p = pick([[["x"]], g], F), map = auto(g[p.headerIdx], F); out.grids[k] = { grid: g, header: p.headerIdx, names: rows(g, p.headerIdx, map.indexOf("name")).map((r) => r[map.indexOf("name")]) }; });
console.log(JSON.stringify(out, null, 1));
