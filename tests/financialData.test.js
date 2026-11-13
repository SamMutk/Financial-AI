const test = require("node:test");
const assert = require("node:assert/strict");
const { loadUserFinancialData } = require("../services/financialData");

test("loads decrypted financial records scoped to the authenticated user", async () => {
  const originalSecret = process.env.DB_ENCRYPTION_SECRET;
  process.env.DB_ENCRYPTION_SECRET = "test-encryption-key";
  const queries = [];
  const pool = {
    async query(text, values) {
      queries.push({ text, values });
      if (text.includes("current_balance") && text.includes("pgp_sym_decrypt")) {
        return {
          rows: [
            {
              id: 1,
              account_category: "bank",
              current_balance: "12500.00",
              is_verified_integration: false,
            },
          ],
        };
      }
      if (text.includes("FROM recurring_obligations")) {
        return {
          rows: [
            {
              id: 2,
              name: "Rent",
              amount: "5000.00",
              frequency: "monthly",
              type: "expense",
            },
          ],
        };
      }
      if (text.includes("FROM transactions")) {
        return {
          rows: [
            {
              id: 4,
              account_id: 1,
              date: "2026-11-08",
              amount: "-450.00",
              merchant_name: "Fuel",
              is_internal_transfer: false,
            },
          ],
        };
      }
      if (text.includes("FROM debts_and_loans")) {
        assert.match(text, /lender_name, due_date_monthly/);
        return {
          rows: [
            {
              id: 3,
              lender_name: "Anonymized Liability",
              due_date_monthly: 15,
              total_outstanding: "20000.00",
              minimum_monthly_payment: "1500.00",
            },
          ],
        };
      }
      throw new Error("Unexpected query");
    },
  };

  try {
    const result = await loadUserFinancialData(pool, 42);
    assert.equal(result.accounts[0].current_balance, "12500.00");
    assert.equal(result.obligations[0].amount, "5000.00");
    assert.equal(result.transactions[0].amount, "-450.00");
    assert.equal(result.transactions[0].merchant_name, "Fuel");
    assert.equal(result.debts[0].minimum_monthly_payment, "1500.00");
    assert.equal(result.debts[0].due_date_monthly, 15);
    assert.equal(queries.length, 4);
    for (const { values } of queries) {
      assert.equal(values[0], 42);
    }
    for (const { text, values } of queries.filter(({ text }) =>
      text.includes("pgp_sym_decrypt"),
    )) {
      assert.match(text, /pgp_sym_decrypt/);
      assert.equal(values[1], "test-encryption-key");
    }
  } finally {
    if (originalSecret === undefined) {
      delete process.env.DB_ENCRYPTION_SECRET;
    } else {
      process.env.DB_ENCRYPTION_SECRET = originalSecret;
    }
  }
});

test("fails explicitly when the encryption secret is not configured", async () => {
  const originalSecret = process.env.DB_ENCRYPTION_SECRET;
  delete process.env.DB_ENCRYPTION_SECRET;
  try {
    await assert.rejects(
      loadUserFinancialData({ query: assert.fail }, 42),
      /DB_ENCRYPTION_SECRET must be configured/,
    );
  } finally {
    if (originalSecret !== undefined) {
      process.env.DB_ENCRYPTION_SECRET = originalSecret;
    }
  }
});
