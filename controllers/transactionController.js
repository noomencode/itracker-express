import asyncHandler from "express-async-handler";
import mongoose from "mongoose";
import Asset from "../models/assetModel.js";
import Transaction from "../models/transactionModel.js";
import Portfolio from "../models/portfolioModel.js";
import { runExclusive, updateUserPortfolio } from "../scripts/addHistory.js";
import {
  HoldingError,
  toNumber,
  round,
  eurRate,
  ensureOpening,
  replayHolding,
} from "../utils/holdings.js";

const TYPES = ["Buy", "Sell", "Dividend"];

const fail = (res, status, message) => {
  res.status(status);
  throw new Error(message);
};

const isEmpty = (value) => value === undefined || value === null || value === "";

//Checks the values of a transaction and calculates the rest.
const transactionValues = (input, asset, res) => {
  const { type } = input;
  if (!TYPES.includes(type)) {
    fail(res, 400, "Transaction type must be Buy, Sell or Dividend");
  }
  const date = new Date(input.date);
  if (isEmpty(input.date) || Number.isNaN(date.getTime())) {
    fail(res, 400, "Date is missing or invalid");
  }
  if (type === "Dividend") {
    //Dividends are stored in EUR. The form sends the amount in the asset's
    //currency (dividend), and the EUR amount (profit) when it knows the rate.
    let profit = toNumber(input.profit);
    const received = toNumber(input.dividend);
    if (profit === undefined && received !== undefined) {
      const rate = eurRate(asset);
      if (!rate) fail(res, 400, "Dividend in EUR could not be calculated");
      profit = received * rate;
    }
    if (profit === undefined) fail(res, 400, "Dividend amount is missing");
    if (!(profit > 0)) fail(res, 400, "Dividend must be more than 0");
    return { type, date, profit: round(profit) };
  }
  const amount = toNumber(input.amount);
  const expense = toNumber(input.expense);
  if (!(amount > 0)) fail(res, 400, "Number of shares must be more than 0");
  if (expense === undefined || expense < 0) {
    fail(res, 400, "Amount must be 0 or more");
  }
  let expenseInEur = toNumber(input.expenseInEur);
  if (expenseInEur === undefined) {
    const rate = eurRate(asset);
    if (!rate) fail(res, 400, "Amount in EUR could not be calculated");
    expenseInEur = expense * rate;
  }
  return {
    type,
    date,
    amount,
    expense,
    expenseInEur: round(expenseInEur),
    price: round(expense / amount, 4),
  };
};

//Recalculates a holding from its transactions, with `extra` added or changed
//and `excludeIds` removed. Returns the transactions that need saving.
const recalculateHolding = async (holding, extra, excludeIds, res) => {
  const asset = await Asset.findById(holding.asset);
  ensureOpening(holding, asset);
  const skip = [...excludeIds, ...extra.map((t) => t._id)];
  const stored = await Transaction.find({
    holding: holding._id,
    _id: { $nin: skip },
  });
  const all = [...stored, ...extra];
  try {
    replayHolding(holding, all);
  } catch (error) {
    if (error instanceof HoldingError) fail(res, 400, error.message);
    throw error;
  }
  return all.filter((t) => t.isNew || t.isModified());
};

const saveAll = async (transactions) => {
  for (const t of transactions) await t.save();
};

// @desc    Add new transaction, and change the holding by it
// @Route   POST /api/transactions
// @access  Private

const addTransaction = asyncHandler(async (req, res) => {
  const asset = await Asset.findOne({ ticker: req.body.ticker });
  if (!asset) fail(res, 404, "Asset not found");
  const values = transactionValues(req.body, asset, res);

  await runExclusive(async () => {
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    if (!portfolio) fail(res, 404, "Portfolio not found");
    const holding = portfolio.assets.find((a) => a.ticker === asset.ticker);
    if (!holding) fail(res, 404, "Asset is not in your portfolio");

    const transaction = new Transaction({
      ...values,
      portfolio: portfolio._id,
      asset: asset._id,
      holding: holding._id,
    });
    const changed = await recalculateHolding(holding, [transaction], [], res);
    await saveAll(changed);
    portfolio.transactions.push({ transaction: transaction._id });
    try {
      await portfolio.save();
    } catch (error) {
      await Transaction.deleteOne({ _id: transaction._id });
      throw error;
    }
  });

  await updateUserPortfolio(req.user.id);
  res.status(201).json("Transaction successfully added to portfolio.");
});

