import asyncHandler from "express-async-handler";
import YahooFinance from "yahoo-finance2";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { runExclusive, updateUserPortfolio } from "../scripts/addHistory.js";
import { calculatePrices, assetItem } from "../utils/assetFunctions.js";
import { eurRatesBetween } from "../utils/fxRates.js";
import {
  HoldingError,
  ensureOpening,
  replayHolding,
  round,
} from "../utils/holdings.js";
import { parseStatement, StatementError } from "../utils/statementParser.js";
import {
  fetchSplits,
  missingSplits,
  splitTransaction,
} from "../utils/splits.js";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

//Exchanges tried for a ticker that is not found as it is (IWDA -> IWDA.AS).
const EXCHANGE_SUFFIXES = ["", ".AS", ".DE", ".L", ".PA", ".MI", ".SW", ".TL", ".ST", ".HE", ".CO"];

const keyOf = (row) => `${row.ticker}|${row.currency}`;
const day = (date) => new Date(date).toISOString().slice(0, 10);

//Tickers chosen by the user, sent as [{ key, ticker }] (object keys may not
//contain dots, and tickers can).
const chosenTickers = (list) =>
  new Map(
    (Array.isArray(list) ? list : [])
      .filter((t) => typeof t?.key === "string" && typeof t?.ticker === "string")
      .map((t) => [t.key, t.ticker.trim().toUpperCase()])
      .filter(([, ticker]) => /^[A-Z0-9^=.\-]{1,20}$/.test(ticker))
  );

//Oldest first. Statements list the newest first, so rows of the same day are
//put in the opposite order of the file.
const oldestFirst = (rows) => {
  const dated = rows.filter((r) => r.date);
  const descending = dated.length > 1 && dated[0].date > dated[dated.length - 1].date;
  const ordered = descending ? [...rows].reverse() : [...rows];
  return ordered.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
};
const sameDay = (a, b) =>
  new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);

//The statement's amounts are in its currency; Yahoo gives London prices in
//pence. Returns the factor from the statement's currency to the asset's, or
//undefined if they do not match.
const currencyFactor = (rowCurrency, assetCurrency) => {
  //Pence are written GBX by brokers and GBp by Yahoo.
  if (rowCurrency === "GBX") rowCurrency = "GBp";
  if (rowCurrency === assetCurrency) return 1;
  if (rowCurrency === "GBP" && assetCurrency === "GBp") return 100;
  if (rowCurrency === "GBp" && assetCurrency === "GBP") return 0.01;
  return undefined;
};

const parse = (res, csv) => {
  try {
    return parseStatement(csv);
  } catch (error) {
    if (error instanceof StatementError) {
      res.status(400);
    }
    throw error;
  }
};

//Finds the Yahoo Finance ticker for a statement's ticker: first a holding or
//asset already in the app, then Yahoo by ISIN and ticker, choosing a listing
//in the statement's currency.
const suggestAsset = async ({ ticker, isin, currency }, portfolio) => {
  const base = (symbol) => symbol.split(".")[0].toUpperCase();
  for (const holding of portfolio?.assets || []) {
    if (holding.ticker === ticker || base(holding.ticker) === ticker.toUpperCase()) {
      const asset = await Asset.findById(holding.asset);
      if (asset && currencyFactor(currency, asset.currency)) {
        return { ticker: asset.ticker, name: holding.name || asset.name, source: "portfolio" };
      }
    }
  }
  const known = await Asset.findOne({ ticker });
  if (known && currencyFactor(currency, known.currency)) {
    return { ticker: known.ticker, name: known.name, source: "app" };
  }

  const symbols = new Set(EXCHANGE_SUFFIXES.map((s) => `${ticker}${s}`));
  for (const query of [isin, ticker].filter(Boolean)) {
    try {
      const result = await yahooFinance.search(query, { newsCount: 0 });
      for (const q of result.quotes || []) {
        if (q.isYahooFinance && q.symbol) symbols.add(q.symbol);
      }
    } catch (error) {
      //Searching is a help; the tickers above are still tried.
    }
  }
  let quotes = [];
  try {
    //Without the strict check: one unusual listing would fail all of them.
    quotes = await yahooFinance.quote(
      [...symbols],
      { return: "array" },
      { validateResult: false }
    );
  } catch (error) {
    return null;
  }
  const matching = quotes.filter(
    (q) => q?.symbol && currencyFactor(currency, q.currency)
  );
  //Prefer the same ticker, then the listing with the most trading.
  matching.sort(
    (a, b) =>
      (base(b.symbol) === ticker.toUpperCase()) - (base(a.symbol) === ticker.toUpperCase()) ||
      (b.averageDailyVolume3Month || 0) - (a.averageDailyVolume3Month || 0)
  );
  const best = matching[0];
  return best
    ? { ticker: best.symbol, name: best.longName || best.shortName || best.symbol, source: "yahoo" }
    : null;
};

