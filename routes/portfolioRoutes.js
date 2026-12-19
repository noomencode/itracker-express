import express from "express";
import {
  createPortfolio,
  addAssetToPortfolio,
  getPortfolio,
  deleteAssetFromPortfolio,
  editPortfolioAsset,
  addPerformanceHistory,
  savePortfolioGoals,
} from "../controllers/portfolioController.js";
import { protect } from "../middleware/authMiddleware.js";

import { rebuildPortfolioHistory } from "../controllers/historyController.js";
import { getInsights, saveTargets } from "../controllers/insightsController.js";
import { yahooLimiter } from "../middleware/rateLimitMiddleware.js";

const router = express.Router();

router.route("/").get(protect, getPortfolio);
router.route("/").post(protect, createPortfolio);
router.route("/").put(protect, addPerformanceHistory);
router.route("/assets").put(protect, addAssetToPortfolio);
router.route("/assets/:id").put(protect, editPortfolioAsset);
router.route("/assets").delete(protect, deleteAssetFromPortfolio);
router.route("/history/rebuild").post(protect, yahooLimiter, rebuildPortfolioHistory);
router.route("/goals").post(protect, savePortfolioGoals);
router.route("/goals").put(protect, savePortfolioGoals);
router.route("/insights").get(protect, yahooLimiter, getInsights);
router.route("/targets").put(protect, saveTargets);

export default router;
