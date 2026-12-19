import asyncHandler from "express-async-handler";
import YahooFinance from "yahoo-finance2";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { runExclusive } from "../scripts/addHistory.js";
import { eurRatesBetween, rateOn } from "../utils/fxRates.js";
import { historyPoints, moneyWeighted, timeWeighted } from "../utils/insights.js";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const DAY = 24 * 3600 * 1000;
const day = (date) => new Date(date).toISOString().slice(0, 10);

//Index funds to compare with. Accumulating funds in EUR, so their price
//already includes dividends and needs no exchange rate.
const BENCHMARKS = {
  "IWDA.AS": "MSCI World",
  "SXR8.DE": "S&P 500",
  "SXRV.DE": "Nasdaq-100",
  "EXSA.DE": "STOXX Europe 600",
};
const DEFAULT_BENCHMARK = "IWDA.AS";

//Prices of an index in EUR since a day, kept for a few hours.
const benchmarkCache = new Map();
const CACHE_TIME = 6 * 3600 * 1000;

const benchmarkPrices = async (symbol, fromDay) => {
  const key = `${symbol}|${fromDay}`;
  const cached = benchmarkCache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TIME) return cached.priceOn;
  const result = await yahooFinance.chart(
    symbol,
    { period1: new Date(new Date(fromDay) - 10 * DAY), interval: "1d" },
    { validateResult: false }
  );
  //Adjusted for dividends, in case the fund pays them out.
  const closes = new Map(
    (result.quotes || [])
      .map((q) => [day(q.date), Number.isFinite(q.adjclose) ? q.adjclose : q.close])
      .filter(([, close]) => Number.isFinite(close) && close > 0)
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
  const rates = await eurRatesBetween(result.meta?.currency || "EUR", fromDay, day(new Date()));
  const priceOn = (onDay) => {
    const close = rateOn(closes, onDay);
    const rate = rates(onDay);
    return close !== undefined && rate !== undefined ? close * rate : undefined;
  };
  if (benchmarkCache.size > 50) benchmarkCache.clear();
  benchmarkCache.set(key, { time: Date.now(), priceOn });
  return priceOn;
};

// @desc    Return figures: money-weighted, time-weighted compared with an
//          index, and the money put in over time
// @Route   GET /api/portfolio/insights?benchmark=IWDA.AS
// @access  Private

const getInsights = asyncHandler(async (req, res) => {
  const symbol = BENCHMARKS[req.query.benchmark] ? req.query.benchmark : DEFAULT_BENCHMARK;
  const portfolio = await Portfolio.findOne({ user: req.user.id }).populate("assets.asset");
  if (!portfolio) {
    res.status(404);
    throw new Error("Portfolio not found");
  }
  const now = new Date();
  const transactions = await Transaction.find({ portfolio: portfolio._id })
    .populate("asset", "type")
    .lean();
  //Cryptocurrency is left out, like in the portfolio's main figures.
  const isCrypto = (asset) => asset?.type === "Cryptocurrency";
  const counted = transactions.filter((t) => !isCrypto(t.asset));

  const holdings = portfolio.assets
    .filter((h) => !isCrypto(h.asset))
    .map((h) => ({
      name: h.name,
      ticker: h.ticker,
      value: (h.sharesAmount || 0) * (h.asset?.priceInEur || 0),
      opening: h.opening,
      since: h.opening?.date || h.createdAt,
      transactions: counted.filter((t) => String(t.holding) === String(h._id)),
    }));
  //Starting values entered by hand count as money put in on their day.
  const openings = holdings
    .filter((h) => h.opening?.sharesAmount > 0 && h.opening.spentInEur > 0 && h.since)
    .map((h) => ({ date: h.since, amount: h.opening.spentInEur }));

  const flowDates = [...counted.map((t) => t.date), ...openings.map((o) => o.date)]
    .filter(Boolean)
    .map((d) => new Date(d).getTime());
  const firstFlow = flowDates.length ? new Date(Math.min(...flowDates)) : null;
  const points = historyPoints(
    portfolio.history || [],
    { value: portfolio.performance?.value, cost: portfolio.performance?.expenses },
    now,
    firstFlow
  );

  let benchmarkOn = null;
  let benchmarkError = null;
  try {
    benchmarkOn = await benchmarkPrices(symbol, day(points[0].date));
  } catch (error) {
    benchmarkError = "The index prices could not be loaded right now.";
  }

  const timeWeightedResult = timeWeighted({
    points,
    transactions: counted,
    openings,
    benchmarkOn,
  });
  const moneyWeightedResult = moneyWeighted({ holdings, now });

  res.json({
    benchmark: { symbol, name: BENCHMARKS[symbol], error: benchmarkError },
    benchmarks: Object.entries(BENCHMARKS).map(([value, name]) => ({ value, name })),
    ...timeWeightedResult,
    moneyWeighted: moneyWeightedResult,
  });
});

//The groups that holdings can be described with.
const TARGET_GROUPS = ["Speculation", "Dividend", "Value", "Index", "N/A"];

// @desc    Set the target allocation by the description of holdings
// @Route   PUT /api/portfolio/targets
// @access  Private

const saveTargets = asyncHandler(async (req, res) => {
  const given = Array.isArray(req.body.targets) ? req.body.targets : null;
  if (!given || given.length > TARGET_GROUPS.length) {
    res.status(400);
    throw new Error("Targets are invalid");
  }
  const targets = [];
  for (const item of given) {
    const group = String(item?.group ?? "");
    const percent = Number(item?.percent);
    if (!TARGET_GROUPS.includes(group) || targets.some((t) => t.group === group)) {
      res.status(400);
      throw new Error("Targets are invalid");
    }
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      res.status(400);
      throw new Error("Each target must be between 0 and 100 %");
    }
    if (percent > 0) targets.push({ group, percent: Math.round(percent * 10) / 10 });
  }
  const sum = targets.reduce((total, t) => total + t.percent, 0);
  if (targets.length && Math.abs(sum - 100) > 0.5) {
    res.status(400);
    throw new Error("Targets must add up to 100 %");
  }
  await runExclusive(async () => {
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    if (!portfolio) {
      res.status(404);
      throw new Error("Portfolio not found");
    }
    portfolio.targets = targets;
    await portfolio.save();
  });
  res.status(201).json("Targets saved");
});

export { getInsights, saveTargets };
