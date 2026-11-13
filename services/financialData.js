const { getEncryptionSecret } = require("./secretConfig");

async function loadUserFinancialData(pool, userId) {
  const encryptionKey = getEncryptionSecret();
  const accountParams = [userId, encryptionKey];

  const [accountsRes, obligationsRes, transactionsRes, debtsRes] =
    await Promise.all([
      pool.query(
        `SELECT id, account_category,
                pgp_sym_decrypt(current_balance, $2)::numeric AS current_balance,
                COALESCE(is_verified_integration, FALSE) AS is_verified_integration
         FROM bank_accounts
         WHERE user_id = $1`,
        accountParams,
      ),
      pool.query(
        `SELECT id, name,
                pgp_sym_decrypt(amount, $2)::numeric AS amount,
                frequency, type, next_expected_date
         FROM recurring_obligations
         WHERE user_id = $1`,
        accountParams,
      ),
      pool.query(
        `SELECT id, account_id, date,
                pgp_sym_decrypt(amount, $2)::numeric AS amount,
                CASE WHEN merchant_name IS NULL THEN NULL
                     ELSE pgp_sym_decrypt(merchant_name, $2)
                END AS merchant_name,
                category, is_internal_transfer
         FROM transactions
         WHERE account_id IN (
           SELECT id FROM bank_accounts WHERE user_id = $1
         )`,
        accountParams,
      ),
      pool.query(
        `SELECT id, lender_name, due_date_monthly,
                pgp_sym_decrypt(total_outstanding, $2)::numeric AS total_outstanding,
                pgp_sym_decrypt(minimum_monthly_payment, $2)::numeric AS minimum_monthly_payment
         FROM debts_and_loans
         WHERE user_id = $1`,
        accountParams,
      ),
    ]);

  return {
    accounts: accountsRes.rows,
    obligations: obligationsRes.rows,
    transactions: transactionsRes.rows,
    debts: debtsRes.rows,
  };
}

module.exports = { loadUserFinancialData };
