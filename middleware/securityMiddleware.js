//Rejects requests whose body or query has keys like "$gt" or "a.b". Those
//would turn a value into a database query operator, for example
//{ "ticker": { "$ne": null } } would match any asset.
const hasOperatorKey = (value, depth = 0) => {
  if (depth > 20) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasOperatorKey(item, depth + 1));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).some(
      ([key, item]) =>
        key.startsWith("$") ||
        key.includes(".") ||
        hasOperatorKey(item, depth + 1)
    );
  }
  return false;
};

const rejectOperators = (req, res, next) => {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query)) {
    res.status(400);
    return next(new Error("Invalid request"));
  }
  next();
};

export { rejectOperators, hasOperatorKey };
