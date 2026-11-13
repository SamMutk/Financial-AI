const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

test("registration uses an HttpOnly cookie without returning the bearer token", async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  const testSecret = "registration-test-secret";
  process.env.JWT_SECRET = testSecret;

  const dbPath = require.resolve("../db");
  const authPath = require.resolve("../routes/auth");
  const originalDbModule = require.cache[dbPath];
  const originalAuthModule = require.cache[authPath];
  const insertValues = [];
  const mockPool = {
    async query(text, values) {
      if (text.startsWith("SELECT * FROM users")) return { rows: [] };
      if (text.startsWith("SELECT id, name, email, country")) {
        return {
          rows: [{
            id: 42,
            name: "Test User",
            email: "test@example.com",
            onboarding_stage: 1,
          }],
        };
      }
      if (text.startsWith("INSERT INTO users")) {
        insertValues.push(values);
        return {
          rows: [{ id: 42, name: values[0], email: values[1] }],
        };
      }
      if (text.startsWith("DELETE FROM users")) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${text}`);
    },
  };

  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: mockPool,
  };
  delete require.cache[authPath];

  const app = express();
  app.use(express.json());
  app.use(require("cookie-parser")());
  app.use(require("../routes/auth"));
  const server = app.listen(0, "127.0.0.1");

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    delete require.cache[authPath];
    if (originalAuthModule) require.cache[authPath] = originalAuthModule;
    if (originalDbModule) {
      require.cache[dbPath] = originalDbModule;
    } else {
      delete require.cache[dbPath];
    }
    if (originalSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalSecret;
    }
  });

  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Test User",
      email: "test@example.com",
      password: "correct horse battery",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.data.user.id, 42);
  assert.equal(body.data.user.name, "Test User");
  assert.equal(insertValues.length, 1);
  assert.notEqual(insertValues[0][2], "correct horse battery");
  assert.equal(
    await bcrypt.compare("correct horse battery", insertValues[0][2]),
    true,
  );
  assert.equal(body.data.token, undefined);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  const token = cookie.match(/token=([^;]+)/)[1];
  assert.deepEqual(jwt.verify(token, testSecret).userId, 42);

  const sessionResponse = await fetch(
    `http://127.0.0.1:${address.port}/me`,
    { headers: { Cookie: `token=${token}` } },
  );
  assert.equal(sessionResponse.status, 200);
  assert.equal((await sessionResponse.json()).user.id, 42);

  const purgeResponse = await fetch(
    `http://127.0.0.1:${address.port}/purge-account`,
    {
      method: "DELETE",
      headers: { Cookie: `token=${token}` },
    },
  );
  assert.equal(purgeResponse.status, 200);
  assert.match(purgeResponse.headers.get("set-cookie"), /Expires=Thu, 01 Jan 1970/i);
});
