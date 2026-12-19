import express from "express";
import connectDB from "./config/db.js";
import cors from "cors";
import dotenv from "dotenv";
import helmet from "helmet";
import assetRoutes from "./routes/assetRoutes.js";
import transactionRoutes from "./routes/transactionRoutes.js";
import portfolioRoutes from "./routes/portfolioRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import watchlistRoutes from "./routes/watchlistRoutes.js";
import { notFound, errorHandler } from "./middleware/errorMiddleware.js";
import { rejectOperators } from "./middleware/securityMiddleware.js";
import { runCalculationsAndUpdatePortfolio } from "./scripts/addHistory.js";
import { refreshQuotes } from "./controllers/assetController.js";

dotenv.config();

//Logins cannot be checked without the secret, so do not start without it.
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error("JWT_SECRET is missing or shorter than 16 characters.");
  process.exit(1);
}

connectDB();
const app = express();
const PORT = process.env.PORT || 5000;

app.listen(
  PORT,
  console.log(`Server running in ${process.env.NODE_ENV} on port ${PORT}`)
);
//Security headers. The API is called from the front-end's own domain, so its
//responses must be readable from there.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
//Account statements can be larger than other requests.
app.use("/api/transactions/import", express.json({ limit: "2mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(rejectOperators);

//The app runs behind one proxy on Azure. Trusting only that one keeps the
//client's address from being faked, which the login limit relies on.
app.set("trust proxy", 1);

app.use(
  cors({
    credentials: true,
    origin:
      process.env.NODE_ENV === "production"
        ? "https://investenzo.onrender.com"
        : "http://localhost:3000",
  })
);

app.use("/api/portfolio", portfolioRoutes);
app.use("/api/watchlist", watchlistRoutes);
app.use("/api/assets", assetRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/users", userRoutes);

app.use(notFound);
app.use(errorHandler);

runCalculationsAndUpdatePortfolio();

//Keeps prices and the monthly history up to date while the server runs, also
//when nobody opens the app (for example at the end of the year).
const BACKGROUND_REFRESH = 30 * 60 * 1000;
setInterval(() => {
  refreshQuotes().catch((error) =>
    console.error("Background price refresh failed:", error.message)
  );
}, BACKGROUND_REFRESH).unref();
