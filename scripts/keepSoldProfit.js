//One-time fix for holdings that were sold before profit from sales was stored.
//Those sales lowered the holding's invested amount, so a fully sold holding
//shows its profit as a negative invested amount, which is lost if the holding
//is deleted. This moves that profit into a Sell transaction.
//
//Shows what it would change:  node scripts/keepSoldProfit.js
//Changes the data:            node scripts/keepSoldProfit.js --apply
//Only one user:               add --user <user id>
import dotenv from "dotenv";
import mongoose from "mongoose";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";

dotenv.config();
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const userIndex = args.indexOf("--user");
const filter = userIndex >= 0 ? { user: args[userIndex + 1] } : {};
const round = (value) => Math.round(value * 100) / 100;

await mongoose.connect(process.env.MONGO_URI);
console.log(
  `Database: ${mongoose.connection.name}. ${apply ? "Changing data." : "Showing changes only, nothing is saved. Add --apply to save."}`
);

let moved = 0;
for (const portfolio of await Portfolio.find(filter)) {
  let isChanged = false;
  for (const holding of portfolio.assets) {
    const spentInEur = holding.spentInEur || 0;
    if (holding.sharesAmount > 0) {
      if (spentInEur < 0) {
        console.log(
          `  Not changed: ${holding.ticker} in portfolio ${portfolio.id} still has shares, with ${spentInEur} EUR invested. Check its numbers by hand.`
        );
      }
      continue;
    }
    if (!spentInEur && !holding.spent) continue;

    const profit = round(-spentInEur);
    //Earlier sales of this asset tell when it was sold and for how much.
    const sales = await Transaction.find({
      portfolio: portfolio._id,
      asset: holding.asset,
      type: "Sell",
      costInEur: { $exists: false },
    }).sort({ date: 1 });
    const proceeds = sales.reduce((sum, t) => sum + (t.expenseInEur || 0), 0);
    const date = sales.length ? sales[sales.length - 1].date : new Date();
    console.log(
      `  ${holding.ticker} in portfolio ${portfolio.id}: profit ${profit} EUR from sales moved to a transaction dated ${date.toISOString().slice(0, 10)}`
    );
    moved++;
    if (!apply) continue;

    const transaction = await Transaction.create({
      portfolio: portfolio._id,
      asset: holding.asset,
      date,
      type: "Sell",
      amount: 0,
      expense: 0,
      expenseInEur: 0,
      profit,
      //Purchase cost of what was sold, if the sale amounts are known.
      costInEur: proceeds > 0 ? round(proceeds - profit) : 0,
    });
    portfolio.transactions.push({ transaction: transaction._id });
    holding.spent = 0;
    holding.spentInEur = 0;
    holding.realizedProfit = round((holding.realizedProfit || 0) + profit);
    holding.opening = {
      sharesAmount: 0,
      spent: 0,
      spentInEur: 0,
      realizedProfit: holding.realizedProfit,
      profit: holding.profit || 0,
    };
    isChanged = true;
  }
  if (isChanged) await portfolio.save();
}
console.log(`${moved} sold holding(s) ${apply ? "fixed" : "to fix"}.`);
await mongoose.disconnect();