// @desc    Get portfolio transactions
// @Route   GET /api/transactions
// @access  Private

const getTransactions = asyncHandler(async (req, res) => {
  if (req.user.id) {
    const portfolio = await Portfolio.findOne({
      user: req.user.id,
    });
    if (portfolio) {
      const transactions = await Transaction.find({
        portfolio: portfolio.id,
      }).populate("asset");
      res.json(transactions);
    } else {
      res.status(400).json("No transactions found for user.");
    }
  } else {
    res.status(401).json("Not allowed.");
  }
});

// @desc    Delete transactions, and recalculate the holdings without them
// @Route   DELETE /api/transactions
// @access  Private

const deleteTransaction = asyncHandler(async (req, res) => {
  const { selected } = req.body;
  if (!Array.isArray(selected) || !selected.length) {
    fail(res, 400, "No transactions selected");
  }
  const ids = [...new Set(selected.map((t) => String(t?.id)))];
  if (!ids.every((id) => mongoose.isValidObjectId(id))) {
    fail(res, 404, "Transaction not found");
  }

  await runExclusive(async () => {
    //Only transactions in the user's own portfolio can be deleted.
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    const transactions = portfolio
      ? await Transaction.find({ _id: { $in: ids }, portfolio: portfolio._id })
      : [];
    if (transactions.length !== ids.length) {
      fail(res, 404, "Transaction not found");
    }

    const holdingIds = new Set(
      transactions.filter((t) => t.holding).map((t) => String(t.holding))
    );
    let changed = [];
    for (const holdingId of holdingIds) {
      const holding = portfolio.assets.id(holdingId);
      if (holding) {
        changed = changed.concat(
          await recalculateHolding(holding, [], ids, res)
        );
      }
    }
    await saveAll(changed);
    await Transaction.deleteMany({ _id: { $in: ids } });
    portfolio.transactions = portfolio.transactions.filter(
      (t) => !ids.includes(String(t.transaction))
    );
    await portfolio.save();
  });

  await updateUserPortfolio(req.user.id);
  res.json({ message: "Transactions removed" });
});

// @desc    Edit transaction, and recalculate the holding
// @Route   PUT /api/transactions/:id
// @access  Private

const editTransaction = asyncHandler(async (req, res) => {
  const body = req.body;
  const id = req.params.id || body.id;
  if (!mongoose.isValidObjectId(id)) fail(res, 404, "Transaction not found");

  await runExclusive(async () => {
    //Only transactions in the user's own portfolio can be edited.
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    const transaction =
      portfolio &&
      (await Transaction.findOne({ _id: id, portfolio: portfolio._id }));
    if (!transaction) fail(res, 404, "Transaction not found");
    const asset = await Asset.findById(transaction.asset);

    const pick = (value, old) => (isEmpty(value) ? old : value);
    const expense = pick(body.expense, transaction.expense);
    let expenseInEur = pick(body.expenseInEur, undefined);
    if (expenseInEur === undefined) {
      //Keep the exchange rate from the time of the transaction.
      expenseInEur =
        parseFloat(expense) === transaction.expense
          ? transaction.expenseInEur
          : transaction.expense > 0 && transaction.expenseInEur !== undefined
          ? (expense * transaction.expenseInEur) / transaction.expense
          : undefined;
    }
    const values = transactionValues(
      {
        type: pick(body.type, transaction.type),
        date: pick(body.date, transaction.date),
        amount: pick(body.sharesAmount, transaction.amount),
        expense,
        expenseInEur,
        profit: pick(body.profit, transaction.profit),
      },
      asset,
      res
    );
    transaction.set(values);

    const holding = transaction.holding
      ? portfolio.assets.id(transaction.holding)
      : null;
    if (holding) {
      await saveAll(await recalculateHolding(holding, [transaction], [], res));
      await portfolio.save();
    } else {
      //Holding was deleted, or the transaction is older than this logic.
      await transaction.save();
    }
  });

  await updateUserPortfolio(req.user.id);
  res.status(204).end();
});

export { addTransaction, getTransactions, deleteTransaction, editTransaction };
