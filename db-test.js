const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
});

async function testConnection() {
  try {
    const client = await pool.connect();
    const res = await client.query("SELECT NOW() AS current_time");
    console.log("✅ Success! Connected to local PostgreSQL database.");
    console.log("Server Timestamp:", res.rows[0].current_time);
    client.release();
  } catch (err) {
    console.error("❌ Connection failed:", err.message);
  } finally {
    await pool.end();
  }
}

testConnection();