//An asset by its Yahoo Finance ticker, added to the app if it is new.
const findOrCreateAsset = async (ticker) => {
  const existing = await Asset.findOne({ ticker });
  if (existing) return existing;
  const quote = await yahooFinance.quote(ticker, {}, { validateResult: false });
  if (!quote?.symbol) return null;
  const item = assetItem(await calculatePrices(quote));
  return Asset.create({
    ...item,
    ticker: quote.symbol,
    name: quote.longName || quote.shortName || quote.symbol,
  });
};

//Why a row is not imported, or undefined if it is new.
//  imported: the same reference was imported before.
//  exists: a transaction like it was entered by hand.
//  included: it is older than the holding's starting values, so those
//            probably already include it.
const rowStatus = (row, existing, holding) => {
  if (row.skip) return { status: "skipped", reason: row.skip };
  if (row.reference && existing.some((t) => t.reference === row.reference)) {
    return { status: "imported", reason: "Imported before" };
  }
  const like = existing.find(
    (t) =>
      t.type === row.type &&
      sameDay(t.date, row.date) &&
      (row.type === "Dividend" || Math.abs((t.amount || 0) - row.amount) < 1e-6)
  );
  if (like) return { status: "exists", reason: "Already entered" };
  if (holding) {
    //Holdings from before starting values existed: their numbers are the start.
    const shares = holding.opening?.sharesAmount ?? holding.sharesAmount;
    const since = holding.opening?.date || holding.createdAt;
    if (shares > 0 && since && row.date < since.toISOString().slice(0, 10)) {
      return {
        status: "included",
        reason: `Before the holding's starting values (${since.toISOString().slice(0, 10)}), which probably include it`,
      };
    }
  }
  return { status: "new" };
};

//Transactions of the portfolio by asset id.
const transactionsByAsset = async (portfolio) => {
  const byAsset = new Map();
  if (!portfolio) return byAsset;
  for (const t of await Transaction.find({ portfolio: portfolio._id })) {
    const key = String(t.asset);
    if (!byAsset.has(key)) byAsset.set(key, []);
    byAsset.get(key).push(t);
  }
  return byAsset;
};

// @desc    Read a statement and show what would be imported
// @Route   POST /api/transactions/import/preview
// @access  Private

const previewImport = asyncHandler(async (req, res) => {
  const { csv } = req.body;
  const tickers = chosenTickers(req.body.tickers);
  const { format, rows } = parse(res, csv);
  const portfolio = await Portfolio.findOne({ user: req.user.id });
  const byAsset = await transactionsByAsset(portfolio);

  //One entry per ticker and currency in the statement.
  const assets = [];
  const resolved = new Map();
  for (const row of rows.filter((r) => !r.skip)) {
    const key = keyOf(row);
    if (resolved.has(key)) continue;
    const chosen = tickers.get(key);
    let suggestion = chosen
      ? { ticker: chosen, source: "chosen" }
      : await suggestAsset(row, portfolio);
    let asset = suggestion ? await Asset.findOne({ ticker: suggestion.ticker }) : null;
    let problem;
    if (suggestion && !asset) {
      //A ticker typed by the user must exist on Yahoo in the right currency.
      try {
        const quote = await yahooFinance.quote(
          suggestion.ticker,
          {},
          { validateResult: false }
        );
        if (!quote?.symbol) problem = "Ticker not found on Yahoo Finance";
        else if (!currencyFactor(row.currency, quote.currency)) {
          problem = `Its currency is ${quote.currency}, the statement's is ${row.currency}`;
        } else suggestion.name ??= quote.longName || quote.shortName;
      } catch (error) {
        problem = "Ticker not found on Yahoo Finance";
      }
    } else if (asset && !currencyFactor(row.currency, asset.currency)) {
      problem = `Its currency is ${asset.currency}, the statement's is ${row.currency}`;
    }
    if (!suggestion) problem = "No matching asset found. Enter its Yahoo Finance ticker.";
    const holding = asset
      ? portfolio?.assets.find((h) => String(h.asset) === String(asset._id))
      : null;
    resolved.set(key, { asset, holding, problem });
    assets.push({
      key,
      statementTicker: row.ticker,
      isin: row.isin,
      currency: row.currency,
      ticker: suggestion?.ticker || "",
      name: suggestion?.name || asset?.name || "",
      inPortfolio: Boolean(holding),
      problem,
    });
  }

  const preview = rows.map((row) => {
    const { asset, holding, problem } = resolved.get(keyOf(row)) || {};
    const existing = asset ? byAsset.get(String(asset._id)) || [] : [];
    let result = rowStatus(row, existing, holding);
    if (result.status === "new" && problem) {
      result = { status: "problem", reason: problem };
    }
    return {
      line: row.line,
      date: row.date,
      type: row.type,
      ticker: row.ticker,
      currency: row.currency,
      amount: row.amount,
      money: row.money,
      fee: row.fee,
      tax: row.tax,
      ...result,
    };
  });
  res.json({ format, assets, rows: preview });
});

