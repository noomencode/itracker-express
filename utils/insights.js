//Return figures of a portfolio: the money-weighted return (XIRR), the
//time-weighted return month by month (to compare with an index), and the
//money put in over time. Free of database and network calls, so that it can
//be tested.

const DAY = 24 * 3600 * 1000;
const YEAR = 365 * DAY;
const day = (date) => new Date(date).toISOString().slice(0, 10);
const round = (value, digits = 2) =>
  Number.isFinite(value) ? Number(value.toFixed(digits)) : null;

//The yearly rate at which the cash flows add up to zero.
//flows: [{ date, amount }]: money put in is negative, money received positive.
//Returns null when it cannot be calculated (for example only purchases).
const xirr = (flows) => {
  const items = flows.filter((f) => Number.isFinite(f.amount) && f.amount !== 0);
  if (!items.some((f) => f.amount < 0) || !items.some((f) => f.amount > 0)) return null;
  const start = Math.min(...items.map((f) => new Date(f.date).getTime()));
  const years = items.map((f) => ({
    t: (new Date(f.date).getTime() - start) / YEAR,
    amount: f.amount,
  }));
  if (!years.some((f) => f.t > 0)) return null;
  const npv = (rate) =>
    years.reduce((sum, f) => sum + f.amount / Math.pow(1 + rate, f.t), 0);

  //Bisection: slower than Newton's method but always finds the rate.
  let low = -0.9999;
  let high = 10;
  let npvLow = npv(low);
  let npvHigh = npv(high);
  while (npvLow * npvHigh > 0 && high < 1e6) {
    high *= 10;
    npvHigh = npv(high);
  }
  if (!(npvLow * npvHigh <= 0)) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (low + high) / 2;
    const npvMid = npv(mid);
    if (Math.abs(npvMid) < 1e-9 || high - low < 1e-12) return mid;
    if (npvLow * npvMid < 0) {
      high = mid;
    } else {
      low = mid;
      npvLow = npvMid;
    }
  }
  return (low + high) / 2;
};

//The money-weighted return over the whole period, and per year. The period
//ends now, or with the last cash flow when nothing is held any more.
const describeXirr = (flows, now, isHeld = true) => {
  const rate = xirr(flows);
  const dated = flows.filter((f) => f.amount);
  if (rate === null || !dated.length) return null;
  const first = new Date(Math.min(...dated.map((f) => new Date(f.date).getTime())));
  const flowTimes = dated.map((f) => new Date(f.date).getTime());
  const last = new Date(isHeld ? Math.max(now.getTime(), ...flowTimes) : Math.max(...flowTimes));
  const days = Math.round((last - first) / DAY);
  return {
    perYear: round(rate * 100),
    period: round((Math.pow(1 + rate, days / 365) - 1) * 100),
    days,
    since: day(first),
  };
};

//Cash flows of transactions from the investor's side.
const flowOf = (t) => {
  if (t.type === "Buy") return -(t.expenseInEur || 0);
  if (t.type === "Sell") return t.expenseInEur || 0;
  if (t.type === "Dividend") return t.profit || 0;
  return 0;
};

//holding: { name, ticker, value, opening, since, transactions }
const holdingFlows = (holding) => {
  const flows = holding.transactions
    .map((t) => ({ date: t.date, amount: flowOf(t) }))
    .filter((f) => f.amount);
  //Starting values entered by hand count as a purchase on their day.
  if (holding.opening?.sharesAmount > 0 && holding.opening.spentInEur > 0 && holding.since) {
    flows.push({ date: holding.since, amount: -holding.opening.spentInEur });
  }
  return flows;
};

//Money-weighted returns of the portfolio and of each holding. The current
//value counts as if everything was sold now.
const moneyWeighted = ({ holdings, now = new Date() }) => {
  const all = [];
  let value = 0;
  const perHolding = holdings.map((h) => {
    const flows = holdingFlows(h);
    all.push(...flows);
    value += h.value || 0;
    const withValue = h.value > 0 ? [...flows, { date: now, amount: h.value }] : flows;
    return {
      name: h.name,
      ticker: h.ticker,
      isSold: !(h.value > 0),
      value: round(h.value || 0),
      result: describeXirr(withValue, now, h.value > 0),
    };
  });
  const portfolio = describeXirr(
    value > 0 ? [...all, { date: now, amount: value }] : all,
    now,
    value > 0
  );
  return { portfolio, holdings: perHolding };
};

//Net money put in from a list of transactions up to a day: purchases minus
//what sales returned. Dividends are income, not money taken out.
const netInvested = (transactions, openings, untilDay) => {
  let total = 0;
  for (const t of transactions) {
    if (day(t.date) > untilDay) continue;
    if (t.type === "Buy") total += t.expenseInEur || 0;
    if (t.type === "Sell") total -= t.expenseInEur || 0;
  }
  for (const o of openings) if (day(o.date) <= untilDay) total += o.amount;
  return total;
};

