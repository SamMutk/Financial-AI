const jwt = require("jsonwebtoken");

const authenticateToken = (req, res, next) => {
  // Read token securely from HttpOnly cookie first, fallback to Auth Header
  const token =
    req.cookies?.token ||
    (req.headers.authorization && req.headers.authorization.split(" ")[1]);

  if (!token) {
    return res
      .status(401)
      .json({
        status: "error",
        message: "Access denied. Authentication token required.",
      });
  }

  if (!process.env.JWT_SECRET) {
    return res
      .status(500)
      .json({ status: "error", message: "Authentication is not configured." });
  }

  try {
    const verifiedUser = jwt.verify(token, process.env.JWT_SECRET);
    req.user = verifiedUser;
    next();
  } catch (err) {
    return res
      .status(403)
      .json({ status: "error", message: "Invalid or expired session token." });
  }
};

module.exports = { authenticateToken };
