import Portfolio from "../models/portfolioModel.js";
import Asset from "../models/assetModel.js";
import Transaction from "../models/transactionModel.js";
import { computeTotals } from "../utils/performance.js";

//Price at the previous close, for the daily change. Like the change shown for
//each asset, this is the change of the last trading day, also on weekends.
const previousPrice = (asset) =>
  asset.regularMarketPreviousCloseInEur ?? asset.priceInEur;

const calculateCurrentPortfolio = async (portfolio, now = new Date()) => {
  const holdings = [];
  for (const holding of portfolio.assets) {
    const asset = await Asset.findById(holding.asset);
    if (!Number.isFinite(asset?.priceInEur)) {
      throw new Error(`Price in EUR is missing for ${holding.ticker}`);
    }
    holdings.push({
      sharesAmount: holding.sharesAmount,
      spentInEur: holding.spentInEur,
      priceInEur: asset.priceInEur,
      previousPriceInEur: previousPrice(asset),
      //Cryptocurrency counts like any other asset in all figures.
      isCrypto: false,
      createdAt: holding.createdAt,
    });
  }
  const transactions = (
    await Transaction.find({ portfolio: portfolio.id }).populate("asset", "type")
  ).map((t) => ({
    type: t.type,
    date: t.date,
    profit: t.profit,
    costInEur: t.costInEur,
    isCrypto: false,
  }));
  return computeTotals({
    holdings,
    transactions,
    history: portfolio.history,
    now,
  });
};

const PERFORMANCE_FIELDS = [
  "value",
  "valuePreviousClose",
  "expenses",
  "valueWithCrypto",
  "expensesWithCrypto",
  "dividends",
  "dividendsThisYear",
  "realizedProfit",
  "realizedProfitThisYear",
  "soldCost",
  "profit",
  "profitWithDividends",
  "totalYield",
  "totalYieldWithDividends",
  "annualYield",
  "investedThisYear",
  "realizedProfitWithCrypto",
  "realizedProfitThisYearWithCrypto",
  "soldCostWithCrypto",
  "profitWithCrypto",
  "profitWithDividendsWithCrypto",
  "totalYieldWithCrypto",
  "totalYieldWithDividendsWithCrypto",
  "annualYieldWithCrypto",
];

const updatePortfolio = async (portfolio) => {
  const currentDate = new Date();
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const totals = await calculateCurrentPortfolio(portfolio, currentDate);

  for (const field of PERFORMANCE_FIELDS) {
    portfolio.performance[field] = totals[field];
  }

  //One history item a month, kept up to date until the month ends.
  const historyItem = {
    date: currentDate,
    year: year,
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
  };
  const currentMonthItems = portfolio.history.filter((h) => {
    const date = new Date(h.date);
    return date.getFullYear() === year && date.getMonth() === month;
  });
  if (currentMonthItems.length) {
    currentMonthItems.forEach((h) => h.set(historyItem));
  } else if (portfolio.assets.length) {
    portfolio.history.push(historyItem);
  }

  await portfolio.save();
};

//Updates run one at a time. Simultaneous updates could otherwise both add a
//history item for the same month.
//Changes to holdings use the same queue.
let queue = Promise.resolve();
const runExclusive = (task) => {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
};
const updatePortfolios = (filter) =>
  runExclusive(async () => {
    try {
      const portfolios = await Portfolio.find(filter);
      for (const portfolio of portfolios) {
        //A problem with one portfolio must not stop updating the others.
        try {
          await updatePortfolio(portfolio);
        } catch (error) {
          console.error(`Portfolio ${portfolio.id} not updated:`, error);
        }
      }
    } catch (error) {
      console.error(error);
    }
  });

const runCalculationsAndUpdatePortfolio = () => updatePortfolios({});
const updateUserPortfolio = (userId) => updatePortfolios({ user: userId });

export {
  runExclusive,
  runCalculationsAndUpdatePortfolio,
  updateUserPortfolio,
  calculateCurrentPortfolio,
};
