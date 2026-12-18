import Portfolio from "../models/portfolioModel.js";
import Asset from "../models/assetModel.js";
import Transaction from "../models/transactionModel.js";

//Returns 0 instead of NaN or Infinity if there is nothing to compare to.
const percentage = (change, base) => (base ? (change / base) * 100 : 0);

const calculateCurrentPortfolio = async (portfolio) => {
  const p = portfolio;

  let value = 0;
  let valueWithCrypto = 0;
  let valuePreviousClose = 0;
  let expense = 0;
  let expenseWithCrypto = 0;
  let annualYield = 0;
  // let annualYieldWithCrypto = 0;

  const currentYear = new Date().getFullYear();

  for (const ass of p.assets) {
    const asset = await Asset.findById(ass.asset);
    if (!Number.isFinite(asset?.priceInEur)) {
      throw new Error(`Price in EUR is missing for ${ass.ticker}`);
    }
    const spentInEur = ass.spentInEur ?? 0;
    let prevPrice;
    if (asset.type !== "Cryptocurrency") {
      // console.log(ass.name + " " + ass.spentInEur);
      value += ass.sharesAmount * asset.priceInEur;
      expense += spentInEur;
      //Previous day value calc
      const currentDate = new Date().toISOString().slice(0, 10); // Extract YYYY-MM-DD part
      if (asset.marketState !== "REGULAR") {
        if (
          !asset.regularMarketTime ||
          asset.regularMarketTime.toISOString().slice(0, 10) < currentDate
        ) {
          //If market is CLOSED and the last timestamp is not from today, then give regular price.
          prevPrice = asset.priceInEur;
        } else {
          //If market is CLOSED and the last timestamp is from today, then give previous close price.
          prevPrice = asset.regularMarketPreviousCloseInEur;
        }
      } else {
        prevPrice = asset.regularMarketPreviousCloseInEur;
      }
      valuePreviousClose += ass.sharesAmount * (prevPrice ?? asset.priceInEur);
    }

    valueWithCrypto += ass.sharesAmount * asset.priceInEur;
    expenseWithCrypto += spentInEur;
  }
  //Need dividends, profitWithDividends
  const transactions = await Transaction.find({ portfolio: p.id });
  const sumByType = (type, field) =>
    transactions
      .filter((t) => t.type === type)
      .reduce(
        (acc, t) => {
          if (t.date.getFullYear() === currentYear) {
            acc.thisYear += t[field] || 0;
          }
          acc.total += t[field] || 0;
          return acc;
        },
        { total: 0, thisYear: 0 }
      );
  const dividendsReceived = sumByType("Dividend", "profit");
  //Profit from sales stays in the totals after a holding is deleted.
  const realized = sumByType("Sell", "profit");
  const soldCost = sumByType("Sell", "costInEur");
  if (p.history.length) {
    // const lastYearHistory = p.history[p.history.length - 2];

    const lastYearHistory = p.history
      .filter((h) => h.year === currentYear - 1)
      .slice(-1)[0];

    //Annual yield calculation taken from https://taavi.golive.ee/investori-kasiraamat/kuidas-arvutada-tootlust/
    if (lastYearHistory) {
      const base =
        lastYearHistory.worth +
        (expense - lastYearHistory.expenses) -
        dividendsReceived.thisYear;
      annualYield = percentage(value + realized.thisYear - base, base);
    }
  }
  const profit = value - expense + realized.total;

  return {
    value: value.toFixed(2),
    valueWithCrypto: valueWithCrypto.toFixed(2),
    valuePreviousClose: valuePreviousClose,
    expense: expense.toFixed(2),
    expenseWithCrypto: expenseWithCrypto.toFixed(2),
    portfolioYield: percentage(profit, expense + soldCost.total).toFixed(2),
    realizedProfit: realized.total.toFixed(2),
    realizedProfitThisYear: realized.thisYear.toFixed(2),
    soldCost: soldCost.total.toFixed(2),
    annualYield: annualYield.toFixed(2),
    profit: profit.toFixed(2),
    dividends: dividendsReceived.total.toFixed(2),
    dividendsThisYear: dividendsReceived.thisYear.toFixed(2),
  };
};

const updatePortfolio = async (portfolio) => {
  const currentDate = new Date();
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const calculations = await calculateCurrentPortfolio(portfolio);

  //Add portfolio totals
  portfolio.performance.value = calculations.value;
  portfolio.performance.expenses = calculations.expense;
  portfolio.performance.dividends = calculations.dividends;
  portfolio.performance.realizedProfit = calculations.realizedProfit;
  portfolio.performance.realizedProfitThisYear =
    calculations.realizedProfitThisYear;
  portfolio.performance.soldCost = calculations.soldCost;
  portfolio.performance.valueWithCrypto = calculations.valueWithCrypto;
  portfolio.performance.expensesWithCrypto = calculations.expenseWithCrypto;
  portfolio.performance.valuePreviousClose = calculations.valuePreviousClose;

  const historyItem = {
    date: currentDate,
    year: year,
    worth: calculations.value,
    expenses: calculations.expense,
    yield: calculations.portfolioYield,
    annualYield: calculations.annualYield,
    profit: calculations.profit,
    realizedProfit: calculations.realizedProfit,
    dividends: calculations.dividendsThisYear,
  };
  const currentMonthItems = portfolio.history.filter((h) => {
    const date = new Date(h.date);
    return date.getFullYear() === year && date.getMonth() === month;
  });
  if (currentMonthItems.length) {
    // Update history with the latest info
    currentMonthItems.forEach((h) => h.set(historyItem));
  } else if (portfolio.assets.length) {
    portfolio.history.push(historyItem);
  }

  // Save the changes to the portfolio document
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
