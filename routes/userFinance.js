const express = require("express");
const { createHmac, randomUUID } = require("crypto");
const router = express.Router();
const pool = require("../db");
const { authenticateToken } = require("../middleware/auth");
const { getEncryptionSecret } = require("../services/secretConfig");

const accountCategories = ["mpesa", "bank", "cash", "loan"];
const cashFlowFrequencies = [
  "weekly",
  "monthly",
  "quarterly",
  "yearly",
  "annually",
  "irregular",
];
const transactionBatchLimit = 1000;

function isValidAmount(value, { positive = false, nonzero = false } = {}) {
  if (
    !(
      typeof value === "number" ||
      (typeof value === "string" && value.trim() !== "")
    )
  ) {
    return false;
  }
  const amount = Number(value);
  const cents = Math.round(amount * 100);
  return (
    Number.isFinite(amount) &&
    Math.abs(amount) < 1e10 &&
    (!positive || cents > 0) &&
    (!nonzero || cents !== 0)
  );
}

function isValidDate(value, { allowFuture = true } = {}) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  const today = new Date().toISOString().slice(0, 10);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    (allowFuture || value <= today)
  );
}

function validCashFlow({ name, amount, type, frequency, expectedDate }) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 255) {
    return "Enter a cash-flow name of 1 to 255 characters.";
  }
  if (!isValidAmount(amount, { positive: true })) {
    return "A positive cash-flow amount is required.";
  }
  if (!["income", "expense"].includes(type)) {
    return "Choose whether this flow is income or an expense.";
  }
  if (!cashFlowFrequencies.includes(frequency)) {
    return "Choose a supported cash-flow frequency.";
  }
  if (expectedDate && !isValidDate(expectedDate)) {
    return "Choose a valid expected date for this cash flow.";
  }
  if (frequency === "irregular" && !expectedDate) {
    return "Choose today or a future expected date for this one-off cash flow.";
  }
  return null;
}

function validAccount({ accountCategory, currentBalance }) {
  if (!accountCategories.includes(accountCategory)) {
    return "Choose a supported cash-pool category.";
  }
  if (!isValidAmount(currentBalance) || Number(currentBalance) < 0) {
    return "A non-negative account balance is required.";
  }
  return null;
}

function validDebt({ outstandingBalance, minimumPayment, dueDay }) {
  if (!isValidAmount(outstandingBalance, { positive: true })) {
    return "A positive debt balance is required.";
  }
  if (!isValidAmount(minimumPayment) || Number(minimumPayment) < 0) {
    return "A non-negative monthly debt payment is required.";
  }
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    return "Choose a monthly debt due day from 1 to 31.";
  }
  return null;
}

function isValidRecordId(value) {
  return /^\d+$/.test(value) && Number(value) > 0;
}

function recordError(res, message) {
  return res.status(400).json({ status: "error", message });
}

