const express = require("express");
const router = express.Router();
const { calculateMetrics } = require("../services/mathEngine");
const { loadUserFinancialData } = require("../services/financialData");
const { authenticateToken } = require("../middleware/auth");

module.exports = (pool) => {
  // GET /api/finance/summary - Fetches accounts, transactions, obligations and returns calculated metrics for authenticated user
  router.get("/summary", authenticateToken, async (req, res) => {
    const userId = req.user.userId; // Securely extracted from JWT session

    try {
      const financialData = await loadUserFinancialData(pool, userId);

      const metrics = calculateMetrics(
        financialData.accounts,
        financialData.transactions,
        financialData.obligations,
        financialData.debts,
      );

      res.status(200).json({
        status: "success",
        data: {
          metrics,
          accounts: financialData.accounts,
          obligations: financialData.obligations,
          debts: financialData.debts,
          transactions: financialData.transactions,
        },
      });
    } catch (err) {
      console.error("Error fetching financial summary:", err.message);
      res
        .status(500)
        .json({ status: "error", message: "Internal server error" });
    }
  });

  return router;
};
