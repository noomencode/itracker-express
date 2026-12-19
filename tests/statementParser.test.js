import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCsv,
  parseStatement,
  dayFromDmy,
  StatementError,
} from "../utils/statementParser.js";

const header =
  '"Date","Reference","Ticker","ISIN","Type","Quantity","CCY","Price/share","Gross Amount","FX Rate","Fee","Net Amt.","Tax Amt."';
const statement = (...rows) => ["\ufeff" + header, ...rows].join("\r\n") + "\r\n";

test("CSV with quotes, commas and empty lines", () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\n\n1,2,3'), [
    ["a", "b, c", 'd "e"'],
    ["1", "2", "3"],
  ]);
});

test("dates are read as day/month/year", () => {
  assert.equal(dayFromDmy("16/12/2026 06:46:00"), "2026-12-16");
  assert.equal(dayFromDmy("01/02/2026"), "2026-02-01");
  assert.equal(dayFromDmy("31/02/2026"), undefined);
});

test("Lightyear buy: cost includes the fee", () => {
  const { format, rows } = parseStatement(
    statement(
      '"25/11/2026 17:06:22","OR-J8NXEC84LY","NVDA","US67066G1040","Buy","10.467226221","USD","143.209000000","1500.00","","1.00","1499.00",""'
    )
  );
  assert.equal(format, "Lightyear");
  assert.deepEqual(rows[0], {
    line: 2,
    reference: "OR-J8NXEC84LY",
    date: "2026-11-25",
    type: "Buy",
    ticker: "NVDA",
    isin: "US67066G1040",
    currency: "USD",
    fee: 1,
    tax: 0,
    amount: 10.467226221,
    money: 1500,
  });
});

test("Lightyear sale: the amount after the fee", () => {
  const { rows } = parseStatement(
    statement(
      '"14/09/2026 19:46:08","OR-G8JWYXV8ZK","AMD","US0079031078","Sell","24.536268192","USD","495.762500000","12164.16","","1.24","12162.92",""'
    )
  );
  assert.equal(rows[0].money, 12162.92);
  assert.equal(rows[0].amount, 24.536268192);
});

test("Lightyear dividend: the amount after tax", () => {
  const { rows } = parseStatement(
    statement(
      '"16/12/2026 06:46:00","DD-2R8V4CJH73","O","US7561091049","Dividend","","USD","","21.80","","","18.53","3.27"'
    )
  );
  assert.equal(rows[0].money, 18.53);
  assert.equal(rows[0].tax, 3.27);
  assert.equal(rows[0].skip, undefined);
});

test("deposits and conversions are skipped", () => {
  const { rows } = parseStatement(
    statement(
      '"08/12/2026 19:35:31","CN-2V9FG7ESX2","EUR","","Conversion","","EUR","","500.00","1.08650","","500.00",""',
      '"01/12/2026 10:00:00","DP-1","","","Deposit","","EUR","","500.00","","","500.00",""'
    )
  );
  assert.match(rows[0].skip, /Conversion/);
  assert.match(rows[1].skip, /Deposit/);
});

test("rows with missing values are skipped with a reason", () => {
  const { rows } = parseStatement(
    statement(
      '"xx","OR-1","AAPL","","Buy","1","USD","1","1","","0","1",""',
      '"01/12/2026","OR-2","AAPL","","Buy","","USD","1","1","","0","1",""'
    )
  );
  assert.match(rows[0].skip, /Date/);
  assert.match(rows[1].skip, /shares/);
});

test("other files are refused", () => {
  assert.throws(() => parseStatement("a,b\n1,2"), StatementError);
  assert.throws(() => parseStatement(""), StatementError);
});
