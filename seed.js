const { Pool } = require("pg");
const { getEncryptionSecret } = require("./services/secretConfig");
require("dotenv").config();

const pool = new Pool({
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
});

async function seedData() {
  try {
    const encryptionKey = getEncryptionSecret();
    console.log(
      "🌱 Cleaning old data and seeding fresh mock freelancer data...",
    );

    // Clear existing data safely using CASCADE to respect foreign keys
    await pool.query(`TRUNCATE TABLE users RESTART IDENTITY CASCADE;`);

    // 1. Insert a Test User
    const userRes = await pool.query(`
      INSERT INTO users (email, name, currency, risk_tolerance)
      VALUES ('alex.freelance@example.com', 'Alex Solo', 'KES', 'moderate')
      RETURNING id;
    `);
    const userId = userRes.rows[0].id;

    // 2. Insert a Bank Account
    const accRes = await pool.query(
      `
      INSERT INTO bank_accounts (user_id, plaid_account_id, institution_name, account_name, account_category, current_balance)
      VALUES ($1, 'plaid_acc_123', 'Anonymized Wallet', 'Freelance Cash', 'bank', pgp_sym_encrypt($2::text, $3, 'cipher-algo=aes256'))
      RETURNING id;
    `,
      [userId, "4850.50", encryptionKey],
    );
    const accountId = accRes.rows[0].id;

    // 3. Insert Recurring Obligations
    await pool.query(
      `
      INSERT INTO recurring_obligations (user_id, name, amount, frequency, type, next_expected_date)
      VALUES ($1, 'Software subscription', pgp_sym_encrypt($2::text, $3, 'cipher-algo=aes256'), 'monthly', 'expense', '2026-11-01');
    `,
      [userId, "5499", encryptionKey],
    );

    await pool.query(
      `
      INSERT INTO recurring_obligations (user_id, name, amount, frequency, type, next_expected_date)
      VALUES ($1, 'Workspace costs', pgp_sym_encrypt($2::text, $3, 'cipher-algo=aes256'), 'monthly', 'expense', '2026-11-05');
    `,
      [userId, "25000", encryptionKey],
    );

    await pool.query(
      `
      INSERT INTO recurring_obligations (user_id, name, amount, frequency, type, next_expected_date)
      VALUES ($1, 'Client retainer', pgp_sym_encrypt($2::text, $3, 'cipher-algo=aes256'), 'monthly', 'income', '2026-11-10');
    `,
      [userId, "220000", encryptionKey],
    );

    // 4. Insert Transactions
    await pool.query(
      `
      INSERT INTO transactions (account_id, plaid_transaction_id, amount, date, merchant_name, category, tags, is_reconciled)
      VALUES ($1, 'tx_01', pgp_sym_encrypt('-15.40', $2, 'cipher-algo=aes256'), '2026-10-18', pgp_sym_encrypt('Coffee Shop', $2, 'cipher-algo=aes256'), 'Food & Dining', ARRAY['lifestyle'], true);
    `,
      [accountId, encryptionKey],
    );

    await pool.query(
      `
      INSERT INTO transactions (account_id, plaid_transaction_id, amount, date, merchant_name, category, tags, is_reconciled)
      VALUES ($1, 'tx_02', pgp_sym_encrypt('-120.00', $2, 'cipher-algo=aes256'), '2026-10-15', pgp_sym_encrypt('Cloud Hosting', $2, 'cipher-algo=aes256'), 'Software', ARRAY['tax-deductible', 'infrastructure'], true);
    `,
      [accountId, encryptionKey],
    );

    await pool.query(
      `
      INSERT INTO transactions (account_id, plaid_transaction_id, amount, date, merchant_name, category, tags, is_reconciled)
      VALUES ($1, 'tx_03', pgp_sym_encrypt('850.00', $2, 'cipher-algo=aes256'), '2026-10-12', pgp_sym_encrypt('Quick Gig Payment', $2, 'cipher-algo=aes256'), 'Income', ARRAY['client-beta'], true);
    `,
      [accountId, encryptionKey],
    );

    console.log("✅ Success! Mock freelancer data seeded successfully.");
  } catch (err) {
    console.error("❌ Seeding failed:", err.message);
  } finally {
    await pool.end();
  }
}

seedData();
