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
  let portfolioYield = 0;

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
  portfolioYield = percentage(value - expense, expense);
  //Need dividends, profitWithDividends
  const transactions = await Transaction.find({ portfolio: p.id });
  const dividends = transactions.filter((t) => t.type === "Dividend");
  const dividendsReceived = dividends.reduce(
    (acc, div) => {
      if (div.date.getFullYear() === currentYear) {
        acc.thisYear += div.profit || 0;
      }
      acc.total += div.profit || 0;
      return acc;
    },
    { total: 0, thisYear: 0 }
  );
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
      annualYield = percentage(value - base, base);
    }
  }
  const profit = value - expense;

  return {
    value: value.toFixed(2),
    valueWithCrypto: valueWithCrypto.toFixed(2),
    valuePreviousClose: valuePreviousClose,
    expense: expense.toFixed(2),
    expenseWithCrypto: expenseWithCrypto.toFixed(2),
    portfolioYield: portfolioYield.toFixed(2),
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
let queue = Promise.resolve();
const updatePortfolios = (filter) => {
  queue = queue.then(async () => {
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
  return queue;
};

const runCalculationsAndUpdatePortfolio = () => updatePortfolios({});
const updateUserPortfolio = (userId) => updatePortfolios({ user: userId });

export {
  runCalculationsAndUpdatePortfolio,
  updateUserPortfolio,
  calculateCurrentPortfolio,
};
