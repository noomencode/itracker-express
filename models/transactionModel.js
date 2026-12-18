import mongoose from "mongoose";

const transactionSchema = mongoose.Schema(
  {
    portfolio: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: "User",
    },
    date: {
      type: Date,
      required: true,
    },
    asset: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: "Asset",
    },
    type: {
      type: String,
      required: true,
    },
    amount: {
      type: Number,
    },
    expense: {
      type: Number,
    },
    expenseInEur: {
      type: Number,
    },
    price: {
      type: Number,
    },
    //Dividend amount, or profit in EUR for a sale.
    profit: {
      type: Number,
    },
    //Purchase cost of sold shares, in the asset's currency and in EUR.
    cost: {
      type: Number,
    },
    costInEur: {
      type: Number,
    },
    //Holding in the portfolio that this transaction changes.
    holding: {
      type: mongoose.Schema.Types.ObjectId,
    },
  },
  {
    timestamps: true,
  }
);

const Transaction = mongoose.model("Transaction", transactionSchema);

export default Transaction;
