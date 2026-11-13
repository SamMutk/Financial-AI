CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  password_hash TEXT,
  country VARCHAR(100) NOT NULL DEFAULT 'Kenya',
  preferred_currency VARCHAR(10) NOT NULL DEFAULT 'KES',
  currency VARCHAR(10) NOT NULL DEFAULT 'KES',
  risk_tolerance VARCHAR(50) NOT NULL DEFAULT 'moderate',
  account_type VARCHAR(50),
  employment_type VARCHAR(50),
  income_stability VARCHAR(50),
  primary_ai_goal TEXT,
  ai_explanation_style VARCHAR(50),
  onboarding_stage INTEGER NOT NULL DEFAULT 1,
  save_chat_history BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS country VARCHAR(100) NOT NULL DEFAULT 'Kenya';
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_currency VARCHAR(10) NOT NULL DEFAULT 'KES';
ALTER TABLE users ADD COLUMN IF NOT EXISTS currency VARCHAR(10) NOT NULL DEFAULT 'KES';
ALTER TABLE users ADD COLUMN IF NOT EXISTS risk_tolerance VARCHAR(50) NOT NULL DEFAULT 'moderate';
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type VARCHAR(50);
ALTER TABLE users ADD COLUMN IF NOT EXISTS employment_type VARCHAR(50);
ALTER TABLE users ADD COLUMN IF NOT EXISTS income_stability VARCHAR(50);
ALTER TABLE users ADD COLUMN IF NOT EXISTS primary_ai_goal TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_explanation_style VARCHAR(50);
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_stage INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS save_chat_history BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS bank_accounts (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plaid_account_id VARCHAR(255) UNIQUE NOT NULL,
  institution_name VARCHAR(100) NOT NULL,
  account_name VARCHAR(100) NOT NULL,
  account_type VARCHAR(50),
  account_category VARCHAR(50) NOT NULL DEFAULT 'bank',
  current_balance BYTEA NOT NULL,
  is_verified_integration BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS account_category VARCHAR(50);
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS is_verified_integration BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'bank_accounts'
      AND column_name = 'account_type'
  ) THEN
    UPDATE bank_accounts
    SET account_category = CASE
      WHEN LOWER(account_type) IN ('loan', 'credit') THEN 'loan'
      WHEN LOWER(account_type) IN ('mpesa', 'cash', 'bank') THEN LOWER(account_type)
      ELSE 'bank'
    END
    WHERE account_category IS NULL;

    ALTER TABLE bank_accounts ALTER COLUMN account_type DROP NOT NULL;
  END IF;
END $$;

UPDATE bank_accounts SET account_category = 'bank' WHERE account_category IS NULL;
ALTER TABLE bank_accounts ALTER COLUMN account_category SET DEFAULT 'bank';
ALTER TABLE bank_accounts ALTER COLUMN account_category SET NOT NULL;

CREATE TABLE IF NOT EXISTS transactions (
  id SERIAL PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  plaid_transaction_id VARCHAR(255) UNIQUE,
  amount BYTEA NOT NULL,
  date DATE NOT NULL,
  merchant_name BYTEA,
  category VARCHAR(100),
  tags TEXT[],
  is_reconciled BOOLEAN NOT NULL DEFAULT FALSE,
  ai_clarification_needed BOOLEAN NOT NULL DEFAULT FALSE,
  is_internal_transfer BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS is_internal_transfer BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS recurring_obligations (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  amount BYTEA NOT NULL,
  frequency VARCHAR(50) NOT NULL DEFAULT 'monthly',
  type VARCHAR(50) NOT NULL,
  next_expected_date DATE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS debts_and_loans (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lender_name VARCHAR(255) NOT NULL,
  total_outstanding BYTEA NOT NULL,
  minimum_monthly_payment BYTEA NOT NULL,
  due_date_monthly INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ai_recommendations (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  reasoning TEXT NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title BYTEA NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  session_id BIGINT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
  content BYTEA NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS transactions_account_id_idx ON transactions(account_id);
CREATE INDEX IF NOT EXISTS recurring_obligations_user_id_idx ON recurring_obligations(user_id);
CREATE INDEX IF NOT EXISTS debts_and_loans_user_id_idx ON debts_and_loans(user_id);
CREATE INDEX IF NOT EXISTS chat_sessions_user_updated_idx ON chat_sessions(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS chat_messages_session_created_idx ON chat_messages(session_id, created_at);
