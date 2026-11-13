const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

test("personalizes AI responses and manages opt-in encrypted chat history", async (t) => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalEncryptionSecret = process.env.DB_ENCRYPTION_SECRET;
  const jwtSecret = "ai-routes-test-secret";
  process.env.JWT_SECRET = jwtSecret;
  process.env.DB_ENCRYPTION_SECRET = "ai-routes-test-encryption-secret";

  const aiPartnerPath = require.resolve("../services/aiPartner");
  const aiRoutePath = require.resolve("../routes/ai");
  const originalAiPartner = require.cache[aiPartnerPath];
  const originalAiRoute = require.cache[aiRoutePath];
  const profile = {
    account_type: "business",
    employment_type: "freelancer",
    income_stability: "seasonal",
    primary_ai_goal: "pay_off_debt",
    ai_explanation_style: "numbers",
    save_chat_history: false,
  };
  const sessions = new Map();
  const aiCalls = [];
  const queries = [];
  let nextSessionId = 1;
  const mockPool = {
    async query(text, values = []) {
      queries.push({ text, values });
      if (text.startsWith("SELECT account_type")) {
        return { rowCount: 1, rows: [{ ...profile }] };
      }
      if (text.includes("FROM bank_accounts")) return { rowCount: 0, rows: [] };
      if (text.includes("FROM recurring_obligations")) return { rowCount: 0, rows: [] };
      if (text.includes("FROM transactions")) return { rowCount: 0, rows: [] };
      if (text.includes("FROM debts_and_loans")) return { rowCount: 0, rows: [] };
      if (text.startsWith("SELECT COUNT(*)")) {
        return { rowCount: 1, rows: [{ count: sessions.size }] };
      }
      if (
        text.includes("FROM chat_sessions") &&
        text.includes("pgp_sym_decrypt(title")
      ) {
        return {
          rowCount: sessions.size,
          rows: [...sessions.values()]
            .map(({ id, title, updated_at }) => ({ id, title, updated_at }))
            .slice(0, values[2]),
        };
      }
      if (text.startsWith("SELECT id FROM chat_sessions WHERE id")) {
        const session = sessions.get(String(values[0]));
        return {
          rowCount: session && values[1] === 7 ? 1 : 0,
          rows: session && values[1] === 7 ? [{ id: session.id }] : [],
        };
      }
      if (text.includes("FROM chat_messages")) {
        const session = sessions.get(String(values[0]));
        const rows = session?.messages.slice(-values[1]) || [];
        return { rowCount: rows.length, rows };
      }
      if (text.startsWith("DELETE FROM chat_sessions WHERE id")) {
        const existed = sessions.delete(String(values[0]));
        return { rowCount: existed ? 1 : 0, rows: [] };
      }
      if (text.startsWith("DELETE FROM chat_sessions WHERE user_id")) {
        sessions.clear();
        return { rowCount: 1, rows: [] };
      }
      throw new Error(`Unexpected pool query: ${text}`);
    },
    async connect() {
      return {
        async query(text, values = []) {
          queries.push({ text, values });
          if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") {
            return { rowCount: 0, rows: [] };
          }
          if (text.startsWith("UPDATE users SET save_chat_history")) {
            profile.save_chat_history = values[0];
            return { rowCount: 1, rows: [{ id: values[1] }] };
          }
          if (text.startsWith("DELETE FROM chat_sessions WHERE user_id")) {
            sessions.clear();
            return { rowCount: 1, rows: [] };
          }
          if (text.startsWith("SELECT save_chat_history FROM users")) {
            return { rowCount: 1, rows: [{ save_chat_history: profile.save_chat_history }] };
          }
          if (text.startsWith("SELECT id FROM chat_sessions WHERE id")) {
            const session = sessions.get(String(values[0]));
            return {
              rowCount: session && values[1] === 7 ? 1 : 0,
              rows: session && values[1] === 7 ? [{ id: session.id }] : [],
            };
          }
          if (text.startsWith("SELECT COUNT(*)")) {
            return { rowCount: 1, rows: [{ count: sessions.size }] };
          }
          if (text.includes("INSERT INTO chat_sessions")) {
            const id = String(nextSessionId++);
            sessions.set(id, {
              id,
              title: values[1],
              updated_at: new Date().toISOString(),
              messages: [],
            });
            return { rowCount: 1, rows: [{ id }] };
          }
          if (text.includes("INSERT INTO chat_messages")) {
            const session = sessions.get(String(values[0]));
            const role = text.includes("VALUES ($1, 'user'")
              ? "user"
              : text.includes("VALUES ($1, 'assistant'")
                ? "assistant"
                : values[1];
            const content = role === values[1] && text.includes("VALUES ($1, $2")
              ? values[2]
              : values[1];
            session.messages.push({ role, content });
            return { rowCount: 1, rows: [] };
          }
          if (text.startsWith("UPDATE chat_sessions SET updated_at")) {
            sessions.get(String(values[0])).updated_at = new Date().toISOString();
            return { rowCount: 1, rows: [] };
          }
          if (text.startsWith("DELETE FROM chat_messages")) {
            const messages = sessions.get(String(values[0])).messages;
            if (messages.length > 100) messages.splice(0, messages.length - 100);
            return { rowCount: 0, rows: [] };
          }
          throw new Error(`Unexpected client query: ${text}`);
        },
        release() {},
      };
    },
  };
  require.cache[aiPartnerPath] = {
    id: aiPartnerPath,
    filename: aiPartnerPath,
    loaded: true,
    exports: {
      async generateFinancialAdvice(metrics, obligations, userProfile) {
        aiCalls.push({ type: "recommendations", userProfile });
        return { whatToDoNext: "Test recommendation" };
      },
      async chatWithPartner(message, financialContext, history, userProfile) {
        aiCalls.push({ type: "chat", message, history, userProfile });
        return { reply: `Reply to: ${message}` };
      },
    },
  };
  delete require.cache[aiRoutePath];

  const app = express();
  app.use(express.json());
  app.use("/api/ai", require("../routes/ai")(mockPool));
  const server = app.listen(0, "127.0.0.1");

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    delete require.cache[aiRoutePath];
    if (originalAiRoute) require.cache[aiRoutePath] = originalAiRoute;
    if (originalAiPartner) {
      require.cache[aiPartnerPath] = originalAiPartner;
    } else {
      delete require.cache[aiPartnerPath];
    }
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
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
  const send = (path, method = "GET", body, authToken = token) =>
    fetch(`http://127.0.0.1:${address.port}/api/ai${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${authToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  const recommendations = await send("/recommendations");
  assert.equal(recommendations.status, 200);
  assert.equal(
    aiCalls[0].userProfile.primary_ai_goal,
    "pay_off_debt",
  );
  assert.equal(aiCalls[0].userProfile.ai_explanation_style, "numbers");

  const disabledPreference = await send("/chat-preferences");
  assert.deepEqual((await disabledPreference.json()).data, { saveHistory: false });
  const invalidMessage = await send("/chat", "POST", { message: " " });
  assert.equal(invalidMessage.status, 400);
  const invalidHistory = await send("/chat", "POST", {
    message: "Hello",
    history: Array.from({ length: 13 }, () => ({
      role: "user",
      content: "Earlier message",
    })),
  });
  assert.equal(invalidHistory.status, 400);

  const enabled = await send("/chat-preferences", "PATCH", { saveHistory: true });
  assert.equal(enabled.status, 200);
  const firstReply = await send("/chat", "POST", { message: "How is my buffer?" });
  const firstData = (await firstReply.json()).data;
  assert.equal(firstReply.status, 200);
  assert.equal(firstData.historySaved, true);
  assert.equal(sessions.size, 1);
  assert.ok(
    queries.some(
      ({ text, values }) =>
        text.includes("INSERT INTO chat_messages") &&
        text.includes("pgp_sym_encrypt") &&
        values.includes(process.env.DB_ENCRYPTION_SECRET),
    ),
  );

  const secondReply = await send("/chat", "POST", {
    message: "What should I consider next?",
    sessionId: firstData.sessionId,
    history: [],
  });
  assert.equal(secondReply.status, 200);
  const secondCall = aiCalls.filter((call) => call.type === "chat")[1];
  assert.deepEqual(
    secondCall.history.map(({ role }) => role),
    ["user", "assistant"],
  );
  assert.equal(secondCall.userProfile.primary_ai_goal, "pay_off_debt");

  const conversations = await send("/conversations");
  assert.equal((await conversations.json()).data.conversations.length, 1);
  const restored = await send(`/conversations/${firstData.sessionId}`);
  const restoredData = (await restored.json()).data;
  assert.equal(restored.status, 200);
  assert.equal(restoredData.messages.length, 4);
  const missing = await send("/conversations/999");
  assert.equal(missing.status, 404);
  const otherUserToken = jwt.sign({ userId: 8 }, jwtSecret);
  const privateConversation = await send(
    `/conversations/${firstData.sessionId}`,
    "GET",
    undefined,
    otherUserToken,
  );
  assert.equal(privateConversation.status, 404);

  const deleteConversation = await send(
    `/conversations/${firstData.sessionId}`,
    "DELETE",
  );
  assert.equal(deleteConversation.status, 200);
  assert.equal(sessions.size, 0);

  await send("/chat", "POST", { message: "A new saved conversation" });
  assert.equal(sessions.size, 1);
  const disabled = await send("/chat-preferences", "PATCH", {
    saveHistory: false,
  });
  assert.equal(disabled.status, 200);
  assert.equal(sessions.size, 0);
  const unsavedReply = await send("/chat", "POST", {
    message: "This stays in memory",
  });
  assert.equal((await unsavedReply.json()).data.historySaved, false);
  assert.equal(sessions.size, 0);
});
