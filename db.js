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

pool.on("connect", () => {
  // Optional: console.log('Database connected successfully');
});

pool.on("error", (err) => {
  console.error("Unexpected idle PostgreSQL client error:", err);
});

module.exports = pool;
