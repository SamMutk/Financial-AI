const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

test("validates scheduled cash-flow dates and debt due days before storage", async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  const originalEncryptionSecret = process.env.DB_ENCRYPTION_SECRET;
  const testSecret = "one-off-flow-test-secret";
  process.env.JWT_SECRET = testSecret;
  process.env.DB_ENCRYPTION_SECRET = "one-off-flow-encryption-secret";

  const dbPath = require.resolve("../db");
  const financePath = require.resolve("../routes/userFinance");
  const originalDbModule = require.cache[dbPath];
  const originalFinanceModule = require.cache[financePath];
  const queries = [];
  const mockPool = {
    async query(text, values) {
      queries.push({ text, values });
      return { rows: [{ id: 12, name: values[1], type: values[5], frequency: values[4] }] };
    },
  };

  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: mockPool,
  };
  delete require.cache[financePath];

  const app = express();
  app.use(express.json());
  app.use(require("../routes/userFinance"));
  const server = app.listen(0, "127.0.0.1");

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    delete require.cache[financePath];
    if (originalFinanceModule) require.cache[financePath] = originalFinanceModule;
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
    if (originalEncryptionSecret === undefined) {
      delete process.env.DB_ENCRYPTION_SECRET;
    } else {
      process.env.DB_ENCRYPTION_SECRET = originalEncryptionSecret;
    }
  });

  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  const token = jwt.sign({ userId: 7 }, testSecret);
  const postFlow = (payload, path = "/obligation") =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

  const missingDate = await postFlow({
    name: "Client payment",
    amount: 5000,
    type: "income",
    frequency: "irregular",
  });
  assert.equal(missingDate.status, 400);

  const invalidDate = await postFlow({
    name: "Client payment",
    amount: 5000,
    type: "income",
    frequency: "irregular",
    expectedDate: "2026-02-30",
  });
  assert.equal(invalidDate.status, 400);

  const unsupportedFrequency = await postFlow({
    name: "Client payment",
    amount: 5000,
    type: "income",
    frequency: "sometimes",
  });
  assert.equal(unsupportedFrequency.status, 400);
  assert.equal(queries.length, 0);

  const invalidRecurringDate = await postFlow({
    name: "Monthly rent",
    amount: 15000,
    type: "expense",
    frequency: "monthly",
    expectedDate: "2026-02-30",
  });
  assert.equal(invalidRecurringDate.status, 400);
  assert.equal(queries.length, 0);

  const expectedDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const valid = await postFlow({
    name: "Client payment",
    amount: 5000,
    type: "income",
    frequency: "irregular",
    expectedDate,
  });
  const body = await valid.json();
  assert.equal(valid.status, 201);
  assert.equal(body.data.frequency, "irregular");
  assert.equal(queries.length, 1);
  assert.match(queries[0].text, /pgp_sym_encrypt/);
  assert.equal(queries[0].values[0], 7);
  assert.equal(queries[0].values[4], "irregular");
  assert.equal(queries[0].values[6], expectedDate);

  const nextRecurringDate = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const recurring = await postFlow({
    name: "Monthly rent",
    amount: 15000,
    type: "expense",
    frequency: "monthly",
    expectedDate: nextRecurringDate,
  });
  assert.equal(recurring.status, 201);
  assert.equal(queries.length, 2);
  assert.equal(queries[1].values[4], "monthly");
  assert.equal(queries[1].values[6], nextRecurringDate);

  const invalidDueDay = await postFlow({
    outstandingBalance: 20000,
    minimumPayment: 1500,
    dueDay: 32,
  }, "/debt");
  assert.equal(invalidDueDay.status, 400);
  assert.equal(queries.length, 2);

  const debt = await postFlow({
    outstandingBalance: 20000,
    minimumPayment: 1500,
    dueDay: 31,
  }, "/debt");
  assert.equal(debt.status, 201);
  assert.equal(queries.length, 3);
  assert.match(queries[2].text, /due_date_monthly/);
  assert.equal(queries[2].values[5], 31);
});
