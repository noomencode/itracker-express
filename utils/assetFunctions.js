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

//Prices are kept at full precision, so that cheap assets keep their value.
//They are rounded only when shown.
const calculatePrices = async (result) => {
  if (result.currency === "SEK") {
    const sek_rate = await yahooFinance.quote("SEKEUR=X");
    const rate = sek_rate.regularMarketPrice;
    result.regularMarketPrice = result.regularMarketPrice * rate;
    result.regularMarketOpen = result.regularMarketOpen * rate;
    result.regularMarketPreviousClose = result.regularMarketPreviousClose * rate;
    result.priceInEur = result.regularMarketPrice;
    result.regularMarketPreviousCloseInEur = result.regularMarketPreviousClose;
  } else if (result.currency === "USD") {
    const usd_rate = await yahooFinance.quote("EUR=X");
    result.priceInEur = result.regularMarketPrice * usd_rate.regularMarketPrice;
    result.regularMarketPreviousCloseInEur =
      result.regularMarketPreviousClose * usd_rate.regularMarketPreviousClose;
  } else if (result.currency === "EUR") {
    result.priceInEur = result.regularMarketPrice;
    result.regularMarketPreviousCloseInEur = result.regularMarketPreviousClose;
  } else if (result.currency) {
    const currency = minorCurrencies[result.currency] || result.currency;
    const divider = minorCurrencies[result.currency] ? 100 : 1;
    const rate = await yahooFinance.quote(`${currency}EUR=X`);
    result.priceInEur =
      (result.regularMarketPrice / divider) * rate.regularMarketPrice;
    result.regularMarketPreviousCloseInEur =
      (result.regularMarketPreviousClose / divider) *
      rate.regularMarketPreviousClose;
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
