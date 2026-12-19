//One-time change for holdings added with a number of shares and an invested
//amount: their purchase becomes a Buy transaction, so that it shows on the
//Transactions page, in the yearly summary and in the export.
//
//The Buy is dated on the day the holding was added to the app (or before its
//first transaction). Change the date on the Transactions page if you know the
//real purchase date. The holding's numbers stay the same.
//
//Holdings with old sales whose profit is not stored are left alone: their
//invested amount was lowered by the sale amount and is not their real cost.
//
//Shows what it would change:  node scripts/openingToBuy.js
//Changes the data:            node scripts/openingToBuy.js --apply
//Only one user:               add --user <user id>
import dotenv from "dotenv";
import mongoose from "mongoose";
import Asset from "../models/assetModel.js";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";
import { ensureOpening, replayHolding, round } from "../utils/holdings.js";

dotenv.config();
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const userIndex = args.indexOf("--user");
const filter = userIndex >= 0 ? { user: args[userIndex + 1] } : {};
const day = (date) => new Date(date).toISOString().slice(0, 10);
const isOldSale = (t) =>
  t.type === "Sell" &&
  (t.profit === undefined || t.profit === null) &&
  (t.costInEur === undefined || t.costInEur === null);

await mongoose.connect(process.env.MONGO_URI);
console.log(
  `Database: ${mongoose.connection.name}. ${apply ? "Changing data." : "Showing changes only, nothing is saved. Add --apply to save."}`
);

let converted = 0;
let skipped = 0;
for (const portfolio of await Portfolio.find(filter)) {
  let isChanged = false;
  for (const holding of portfolio.assets) {
    const asset = await Asset.findById(holding.asset);
    ensureOpening(holding, asset);
    const { opening } = holding;
    if (!(opening.sharesAmount > 0)) {
      if (opening.spent || opening.spentInEur) {
        console.log(
          `  ${holding.ticker}: skipped, it starts with an amount but no shares (${opening.spentInEur} EUR). Check it by hand.`
        );
        skipped++;
      }
      continue;
    }
    const added = holding.createdAt ? new Date(holding.createdAt) : new Date();
    const oldSales = await Transaction.find({
      portfolio: portfolio._id,
      asset: holding.asset,
      type: "Sell",
    });
    if (oldSales.some((t) => isOldSale(t) && new Date(t.date) >= added)) {
      console.log(
        `  ${holding.ticker}: skipped, it has old sales without stored profit, so its invested amount is not its real cost. Check it by hand.`
      );
      skipped++;
      continue;
    }

    const linked = await Transaction.find({ holding: holding._id });
    const firstDate = linked.reduce(
      (min, t) => (new Date(t.date) < min ? new Date(t.date) : min),
      added
    );
    const before = {
      sharesAmount: holding.sharesAmount,
      spentInEur: holding.spentInEur,
    };
    const purchase = new Transaction({
      portfolio: portfolio._id,
      asset: holding.asset,
      holding: holding._id,
      type: "Buy",
      date: firstDate,
      amount: opening.sharesAmount,
      expense: opening.spent || 0,
      expenseInEur: round(opening.spentInEur || 0),
      price: round((opening.spent || 0) / opening.sharesAmount, 4),
      //Sorted before transactions on the same day.
      createdAt: new Date(0),
    });
    const newOpening = {
      sharesAmount: 0,
      spent: 0,
      spentInEur: 0,
      realizedProfit: opening.realizedProfit || 0,
      profit: opening.profit || 0,
    };
    //Check that the holding comes out the same.
    const check = { ticker: holding.ticker, opening: newOpening };
    replayHolding(check, [...linked, purchase]);
    if (
      Math.abs(check.sharesAmount - before.sharesAmount) > 1e-6 ||
      Math.abs(check.spentInEur - (before.spentInEur || 0)) > 0.02
    ) {
      console.log(
        `  ${holding.ticker}: skipped, its numbers would change (${before.sharesAmount} shares / ${before.spentInEur} EUR now, ${check.sharesAmount} / ${check.spentInEur} after). Check it by hand.`
      );
      skipped++;
      continue;
    }

    console.log(
      `  ${holding.ticker}: Buy of ${opening.sharesAmount} shares for ${opening.spent} ${asset?.currency || ""} (${opening.spentInEur} EUR), dated ${day(firstDate)}`
    );
    converted++;
    if (!apply) continue;
    await purchase.save();
    portfolio.transactions.push({ transaction: purchase._id });
    holding.opening = newOpening;
    isChanged = true;
  }
  if (isChanged) await portfolio.save();
}
console.log(
  `${converted} holding(s) ${apply ? "changed" : "to change"}, ${skipped} skipped.`
);
await mongoose.disconnect();
