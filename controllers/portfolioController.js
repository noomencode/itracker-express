import asyncHandler from "express-async-handler";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { runExclusive, updateUserPortfolio } from "../scripts/addHistory.js";
import {
  toNumber,
  round,
  eurRate,
  replayHolding,
} from "../utils/holdings.js";

//Amount in EUR, when the form did not send it. Uses the asset's current rate.
const amountInEur = (spent, spentInEur, asset) => {
  const given = toNumber(spentInEur);
  if (given !== undefined) return given;
  const amount = toNumber(spent);
  const rate = eurRate(asset);
  return amount !== undefined && rate ? round(amount * rate) : undefined;
};

// @desc    Get current user's portfolio
// @Route   GET /api/portfolio
// @access  Private

const getPortfolio = asyncHandler(async (req, res) => {
  if (req.user.id) {
    //Holdings may have changed since the last calculation.
    await updateUserPortfolio(req.user.id);
    const portfolio = await Portfolio.find({
      user: req.user.id,
    }).populate("assets.asset");
    if (portfolio) {
      if (portfolio[0]?.assets?.length) {
        //What the sales of each holding cost and made, for the profit % of
        //sold holdings.
        const sales = await Transaction.aggregate([
          { $match: { portfolio: portfolio[0]._id, type: "Sell" } },
          {
            $group: {
              _id: "$holding",
              costInEur: { $sum: "$costInEur" },
              profit: { $sum: "$profit" },
            },
          },
        ]);
        const byHolding = new Map(sales.map((s) => [String(s._id), s]));
        const result = portfolio.map((p) => p.toObject());
        for (const holding of result[0].assets) {
          const sale = byHolding.get(String(holding._id));
          if (sale) {
            holding.sales = { costInEur: sale.costInEur, profit: sale.profit };
          }
        }
        res.json(result);
      } else {
        res.status(400).json("No assets found for user.");
      }
    } else {
      res.status(400).json("No portfolio found for user.");
    }
  } else {
    res.status(401).json("Not allowed.");
  }
});

// @desc    Create portfolio for user
// @Route   POST /api/portfolio
// @access  Private

const createPortfolio = asyncHandler(async (req, res) => {
  //Users can only create their own portfolio.
  const user = req.user.id;

  const portfolioExists = await Portfolio.findOne({
    user,
  });

  if (portfolioExists) {
    res.status(400);
    throw new Error("Portfolio already exists.");
  }

  const portfolio = await Portfolio.create({
    user,
  });

  if (portfolio) {
    res.status(201);
    res.send(`Portfolio created!`);
  } else {
    res.status(400);
    throw new Error("Invalid portfolio data");
  }
});

// @desc    Add historic values about portfolio performance
// @Route   PUT /api/portfolio
// @access  Private

const addPerformanceHistory = asyncHandler(async (req, res) => {
  const {
    date,
    worth,
    expenses,
    portfolioYield,
    dividends,
    profit,
    profitWithDividends,
    yieldWithDividends,
  } = req.body;
  const portfolio = await Portfolio.findOne({ user: req.user.id });
  const history = {
    date: date,
    year: new Date(date).getFullYear(),
    worth: worth,
    expenses: expenses,
    yield: portfolioYield,
    dividends: dividends,
    profit: profit,
    profitWithDividends: profitWithDividends,
    yieldWithDividends: yieldWithDividends,
  };
  portfolio.history.push(history);
  await portfolio.save();
  res.status(201).json(`Performance history added to portfolio.`);
});

// @desc    Add asset to portfolio
// @Route   PUT /api/portfolio/assets
// @access  Private

const addAssetToPortfolio = asyncHandler(async (req, res) => {
  const { ticker, name, customType } = req.body;
  const sharesAmount = toNumber(req.body.sharesAmount) ?? 0;
  const spent = toNumber(req.body.spent) ?? 0;
  if (sharesAmount < 0 || spent < 0) {
    res.status(400);
    throw new Error("Number of shares and amount cannot be negative");
  }
  //The purchase is saved as a Buy transaction on this date.
  const date = req.body.date ? new Date(req.body.date) : new Date();
  if (Number.isNaN(date.getTime()) || date - Date.now() > 24 * 3600 * 1000) {
    res.status(400);
    throw new Error("Purchase date is invalid or in the future");
  }
  const asset = await Asset.findOne({ ticker: String(ticker) });
  if (!asset) {
    res.status(404);
    throw new Error("Asset not found");
  }
  const spentInEur = amountInEur(spent, req.body.spentInEur, asset);
  if (sharesAmount > 0 && spentInEur === undefined) {
    res.status(400);
    throw new Error("Amount in EUR could not be calculated");
  }

  await runExclusive(async () => {
    const portfolio =
      (await Portfolio.findOne({ user: req.user.id })) ||
      //Users without a portfolio get one with their first asset.
      new Portfolio({ user: req.user.id });
    if (portfolio.assets.some((a) => a.ticker === asset.ticker)) {
      res.status(400);
      throw new Error("Asset already in portfolio");
    }
    portfolio.assets.push({
      ticker: asset.ticker,
      name: name,
      customType: customType,
      asset: asset._id,
      sharesAmount: 0,
      spent: 0,
      spentInEur: 0,
      //Everything the holding has comes from its transactions.
      opening: { sharesAmount: 0, spent: 0, spentInEur: 0, realizedProfit: 0, profit: 0 },
    });
    const holding = portfolio.assets[portfolio.assets.length - 1];

    let purchase;
    if (sharesAmount > 0) {
      purchase = new Transaction({
        portfolio: portfolio._id,
        asset: asset._id,
        holding: holding._id,
        type: "Buy",
        date,
        amount: sharesAmount,
        expense: spent,
        expenseInEur: round(spentInEur),
        price: round(spent / sharesAmount, 4),
      });
      replayHolding(holding, [purchase]);
      await purchase.save();
      portfolio.transactions.push({ transaction: purchase._id });
    }
    try {
      await portfolio.save();
    } catch (error) {
      if (purchase) await Transaction.deleteOne({ _id: purchase._id });
      throw error;
    }
  });
  await updateUserPortfolio(req.user.id);
  res.status(201).send(`Asset added to portfolio!`);
});

