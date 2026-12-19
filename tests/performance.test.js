import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTotals } from "../utils/performance.js";

const now = new Date("2026-06-15T12:00:00Z");
const stock = (sharesAmount, spentInEur, priceInEur, extra = {}) => ({
  sharesAmount,
  spentInEur,
  priceInEur,
  previousPriceInEur: priceInEur,
  isCrypto: false,
  ...extra,
});
const decemberItem = (worth, expenses, extra = {}) => ({
  date: new Date("2025-12-20"),
  worth,
  expenses,
  ...extra,
});

test("value, expenses and profit of holdings", () => {
  const t = computeTotals({
    holdings: [stock(10, 1000, 120), stock(5, 500, 90)],
    transactions: [],
    now,
  });
  assert.equal(t.value, 1650);
  assert.equal(t.expenses, 1500);
  assert.equal(t.profit, 150);
  assert.equal(t.totalYield, 10);
});

test("profit from sales and dividends are part of the return", () => {
  const t = computeTotals({
    holdings: [stock(6, 600, 120)],
    transactions: [
      { type: "Sell", date: new Date("2026-03-01"), profit: 100, costInEur: 400 },
      { type: "Dividend", date: new Date("2026-04-01"), profit: 20 },
      { type: "Dividend", date: new Date("2025-04-01"), profit: 30 },
    ],
    now,
  });
  assert.equal(t.realizedProfit, 100);
  assert.equal(t.soldCost, 400);
  //720 - 600 + 100
  assert.equal(t.profit, 220);
  assert.equal(t.profitWithDividends, 270);
  //Compared to everything invested: 600 still held + 400 sold.
  assert.equal(t.totalYield, 22);
  assert.equal(t.totalYieldWithDividends, 27);
  assert.equal(t.dividends, 50);
  assert.equal(t.dividendsThisYear, 20);
});

test("crypto is left out of the default totals, also its sales", () => {
  const t = computeTotals({
    holdings: [stock(1, 100, 110), stock(1, 100, 300, { isCrypto: true })],
    transactions: [
      { type: "Sell", date: now, profit: 50, costInEur: 50, isCrypto: true },
    ],
    now,
  });
  assert.equal(t.value, 110);
  assert.equal(t.realizedProfit, 0);
  assert.equal(t.profit, 10);
  assert.equal(t.valueWithCrypto, 410);
  assert.equal(t.realizedProfitWithCrypto, 50);
  assert.equal(t.profitWithCrypto, 260);
});

test("annual return without trades: value change and dividends", () => {
  const t = computeTotals({
    holdings: [stock(10, 1000, 110)],
    transactions: [{ type: "Dividend", date: now, profit: 50 }],
    history: [decemberItem(1000, 1000)],
    now,
  });
  //100 price gain + 50 dividends on 1000.
  assert.equal(t.annualYield, 15);
});

test("annual return: money added this year is not a gain", () => {
  const t = computeTotals({
    holdings: [stock(15, 1500, 110)],
    transactions: [],
    history: [decemberItem(1000, 1000)],
    now,
  });
  //Value 1650, of which 500 was added. Gain 150 on 1000 + 500.
  assert.equal(t.annualYield, 10);
});

test("annual return: selling does not change the gain", () => {
  //Started the year with 10 shares worth 1000 (cost 1000), sold 5 for 600.
  const t = computeTotals({
    holdings: [stock(5, 500, 120)],
    transactions: [
      { type: "Sell", date: now, profit: 100, costInEur: 500 },
    ],
    history: [decemberItem(1000, 1000)],
    now,
  });
  //Shares went from 100 to 120: gain 200 (100 sold, 100 still held).
  assert.equal(t.annualYield, 20);
});

test("annual return of a portfolio started this year", () => {
  const t = computeTotals({
    holdings: [stock(10, 1000, 105)],
    transactions: [],
    history: [{ date: new Date("2026-02-01"), worth: 1000, expenses: 1000 }],
    now,
  });
  assert.equal(t.annualYield, 5);
});

test("annual return starts from the last value before this year", () => {
  //No item from December: the latest earlier one is used.
  const t = computeTotals({
    holdings: [stock(10, 1000, 110)],
    transactions: [],
    history: [
      { date: new Date("2025-03-01"), worth: 900, expenses: 1000 },
      { date: new Date("2025-09-01"), worth: 1000, expenses: 1000 },
    ],
    now,
  });
  assert.equal(t.annualYield, 10);
});

test("annual return with crypto is unknown for older history", () => {
  const withCrypto = computeTotals({
    holdings: [stock(10, 1000, 105)],
    transactions: [],
    //Old items have no value with crypto.
    history: [decemberItem(1000, 1000)],
    now,
  });
  assert.equal(withCrypto.annualYield, 5);
  assert.equal(withCrypto.annualYieldWithCrypto, null);
});

test("daily change uses the previous close", () => {
  const t = computeTotals({
    holdings: [stock(10, 1000, 110, { previousPriceInEur: 100 })],
    transactions: [],
    now,
  });
  assert.equal(t.value, 1100);
  assert.equal(t.valuePreviousClose, 1000);
});

test("nothing invested gives 0 %, not NaN", () => {
  const t = computeTotals({ holdings: [], transactions: [], now });
  assert.equal(t.totalYield, 0);
  assert.equal(t.annualYield, 0);
});

test("money invested this year counts sold purchases too", () => {
  //Started with 1000, bought 500 more, then sold shares that cost 300.
  const t = computeTotals({
    holdings: [stock(12, 1200, 100)],
    transactions: [{ type: "Sell", date: now, profit: 30, costInEur: 300 }],
    history: [decemberItem(1000, 1000)],
    now,
  });
  assert.equal(t.investedThisYear, 500);
});

test("annual return is unknown when older purchases have no start value", () => {
  const t = computeTotals({
    holdings: [stock(10, 1000, 120)],
    transactions: [
      { type: "Buy", date: new Date("2024-05-01"), expenseInEur: 1000 },
    ],
    history: [],
    now,
  });
  assert.equal(t.annualYield, null);
  assert.equal(t.investedThisYear, null);
  //The total return does not need it.
  assert.equal(t.totalYield, 20);
});
