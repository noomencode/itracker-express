import mongoose from "mongoose";

const portfolioSchema = mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: "User",
      unique: true,
    },
    //Calculated in utils/performance.js, see there what the fields mean.
    //Fields without "WithCrypto" leave cryptocurrency out.
    performance: {
      value: { type: Number },
      valuePreviousClose: { type: Number },
      expenses: { type: Number },
      dividends: { type: Number },
      dividendsThisYear: { type: Number },
      //Profit from sales, and the purchase cost of the sold shares.
      realizedProfit: { type: Number },
      realizedProfitThisYear: { type: Number },
      soldCost: { type: Number },
      profit: { type: Number },
      profitWithDividends: { type: Number },
      totalYield: { type: Number },
      totalYieldWithDividends: { type: Number },
      annualYield: { type: Number },
      investedThisYear: { type: Number },
      valueWithCrypto: { type: Number },
      expensesWithCrypto: { type: Number },
      realizedProfitWithCrypto: { type: Number },
      realizedProfitThisYearWithCrypto: { type: Number },
      soldCostWithCrypto: { type: Number },
      profitWithCrypto: { type: Number },
      profitWithDividendsWithCrypto: { type: Number },
      totalYieldWithCrypto: { type: Number },
      totalYieldWithDividendsWithCrypto: { type: Number },
      annualYieldWithCrypto: { type: Number },
    },
    //Target allocation by the description of holdings (customType).
    targets: [
      {
        group: { type: String, required: true },
        percent: { type: Number, required: true },
      },
    ],
    history: [
      {
        date: {
          type: Date,
          required: true,
        },
        year: {
          type: Number,
        },
        worth: {
          type: Number,
          required: true,
        },
        expenses: {
          type: Number,
          required: true,
        },
        worthWithCrypto: {
          type: Number,
        },
        expensesWithCrypto: {
          type: Number,
        },
        yield: {
          type: Number,
        },
        annualYield: {
          type: Number,
        },
        dividends: {
          type: Number,
        },
        profit: {
          type: Number,
        },
        realizedProfit: {
          type: Number,
        },
        profitWithDividends: {
          type: Number,
        },
        yieldWithDividends: {
          type: Number,
        },
      },
    ],
    assets: [
      {
        name: {
          type: String,
          required: true,
        },
        ticker: {
          type: String,
          required: true,
        },
        sharesAmount: {
          type: Number,
          required: true,
        },
        spent: {
          type: Number,
        },
        spentInEur: {
          type: Number,
        },
        customType: {
          type: String,
        },
        //Dividends received.
        profit: {
          type: Number,
        },
        //Profit from sales.
        realizedProfit: {
          type: Number,
        },
        //Values before the transactions that are applied to this holding.
        opening: {
          sharesAmount: { type: Number },
          spent: { type: Number },
          spentInEur: { type: Number },
          realizedProfit: { type: Number },
          profit: { type: Number },
          //When these values were set. Transactions from before it are
          //probably already included in them.
          date: { type: Date },
        },
        asset: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Asset",
        },
        createdAt: { type: Date, default: Date.now },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
    transactions: [
      {
        transaction: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Transaction",
        },
      },
    ],
    goals: [
      {
        year: {
          type: String,
          required: true,
        },
        valueGrowth: {
          type: Number,
          required: true,
        },
        investments: {
          type: Number,
          required: true,
        },
      },
    ],
  },
  {
    timestamps: true,
  }
);

const Portfolio = mongoose.model("Portfolio", portfolioSchema);

export default Portfolio;