// @desc    Delete asset from portfolio
// @Route   DELETE /api/portfolio/assets
// @access  Private

const deleteAssetFromPortfolio = asyncHandler(async (req, res) => {
  const { selected } = req.body;
  if (!Array.isArray(selected) || !selected.length) {
    res.status(400);
    throw new Error("No assets selected");
  }
  //Transactions are kept, so profit from sales stays in the totals.
  await runExclusive(async () => {
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    const ids = selected.map((a) => String(a?.id));
    if (!portfolio || !ids.every((id) => portfolio.assets.id(id))) {
      res.status(404);
      throw new Error("Asset not found");
    }
    for (const id of ids) portfolio.assets.pull(id);
    await portfolio.save();
  });
  await updateUserPortfolio(req.user.id);
  res.status(201).json(`Asset(s) deleted successfully from portfolio.`);
});

// @desc    Edit asset in portfolio
// @Route   PUT /api/portfolio/assets/:id
// @access  Private

const editPortfolioAsset = asyncHandler(async (req, res) => {
  //Dividends and sales are added as transactions, not here.
  const { name, customType } = req.body;
  const numbers = {
    sharesAmount: toNumber(req.body.sharesAmount),
    spent: toNumber(req.body.spent),
    spentInEur: toNumber(req.body.spentInEur),
  };
  await runExclusive(async () => {
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    const asset = portfolio?.assets.id(req.params.id);
    if (!asset) {
      res.status(404);
      throw new Error("Asset not found");
    }
    asset.name = name ? name : asset.name;
    asset.customType = customType ? customType : asset.customType;
    if (numbers.spent !== undefined && numbers.spentInEur === undefined) {
      numbers.spentInEur = amountInEur(
        numbers.spent,
        undefined,
        await Asset.findById(asset.asset)
      );
    }

    //Values set by hand replace what the earlier transactions calculated.
    //Those transactions keep their profit, but no longer change the holding.
    const isChanged = Object.entries(numbers).some(
      ([key, value]) => value !== undefined && value !== asset[key]
    );
    if (isChanged) {
      for (const [key, value] of Object.entries(numbers)) {
        //These can be 0, for example when all shares are sold.
        if (value !== undefined) asset[key] = value;
      }
      asset.opening = {
        sharesAmount: asset.sharesAmount,
        spent: asset.spent,
        spentInEur: asset.spentInEur,
        realizedProfit: asset.realizedProfit || 0,
        profit: asset.profit || 0,
        date: new Date(),
      };
      await Transaction.updateMany(
        { holding: asset._id },
        { $unset: { holding: 1 } }
      );
    }
    await portfolio.save();
  });
  await updateUserPortfolio(req.user.id);
  res.status(201).json(`Asset updated successfully`);
});

// @desc    Set the goals of a year (added, or changed if the year has goals)
// @Route   POST or PUT /api/portfolio/goals
// @access  Private

const savePortfolioGoals = asyncHandler(async (req, res) => {
  const year = Number(req.body.year);
  const valueGrowth = toNumber(req.body.valueGrowth);
  const investments = toNumber(req.body.investments);
  const thisYear = new Date().getFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > thisYear + 1) {
    res.status(400);
    throw new Error("Year is invalid");
  }
  if (valueGrowth === undefined || investments === undefined) {
    res.status(400);
    throw new Error("Both goals must be numbers");
  }
  if (investments < 0 || Math.abs(valueGrowth) > 1e10 || investments > 1e10) {
    res.status(400);
    throw new Error("Goals are out of range");
  }
  await runExclusive(async () => {
    const portfolio = await Portfolio.findOne({ user: req.user.id });
    if (!portfolio) {
      res.status(404);
      throw new Error("Portfolio not found");
    }
    const goal = portfolio.goals.find((g) => g.year === String(year));
    if (goal) {
      goal.valueGrowth = valueGrowth;
      goal.investments = investments;
    } else {
      portfolio.goals.push({ year: String(year), valueGrowth, investments });
    }
    await portfolio.save();
  });
  res.status(201).json("Goals saved");
});

export {
  createPortfolio,
  addPerformanceHistory,
  addAssetToPortfolio,
  getPortfolio,
  deleteAssetFromPortfolio,
  editPortfolioAsset,
  savePortfolioGoals,
};
