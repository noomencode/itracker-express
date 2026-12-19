# itracker-express

Back-end of the investment tracker (Express + MongoDB). The front-end is in
`itracker-react`.

## Running it

- Node 22 or newer.
- `.env` needs `MONGO_URI`, `JWT_SECRET` (at least 16 characters), `PORT` and
  `NODE_ENV`. The server does not start without `JWT_SECRET`.
- `npm start` runs the server, `npm test` runs the unit tests in `tests/`.
  The deploy workflow runs the tests before it deploys `main` to Azure.
- When the server starts it recalculates every portfolio. To try changes
  locally, point `MONGO_URI` at a test database (for example `itracker-test`),
  never at the production one.

## How the numbers are calculated

All totals are in EUR. Holdings in other currencies are converted with the
asset's current exchange rate (price in EUR / price in its own currency).
Swedish (SEK) prices are converted to EUR when they are fetched, so amounts
for SEK assets are entered in EUR. London prices (GBp) are in pence.

### Holdings (`utils/holdings.js`)

A holding is replayed from its starting values (`opening`) plus its
transactions, in date order:

- **Buy** adds shares and cost.
- **Sell** removes shares at the average purchase price. The sale's profit
  (sale amount in EUR minus the cost of the sold shares in EUR) is stored on
  the Sell transaction, so it stays when the holding is deleted. Selling more
  shares than owned on that date is refused.
- **Dividend** is stored in EUR. Dividends entered in another currency are
  converted.

Adding an asset with shares saves the purchase as a Buy transaction on the
purchase date, so every purchase is a transaction. Editing a holding's numbers
by hand makes them its new starting values.

### Portfolio totals (`utils/performance.js`)

Each figure exists without crypto (the default) and with crypto
(`...WithCrypto`).

| Figure | Meaning |
| --- | --- |
| Value | Shares × current price in EUR |
| Cost of holdings (`expenses`) | What the shares still held cost |
| Profit from sales (`realizedProfit`) | Sum of the profit on Sell transactions |
| Total profit (`profit`) | Value − cost of holdings + profit from sales |
| Total yield | Total profit ÷ (cost of holdings + cost of everything sold) |
| … incl. dividends | The same with all dividends added to the profit |
| Return this year (`annualYield`) | See below |
| Invested this year | Change of cost of holdings since the start of the year + cost of what was sold this year |
| Daily change | Value now compared to the value at the previous close |

**Return this year**, including dividends:

```
gain = value now − value at the start of the year − money put in
       + profit from sales this year + dividends this year
return = gain ÷ (value at the start of the year + money put in)
```

"Value at the start of the year" is the last monthly history item from
before this year. "Money put in" is the invested-this-year figure above, so
adding money is not counted as gain and selling does not change the gain.
Timing within the year is not weighted. When there is no value from before
this year but there are older purchases, the return is not known and the
app shows N/A.

### History

Each portfolio keeps one history item a month, updated until the month ends.
Prices are refreshed when a user opens the app (at most every 5 minutes) and
every 30 minutes in the background while the server runs.

### Importing statements

On the Transactions page, Import CSV reads a Lightyear account statement:

- Buys (cost including the fee), sales (amount after the fee) and dividends
  (after tax) are imported; deposits, conversions and other rows are listed
  as not imported.
- Amounts are converted to EUR at the exchange rate of the transaction's day.
- Each asset is matched to a Yahoo Finance ticker by portfolio, ISIN and
  currency; tickers can be changed before importing. Assets that are not in
  the portfolio are added.
- Nothing is imported twice: rows with a broker reference imported before, or
  like a transaction entered by hand (same type, day and number of shares),
  are skipped. Statements can be imported in any order and again.
- An asset whose sales are not covered by its purchases is not imported, and
  the answer says so; import the older statement first.
- Rows older than a holding's hand-entered starting values are not chosen,
  because those values probably include them.

### Recalculating history

Recalculate history (Transactions page, and after an import) values every
finished month since the first transaction again: the holdings are replayed
from the transactions up to the end of the month and valued at that day's
closing price and exchange rate from Yahoo Finance. Past years' returns, the
start of this year and the goals then come from the transactions. It replaces
the history kept so far. Holdings without past prices are valued at cost and
listed.

## One-time data fixes

Each shows what it would change and saves only with `--apply`. Add
`--user <user id>` to limit it to one user. Run them with `MONGO_URI` pointing
at the right database, in this order:

1. `scripts/fixTransactionDates.js`: transaction dates saved one day early by
   the old date picker (default time zone Europe/Tallinn).
2. `scripts/keepSoldProfit.js`: fully sold holdings whose profit was hidden as
   a negative invested amount.
3. `scripts/recoverSaleProfit.js`: old sales without profit, worked out from
   the asset's Buy transactions.
4. `scripts/openingToBuy.js`: holdings added with a total amount get a Buy
   transaction (dated when they were added; change the date afterwards).

## Security

- Logins are JSON Web Tokens, valid for 7 days. A 401 answer makes the
  front-end log the user out.
- Failed logins are limited to 10 per 15 minutes and new accounts to 5 an hour
  per IP address. Requests that go on to Yahoo Finance are limited to 60 a
  minute.
- Request bodies with keys that start with `$` or contain `.` are refused, so
  that values cannot become database query operators.
- Security headers are set with helmet.