// @desc    Import the chosen rows of a statement
// @Route   POST /api/transactions/import
// @access  Private

const importTransactions = asyncHandler(async (req, res) => {
  const { csv, include } = req.body;
  const tickers = chosenTickers(req.body.tickers);
  if (!Array.isArray(include)) {
    res.status(400);
    throw new Error("No rows chosen");
  }
  const chosen = new Set(include.map(Number));
  const { rows } = parse(res, csv);
  const wanted = oldestFirst(rows.filter((r) => !r.skip && chosen.has(r.line)));
  const errors = [];
  const skipped = [];

  //The asset of each ticker, added to the app if new.
  const assetOf = new Map();
  for (const key of new Set(wanted.map(keyOf))) {
    const ticker = tickers.get(key) || "";
    const sample = wanted.find((r) => keyOf(r) === key);
    let asset = null;
    try {
      asset = ticker ? await findOrCreateAsset(ticker) : null;
    } catch (error) {
      asset = null;
    }
    if (!asset) {
      errors.push({ ticker: sample.ticker, message: "Asset not found on Yahoo Finance" });
    } else if (!currencyFactor(sample.currency, asset.currency)) {
      errors.push({
        ticker: sample.ticker,
        message: `${asset.ticker} is in ${asset.currency}, the statement in ${sample.currency}`,
      });
    } else {
      assetOf.set(key, asset);
    }
  }

  //Exchange rates on the transaction dates.
  const rateOf = new Map();
  for (const currency of new Set(wanted.map((r) => r.currency))) {
    const days = wanted.filter((r) => r.currency === currency).map((r) => r.date).sort();
    try {
      rateOf.set(currency, await eurRatesBetween(currency, days[0], days[days.length - 1]));
    } catch (error) {
      errors.push({ ticker: currency, message: `Exchange rates for ${currency} are not available` });
    }
  }

  let imported = 0;
  let splitsAdded = 0;
  await runExclusive(async () => {
    const portfolio =
      (await Portfolio.findOne({ user: req.user.id })) ||
      new Portfolio({ user: req.user.id });
    const byAsset = await transactionsByAsset(portfolio);
    const newTransactions = [];

    //Rows of one asset are applied together; if they do not fit (selling more
    //than owned), none of that asset's rows are imported.
    const groups = new Map();
    for (const row of wanted) {
      const asset = assetOf.get(keyOf(row));
      const rates = rateOf.get(row.currency);
      if (!asset || !rates) continue;
      const id = String(asset._id);
      if (!groups.has(id)) groups.set(id, { asset, rows: [] });
      groups.get(id).rows.push(row);
    }

    for (const { asset, rows: assetRows } of groups.values()) {
      const existing = byAsset.get(String(asset._id)) || [];
      let holding = portfolio.assets.find((h) => String(h.asset) === String(asset._id));
      const factor = currencyFactor(assetRows[0].currency, asset.currency);
      const rates = rateOf.get(assetRows[0].currency);

      const prepared = [];
      for (const row of assetRows) {
        //Never twice: the same reference, or a transaction like it.
        const { status, reason } = rowStatus(row, [...existing, ...prepared], null);
        if (status !== "new") {
          skipped.push({ line: row.line, ticker: row.ticker, message: reason });
          continue;
        }
        const rate = rates(row.date);
        if (!rate) {
          errors.push({ line: row.line, ticker: row.ticker, message: `No exchange rate for ${row.date}` });
          continue;
        }
        const inEur = round(row.money * rate);
        const values =
          row.type === "Dividend"
            ? { profit: inEur }
            : {
                amount: row.amount,
                expense: round(row.money * factor, 4),
                expenseInEur: inEur,
                price: round((row.money * factor) / row.amount, 4),
              };
        prepared.push(
          new Transaction({
            portfolio: portfolio._id,
            asset: asset._id,
            type: row.type,
            date: new Date(`${row.date}T00:00:00.000Z`),
            reference: row.reference,
            source: "import",
            ...values,
          })
        );
      }
      if (!prepared.length) continue;

      //Only dividends of an asset not in the portfolio: they are kept as
      //transactions, without adding an empty holding.
      if (!holding && !prepared.some((t) => t.type === "Buy")) {
        if (prepared.some((t) => t.type === "Sell")) {
          errors.push({
            ticker: assetRows[0].ticker,
            message: "It is sold but not in your portfolio. Its purchases are missing: import an older statement first, or add them.",
          });
          continue;
        }
        const start = Date.now();
        for (const [i, t] of prepared.entries()) {
          t.createdAt = new Date(start + i);
          await t.save();
          portfolio.transactions.push({ transaction: t._id });
        }
        newTransactions.push(...prepared);
        imported += prepared.length;
        continue;
      }

      //A new holding starts from nothing; everything comes from transactions.
      const isNewHolding = !holding;
      if (isNewHolding) {
        portfolio.assets.push({
          ticker: asset.ticker,
          name: asset.name,
          asset: asset._id,
          sharesAmount: 0,
          spent: 0,
          spentInEur: 0,
          opening: { sharesAmount: 0, spent: 0, spentInEur: 0, realizedProfit: 0, profit: 0, date: new Date() },
        });
        holding = portfolio.assets[portfolio.assets.length - 1];
      }
      ensureOpening(holding, asset);
      prepared.forEach((t) => (t.holding = holding._id));
      const linked = existing.filter((t) => String(t.holding) === String(holding._id));

      //Splits since the first transaction: statements list older purchases
      //in the shares of the time.
      const trades = [...linked, ...prepared].filter((t) => t.type !== "Split");
      let firstDay = trades.map((t) => day(t.date)).sort()[0];
      //Starting values entered by hand are in the shares of their day.
      const since = holding.opening?.date || holding.createdAt;
      if (holding.opening?.sharesAmount > 0 && since && day(since) > firstDay) {
        firstDay = day(since);
      }
      let splits = [];
      try {
        splits = await fetchSplits(asset.ticker, firstDay);
      } catch (error) {
        //Without splits; a sale that needs one is refused below.
      }
      const newSplits = missingSplits(splits, [...linked, ...prepared], firstDay).map(
        (split) =>
          new Transaction(
            splitTransaction({ portfolio: portfolio._id, asset: asset._id, holding: holding._id, split })
          )
      );

      //Check first on a copy, so that a failing asset changes nothing.
      const check = { ticker: asset.ticker, opening: holding.opening };
      try {
        replayHolding(check, [
          ...linked.map((t) => t.toObject()),
          ...prepared.map((t) => t.toObject()),
          ...newSplits.map((t) => t.toObject()),
        ]);
      } catch (error) {
        if (!(error instanceof HoldingError)) throw error;
        errors.push({
          ticker: assetRows[0].ticker,
          message: `${error.message} Its earlier purchases are missing: import an older statement first, or add them.`,
        });
        if (isNewHolding) portfolio.assets.pull(holding._id);
        continue;
      }
      replayHolding(holding, [...linked, ...prepared, ...newSplits]);
      for (const t of linked) if (t.isModified()) await t.save();
      for (const t of newSplits) {
        await t.save();
        portfolio.transactions.push({ transaction: t._id });
      }
      newTransactions.push(...newSplits);
      splitsAdded += newSplits.length;
      //Same-day transactions keep the statement's order.
      const start = Date.now();
      for (const [i, t] of prepared.entries()) {
        t.createdAt = new Date(start + i);
        await t.save();
        portfolio.transactions.push({ transaction: t._id });
      }
      newTransactions.push(...prepared);
      imported += prepared.length;
    }

    try {
      await portfolio.save();
    } catch (error) {
      //Keep the data consistent: without the holdings, the transactions go too.
      await Transaction.deleteMany({ _id: { $in: newTransactions.map((t) => t._id) } });
      throw error;
    }
  });

  await updateUserPortfolio(req.user.id);
  res.json({ imported, splitsAdded, skipped, errors });
});

export { previewImport, importTransactions };
