import asyncHandler from "express-async-handler";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { runExclusive, updateUserPortfolio } from "../scripts/addHistory.js";
import { toNumber, round, eurRate } from "../utils/holdings.js";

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
        res.json(portfolio);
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
  console.log(portfolio);
});

// @desc    Add asset to portfolio
// @Route   PUT /api/portfolio/assets
// @access  Private

const addAssetToPortfolio = asyncHandler(async (req, res) => {
  const { ticker, name, sharesAmount, spent, customType } = req.body;
  const tickerExists = await Portfolio.findOne({
    user: req.user.id,
    assets: { $elemMatch: { ticker: ticker } },
  });

  if (tickerExists) {
    return res.status(400).json("Asset already in portfolio");
  }
  const asset = await Asset.findOne({ ticker: ticker });
  if (!asset) {
    res.status(404);
    throw new Error("Asset not found");
  }
  const assetId = asset.id;
  const spentInEur = amountInEur(spent, req.body.spentInEur, asset);
  const newAsset = {
    ticker: ticker,
    name: name,
    sharesAmount: sharesAmount,
    spent: spent,
    spentInEur: spentInEur,
    customType: customType,
    asset: assetId,
    //Transactions change the holding from these values.
    opening: {
      sharesAmount: toNumber(sharesAmount) ?? 0,
      spent: toNumber(spent) ?? 0,
      spentInEur: toNumber(spentInEur) ?? 0,
      realizedProfit: 0,
      profit: 0,
    },
  };

  const portfolio = await Portfolio.findOneAndUpdate(
    //{ user: req.session.user_id },
    { user: req.user.id },
    {
      $push: {
        assets: newAsset,
      },
    },
    //Users without a portfolio get one with their first asset.
    { upsert: true, new: true }
  );
  if (portfolio) {
    res.status(201);
    res.send(`Asset added to portfolio!`);
  } else {
    res.status(400);
    throw new Error("Invalid portfolio data");
  }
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

// @desc    Add goals to portfolio
// @Route   POST /api/portfolio/goals
// @access  Private

const addPortfolioGoals = asyncHandler(async (req, res) => {
  const { year, valueGrowth, investments } = req.body;

  const goals = {
    year: year,
    valueGrowth: valueGrowth,
    investments: investments,
  };

  const portfolio = await Portfolio.findOneAndUpdate(
    { user: req.user.id },
    {
      $push: {
        goals: goals,
      },
    }
  );
  if (portfolio) {
    res.status(201);
    res.send(`Goals added to portfolio!`);
  } else {
    res.status(400);
    throw new Error("Invalid portfolio data");
  }
});

// @desc    Edit goals in portfolio
// @Route   PUT /api/portfolio/goals
// @access  Private

const editPortfolioGoals = asyncHandler(async (req, res) => {
  const { year, valueGrowth, investments } = req.body;
  const portfolio = await Portfolio.findOne({
    user: req.user.id,
  });
  const goal = portfolio?.goals.find((g) => g.year === String(year));
  if (!goal) {
    res.status(404);
    throw new Error("Goals not found");
  }

  goal.valueGrowth = valueGrowth ?? goal.valueGrowth;
  goal.investments = investments ?? goal.investments;

  await portfolio.save();
  res.status(201).json(`Goals updated successfully`);
  console.log(goal);
});

export {
  createPortfolio,
  addPerformanceHistory,
  addAssetToPortfolio,
  getPortfolio,
  deleteAssetFromPortfolio,
  editPortfolioAsset,
  addPortfolioGoals,
  editPortfolioGoals,
};
