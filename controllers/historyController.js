import asyncHandler from "express-async-handler";
import YahooFinance from "yahoo-finance2";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { runExclusive, updateUserPortfolio } from "../scripts/addHistory.js";
import { eurRatesBetween, rateOn } from "../utils/fxRates.js";
import { rebuildHistory } from "../utils/historyRebuild.js";
import { HoldingError, replayHolding } from "../utils/holdings.js";
import {
  missingSplits,
  splitEvents,
  splitTransaction,
} from "../utils/splits.js";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const day = (date) => new Date(date).toISOString().slice(0, 10);

//Daily closing prices in EUR of a ticker since a day, and its splits.
//priceOn gives the price on a day (the last close up to a week before), or
//undefined. Yahoo's prices are adjusted for later splits.
const pricesAndSplits = async (ticker, fromDay) => {
  const result = await yahooFinance.chart(
    ticker,
    {
      period1: new Date(new Date(fromDay) - 10 * 24 * 3600 * 1000),
      interval: "1d",
      events: "split",
    },
    { validateResult: false }
  );
  const splits = splitEvents(result);
  const closes = new Map(
    (result.quotes || [])
      .filter((q) => Number.isFinite(q.close) && q.close > 0)
      .map((q) => [day(q.date), q.close])
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
  if (!closes.size) return { priceOn: () => undefined, splits };
  //The chart's own currency: prices that the app keeps converted (SEK) are
  //in their original currency here.
  const rates = await eurRatesBetween(
    result.meta?.currency || "EUR",
    fromDay,
    day(new Date())
  );
  const priceOn = (onDay) => {
    const close = rateOn(closes, onDay);
    const rate = rates(onDay);
    return close !== undefined && rate !== undefined ? close * rate : undefined;
  };
  return { priceOn, splits };
};

//The first day that counts for a holding: its first transaction, or the day
//its starting values were entered.
const firstDayOf = (holding, transactions) => {
  const dates = transactions.filter((t) => t.type !== "Split").map((t) => t.date);
  if (holding.opening?.sharesAmount > 0 || holding.opening?.sharesAmount === undefined) {
    dates.push(holding.opening?.date || holding.createdAt);
  }
  const valid = dates.filter(Boolean).map((d) => new Date(d));
  return valid.length ? day(new Date(Math.min(...valid))) : null;
};

//Splits count after this day. Starting values entered by hand already are in
//the shares of their day, so only later splits change them.
const splitsFrom = (holding, transactions) => {
  const first = firstDayOf(holding, transactions);
  const since = holding.opening?.date || holding.createdAt;
  return holding.opening?.sharesAmount > 0 && since && day(since) > first
    ? day(since)
    : first;
};

// @desc    Recalculate the monthly history from the transactions
// @Route   POST /api/portfolio/history/rebuild
// @access  Private

const rebuildPortfolioHistory = asyncHandler(async (req, res) => {
  const portfolio = await Portfolio.findOne({ user: req.user.id });
  if (!portfolio) {
    res.status(404);
    throw new Error("Portfolio not found");
  }

  //Prices and splits of every holding.
  const market = new Map();
  const failed = [];
  for (const holding of portfolio.assets) {
    const own = await Transaction.find({ holding: holding._id }).lean();
    const fromDay = firstDayOf(holding, own);
    if (!fromDay) continue;
    try {
      market.set(String(holding._id), await pricesAndSplits(holding.ticker, fromDay));
    } catch (error) {
      failed.push(holding.ticker);
    }
  }

  //Splits not stored yet are added and the holdings recalculated with them.
  let splitsAdded = 0;
  const splitProblems = [];
  await runExclusive(async () => {
    const fresh = await Portfolio.findById(portfolio._id);
    let isChanged = false;
    for (const holding of fresh.assets) {
      const data = market.get(String(holding._id));
      if (!data?.splits.length || holding.opening?.sharesAmount === undefined) continue;
      const linked = await Transaction.find({ holding: holding._id });
      const fromDay = splitsFrom(holding, linked);
      const newSplits = missingSplits(data.splits, linked, fromDay).map(
        (split) =>
          new Transaction(
            splitTransaction({ portfolio: fresh._id, asset: holding.asset, holding: holding._id, split })
          )
      );
      if (!newSplits.length) continue;
      try {
        replayHolding(holding, [...linked, ...newSplits]);
      } catch (error) {
        if (!(error instanceof HoldingError)) throw error;
        splitProblems.push(`${holding.ticker}: ${error.message}`);
        continue;
      }
      for (const t of linked) if (t.isModified()) await t.save();
      for (const t of newSplits) {
        await t.save();
        fresh.transactions.push({ transaction: t._id });
      }
      splitsAdded += newSplits.length;
      isChanged = true;
    }
    if (isChanged) await fresh.save();
  });

  const current = await Portfolio.findById(portfolio._id);
  const all = await Transaction.find({ portfolio: current._id })
    .populate("asset", "type")
    .lean();
  const plain = (t) => ({
    type: t.type,
    date: t.date,
    amount: t.amount,
    expense: t.expense,
    expenseInEur: t.expenseInEur,
    profit: t.profit,
    costInEur: t.costInEur,
    ratio: t.ratio,
    createdAt: t.createdAt,
    isCrypto: t.asset?.type === "Cryptocurrency",
  });

  const holdings = [];
  for (const holding of current.assets) {
    if (!market.has(String(holding._id)) && !failed.includes(holding.ticker)) continue;
    const asset = await Asset.findById(holding.asset);
    holdings.push({
      key: String(holding._id),
      ticker: holding.ticker,
      isCrypto: asset?.type === "Cryptocurrency",
      opening:
        holding.opening?.sharesAmount !== undefined
          ? holding.opening
          : {
              sharesAmount: holding.sharesAmount,
              spent: holding.spent,
              spentInEur: holding.spentInEur,
              realizedProfit: holding.realizedProfit || 0,
              profit: holding.profit || 0,
            },
      since: holding.opening?.date || holding.createdAt,
      //Copies: the replay changes them.
      transactions: all
        .filter((t) => String(t.holding) === String(holding._id))
        .map(plain),
    });
  }

  const { history, missing } = rebuildHistory({
    holdings,
    transactions: all.map(plain),
    priceInEur: (key, onDay) => market.get(key)?.priceOn(onDay),
  });

  await runExclusive(async () => {
    const fresh = await Portfolio.findById(current._id);
    //Finished months are replaced; this month is added by the update below.
    fresh.history = history;
    await fresh.save();
  });
  await updateUserPortfolio(req.user.id);

  res.json({
    months: history.length,
    from: history[0] ? day(history[0].date) : null,
    missing: [...new Set([...failed, ...missing.map((m) => m.ticker)])],
    splitsAdded,
    splitProblems,
  });
});

export { rebuildPortfolioHistory };
