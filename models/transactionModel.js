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
    //Split: shares after the split for each share before (10 for 10:1).
    ratio: {
      type: Number,
    },
    //Broker's reference of an imported transaction. The same reference is
    //never imported twice.
    reference: {
      type: String,
    },
    //"import" for transactions imported from a statement, "yahoo" for splits.
    source: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

transactionSchema.index({ portfolio: 1, reference: 1 });

const Transaction = mongoose.model("Transaction", transactionSchema);

export default Transaction;
