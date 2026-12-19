import jwt from "jsonwebtoken";

//Login token, valid for 7 days.
const generateToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: "7d",
  });

export default generateToken;
