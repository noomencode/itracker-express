import { test } from "node:test";
import assert from "node:assert/strict";
import {
  replayHolding,
  ensureOpening,
  eurRate,
  HoldingError,
} from "../utils/holdings.js";

const holding = (opening = {}) => ({
  ticker: "TEST",
  opening: {
    sharesAmount: 0,
    spent: 0,
    spentInEur: 0,
    realizedProfit: 0,
    profit: 0,
    ...opening,
  },
});
const buy = (date, amount, expense, expenseInEur = expense) => ({
  type: "Buy",
  date: new Date(date),
  amount,
  expense,
  expenseInEur,
});
const sell = (date, amount, expense, expenseInEur = expense) => ({
  type: "Sell",
  date: new Date(date),
  amount,
  expense,
  expenseInEur,
});

test("buys add shares and cost", () => {
  const h = holding();
  replayHolding(h, [buy("2025-01-01", 10, 1000), buy("2025-02-01", 10, 2000)]);
  assert.equal(h.sharesAmount, 20);
  assert.equal(h.spent, 3000);
  assert.equal(h.spentInEur, 3000);
});

test("a sale uses the average cost and stores its profit", () => {
  const h = holding();
  const s = sell("2025-03-01", 5, 900);
  replayHolding(h, [buy("2025-01-01", 10, 1000), buy("2025-02-01", 10, 2000), s]);
  //Average cost 150 a share, 5 sold: cost 750.
  assert.equal(s.costInEur, 750);
  assert.equal(s.profit, 150);
  assert.equal(h.sharesAmount, 15);
  assert.equal(h.spentInEur, 2250);
  assert.equal(h.realizedProfit, 150);
});

test("transactions are applied in date order, whatever order they come in", () => {
  const h = holding();
  const s = sell("2025-03-01", 10, 1500);
  replayHolding(h, [s, buy("2025-01-01", 10, 1000)]);
  assert.equal(s.profit, 500);
  assert.equal(h.sharesAmount, 0);
});

test("selling everything leaves no cost behind", () => {
  const h = holding();
  replayHolding(h, [buy("2025-01-01", 3, 100), sell("2025-02-01", 3, 50)]);
  assert.equal(h.sharesAmount, 0);
  assert.equal(h.spent, 0);
  assert.equal(h.spentInEur, 0);
  assert.equal(h.realizedProfit, -50);
});

test("cannot sell more than owned at that date", () => {
  const h = holding();
  assert.throws(
    () =>
      replayHolding(h, [sell("2025-01-01", 5, 500), buy("2025-02-01", 10, 1000)]),
    HoldingError
  );
});

test("profit is in EUR, using the EUR amounts of the purchase and sale", () => {
  const h = holding();
  //Bought for 1000 USD = 900 EUR, sold for 1000 USD = 950 EUR: currency gain.
  const s = sell("2025-02-01", 10, 1000, 950);
  replayHolding(h, [buy("2025-01-01", 10, 1000, 900), s]);
  assert.equal(s.profit, 50);
});

test("transactions start from the opening values", () => {
  const h = holding({ sharesAmount: 10, spent: 1000, spentInEur: 1000, profit: 5 });
  replayHolding(h, [
    { type: "Dividend", date: new Date("2025-01-01"), profit: 7 },
  ]);
  assert.equal(h.sharesAmount, 10);
  assert.equal(h.profit, 12);
});

test("older holdings get their opening from current values", () => {
  const h = { sharesAmount: 4, spent: 400, realizedProfit: 0, profit: 0 };
  ensureOpening(h, { currency: "USD", price: 100, priceInEur: 90 });
  assert.equal(h.opening.spentInEur, 360);
});

test("exchange rate to EUR comes from the asset's two prices", () => {
  assert.equal(eurRate({ currency: "EUR" }), 1);
  assert.equal(eurRate({ currency: "USD", price: 100, priceInEur: 90 }), 0.9);
  assert.equal(eurRate({ currency: "USD", price: 0, priceInEur: 0 }), undefined);
});
