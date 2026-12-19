//Reads broker account statements (CSV) into transactions. Free of database
//and network calls, so that it can be tested.
//
//Each row becomes:
//  { line, reference, date: "YYYY-MM-DD", type, ticker, isin, currency,
//    amount (shares), money (in the row's currency), fee, tax, skip }
//money is what the transaction is recorded with: the cost of a Buy including
//its fee, what a Sell brought in after its fee, a Dividend after tax.
//Rows that are not investments (deposits, currency conversions) get a skip
//reason and are not imported.

class StatementError extends Error {}

//CSV with quoted fields ("a ""b"""), commas and line breaks inside quotes.
const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\ufeff/, "");
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((value) => value.trim() !== ""));
};

const number = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    return undefined;
  }
  const parsed = Number(String(value).replace(/\s/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
};

//"16/12/2026 06:46:00" -> "2026-12-16", the day as the statement prints it.
const dayFromDmy = (value) => {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(value).trim());
  if (!match) return undefined;
  const [, d, m, y] = match;
  const day = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day
    ? undefined
    : day;
};

const lightyear = {
  name: "Lightyear",
  columns: ["Date", "Reference", "Ticker", "ISIN", "Type", "Quantity", "CCY", "Price/share", "Gross Amount", "FX Rate", "Fee", "Net Amt.", "Tax Amt."],
  row: (r) => {
    const type = r["Type"].trim();
    const base = {
      reference: r["Reference"].trim() || undefined,
      date: dayFromDmy(r["Date"]),
      type,
      ticker: r["Ticker"].trim(),
      isin: r["ISIN"].trim() || undefined,
      currency: r["CCY"].trim(),
      fee: number(r["Fee"]) || 0,
      tax: number(r["Tax Amt."]) || 0,
    };
    if (!["Buy", "Sell", "Dividend"].includes(type)) {
      return { ...base, skip: `${type || "Unknown"} is not an investment` };
    }
    const gross = number(r["Gross Amount"]);
    const net = number(r["Net Amt."]);
    if (type === "Dividend") {
      return { ...base, money: net ?? gross };
    }
    return {
      ...base,
      amount: number(r["Quantity"]),
      //The cost of a purchase includes its fee; a sale brings in the amount
      //after its fee.
      money: type === "Buy" ? gross : net ?? gross,
    };
  },
};

const FORMATS = [lightyear];

//Problems that make a row impossible to import.
const rowProblem = (row) => {
  if (!row.date) return "Date is missing or invalid";
  if (!row.ticker) return "Ticker is missing";
  if (!row.currency) return "Currency is missing";
  if (!(row.money > 0)) return "Amount is missing or not more than 0";
  if (row.type !== "Dividend" && !(row.amount > 0)) {
    return "Number of shares is missing or not more than 0";
  }
  return undefined;
};

const parseStatement = (text, { maxRows = 5000 } = {}) => {
  if (typeof text !== "string" || !text.trim()) {
    throw new StatementError("The file is empty");
  }
  const [header, ...records] = parseCsv(text);
  const names = header.map((h) => h.trim());
  const format = FORMATS.find((f) =>
    f.columns.every((column) => names.includes(column))
  );
  if (!format) {
    throw new StatementError(
      "This file format is not supported. Use a Lightyear account statement (CSV)."
    );
  }
  if (records.length > maxRows) {
    throw new StatementError(`The file has more than ${maxRows} rows`);
  }
  const rows = records.map((values, index) => {
    const record = Object.fromEntries(names.map((n, i) => [n, values[i] ?? ""]));
    const row = { line: index + 2, ...format.row(record) };
    if (!row.skip) {
      const problem = rowProblem(row);
      if (problem) row.skip = problem;
    }
    return row;
  });
  return { format: format.name, rows };
};

export { parseCsv, parseStatement, dayFromDmy, StatementError };
