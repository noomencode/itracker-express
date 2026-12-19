import asyncHandler from "express-async-handler";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import Watchlist from "../models/watchlistModel.js";
import YahooFinance from "yahoo-finance2";
import { region, calculatePrices, assetItem } from "../utils/assetFunctions.js";
import { runCalculationsAndUpdatePortfolio } from "../scripts/addHistory.js";

const yahooFinance = new YahooFinance();
// @desc    Fetch all assets
// @Route   GET /api/assets
// @access  Private

const getAssets = asyncHandler(async (req, res) => {
  const assets = await Asset.find({});
  res.json(assets);
});

// @desc    Fetch top assets
// @Route   GET /api/assets/top
// @access  Public

const getTopAssets = asyncHandler(async (req, res) => {
  const assets = await Asset.find({ top: true });
  res.json(assets);
});

// @desc    Stocks that are popular on Yahoo Finance today
// @Route   GET /api/assets/popular
// @access  Public

const POPULAR_TTL = 10 * 60 * 1000;
let popularCache = { at: 0, data: [] };

const toPopular = (q) => ({
  ticker: q.symbol,
  name: q.shortName || q.longName || q.symbol,
  price: q.regularMarketPrice,
  currency: q.currency,
  dailyChange: q.regularMarketChangePercent,
});

const loadPopular = async () => {
  const noValidation = { validateResult: false };
  let quotes = [];
  try {
    //What people look at most today; only stocks and funds, no indexes or crypto.
    const trending = await yahooFinance.trendingSymbols("US", { count: 30 }, noValidation);
    const symbols = (trending?.quotes || []).map((q) => q.symbol).filter(Boolean);
    if (symbols.length) {
      const result = await yahooFinance.quote(symbols, {}, noValidation);
      quotes = (Array.isArray(result) ? result : [result]).filter(
        (q) => ["EQUITY", "ETF"].includes(q?.quoteType) && Number.isFinite(q?.regularMarketPrice)
      );
    }
  } catch (error) {
    quotes = [];
  }
  if (quotes.length < 8) {
    //Too few trending stocks: use the most traded ones instead.
    const actives = await yahooFinance.screener({ scrIds: "most_actives", count: 20 }, undefined, noValidation);
    const known = new Set(quotes.map((q) => q.symbol));
    quotes = quotes.concat((actives?.quotes || []).filter((q) => !known.has(q.symbol)));
  }
  return quotes.slice(0, 20).map(toPopular);
};

const getPopularAssets = asyncHandler(async (req, res) => {
  if (Date.now() - popularCache.at > POPULAR_TTL || !popularCache.data.length) {
    try {
      const data = await loadPopular();
      if (data.length) popularCache = { at: Date.now(), data };
    } catch (error) {
      //Keep the last list when Yahoo does not answer.
    }
  }
  res.json(popularCache.data);
});

// @desc    Fetch single asset
// @Route   GET /api/assets/findById/:id
// @access  Private

const getAssetById = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (asset) {
    res.json(asset);
  } else {
    res.status(404);
    throw new Error("Asset not found");
  }
});

// @desc    Create single asset
// @Route   POST /api/assets
// @access  Private

const addAsset = asyncHandler(async (req, res) => {
  const { name, ticker } = req.body;

  const assetExists = await Asset.findOne({
    ticker,
  });

  if (assetExists) {
    //res.status(303);
    return res.json(assetExists);
  }

  const quote = await yahooFinance.quote(ticker);
  const updatedQuotes = await calculatePrices(quote);
  const newAsset = assetItem(updatedQuotes);
  newAsset.ticker = ticker;
  newAsset.name = name;
  // const asset = await Asset.create({
  //   ticker,
  //   name,
  // });

  const asset = await Asset.create(newAsset);
  if (asset) {
    res.status(201);
    return res.json(asset);
  } else {
    res.status(400);
    throw new Error("Invalid asset data");
  }
});

//// @desc  Delete asset
// @Route   DELETE /api/assets/findById/:id
// @access  Private

