import { test } from "node:test";
import assert from "node:assert/strict";
import {
  xirr,
  moneyWeighted,
  periodReturns,
  timeWeighted,
  historyPoints,
} from "../utils/insights.js";

const near = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);

test("xirr of one purchase and its sale a year later", () => {
  near(
    xirr([
      { date: "2023-01-01", amount: -1000 },
      { date: "2024-01-01", amount: 1100 },
    ]),
    0.1
  );
});

test("xirr counts when money was put in", () => {
  //1000 for two years and 1000 for one year, both growing 10% a year.
  const rate = xirr([
    { date: "2021-01-01", amount: -1000 },
    { date: "2022-01-01", amount: -1000 },
    { date: "2023-01-01", amount: 1000 * 1.1 * 1.1 + 1000 * 1.1 },
  ]);
  near(rate, 0.1, 1e-4);
});

test("xirr without money coming back is not known", () => {
  assert.equal(xirr([{ date: "2023-01-01", amount: -1000 }]), null);
});

test("money-weighted return of a sold holding and an open one", () => {
  const now = new Date("2024-01-01T00:00:00Z");
  const result = moneyWeighted({
    now,
    holdings: [
      {
        name: "Sold",
        ticker: "S",
        value: 0,
        transactions: [
          { type: "Buy", date: "2023-01-01", expenseInEur: 1000 },
          { type: "Sell", date: "2024-01-01", expenseInEur: 1200 },
        ],
      },
      {
        name: "Open",
        ticker: "O",
        value: 1100,
        transactions: [{ type: "Buy", date: "2023-01-01", expenseInEur: 1000 }],
      },
    ],
  });
  near(result.holdings[0].result.perYear, 20, 0.01);
  assert.equal(result.holdings[0].isSold, true);
  near(result.holdings[1].result.perYear, 10, 0.01);
  near(result.portfolio.perYear, 15, 0.01);
});

test("dividends count as return", () => {
  const now = new Date("2024-01-01T00:00:00Z");
  const result = moneyWeighted({
    now,
    holdings: [
      {
        name: "D",
        ticker: "D",
        value: 1000,
        transactions: [
          { type: "Buy", date: "2023-01-01", expenseInEur: 1000 },
          { type: "Dividend", date: "2024-01-01", profit: 50 },
        ],
      },
    ],
  });
  near(result.portfolio.perYear, 5, 0.01);
});

test("period return leaves out money put in", () => {
  const points = [
    { date: "2024-01-31", value: 100 },
    { date: "2024-02-29", value: 160 },
  ];
  //50 added at the end of the period: 10 of gain on 100.
  const [r] = periodReturns(points, [{ date: "2024-02-29", amount: 50 }], []);
  near(r, 0.1);
});

test("period return counts money added at the start in full", () => {
  const points = [
    { date: "2024-01-31T00:00:00Z", value: 0 },
    { date: "2024-02-29T00:00:00Z", value: 110 },
  ];
  const [r] = periodReturns(points, [{ date: "2024-01-31T00:00:01Z", amount: 100 }], []);
  near(r, 0.1, 1e-5);
});

test("time-weighted return compared with an index", () => {
  const points = historyPoints(
    [
      { date: "2024-01-31T12:00:00Z", worth: 1000, expenses: 1000 },
      { date: "2024-02-29T12:00:00Z", worth: 2200, expenses: 2000 },
    ],
    { value: 2420, cost: 2000 },
    new Date("2024-03-15T12:00:00Z")
  );
  const prices = { "2023-12-31": 50, "2024-01-31": 50, "2024-02-29": 55, "2024-03-15": 60.5 };
  const result = timeWeighted({
    points,
    transactions: [
      { type: "Buy", date: "2024-01-01T00:00:00Z", expenseInEur: 1000 },
      { type: "Buy", date: "2024-02-01T00:00:00Z", expenseInEur: 1000 },
    ],
    benchmarkOn: (d) => prices[d],
  });
  //January: nothing gained; February: 200 on about 2000; March: 10%.
  assert.equal(result.series.length, 4);
  assert.equal(result.series[2].invested, 2000);
  near(result.benchmarkTotal, 21, 0.01);
  assert.ok(result.total > 19 && result.total < 22, String(result.total));
  assert.equal(result.years[0].year, 2024);
  assert.equal(result.years[0].benchmark, 21);
});

test("history points start before the first transaction", () => {
  const points = historyPoints([], { value: 10, cost: 9 }, new Date("2024-03-15T12:00:00Z"), new Date("2024-01-10T00:00:00Z"));
  assert.equal(points.length, 2);
  assert.ok(points[0].date < new Date("2024-01-01T00:00:00Z"));
});

test("the period of a sold holding ends with its sale", () => {
  const result = moneyWeighted({
    now: new Date("2025-06-01T00:00:00Z"),
    holdings: [
      {
        name: "Sold",
        ticker: "S",
        value: 0,
        transactions: [
          { type: "Buy", date: "2023-01-01T00:00:00Z", expenseInEur: 1000 },
          { type: "Sell", date: "2024-01-01T00:00:00Z", expenseInEur: 1100 },
        ],
      },
    ],
  });
  assert.equal(result.holdings[0].result.days, 365);
  near(result.holdings[0].result.period, 10, 0.01);
});
