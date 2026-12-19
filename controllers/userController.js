import asyncHandler from "express-async-handler";
import User from "../models/userModel.js";
import Portfolio from "../models/portfolioModel.js";
import generateToken from "../utils/generateToken.js";

const MIN_PASSWORD_LENGTH = 8;

//Emails are compared without caring about capital letters. Older accounts
//may have been saved with capitals, so they are found this way too.
const findByEmail = (email) =>
  User.findOne({ email: email.trim() }).collation({ locale: "en", strength: 2 });

// @desc    Auth user & get token
// @Route   POST /api/users/login
// @access  Public

const authUser = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== "string" || typeof password !== "string") {
    res.status(400);
    throw new Error("Email and password are required");
  }
  const user = await findByEmail(email);

  if (user && (await user.matchPassword(password))) {
    //generateToken(res, user._id);
    res.json({
      //_id: user._id,
      name: user.name,
      isAuthenticated: true,
      token: generateToken(user._id),
    });
  } else {
    res.status(401);
    throw new Error("Invalid email or password");
  }
});

// @desc    Register new user
// @Route   POST /api/users
// @access  Public

const registerUser = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (![name, email, password].every((v) => typeof v === "string" && v)) {
    res.status(400);
    throw new Error("Name, email and password are required");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400);
    throw new Error("Please enter a valid email address");
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    res.status(400);
    throw new Error(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`
    );
  }

  const userExists = await findByEmail(email);

  if (userExists) {
    res.status(400);
    throw new Error("User already exists");
  }

  const user = await User.create({
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
  });

  if (user) {
    //Every user has a portfolio, it is created here.
    await Portfolio.updateOne(
      { user: user._id },
      { $setOnInsert: { user: user._id } },
      { upsert: true }
    );
    //req.session.user_id = user._id;
    //await generateToken(res, user._id);
    res.status(201).json({
      name: user.name,
      isAuthenticated: true,
      token: generateToken(user._id),
      _id: user._id,
    });
  } else {
    res.status(400);
    throw new Error("Invalid user data");
  }
});

// @desc    Change password
// @Route   POST /api/users/changePassword
// @access  Private

const changePassword = asyncHandler(async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (![oldPassword, newPassword].every((v) => typeof v === "string" && v)) {
    res.status(400);
    throw new Error("Old and new password are required");
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    res.status(400);
    throw new Error(
      `New password must be at least ${MIN_PASSWORD_LENGTH} characters long`
    );
  }
  const user = await User.findById(req.user.id);
  try {
    if (user && (await user.matchPassword(oldPassword))) {
      user.password = newPassword;
      await user.save();
      return res
        .status(200)
        .json({ message: "Password changed successfully." });
    } else {
      //Not 401: the app logs the user out on 401.
      return res.status(400).json({
        message:
          "Something went wrong. Please check if passwords were entered correctly.",
      });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
});

// @desc    Get user profile
// @Route   POST /api/users/profile
// @access  Private

const getUserProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);

  if (user) {
    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
    });
  } else {
    res.status(404);
    throw new Error("User not found");
  }
});

export { authUser, registerUser, changePassword, getUserProfile };
