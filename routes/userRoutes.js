import express from "express";
import {
  authUser,
  registerUser,
  getUserProfile,
  changePassword,
} from "../controllers/userController.js";
import { protect } from "../middleware/authMiddleware.js";
import {
  loginLimiter,
  registerLimiter,
} from "../middleware/rateLimitMiddleware.js";

const router = express.Router();
router.route("/").post(registerLimiter, registerUser);
router.route("/login").post(loginLimiter, authUser);
router.route("/changePassword").post(protect, changePassword);
router.route("/profile").get(protect, getUserProfile);
export default router;
