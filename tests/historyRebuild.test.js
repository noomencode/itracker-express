import { test } from "node:test";
import assert from "node:assert/strict";
import { rebuildHistory, monthEnds } from "../utils/historyRebuild.js";

const zero = { sharesAmount: 0, spent: 0, spentInEur: 0, realizedProfit: 0, profit: 0 };

test("month ends up to the month before now", () => {
  const ends = monthEnds(new Date("2025-11-20"), new Date("2026-02-03T10:00:00Z"));
  assert.deepEqual(
    ends.map((d) => d.toISOString().slice(0, 10)),
    ["2025-11-30", "2025-12-31", "2026-01-31"]
  );
});

test("history is rebuilt from transactions and past prices", () => {
  const buy = { type: "Buy", date: new Date("2025-01-15"), amount: 10, expense: 1000, expenseInEur: 1000 };
  const sell = { type: "Sell", date: new Date("2025-03-10"), amount: 5, expense: 650, expenseInEur: 650 };
  const dividend = { type: "Dividend", date: new Date("2025-12-05"), profit: 20 };
  const holding = { key: "A", ticker: "A", isCrypto: false, opening: zero, transactions: [buy, sell] };
  //110 at the end of January 2025, 120 after, 132 at the end of January 2026.
  const priceInEur = (key, day) => (day < "2025-02-01" ? 110 : day < "2026-01-01" ? 120 : 132);
  const { history, missing } = rebuildHistory({
    holdings: [holding],
    transactions: [
      { ...buy },
      { ...sell, profit: 150, costInEur: 500 },
      dividend,
    ],
    priceInEur,
    now: new Date("2026-02-10T10:00:00Z"),
  });
  assert.deepEqual(missing, []);
  assert.equal(history.length, 13);
  const at = (d) => history.find((h) => h.date.toISOString().startsWith(d));
  assert.equal(at("2025-01-31").worth, 1100);
  assert.equal(at("2025-01-31").expenses, 1000);
  assert.equal(at("2025-03-31").worth, 600);
  assert.equal(at("2025-03-31").expenses, 500);
  assert.equal(at("2025-03-31").realizedProfit, 150);
  //2025: gain 600 - 500 + 150 + 20 = 270 on 1000 put in.
  assert.equal(at("2025-12-31").annualYield, 27);
  assert.equal(at("2025-12-31").dividends, 20);
  //2026 starts from December 2025: 660 against 600.
  assert.equal(at("2026-01-31").annualYield, 10);
  assert.equal(at("2026-01-31").dividends, 0);
});

test("a holding without a price is valued at its cost and reported", () => {
  const buy = { type: "Buy", date: new Date("2025-01-15"), amount: 2, expense: 50, expenseInEur: 50 };
  const { history, missing } = rebuildHistory({
    holdings: [{ key: "X", ticker: "X", opening: zero, transactions: [buy] }],
    transactions: [buy],
    priceInEur: () => undefined,
    now: new Date("2025-02-10"),
  });
  assert.equal(history[0].worth, 50);
  assert.deepEqual(missing, [{ ticker: "X", day: "2025-01-31" }]);
});

test("starting values entered by hand count from their date", () => {
  const { history } = rebuildHistory({
    holdings: [
      {
        key: "B",
        ticker: "B",
        opening: { ...zero, sharesAmount: 4, spent: 400, spentInEur: 400 },
        since: new Date("2025-02-20"),
        transactions: [],
      },
    ],
    transactions: [],
    priceInEur: () => 150,
    now: new Date("2025-04-02"),
  });
  assert.deepEqual(
    history.map((h) => [h.date.toISOString().slice(0, 10), h.worth]),
    [["2025-02-28", 600], ["2025-03-31", 600]]
  );
});
