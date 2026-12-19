//One-time fix for sales saved before profit from sales was stored on the Sell
//transaction. Those sales show no profit. If the purchases of the asset were
//entered as Buy transactions, the profit can be worked out again: the Buy and
//Sell transactions are replayed in date order, like new sales are (average
//purchase price).
//
//Sales that cannot be worked out are listed. That happens when the holding was
//added with a total invested amount instead of Buy transactions, and was
//later deleted: its purchase cost is gone.
//
//Shows what it would change:  node scripts/recoverSaleProfit.js
//Changes the data:            node scripts/recoverSaleProfit.js --apply
//Only one user:               add --user <user id>
import dotenv from "dotenv";
import mongoose from "mongoose";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { replayHolding, HoldingError } from "../utils/holdings.js";

dotenv.config();
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const userIndex = args.indexOf("--user");
const filter = userIndex >= 0 ? { user: args[userIndex + 1] } : {};
const day = (date) => new Date(date).toISOString().slice(0, 10);
const missingProfit = (t) =>
  t.type === "Sell" &&
  (t.profit === undefined || t.profit === null) &&
  (t.costInEur === undefined || t.costInEur === null);

await mongoose.connect(process.env.MONGO_URI);
console.log(
  `Database: ${mongoose.connection.name}. ${apply ? "Changing data." : "Showing changes only, nothing is saved. Add --apply to save."}`
);

const totals = { recovered: 0, notRecoverable: 0, profit: 0 };
for (const portfolio of await Portfolio.find(filter)) {
  const transactions = await Transaction.find({ portfolio: portfolio._id });
  const assetIds = [
    ...new Set(transactions.filter(missingProfit).map((t) => String(t.asset))),
  ];
  for (const assetId of assetIds) {
    const asset = await Asset.findById(assetId);
    const name = asset?.ticker || assetId;
    const ofAsset = transactions.filter((t) => String(t.asset) === assetId);
    const missing = ofAsset.filter(missingProfit);

    //keepSoldProfit.js already moved this asset's profit into a transaction
    //(0 shares). Working it out again would count it twice.
    if (ofAsset.some((t) => t.type === "Sell" && !t.amount && t.profit)) {
      console.log(
        `  ${name}: skipped, its profit from sales is already stored in a separate transaction.`
      );
      continue;
    }
    //Old sales lowered the holding's invested amount by the whole sale amount,
    //so for a holding that still exists that profit is already in its numbers.
    //Sales from before the holding was added (again) are not.
    const current = portfolio.assets.find((h) => String(h.asset) === assetId);
    const holdingSince = current?.createdAt ? new Date(current.createdAt) : null;
    if (
      current &&
      missing.some((t) => !holdingSince || new Date(t.date) >= holdingSince)
    ) {
      console.log(
        `  ${name}: skipped, the holding is still in the portfolio and its numbers already include these sales. Check it by hand.`
      );
      totals.notRecoverable += missing.length;
      continue;
    }
    if (missing.some((t) => !Number.isFinite(t.expenseInEur))) {
      console.log(`  ${name}: skipped, a sale has no amount in EUR.`);
      totals.notRecoverable += missing.length;
      continue;
    }

    //Only Buys and Sells; dividends do not change the purchase cost.
    const trades = ofAsset.filter((t) => t.type === "Buy" || t.type === "Sell");
    const holding = {
      ticker: name,
      opening: { sharesAmount: 0, spent: 0, spentInEur: 0, realizedProfit: 0, profit: 0 },
    };
    try {
      replayHolding(holding, trades);
    } catch (error) {
      if (!(error instanceof HoldingError)) throw error;
      //More was sold than the Buy transactions bought: some shares were added
      //to the holding as a total amount, whose cost is not known.
      console.log(
        `  ${name}: cannot be worked out, the Buy transactions do not cover the sales (${error.message})`
      );
      totals.notRecoverable += missing.length;
      continue;
    }

    for (const t of missing) {
      console.log(
        `  ${name}: sale on ${day(t.date)} of ${t.amount} shares for ${t.expenseInEur} EUR: cost ${t.costInEur} EUR, profit ${t.profit} EUR`
      );
      totals.recovered++;
      totals.profit += t.profit;
    }
    if (apply) {
      //Only the sales without profit are saved. Newer sales keep their values.
      for (const t of missing) {
        await Transaction.updateOne(
          { _id: t._id },
          { $set: { profit: t.profit, cost: t.cost, costInEur: t.costInEur } }
        );
      }
    }
  }
}
console.log(
  `${totals.recovered} sale(s) ${apply ? "fixed" : "can be fixed"}, total profit ${Math.round(totals.profit * 100) / 100} EUR. ${totals.notRecoverable} sale(s) cannot be worked out.`
);
await mongoose.disconnect();
