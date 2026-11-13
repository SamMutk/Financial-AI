const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../db");
const { authenticateToken } = require("../middleware/auth");
const { getJwtSecret } = require("../services/secretConfig");

const authCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
  maxAge: 7 * 24 * 60 * 60 * 1000,
};
const authCookieClearOptions = { ...authCookieOptions };
delete authCookieClearOptions.maxAge;

const setAuthCookie = (res, token) => {
  res.cookie("token", token, authCookieOptions);
};

// POST /api/auth/register
router.post("/register", async (req, res) => {
  const { name, email, password } = req.body;

  if (!email || !password) {
    return res
      .status(400)
      .json({ status: "error", message: "Email and password are required" });
  }

  try {
    const jwtSecret = getJwtSecret();
    const userCheck = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    if (userCheck.rows.length > 0) {
      return res.status(400).json({
        status: "error",
        message: "User already exists with this email",
      });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const newUser = await pool.query(
      "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email",
      [name || email.split("@")[0], email, passwordHash],
    );

    const user = newUser.rows[0];
    const token = jwt.sign(
      { userId: user.id, email: user.email },
      jwtSecret,
      { expiresIn: "7d" },
    );

    setAuthCookie(res, token);

    res.status(201).json({
      status: "success",
      data: { user: newUser.rows[0] },
    });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res
      .status(400)
      .json({ status: "error", message: "Email and password are required" });
  }

  try {
    const jwtSecret = getJwtSecret();
    const userRes = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    if (userRes.rows.length === 0) {
      return res
        .status(400)
        .json({ status: "error", message: "Invalid credentials" });
    }

    const user = userRes.rows[0];
    if (!user.password_hash) {
      return res
        .status(400)
        .json({ status: "error", message: "Invalid credentials" });
    }
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res
        .status(400)
        .json({ status: "error", message: "Invalid credentials" });
    }

    const token = jwt.sign(
      { userId: user.id, email: user.email },
      jwtSecret,
      { expiresIn: "7d" },
    );

    setAuthCookie(res, token);

    res.status(200).json({
      status: "success",
      data: { user: { id: user.id, name: user.name, email: user.email } },
    });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// GET /api/auth/me
router.get("/me", authenticateToken, async (req, res) => {
  try {
    const userRes = await pool.query(
      "SELECT id, name, email, country, preferred_currency, onboarding_stage FROM users WHERE id = $1",
      [req.user.userId],
    );
    if (userRes.rows.length === 0) {
      return res
        .status(404)
        .json({ status: "error", message: "User not found" });
    }
    res.status(200).json({ status: "success", user: userRes.rows[0] });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// POST /api/auth/logout
router.post("/logout", (req, res) => {
  res.clearCookie("token", authCookieClearOptions);
  res.json({ status: "success", message: "Logged out securely" });
});

// DELETE /api/auth/purge-account (Kenya DPA 2019 Right-to-Erasure)
router.delete("/purge-account", authenticateToken, async (req, res) => {
  try {
    await pool.query("DELETE FROM users WHERE id = $1", [req.user.userId]);
    res.clearCookie("token", authCookieClearOptions);
    res.json({
      status: "success",
      message: "Account and all associated records permanently purged.",
    });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

module.exports = router;
