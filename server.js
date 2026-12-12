require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const pool = require("./db");

const app = express();
const PORT = process.env.PORT || 5000;

// Trust Render's reverse proxy so rate limiters and client IPs work accurately
app.set("trust proxy", 1);

// Middleware
app.use(
  cors({
    origin: true,
    credentials: true, // Crucial for HttpOnly cookie exchange
  }),
);
app.use(express.json());
app.use(cookieParser());

// Serve static public assets
app.use(express.static(path.join(__dirname, "public")));

// Security: Rate Limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Max 10 attempts per IP
  message: {
    status: "error",
    message: "Too many login attempts. Please try again in 15 minutes.",
  },
});

const aiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // Max 30 prompts per minute
  message: {
    status: "error",
    message: "AI rate limit reached. Please wait a moment.",
  },
});

// Mount Routes with Security Layers
const authRoutes = require("./routes/auth");
app.use("/api/auth", authLimiter, authRoutes);

const userFinanceRoutes = require("./routes/userFinance");
app.use("/api/user", userFinanceRoutes);

const financeRoutes = require("./routes/finance")(pool);
app.use("/api/finance", financeRoutes);

const aiRoutes = require("./routes/ai")(pool);
app.use("/api/ai", aiLimiter, aiRoutes);

// Health Check
app.get("/api/health", async (req, res) => {
  try {
    const dbCheck = await pool.query("SELECT NOW()");
    res.status(200).json({
      status: "online",
      message: "SoloPartner AI Backend is running securely",
      dbTime: dbCheck.rows[0].now,
    });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🚀 Bank-Grade Secure Server live on port ${PORT}`);
  console.log(`--------------------------------------------------`);
  console.log(
    `🔒 Security Layers Active: HttpOnly Cookies, Rate-Limiting & DPA 2019 Compliance`,
  );
  console.log(`🧩 API Endpoints: http://localhost:${PORT}/api`);
  console.log(`🖥️ Frontend Dashboard & Landing Page: http://localhost:${PORT}/\n`);
});
