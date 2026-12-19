import { rateLimit, ipKeyGenerator } from "express-rate-limit";

//Azure may add the port to the address ("1.2.3.4:5678"), which would give
//every connection its own limit.
const clientKey = (req) =>
  ipKeyGenerator((req.ip || "").replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1"));

const limiter = (options) =>
  rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: clientKey,
    ...options,
  });

//Requests that go on to Yahoo Finance (search, quotes), so that the app cannot
//be used to flood it.
const yahooLimiter = limiter({
  windowMs: 60 * 1000,
  limit: 60,
  message: { message: "Too many requests. Please try again in a minute." },
});

//Stops guessing passwords. Only failed logins count.
const loginLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { message: "Too many failed logins. Please try again in 15 minutes." },
});

const registerLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  message: { message: "Too many new accounts. Please try again later." },
});

export { loginLimiter, registerLimiter, yahooLimiter };
