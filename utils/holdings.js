//A holding is calculated from its starting point (opening) and the transactions
//made after it. Profit from sales is stored on the Sell transactions, so it is
//kept when the holding is deleted.

const EPSILON = 1e-9;
//Brokers round fractional shares, also after splits: selling up to this many
//shares more than owned is selling all of them.
const SELL_TOLERANCE = 1e-6;

class HoldingError extends Error {}

const toNumber = (value) => {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : undefined;
};

const round = (value, decimals = 2) => {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

//Exchange rate from the asset's own currency to EUR.
const eurRate = (asset) => {
  if (!asset || asset.currency === "EUR") return 1;
  if (asset.price > 0 && asset.priceInEur > 0) {
    return asset.priceInEur / asset.price;
  }
  return undefined;
};

//Holdings made before transactions were applied on the server start from their
//current values.
const ensureOpening = (holding, asset) => {
  if (holding.opening?.sharesAmount !== undefined) return;
  let spentInEur = toNumber(holding.spentInEur);
  if (spentInEur === undefined) {
    const rate = eurRate(asset);
    spentInEur = rate ? round((holding.spent || 0) * rate) : 0;
  }
  holding.opening = {
    sharesAmount: holding.sharesAmount || 0,
    spent: holding.spent || 0,
    spentInEur,
    realizedProfit: holding.realizedProfit || 0,
    profit: holding.profit || 0,
  };
};

const sortByDate = (transactions) =>
  [...transactions].sort(
    (a, b) =>
      new Date(a.date) - new Date(b.date) ||
      new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
  );

//Recalculates the holding and the profit of every sale from the opening.
//Throws a HoldingError if more shares would be sold than owned at that time.
const replayHolding = (holding, transactions) => {
  const { opening } = holding;
  let sharesAmount = opening.sharesAmount || 0;
  let spent = opening.spent || 0;
  let spentInEur = opening.spentInEur || 0;
  let realizedProfit = opening.realizedProfit || 0;
  let dividends = opening.profit || 0;

  for (const t of sortByDate(transactions)) {
    if (t.type === "Buy") {
      sharesAmount += t.amount;
      spent += t.expense || 0;
      spentInEur += t.expenseInEur || 0;
    } else if (t.type === "Sell") {
      if (t.amount > sharesAmount + SELL_TOLERANCE) {
        const date = new Date(t.date).toISOString().slice(0, 10);
        throw new HoldingError(
          `Cannot sell ${t.amount} shares of ${holding.ticker} on ${date}, only ${round(sharesAmount, 8)} owned then.`
        );
      }
      //Sold shares take their part of the purchase cost (average cost).
      const part = sharesAmount > 0 ? Math.min(t.amount / sharesAmount, 1) : 0;
      const cost = spent * part;
      const costInEur = spentInEur * part;
      sharesAmount -= t.amount;
      spent -= cost;
      spentInEur -= costInEur;
      if (sharesAmount < SELL_TOLERANCE) {
        sharesAmount = 0;
        spent = 0;
        spentInEur = 0;
      }
      t.cost = round(cost);
      t.costInEur = round(costInEur);
      t.profit = round((t.expenseInEur || 0) - costInEur);
      realizedProfit += t.profit;
    } else if (t.type === "Dividend") {
      dividends += t.profit || 0;
    } else if (t.type === "Split" && t.ratio > 0) {
      //More (or fewer) shares for the same purchase cost.
      sharesAmount *= t.ratio;
    }
  }

  holding.sharesAmount = round(sharesAmount, 8);
  holding.spent = round(spent);
  holding.spentInEur = round(spentInEur);
  holding.realizedProfit = round(realizedProfit);
  holding.profit = round(dividends);
};

export { HoldingError, toNumber, round, eurRate, ensureOpening, replayHolding };