//Time-weighted return of each period between points, by the modified Dietz
//method: money put in or taken out during the period counts for the part of
//the period that it was invested.
//points: [{ date, value }] chronological, the first the starting point.
//flows: [{ date, amount }] money put in (positive) or taken out (negative).
//income: [{ date, amount }] dividends received, counted as return.
const periodReturns = (points, flows, income) => {
  const returns = [];
  for (let i = 1; i < points.length; i++) {
    const start = new Date(points[i - 1].date).getTime();
    const end = new Date(points[i].date).getTime();
    const inPeriod = (f) => {
      const t = new Date(f.date).getTime();
      return t > start && t <= end;
    };
    let net = 0;
    let weighted = 0;
    for (const f of flows.filter(inPeriod)) {
      const t = new Date(f.date).getTime();
      net += f.amount;
      weighted += f.amount * (end > start ? (end - t) / (end - start) : 0);
    }
    const received = income.filter(inPeriod).reduce((sum, f) => sum + f.amount, 0);
    const base = points[i - 1].value + weighted;
    const gain = points[i].value - points[i - 1].value - net + received;
    returns.push(base > 1e-6 ? gain / base : null);
  }
  return returns;
};

//Chains returns into a growth index that starts from 100. A missing return
//(nothing invested in the period) leaves the index as it was.
const growthIndex = (returns) => {
  let index = 100;
  return [100, ...returns.map((r) => (index *= 1 + (r ?? 0)))];
};

//Return of each calendar year, from the returns of the periods ending in it.
const yearlyReturns = (points, returns) => {
  const years = new Map();
  returns.forEach((r, i) => {
    const year = new Date(points[i + 1].date).getUTCFullYear();
    years.set(year, (years.get(year) ?? 1) * (1 + (r ?? 0)));
  });
  return [...years].map(([year, growth]) => ({ year, value: round((growth - 1) * 100) }));
};

//points: [{ date, value, cost }] month ends and today.
//transactions: the portfolio's transactions (without cryptocurrency).
//openings: [{ date, amount }] starting values entered by hand.
//benchmarkOn(day): the index price on a day, or undefined.
const timeWeighted = ({ points, transactions, openings = [], benchmarkOn }) => {
  const flows = [
    ...transactions
      .filter((t) => t.type === "Buy" || t.type === "Sell")
      .map((t) => ({
        date: t.date,
        amount: t.type === "Buy" ? t.expenseInEur || 0 : -(t.expenseInEur || 0),
      })),
    ...openings,
  ];
  const income = transactions
    .filter((t) => t.type === "Dividend")
    .map((t) => ({ date: t.date, amount: t.profit || 0 }));
  const returns = periodReturns(points, flows, income);
  const portfolioIndex = growthIndex(returns);

  let benchmark = null;
  if (benchmarkOn) {
    const prices = points.map((p) => benchmarkOn(day(p.date)));
    const benchmarkReturns = prices.slice(1).map((price, i) =>
      Number.isFinite(price) && Number.isFinite(prices[i]) && prices[i] > 0
        ? price / prices[i] - 1
        : null
    );
    benchmark = {
      index: growthIndex(benchmarkReturns),
      years: yearlyReturns(points, benchmarkReturns),
      missing: benchmarkReturns.filter((r) => r === null).length,
    };
  }

  return {
    series: points.map((p, i) => ({
      date: day(p.date),
      value: round(p.value),
      cost: round(p.cost),
      invested: round(netInvested(transactions, openings, day(p.date))),
      portfolio: round(portfolioIndex[i]),
      benchmark: benchmark ? round(benchmark.index[i]) : null,
    })),
    years: yearlyReturns(points, returns).map((y) => ({
      ...y,
      benchmark: benchmark?.years.find((b) => b.year === y.year)?.value ?? null,
    })),
    total: round(portfolioIndex[portfolioIndex.length - 1] - 100),
    benchmarkTotal: benchmark ? round(benchmark.index[benchmark.index.length - 1] - 100) : null,
    benchmarkMissing: benchmark?.missing ?? 0,
  };
};

//The first day of the month of a date, as the starting point of the history.
const monthStart = (date) => {
  const d = new Date(date);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0));
};

//Points for the time-weighted return: a zero starting point before the first
//month (or the first transaction), the finished months of the history and the
//current value.
const historyPoints = (history, current, now = new Date(), firstFlow = null) => {
  const thisMonth = monthStart(now).getTime();
  const finished = history
    .filter((h) => new Date(h.date).getTime() < thisMonth)
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map((h) => ({ date: new Date(h.date), value: h.worth || 0, cost: h.expenses || 0 }));
  const starts = [finished[0]?.date ?? now, firstFlow].filter(Boolean).map((d) => monthStart(d).getTime());
  return [
    { date: new Date(Math.min(...starts) - 1), value: 0, cost: 0 },
    ...finished,
    { date: now, value: current.value || 0, cost: current.cost || 0 },
  ];
};

export {
  xirr,
  describeXirr,
  moneyWeighted,
  periodReturns,
  growthIndex,
  yearlyReturns,
  timeWeighted,
  historyPoints,
  netInvested,
};
