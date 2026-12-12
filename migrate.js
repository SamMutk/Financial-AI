const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
require("dotenv").config();

const connectionString = process.env.DATABASE_URL;
const useSsl =
  Boolean(connectionString) ||
  process.env.NODE_ENV === "production" ||
  /neon\.tech|sslmode=require/i.test(process.env.DB_HOST || "");

const pool = new Pool(
  connectionString
    ? {
        connectionString,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      }
    : {
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        host: process.env.DB_HOST,
        port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 5432,
        database: process.env.DB_NAME,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      },
);

function resolveSchemaPath() {
  const directSqlFile = path.join(__dirname, "schema_v3_security.sql");
  const nestedSqlFile = path.join(
    __dirname,
    "schema_v3_security.sql",
    "001_current_schema.sql",
  );

  if (fs.existsSync(directSqlFile) && fs.statSync(directSqlFile).isFile()) {
    return directSqlFile;
  }
  return nestedSqlFile;
}

const schemaPath = resolveSchemaPath();

async function encryptLegacyColumn(client, tableName, columnName) {
  const columnResult = await client.query(
    `SELECT data_type
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = $1
       AND column_name = $2`,
    [tableName, columnName],
  );
  if (
    columnResult.rows.length === 0 ||
    columnResult.rows[0].data_type === "bytea"
  ) {
    return;
  }

  if (!process.env.DB_ENCRYPTION_SECRET) {
    throw new Error(
      "DB_ENCRYPTION_SECRET is required to encrypt existing financial data",
    );
  }

  await client.query(
    "SELECT set_config('app.db_encryption_secret', $1, true)",
    [process.env.DB_ENCRYPTION_SECRET],
  );
  await client.query(
    `ALTER TABLE ${tableName} ALTER COLUMN ${columnName} DROP DEFAULT`,
  );
  await client.query(
    `ALTER TABLE ${tableName}
     ALTER COLUMN ${columnName} TYPE BYTEA
     USING pgp_sym_encrypt(${columnName}::text, current_setting('app.db_encryption_secret'), 'cipher-algo=aes256')`,
  );
}

async function runMigration() {
  let client;
  try {
    client = await pool.connect();
    console.log("Running database migrations...");
    const schema = fs.readFileSync(schemaPath, "utf8");

    await client.query("BEGIN");
    await client.query(schema);
    await encryptLegacyColumn(client, "bank_accounts", "current_balance");
    await encryptLegacyColumn(client, "recurring_obligations", "amount");
    await encryptLegacyColumn(client, "debts_and_loans", "total_outstanding");
    await encryptLegacyColumn(
      client,
      "debts_and_loans",
      "minimum_monthly_payment",
    );
    await encryptLegacyColumn(client, "transactions", "amount");
    await encryptLegacyColumn(client, "transactions", "merchant_name");
    await client.query("COMMIT");
    console.log("Database schema is up to date.");
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch((rollbackError) => {
        console.error("Database rollback failed:", rollbackError.message);
      });
    }
    console.error("Database migration failed:", err.message);
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

runMigration();
