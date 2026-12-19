//Stock splits. Brokers list purchases with the number of shares at the time,
//so a holding bought before a split needs the split to have the right number
//of shares now. Splits are taken from Yahoo Finance and stored as "Split"
//transactions: the number of shares is multiplied by the ratio, the purchase
//cost stays the same.
import YahooFinance from "yahoo-finance2";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const day = (date) => new Date(date).toISOString().slice(0, 10);

//[{ day, ratio }] from a Yahoo chart result requested with events "split".
const splitEvents = (chartResult) =>
  (chartResult?.events?.splits || [])
    .filter((s) => s.numerator > 0 && s.denominator > 0)
    .map((s) => ({ day: day(s.date), ratio: s.numerator / s.denominator }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));

//Splits after the first transaction day that are not stored yet.
//existing: the holding's transactions.
const missingSplits = (splits, existing, fromDay) =>
  splits.filter(
    (s) =>
      s.day > fromDay &&
      s.ratio !== 1 &&
      !existing.some((t) => t.type === "Split" && day(t.date) === s.day)
  );

//Splits of a ticker since a day, from Yahoo Finance.
const fetchSplits = async (ticker, fromDay) => {
  const result = await yahooFinance.chart(
    ticker,
    { period1: fromDay, interval: "1d", events: "split" },
    { validateResult: false }
  );
  return splitEvents(result);
};

//Values for a new Split transaction. It is sorted before other transactions
//of the same day: trades on the day of a split are in the new shares.
const splitTransaction = ({ portfolio, asset, holding, split }) => ({
  portfolio,
  asset,
  holding,
  type: "Split",
  date: new Date(`${split.day}T00:00:00.000Z`),
  ratio: split.ratio,
  source: "yahoo",
  createdAt: new Date(0),
});

//Yahoo's past prices are adjusted for later splits (divided by their ratio).
//The factor to multiply them by, for the number of shares owned on a day.
const splitFactorAfter = (transactions, onDay) =>
  transactions
    .filter((t) => t.type === "Split" && day(t.date) > onDay && t.ratio > 0)
    .reduce((factor, t) => factor * t.ratio, 1);

export { splitEvents, missingSplits, fetchSplits, splitTransaction, splitFactorAfter };
