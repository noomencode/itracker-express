import asyncHandler from "express-async-handler";
import YahooFinance from "yahoo-finance2";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { runExclusive, updateUserPortfolio } from "../scripts/addHistory.js";
import { eurRatesBetween, rateOn } from "../utils/fxRates.js";
import { rebuildHistory } from "../utils/historyRebuild.js";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const day = (date) => new Date(date).toISOString().slice(0, 10);

//Daily closing prices in EUR of a ticker since a day. Returns a function that
//gives the price on a day (the last close up to a week before), or undefined.
const pricesInEur = async (ticker, fromDay) => {
  const result = await yahooFinance.chart(
    ticker,
    { period1: new Date(new Date(fromDay) - 10 * 24 * 3600 * 1000), interval: "1d" },
    { validateResult: false }
  );
  const closes = new Map(
    (result.quotes || [])
      .filter((q) => Number.isFinite(q.close) && q.close > 0)
      .map((q) => [day(q.date), q.close])
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
  if (!closes.size) return () => undefined;
  //The chart's own currency: prices that the app keeps converted (SEK) are
  //in their original currency here.
  const rates = await eurRatesBetween(
    result.meta?.currency || "EUR",
    fromDay,
    day(new Date())
  );
  return (onDay) => {
    const close = rateOn(closes, onDay);
    const rate = rates(onDay);
    return close !== undefined && rate !== undefined ? close * rate : undefined;
  };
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
  const all = await Transaction.find({ portfolio: portfolio._id })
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
    createdAt: t.createdAt,
    isCrypto: t.asset?.type === "Cryptocurrency",
  });

  const holdings = [];
  const prices = new Map();
  const failed = [];
  for (const holding of portfolio.assets) {
    const asset = await Asset.findById(holding.asset);
    const own = all.filter((t) => String(t.holding) === String(holding._id));
    const since = holding.opening?.date || holding.createdAt;
    const dates = [...own.map((t) => t.date), since].filter(Boolean);
    if (!dates.length) continue;
    const fromDay = day(new Date(Math.min(...dates.map((d) => new Date(d)))));
    try {
      prices.set(String(holding._id), await pricesInEur(holding.ticker, fromDay));
    } catch (error) {
      failed.push(holding.ticker);
      prices.set(String(holding._id), () => undefined);
    }
    holdings.push({
      key: String(holding._id),
      ticker: holding.ticker,
      isCrypto: asset?.type === "Cryptocurrency",
      opening: holding.opening?.sharesAmount !== undefined
        ? holding.opening
        : { sharesAmount: holding.sharesAmount, spent: holding.spent, spentInEur: holding.spentInEur, realizedProfit: holding.realizedProfit || 0, profit: holding.profit || 0 },
      since,
      //Copies: the replay changes them.
      transactions: own.map(plain),
    });
  }

  const { history, missing } = rebuildHistory({
    holdings: holdings.map((h) => ({
      ...h,
      transactions: h.transactions.map((t) => ({ ...t })),
    })),
    transactions: all.map(plain),
    priceInEur: (key, onDay) => prices.get(key)(onDay),
  });

  await runExclusive(async () => {
    const fresh = await Portfolio.findById(portfolio._id);
    //Finished months are replaced; this month is added by the update below.
    fresh.history = history;
    await fresh.save();
  });
  await updateUserPortfolio(req.user.id);

  const missingTickers = [...new Set([...failed, ...missing.map((m) => m.ticker)])];
  res.json({
    months: history.length,
    from: history[0] ? day(history[0].date) : null,
    missing: missingTickers,
  });
});

export { rebuildPortfolioHistory };
