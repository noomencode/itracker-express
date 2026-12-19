import YahooFinance from "yahoo-finance2";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

//Currencies that Yahoo quotes in 1/100 units.
const minorCurrencies = { GBp: { currency: "GBP", divider: 100 }, GBX: { currency: "GBP", divider: 100 }, ILA: { currency: "ILS", divider: 100 }, ZAc: { currency: "ZAR", divider: 100 } };

const DAY = 24 * 3600 * 1000;

//Rate from the currency to EUR on a day, or the last trading day before it.
//rates: Map of "YYYY-MM-DD" -> rate, sorted.
const rateOn = (rates, day) => {
  let found;
  for (const [date, rate] of rates) {
    if (date > day) break;
    found = { date, rate };
  }
  //Not older than a week, so that a gap in the data does not give an old rate.
  return found && new Date(day) - new Date(found.date) <= 7 * DAY
    ? found.rate
    : undefined;
};

//Daily rates to EUR between two days, from Yahoo Finance. Returns a function
//that gives the rate for a day (undefined if not known).
const eurRatesBetween = async (currency, fromDay, toDay) => {
  if (currency === "EUR") return () => 1;
  const minor = minorCurrencies[currency];
  const base = minor?.currency || currency;
  const divider = minor?.divider || 1;
  //Yahoo's "EUR=X" is the USD to EUR rate.
  const symbol = base === "USD" ? "EUR=X" : `${base}EUR=X`;
  const result = await yahooFinance.chart(symbol, {
    period1: new Date(new Date(fromDay) - 10 * DAY),
    period2: new Date(new Date(toDay).getTime() + 2 * DAY),
    interval: "1d",
  });
  const rates = new Map(
    (result.quotes || [])
      .filter((q) => Number.isFinite(q.close) && q.close > 0)
      .map((q) => [q.date.toISOString().slice(0, 10), q.close / divider])
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
  return (day) => rateOn(rates, day);
};

export { eurRatesBetween, rateOn };
