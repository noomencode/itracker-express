import { test } from "node:test";
import assert from "node:assert/strict";
import { replayHolding } from "../utils/holdings.js";
import { missingSplits, splitEvents, splitFactorAfter } from "../utils/splits.js";
import { rebuildHistory } from "../utils/historyRebuild.js";

const zero = { sharesAmount: 0, spent: 0, spentInEur: 0, realizedProfit: 0, profit: 0 };

test("a split multiplies the shares and keeps the cost", () => {
  const holding = { ticker: "NVDA", opening: zero };
  const sale = { type: "Sell", date: new Date("2026-02-18"), amount: 7.68658973, expenseInEur: 900 };
  replayHolding(holding, [
    { type: "Buy", date: new Date("2024-03-01"), amount: 0.76865897, expense: 600, expenseInEur: 550 },
    { type: "Split", date: new Date("2024-06-10"), ratio: 10 },
    sale,
  ]);
  assert.equal(holding.sharesAmount, 0);
  assert.equal(sale.costInEur, 550);
  assert.equal(sale.profit, 350);
});

test("a split on the day of a purchase comes before it", () => {
  const holding = { ticker: "X", opening: zero };
  replayHolding(holding, [
    { type: "Buy", date: new Date("2024-06-10"), amount: 10, expense: 100, expenseInEur: 100, createdAt: new Date("2024-06-10T10:00:00Z") },
    { type: "Split", date: new Date("2024-06-10"), ratio: 10, createdAt: new Date(0) },
  ]);
  assert.equal(holding.sharesAmount, 10);
});

test("Yahoo splits that are not stored yet, after the first purchase", () => {
  const splits = splitEvents({
    events: {
      splits: [
        { date: new Date("2021-07-20T13:30:00Z"), numerator: 4, denominator: 1 },
        { date: new Date("2024-06-10T13:30:00Z"), numerator: 10, denominator: 1 },
        { date: new Date("2025-01-02T13:30:00Z"), numerator: 1, denominator: 5 },
      ],
    },
  });
  assert.deepEqual(splits.map((s) => s.ratio), [4, 10, 0.2]);
  const existing = [{ type: "Split", date: new Date("2024-06-10T00:00:00Z") }];
  assert.deepEqual(
    missingSplits(splits, existing, "2022-01-01").map((s) => s.day),
    ["2025-01-02"]
  );
});

test("past prices are scaled back for later splits", () => {
  const splits = [
    { type: "Split", date: new Date("2024-06-10"), ratio: 10 },
    { type: "Split", date: new Date("2025-06-10"), ratio: 2 },
  ];
  assert.equal(splitFactorAfter(splits, "2024-05-31"), 20);
  assert.equal(splitFactorAfter(splits, "2024-06-30"), 2);
  assert.equal(splitFactorAfter(splits, "2025-12-31"), 1);
});

test("history values shares bought before a split at the price of the time", () => {
  const buy = { type: "Buy", date: new Date("2024-03-01"), amount: 1, expense: 800, expenseInEur: 800 };
  const split = { type: "Split", date: new Date("2024-06-10"), ratio: 10 };
  //Yahoo's adjusted price: 90 before the split (900 at the time), 100 after.
  const priceInEur = (key, d) => (d < "2024-06-10" ? 90 : 100);
  const { history } = rebuildHistory({
    holdings: [{ key: "N", ticker: "NVDA", opening: zero, transactions: [buy, split] }],
    transactions: [buy, split],
    priceInEur,
    now: new Date("2024-08-05"),
  });
  const at = (d) => history.find((h) => h.date.toISOString().startsWith(d)).worth;
  assert.equal(at("2024-05-31"), 900);
  assert.equal(at("2024-06-30"), 1000);
});