// POST /api/user/profile-onboarding (Stage 1 Setup)
router.post("/profile-onboarding", authenticateToken, async (req, res) => {
  const {
    country,
    currency,
    accountType,
    employmentType,
    incomeStability,
    primaryGoal,
    explanationStyle,
  } = req.body;
  try {
    const result = await pool.query(
      `UPDATE users
       SET country = $1, preferred_currency = $2, account_type = $3, employment_type = $4,
           income_stability = $5, primary_ai_goal = $6, ai_explanation_style = $7, onboarding_stage = 2
       WHERE id = $8 RETURNING id, name, email, country, preferred_currency, onboarding_stage`,
      [
        country || "Kenya",
        currency || "KES",
        accountType,
        employmentType,
        incomeStability,
        primaryGoal,
        explanationStyle,
        req.user.userId,
      ],
    );
    res.json({ status: "success", user: result.rows[0] });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// POST /api/user/account (Encrypted Balance Storage)
router.post("/account", authenticateToken, async (req, res) => {
  const { accountCategory = "bank", currentBalance } = req.body;
  const validationError = validAccount({ accountCategory, currentBalance });
  if (validationError) return recordError(res, validationError);
  try {
    const encryptionKey = getEncryptionSecret();
    const result = await pool.query(
      `INSERT INTO bank_accounts (user_id, plaid_account_id, institution_name, account_name, account_category, current_balance)
       VALUES ($1, $2, $3, $4, $5, pgp_sym_encrypt($6::text, $7, 'cipher-algo=aes256'))
       RETURNING id, account_category`,
      [
        req.user.userId,
        `manual_${randomUUID()}`,
        "Anonymized Wallet",
        "Secure Pool",
        accountCategory,
        Number(currentBalance).toFixed(2),
        encryptionKey,
      ],
    );
    res.status(201).json({
      status: "success",
      data: {
        id: result.rows[0].id,
        category: result.rows[0].account_category,
      },
    });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.put("/account/:id", authenticateToken, async (req, res) => {
  const { accountCategory, currentBalance } = req.body;
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  const validationError = validAccount({ accountCategory, currentBalance });
  if (validationError) return recordError(res, validationError);
  try {
    const result = await pool.query(
      `UPDATE bank_accounts
       SET account_category = $1,
           current_balance = pgp_sym_encrypt($2::text, $3, 'cipher-algo=aes256'),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND user_id = $5
       RETURNING id`,
      [
        accountCategory,
        Number(currentBalance).toFixed(2),
        getEncryptionSecret(),
        req.params.id,
        req.user.userId,
      ],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Cash pool not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.delete("/account/:id", authenticateToken, async (req, res) => {
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  try {
    const result = await pool.query(
      "DELETE FROM bank_accounts WHERE id = $1 AND user_id = $2 RETURNING id",
      [req.params.id, req.user.userId],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Cash pool not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// POST /api/user/obligation (Encrypted Obligation Flow)
router.post("/obligation", authenticateToken, async (req, res) => {
  const { name, amount, type, frequency = "monthly", expectedDate } = req.body;
  const validationError = validCashFlow({
    name,
    amount,
    type,
    frequency,
    expectedDate,
  });
  if (validationError) return recordError(res, validationError);

  try {
    const encryptionKey = getEncryptionSecret();
    const result = await pool.query(
      `INSERT INTO recurring_obligations (user_id, name, amount, frequency, type, next_expected_date)
       VALUES ($1, $2, pgp_sym_encrypt($3::text, $4, 'cipher-algo=aes256'), $5, $6, $7)
       RETURNING id, name, type, frequency`,
      [
        req.user.userId,
        name.trim(),
        Number(amount).toFixed(2),
        encryptionKey,
        frequency,
        type,
        expectedDate || new Date(),
      ],
    );
    res.status(201).json({ status: "success", data: result.rows[0] });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.put("/obligation/:id", authenticateToken, async (req, res) => {
  const { name, amount, type, frequency, expectedDate } = req.body;
  const validationError = validCashFlow({
    name,
    amount,
    type,
    frequency,
    expectedDate,
  });
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  if (validationError) return recordError(res, validationError);

  try {
    const result = await pool.query(
      `UPDATE recurring_obligations
       SET name = $1, amount = pgp_sym_encrypt($2::text, $3, 'cipher-algo=aes256'),
           frequency = $4, type = $5, next_expected_date = $6
       WHERE id = $7 AND user_id = $8
       RETURNING id`,
      [
        name.trim(),
        Number(amount).toFixed(2),
        getEncryptionSecret(),
        frequency,
        type,
        expectedDate || new Date(),
        req.params.id,
        req.user.userId,
      ],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Cash flow not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.delete("/obligation/:id", authenticateToken, async (req, res) => {
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  try {
    const result = await pool.query(
      "DELETE FROM recurring_obligations WHERE id = $1 AND user_id = $2 RETURNING id",
      [req.params.id, req.user.userId],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Cash flow not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// POST /api/user/debt (Encrypted Debt Liability)
router.post("/debt", authenticateToken, async (req, res) => {
  const { outstandingBalance, minimumPayment } = req.body;
  const dueDay = req.body.dueDay === undefined ? 1 : Number(req.body.dueDay);
  const validationError = validDebt({
    outstandingBalance,
    minimumPayment,
    dueDay,
  });
  if (validationError) return recordError(res, validationError);
  try {
    const encryptionKey = getEncryptionSecret();
    const result = await pool.query(
      `INSERT INTO debts_and_loans (user_id, lender_name, total_outstanding, minimum_monthly_payment, due_date_monthly)
       VALUES ($1, $2, pgp_sym_encrypt($3::text, $5, 'cipher-algo=aes256'), pgp_sym_encrypt($4::text, $5, 'cipher-algo=aes256'), $6)
       RETURNING id`,
      [
        req.user.userId,
        "Anonymized Liability",
        Number(outstandingBalance).toFixed(2),
        Number(minimumPayment).toFixed(2),
        encryptionKey,
        dueDay,
      ],
    );
    res.status(201).json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.put("/debt/:id", authenticateToken, async (req, res) => {
  const { outstandingBalance, minimumPayment } = req.body;
  const dueDay = req.body.dueDay === undefined ? 1 : Number(req.body.dueDay);
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  const validationError = validDebt({
    outstandingBalance,
    minimumPayment,
    dueDay,
  });
  if (validationError) return recordError(res, validationError);
  try {
    const result = await pool.query(
      `UPDATE debts_and_loans
       SET total_outstanding = pgp_sym_encrypt($1::text, $2, 'cipher-algo=aes256'),
           minimum_monthly_payment = pgp_sym_encrypt($3::text, $2, 'cipher-algo=aes256'),
           due_date_monthly = $4
       WHERE id = $5 AND user_id = $6
       RETURNING id`,
      [
        Number(outstandingBalance).toFixed(2),
        getEncryptionSecret(),
        Number(minimumPayment).toFixed(2),
        dueDay,
        req.params.id,
        req.user.userId,
      ],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Debt record not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.delete("/debt/:id", authenticateToken, async (req, res) => {
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  try {
    const result = await pool.query(
      "DELETE FROM debts_and_loans WHERE id = $1 AND user_id = $2 RETURNING id",
      [req.params.id, req.user.userId],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Debt record not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.post("/transactions/import", authenticateToken, async (req, res) => {
  const { accountId, transactions } = req.body;
  if (!isValidRecordId(String(accountId))) {
    return recordError(res, "Choose a valid cash pool for these transactions.");
  }
  if (
    !Array.isArray(transactions) ||
    transactions.length === 0 ||
    transactions.length > transactionBatchLimit
  ) {
    return recordError(
      res,
      `Choose between 1 and ${transactionBatchLimit} transactions to import.`,
    );
  }
  for (const transaction of transactions) {
    if (
      !transaction ||
      !isValidDate(transaction.date, { allowFuture: false }) ||
      !isValidAmount(transaction.amount, { nonzero: true }) ||
      (transaction.occurrence != null &&
        (!Number.isInteger(transaction.occurrence) ||
          transaction.occurrence < 0)) ||
      (transaction.description != null &&
        (typeof transaction.description !== "string" ||
          transaction.description.length > 255))
    ) {
      return recordError(
        res,
        "Each transaction needs a past date, a non-zero amount, and an optional description of at most 255 characters.",
      );
    }
  }

  let client;
  try {
    const encryptionKey = getEncryptionSecret();
    client = await pool.connect();
    await client.query("BEGIN");
    const account = await client.query(
      "SELECT id FROM bank_accounts WHERE id = $1 AND user_id = $2",
      [accountId, req.user.userId],
    );
    if (account.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        status: "error",
        message: "Cash pool not found.",
      });
    }

    const occurrences = new Map();
    let importedCount = 0;
    for (const transaction of transactions) {
      const amount = Number(transaction.amount).toFixed(2);
      const description = transaction.description?.trim() || "";
      const identity = [
        transaction.date,
        amount,
        description.toLocaleLowerCase(),
      ].join("|");
      const occurrence =
        transaction.occurrence ?? occurrences.get(identity) ?? 0;
      occurrences.set(identity, Math.max(occurrences.get(identity) || 0, occurrence + 1));
      const importId = `csv_${createHmac("sha256", encryptionKey)
        .update(`${accountId}|${identity}|${occurrence}`)
        .digest("hex")}`;
      const result = await client.query(
        `INSERT INTO transactions
           (account_id, plaid_transaction_id, amount, date, merchant_name, is_reconciled)
         VALUES
           ($1, $2, pgp_sym_encrypt($3, $4, 'cipher-algo=aes256'), $5,
            CASE WHEN $6 = '' THEN NULL
                 ELSE pgp_sym_encrypt($6, $4, 'cipher-algo=aes256')
            END, TRUE)
         ON CONFLICT (plaid_transaction_id) DO NOTHING
         RETURNING id`,
        [
          accountId,
          importId,
          amount,
          encryptionKey,
          transaction.date,
          description,
        ],
      );
      importedCount += result.rowCount;
    }
    await client.query("COMMIT");
    res.status(201).json({
      status: "success",
      data: {
        importedCount,
        duplicateCount: transactions.length - importedCount,
      },
    });
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Transaction import rollback failed:", rollbackError.message);
      });
    }
    res.status(500).json({ status: "error", message: err.message });
  } finally {
    client?.release();
  }
});

router.put("/transaction/:id", authenticateToken, async (req, res) => {
  const { date, amount, description = "" } = req.body;
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  if (
    !isValidDate(date, { allowFuture: false }) ||
    !isValidAmount(amount, { nonzero: true }) ||
    typeof description !== "string" ||
    description.length > 255
  ) {
    return recordError(res, "Enter a valid past date, non-zero amount, and description up to 255 characters.");
  }
  try {
    const result = await pool.query(
      `UPDATE transactions AS t
       SET date = $1,
           amount = pgp_sym_encrypt($2, $3, 'cipher-algo=aes256'),
           merchant_name = CASE WHEN $4 = '' THEN NULL
                                ELSE pgp_sym_encrypt($4, $3, 'cipher-algo=aes256')
                           END
       FROM bank_accounts AS a
       WHERE t.id = $5 AND t.account_id = a.id AND a.user_id = $6
       RETURNING t.id`,
      [
        date,
        Number(amount).toFixed(2),
        getEncryptionSecret(),
        description.trim(),
        req.params.id,
        req.user.userId,
      ],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Transaction not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

router.delete("/transaction/:id", authenticateToken, async (req, res) => {
  if (!isValidRecordId(req.params.id)) return res.status(404).end();
  try {
    const result = await pool.query(
      `DELETE FROM transactions AS t
       USING bank_accounts AS a
       WHERE t.id = $1 AND t.account_id = a.id AND a.user_id = $2
       RETURNING t.id`,
      [req.params.id, req.user.userId],
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ status: "error", message: "Transaction not found." });
    }
    res.json({ status: "success", data: { id: result.rows[0].id } });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

module.exports = router;
