//One-time fix for transaction dates. The date picker used to send local
//midnight, which in Estonia is 21:00 or 22:00 UTC of the previous day, so the
//transactions show one day early (1 January even lands in the previous year).
//This stores each date as the calendar day it was in the given time zone.
//
//Shows what it would change:  node scripts/fixTransactionDates.js
//Changes the data:            node scripts/fixTransactionDates.js --apply
//Other time zone:             add --timezone <name>, default Europe/Tallinn
//Only one user:               add --user <user id>
import dotenv from "dotenv";
import mongoose from "mongoose";
import Portfolio from "../models/portfolioModel.js";
import Transaction from "../models/transactionModel.js";

dotenv.config();
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const timeZone = option("--timezone", "Europe/Tallinn");
const user = option("--user");
//"en-CA" formats dates as YYYY-MM-DD.
const calendarDay = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

await mongoose.connect(process.env.MONGO_URI);
console.log(
  `Database: ${mongoose.connection.name}, time zone ${timeZone}. ${apply ? "Changing data." : "Showing changes only, nothing is saved. Add --apply to save."}`
);

const filter = {};
if (user) {
  const portfolio = await Portfolio.findOne({ user });
  filter.portfolio = portfolio?._id ?? null;
}
let changed = 0;
for (const t of await Transaction.find(filter).sort({ date: 1 })) {
  const day = calendarDay.format(t.date);
  const fixed = new Date(`${day}T00:00:00.000Z`);
  if (fixed.getTime() === t.date.getTime()) continue;
  if (t.date.toISOString().slice(0, 10) !== day) {
    console.log(`  ${t.type} ${t.date.toISOString()} -> ${day}`);
  }
  changed++;
  if (apply) await Transaction.updateOne({ _id: t._id }, { $set: { date: fixed } });
}
console.log(
  `${changed} date(s) ${apply ? "fixed" : "to fix"} (only those whose day changes are listed).`
);
await mongoose.disconnect();
