//Rebuilds the monthly history of a portfolio from its transactions: for every
//finished month since the first transaction, what was owned at the end of the
//month (by replaying the transactions up to then), valued at that day's
//prices. Free of database and network calls, so that it can be tested.
import { replayHolding, HoldingError } from "./holdings.js";
import { computeTotals } from "./performance.js";
import { splitFactorAfter } from "./splits.js";

//Noon UTC on the last day of the month: the same calendar day in Europe and
//on the server.
const monthEnd = (year, month) => new Date(Date.UTC(year, month + 1, 0, 12));
const day = (date) => new Date(date).toISOString().slice(0, 10);

//Month ends from the month of the first date to the month before `now`.
const monthEnds = (first, now) => {
  const ends = [];
  let y = new Date(first).getUTCFullYear();
  let m = new Date(first).getUTCMonth();
  const stopY = now.getUTCFullYear();
  const stopM = now.getUTCMonth();
  while (y < stopY || (y === stopY && m < stopM)) {
    ends.push(monthEnd(y, m));
    m++;
    if (m === 12) {
      m = 0;
      y++;
    }
  }
  return ends;
};

//holdings: [{ key, ticker, isCrypto, opening, since, transactions }]
//  opening: the holding's starting values, counted from `since` on.
//  transactions: the holding's own transactions.
//transactions: all transactions of the portfolio [{ type, date, profit, costInEur, isCrypto }]
//priceInEur(key, "YYYY-MM-DD"): the price at the close of that day, or undefined.
//Returns { history, missing: [{ ticker, day }] }; a holding without a price is
//valued at its cost and reported in missing.
const rebuildHistory = ({ holdings, transactions, priceInEur, now = new Date() }) => {
  const dates = [
    ...transactions.map((t) => t.date),
    ...holdings.filter((h) => h.opening?.sharesAmount > 0).map((h) => h.since),
  ]
    .filter(Boolean)
    .map((d) => new Date(d));
  if (!dates.length) return { history: [], missing: [] };
  const first = new Date(Math.min(...dates));

  const history = [];
  const missing = [];
  for (const end of monthEnds(first, now)) {
    const endDay = day(end);
    const owned = [];
    for (const h of holdings) {
      const counted = h.transactions.filter((t) => day(t.date) <= endDay);
      const hasOpening =
        h.opening?.sharesAmount > 0 && h.since && day(h.since) <= endDay;
      const state = {
        ticker: h.ticker,
        opening: hasOpening
          ? h.opening
          : { sharesAmount: 0, spent: 0, spentInEur: 0, realizedProfit: 0, profit: 0 },
      };
      try {
        replayHolding(state, counted);
      } catch (error) {
        //Sales from before the starting values were entered: use them.
        if (!(error instanceof HoldingError)) throw error;
        state.opening = h.opening;
        try {
          replayHolding(state, counted);
        } catch (again) {
          if (!(again instanceof HoldingError)) throw again;
          continue;
        }
      }
      if (!(state.sharesAmount > 0)) continue;
      //Past prices are adjusted for later splits; the shares owned then are not.
      let price = priceInEur(h.key, endDay) * splitFactorAfter(h.transactions, endDay);
      if (!Number.isFinite(price)) {
        missing.push({ ticker: h.ticker, day: endDay });
        price = state.spentInEur / state.sharesAmount;
      }
      owned.push({
        sharesAmount: state.sharesAmount,
        spentInEur: state.spentInEur,
        priceInEur: price,
        isCrypto: h.isCrypto,
        createdAt: hasOpening ? h.since : undefined,
      });
    }
    const totals = computeTotals({
      holdings: owned,
      transactions: transactions.filter((t) => day(t.date) <= endDay),
      history,
      now: end,
    });
    //Nothing owned and nothing happened yet: no history item.
    if (!owned.length && !history.length) continue;
    history.push({
      date: end,
      year: end.getUTCFullYear(),
      worth: totals.value,
      expenses: totals.expenses,
      worthWithCrypto: totals.valueWithCrypto,
      expensesWithCrypto: totals.expensesWithCrypto,
      yield: totals.totalYield,
      yieldWithDividends: totals.totalYieldWithDividends,
      annualYield: totals.annualYield,
      profit: totals.profit,
      profitWithDividends: totals.profitWithDividends,
      realizedProfit: totals.realizedProfit,
      dividends: totals.dividendsThisYear,
    });
  }
  return { history, missing };
};

export { rebuildHistory, monthEnds };
