import express from "express";
import {
  getAssets,
  getTopAssets,
  getPopularAssets,
  getAssetById,
  addAsset,
  deleteAsset,
  searchAssets,
  getCurrencyRate,
  getSingleQuote,
  getQuotes,
} from "../controllers/assetController.js";
import { protect } from "../middleware/authMiddleware.js";
import { yahooLimiter } from "../middleware/rateLimitMiddleware.js";

const router = express.Router();

router.route("/").get(getAssets);
router.route("/getQuotes").get(protect, getQuotes);
router.route("/top").get(getTopAssets);
router.route("/popular").get(yahooLimiter, getPopularAssets);
router.route("/findById/:id").get(getAssetById);
router.route("/currency/:ticker").get(yahooLimiter, getCurrencyRate);
router.route("/quote/:ticker").get(yahooLimiter, getSingleQuote);
router.route("/search").post(yahooLimiter, searchAssets);
router.route("/").post(protect, yahooLimiter, addAsset);
router.route("/:id").delete(protect, deleteAsset);

export default router;
