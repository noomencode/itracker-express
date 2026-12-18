import YahooFinance from "yahoo-finance2";

const yahooFinance = new YahooFinance();

const region = (result) => {
  if (
    result.exchange === "TAL" ||
    result.exchange === "LIT" ||
    result.exchange === "LAT"
  ) {
    return "Baltics";
  } else if (
    result.currency === "USD" ||
    result.shortName?.includes("USA") ||
    result.longName?.includes("USA")
  ) {
    return "USA";
  } else {
    return "Europe";
  }
};

//Currencies that Yahoo quotes in 1/100 units.
const minorCurrencies = { GBp: "GBP", ILA: "ILS", ZAc: "ZAR" };

const calculatePrices = async (result) => {
  if (result.currency === "SEK") {
    const sek_rate = await yahooFinance.quote("SEKEUR=X");
    result.regularMarketPrice = (
      result.regularMarketPrice * sek_rate.regularMarketPrice
    ).toFixed(2);
    result.regularMarketOpen = (
      result.regularMarketOpen * sek_rate.regularMarketPrice
    ).toFixed(2);
    result.regularMarketPreviousClose = (
      result.regularMarketPreviousClose * sek_rate.regularMarketPrice
    ).toFixed(2);
    result.priceInEur = result.regularMarketPrice;
    result.regularMarketPreviousCloseInEur = result.regularMarketPreviousClose;
  } else if (result.currency === "USD") {
    const usd_rate = await yahooFinance.quote("EUR=X");
    result.priceInEur = (
      result.regularMarketPrice * usd_rate.regularMarketPrice
    ).toFixed(2);
    result.regularMarketPreviousCloseInEur = (
      result.regularMarketPreviousClose * usd_rate.regularMarketPreviousClose
    ).toFixed(2);
  } else if (result.currency === "EUR") {
    result.priceInEur = result.regularMarketPrice;
    result.regularMarketPreviousCloseInEur = result.regularMarketPreviousClose;
  } else if (result.currency) {
    const currency = minorCurrencies[result.currency] || result.currency;
    const divider = minorCurrencies[result.currency] ? 100 : 1;
    const rate = await yahooFinance.quote(`${currency}EUR=X`);
    result.priceInEur = (
      (result.regularMarketPrice / divider) *
      rate.regularMarketPrice
    ).toFixed(2);
    result.regularMarketPreviousCloseInEur = (
      (result.regularMarketPreviousClose / divider) *
      rate.regularMarketPreviousClose
    ).toFixed(2);
  }
  return result;
};

const assetItem = (result) => {
  return {
    price: result.regularMarketPrice,
    priceInEur: result.priceInEur,
    type: result.typeDisp,
    currency: result.currency,
    exchange: result.exchange,
    region: region(result),
    dailyChange: result.regularMarketChangePercent,
    fiftyTwoWeekLow: result.fiftyTwoWeekLow,
    fiftyTwoWeekHigh: result.fiftyTwoWeekHigh,
    priceToBook: result.priceToBook,
    trailingPE: result.trailingPE,
    forwardPE: result.forwardPE,
    bookValue: result.bookValue,
    trailingAnnualDividendYield: result.trailingAnnualDividendYield,
    dividendDate: result.dividendDate,
    averageAnalystRating: result.averageAnalystRating,
    regularMarketOpen: result.regularMarketOpen || null,
    tradeable: result.typeDisp === "Cryptocurrency" ? true : result.tradeable,
    marketState: result.marketState,
    regularMarketPreviousClose: result.regularMarketPreviousClose || null,
    regularMarketPreviousCloseInEur: result.regularMarketPreviousCloseInEur,
    regularMarketTime: result.regularMarketTime,
    marketcap: result.marketCap,
  };
};

export { region, calculatePrices, assetItem };