const deleteAsset = asyncHandler(async (req, res) => {
  //Assets are shared between all users.
  const inUse = await Promise.all([
    Portfolio.exists({ "assets.asset": req.params.id }),
    Watchlist.exists({ "assets.asset": req.params.id }),
    Transaction.exists({ asset: req.params.id }),
  ]);
  if (inUse.some(Boolean)) {
    res.status(409);
    throw new Error("Asset is in use and cannot be removed");
  }

  const asset = await Asset.findById(req.params.id);
  if (asset) {
    await asset.deleteOne();
    res.json({ message: "Asset removed" });
  } else {
    res.status(404);
    throw new Error("Asset not found");
  }
});

//// @desc  Get quote for asset
// @Route   GET /api/assets/quote/:ticker
// @access  Public

const getSingleQuote = asyncHandler(async (req, res) => {
  const quote = await yahooFinance.quote(req.params.ticker);
  if (quote) {
    res.json(quote);
  } else {
    res.status(404);
    throw new Error("Quote not found");
  }
});

//Prices are refreshed at most once in this time, however often they are asked for.
const QUOTE_REFRESH_INTERVAL = 5 * 60 * 1000;
let lastQuoteRefresh = 0;
let quoteRefresh = null;

const updateAllQuotes = async () => {
  const assets = await Asset.find({});
  await Promise.all(
    assets.map(async (asset) => {
      try {
        const result = await yahooFinance.quote(asset.ticker);
        const updatedResult = await calculatePrices(result);
        await Asset.findOneAndUpdate(
          { ticker: asset.ticker },
          assetItem(updatedResult)
        );
      } catch (error) {
        console.warn(
          `Skipping yf.quote("${asset.ticker}"): [${error.name}] ${error.message}`
        );
      }
    })
  );
  await runCalculationsAndUpdatePortfolio();
};

//Returns true if prices were refreshed, false if they are still recent.
//Requests that come during a refresh wait for the same refresh.
const refreshQuotes = () => {
  if (quoteRefresh) return quoteRefresh;
  if (Date.now() - lastQuoteRefresh < QUOTE_REFRESH_INTERVAL) {
    return Promise.resolve(false);
  }
  //Set before the refresh, so that a failing refresh is not retried at once.
  lastQuoteRefresh = Date.now();
  quoteRefresh = updateAllQuotes()
    .then(() => true)
    .finally(() => {
      quoteRefresh = null;
    });
  return quoteRefresh;
};

//// @desc  Refresh prices of all assets, if they are older than 5 minutes
// @Route   GET /api/assets/getQuotes
// @access  Private

const getQuotes = asyncHandler(async (req, res) => {
  try {
    const refreshed = await refreshQuotes();
    res.json({ refreshed });
  } catch (error) {
    console.error("Error fetching quotes:", error);
    res.status(503).json({ message: "Failed to update quotes" });
  }
});

//// @desc  Search for asset
// @Route   /api/assets/search
// @access  Public

const searchAssets = asyncHandler(async (req, res) => {
  const { query } = req.body;
  const result = await yahooFinance.search(query);
  if (result) {
    const resultFiltered = result.quotes.filter(
      (x) => x.isYahooFinance === true
    );
    const resultArray = resultFiltered.map((res, index) => {
      return { key: index, ...res };
    });
    res.json(resultArray);
  } else {
    res.status(501);
    throw new Error("Search did not give any results");
  }
});

//// @desc  Get currency rates
// @Route   /api/assets/currency/:ticker
// @access  Public

const getCurrencyRate = asyncHandler(async (req, res) => {
  const asset = await Asset.findOne({ ticker: req.params.ticker });
  if (asset) {
    res.json(asset);
    return;
  }
  //Rate is not stored yet, for example in a new database.
  let quote;
  try {
    quote = await yahooFinance.quote(req.params.ticker);
  } catch (error) {
    console.warn(`Currency rate ${req.params.ticker}: ${error.message}`);
  }
  if (quote?.regularMarketPrice) {
    res.json({ ticker: req.params.ticker, price: quote.regularMarketPrice });
  } else {
    res.status(404);
    throw new Error("Asset not found");
  }
});

export {
  getPopularAssets,
  refreshQuotes,
  getAssets,
  getTopAssets,
  getAssetById,
  addAsset,
  deleteAsset,
  searchAssets,
  getQuotes,
  getSingleQuote,
  getCurrencyRate,
};
