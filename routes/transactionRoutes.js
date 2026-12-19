import express from "express";
import {
  addTransaction,
  deleteTransaction,
  getTransactions,
  editTransaction,
} from "../controllers/transactionController.js";
import { protect } from "../middleware/authMiddleware.js";
import {
  previewImport,
  importTransactions,
} from "../controllers/importController.js";
import { yahooLimiter } from "../middleware/rateLimitMiddleware.js";

const router = express.Router();

router.route("/").get(protect, getTransactions);
router.route("/import/preview").post(protect, yahooLimiter, previewImport);
router.route("/import").post(protect, yahooLimiter, importTransactions);
router.route("/").post(protect, addTransaction);
router.route("/:id").put(protect, editTransaction);
router.route("/").delete(protect, deleteTransaction);

export default router;
