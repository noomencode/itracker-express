//Portfolio totals and returns. Everything is in EUR.
//Kept free of database calls, so that it can be tested.
//
//Words used here:
//- value: what the holdings are worth now.
//- expenses: purchase cost of the shares still held.
//- realized: profit from sales (stored on Sell transactions).
//- soldCost: purchase cost of the shares that were sold.
//- dividends: dividends received.
//Returns are calculated twice: without cryptocurrency (the default view) and
//with it.

//Returns 0 instead of NaN or Infinity if there is nothing to compare to.
const percentage = (change, base) => (base > 0 ? (change / base) * 100 : 0);

const round = (value, decimals = 2) =>
  Number.isFinite(value)
    ? Math.round((value + Number.EPSILON) * 10 ** decimals) / 10 ** decimals
    : null;

//Sums a field of the transactions of one type, in total and for one year.
const sumTransactions = (transactions, type, field, year, includeCrypto) =>
  transactions
    .filter((t) => t.type === type && (includeCrypto || !t.isCrypto))
    .reduce(
      (acc, t) => {
        const amount = Number(t[field]) || 0;
        acc.total += amount;
        if (new Date(t.date).getFullYear() === year) acc.thisYear += amount;
        return acc;
      },
      { total: 0, thisYear: 0 }
    );

//The last history item from before this year: the portfolio at the start of
//the year. Usually the December item of last year.
const startOfYear = (history, year) =>
  history
    .filter((h) => new Date(h.date).getFullYear() < year)
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .slice(-1)[0];

//Return for this calendar year, including dividends.
//  gain = value now - value at the start of the year - money put in
//         + profit from sales this year + dividends this year
//Money put in is the change of expenses, plus the cost of what was sold this
//year (selling lowers expenses, but that money was invested this year too).
//The gain is compared to the value at the start of the year plus the money put
//in. Timing within the year is not weighted.
const yearReturn = ({ value, expenses, start, realized, soldCost, dividends }) => {
  const startValue = start?.worth ?? 0;
  const startExpenses = start?.expenses ?? 0;
  const expenseChange = expenses - startExpenses;
  const gain =
    value - startValue - expenseChange + realized.thisYear + dividends.thisYear;
  const base = startValue + Math.max(expenseChange + soldCost.thisYear, 0);
  return percentage(gain, base);
};

const variant = ({ value, expenses, transactions, start, dividends, year, includeCrypto }) => {
  const realized = sumTransactions(transactions, "Sell", "profit", year, includeCrypto);
  const soldCost = sumTransactions(transactions, "Sell", "costInEur", year, includeCrypto);
  const profit = value - expenses + realized.total;
  const invested = expenses + soldCost.total;
  return {
    realized,
    soldCost,
    profit,
    profitWithDividends: profit + dividends.total,
    totalYield: percentage(profit, invested),
    totalYieldWithDividends: percentage(profit + dividends.total, invested),
    //Without a start value the year can only be calculated if the portfolio
    //was started this year.
    annualYield:
      start === null
        ? null
        : yearReturn({ value, expenses, start, realized, soldCost, dividends }),
    //Money put into holdings this year (purchases minus what was sold, plus
    //the cost of what was sold).
    investedThisYear:
      start === null
        ? null
        : expenses - (start?.expenses ?? 0) + soldCost.thisYear,
  };
};

//holdings: [{ sharesAmount, spentInEur, priceInEur, previousPriceInEur, isCrypto, createdAt }]
//transactions: [{ type, date, profit, costInEur, isCrypto }]
//history: [{ date, worth, expenses, worthWithCrypto, expensesWithCrypto }]
const computeTotals = ({ holdings, transactions, history = [], now = new Date() }) => {
  const year = now.getFullYear();
  let value = 0;
  let valuePreviousClose = 0;
  let expenses = 0;
  let valueWithCrypto = 0;
  let expensesWithCrypto = 0;

  for (const h of holdings) {
    const holdingValue = (h.sharesAmount || 0) * h.priceInEur;
    const spent = h.spentInEur || 0;
    if (!h.isCrypto) {
      value += holdingValue;
      expenses += spent;
      valuePreviousClose +=
        (h.sharesAmount || 0) * (h.previousPriceInEur ?? h.priceInEur);
    }
    valueWithCrypto += holdingValue;
    expensesWithCrypto += spent;
  }

  const dividends = sumTransactions(transactions, "Dividend", "profit", year, true);
  const start = startOfYear(history, year);
  //Without a value from before this year, the year's return can only be
  //calculated if everything was bought this year.
  const isOld = (date) => date && new Date(date).getFullYear() < year;
  const startedThisYear =
    !start &&
    !transactions.some((t) => isOld(t.date)) &&
    !holdings.some((h) => isOld(h.createdAt));

  const withoutCrypto = variant({
    value,
    expenses,
    transactions,
    dividends,
    year,
    includeCrypto: false,
    start: start ?? (startedThisYear ? undefined : null),
  });
  //Older history items do not have the value with crypto.
  const cryptoStart =
    start && start.worthWithCrypto !== undefined && start.worthWithCrypto !== null
      ? { worth: start.worthWithCrypto, expenses: start.expensesWithCrypto }
      : start
      ? null
      : startedThisYear
      ? undefined
      : null;
  const withCrypto = variant({
    value: valueWithCrypto,
    expenses: expensesWithCrypto,
    transactions,
    dividends,
    year,
    includeCrypto: true,
    start: cryptoStart,
  });

  return {
    value: round(value),
    valuePreviousClose: round(valuePreviousClose),
    expenses: round(expenses),
    valueWithCrypto: round(valueWithCrypto),
    expensesWithCrypto: round(expensesWithCrypto),
    dividends: round(dividends.total),
    dividendsThisYear: round(dividends.thisYear),

    realizedProfit: round(withoutCrypto.realized.total),
    realizedProfitThisYear: round(withoutCrypto.realized.thisYear),
    soldCost: round(withoutCrypto.soldCost.total),
    profit: round(withoutCrypto.profit),
    profitWithDividends: round(withoutCrypto.profitWithDividends),
    totalYield: round(withoutCrypto.totalYield),
    totalYieldWithDividends: round(withoutCrypto.totalYieldWithDividends),
    annualYield: round(withoutCrypto.annualYield),
    investedThisYear: round(withoutCrypto.investedThisYear),

    realizedProfitWithCrypto: round(withCrypto.realized.total),
    realizedProfitThisYearWithCrypto: round(withCrypto.realized.thisYear),
    soldCostWithCrypto: round(withCrypto.soldCost.total),
    profitWithCrypto: round(withCrypto.profit),
    profitWithDividendsWithCrypto: round(withCrypto.profitWithDividends),
    totalYieldWithCrypto: round(withCrypto.totalYield),
    totalYieldWithDividendsWithCrypto: round(withCrypto.totalYieldWithDividends),
    annualYieldWithCrypto: round(withCrypto.annualYield),
  };
};

export { computeTotals, percentage };
