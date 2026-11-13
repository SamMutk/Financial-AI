const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

test("imports encrypted transactions idempotently and scopes record changes to their owner", async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  const originalEncryptionSecret = process.env.DB_ENCRYPTION_SECRET;
  const jwtSecret = "finance-records-test-secret";
  const encryptionSecret = "finance-records-test-encryption-secret";
  process.env.JWT_SECRET = jwtSecret;
  process.env.DB_ENCRYPTION_SECRET = encryptionSecret;

  const dbPath = require.resolve("../db");
  const financePath = require.resolve("../routes/userFinance");
  const originalDbModule = require.cache[dbPath];
  const originalFinanceModule = require.cache[financePath];
  const queries = [];
  const importedIds = new Set();
  let accountExists = true;
  const mockPool = {
    async query(text, values) {
      queries.push({ text, values });
      return { rowCount: 0, rows: [] };
    },
    async connect() {
      return {
        async query(text, values = []) {
          queries.push({ text, values });
          if (text === "SELECT id FROM bank_accounts WHERE id = $1 AND user_id = $2") {
            return { rowCount: accountExists ? 1 : 0, rows: accountExists ? [{ id: values[0] }] : [] };
          }
          if (text.includes("INSERT INTO transactions")) {
            if (importedIds.has(values[1])) return { rowCount: 0, rows: [] };
            importedIds.add(values[1]);
            return { rowCount: 1, rows: [{ id: importedIds.size }] };
          }
          return { rowCount: 1, rows: [] };
        },
        release() {},
      };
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
  const token = jwt.sign({ userId: 7 }, jwtSecret);
  const send = (path, method, body) =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  const invalid = await send("/transactions/import", "POST", {
    accountId: 9,
    transactions: [{ date: "2020-01-02", amount: 0 }],
  });
  assert.equal(invalid.status, 400);

  const invalidAccount = await send("/account", "POST", {
    accountCategory: "unknown",
    currentBalance: 100,
  });
  assert.equal(invalidAccount.status, 400);
  const invalidAccountUpdate = await send("/account/9", "PUT", {
    accountCategory: "bank",
    currentBalance: -1,
  });
  assert.equal(invalidAccountUpdate.status, 400);
  const invalidDebt = await send("/debt", "POST", {
    outstandingBalance: 100,
    minimumPayment: 10,
    dueDay: 32,
  });
  assert.equal(invalidDebt.status, 400);
  const invalidDebtUpdate = await send("/debt/9", "PUT", {
    outstandingBalance: 0,
    minimumPayment: 10,
    dueDay: 1,
  });
  assert.equal(invalidDebtUpdate.status, 400);
  assert.equal(queries.length, 0);

  const transactions = [
    { date: "2020-01-02", amount: -125, description: "Fuel" },
    { date: "2020-01-03", amount: 500, description: "Client payment" },
  ];
  const firstImport = await send("/transactions/import", "POST", {
    accountId: 9,
    transactions,
  });
  const firstBody = await firstImport.json();
  assert.equal(firstImport.status, 201);
  assert.equal(firstBody.data.importedCount, 2);
  assert.equal(firstBody.data.duplicateCount, 0);

  const repeatImport = await send("/transactions/import", "POST", {
    accountId: 9,
    transactions,
  });
  const repeatBody = await repeatImport.json();
  assert.equal(repeatBody.data.importedCount, 0);
  assert.equal(repeatBody.data.duplicateCount, 2);
  const inserted = queries.filter(({ text }) =>
    text.includes("INSERT INTO transactions"),
  );
  assert.equal(inserted.length, 4);
  assert.equal(
    queries.some(({ text }) => text.includes("INSERT INTO recurring_obligations")),
    false,
  );
  assert.ok(inserted.every(({ text }) => text.includes("pgp_sym_encrypt")));
  assert.equal(inserted[0].values[3], encryptionSecret);
  assert.match(inserted[0].values[1], /^csv_[a-f0-9]{64}$/);

  accountExists = false;
  const wrongAccount = await send("/transactions/import", "POST", {
    accountId: 9,
    transactions: [transactions[0]],
  });
  assert.equal(wrongAccount.status, 404);
  assert.ok(queries.some(({ text }) => text === "ROLLBACK"));

  const editOtherUsersFlow = await send("/obligation/11", "PUT", {
    name: "Rent",
    amount: 100,
    type: "expense",
    frequency: "monthly",
  });
  assert.equal(editOtherUsersFlow.status, 404);
  const updateQuery = queries.find(({ text }) =>
    text.includes("UPDATE recurring_obligations"),
  );
  assert.match(updateQuery.text, /WHERE id = \$7 AND user_id = \$8/);
  assert.equal(updateQuery.values[7], 7);

  const deleteOtherUsersAccount = await send("/account/11", "DELETE");
  assert.equal(deleteOtherUsersAccount.status, 404);
  const deleteQuery = queries.find(({ text }) =>
    text.includes("DELETE FROM bank_accounts"),
  );
  assert.match(deleteQuery.text, /WHERE id = \$1 AND user_id = \$2/);
  assert.equal(deleteQuery.values[1], 7);
});
