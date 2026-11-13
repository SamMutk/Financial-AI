const express = require("express");
const router = express.Router();
const { calculateMetrics } = require("../services/mathEngine");
const {
  generateFinancialAdvice,
  chatWithPartner,
} = require("../services/aiPartner");
const { loadUserFinancialData } = require("../services/financialData");
const { buildFinancialBasis } = require("../services/financialExplanation");
const { authenticateToken } = require("../middleware/auth");
const { getEncryptionSecret } = require("../services/secretConfig");
const { buildCashFlowCalendar } = require("../services/cashFlowCalendar");

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_MESSAGES = 12;
const MAX_SAVED_CONVERSATIONS = 50;
const MAX_LISTED_CONVERSATIONS = MAX_SAVED_CONVERSATIONS;
const allowedProfileValues = {
  account_type: ["personal", "business", "both"],
  employment_type: ["freelancer", "self_employed", "small_business", "employed"],
  income_stability: ["stable", "variable", "irregular", "seasonal"],
  primary_ai_goal: [
    "stop_running_out_of_money",
    "improve_cash_flow",
    "pay_off_debt",
    "build_savings",
  ],
  ai_explanation_style: ["simple", "detailed", "numbers"],
};

function normalizeProfile(row = {}) {
  const profile = {};
  for (const [field, values] of Object.entries(allowedProfileValues)) {
    profile[field] = values.includes(row[field]) ? row[field] : null;
  }
  profile.save_chat_history = row.save_chat_history === true;
  return profile;
}

function validConversationId(value) {
  return typeof value === "string" && /^\d{1,18}$/.test(value) && Number(value) > 0;
}

function validateHistory(history) {
  if (history === undefined) return [];
  if (!Array.isArray(history) || history.length > MAX_HISTORY_MESSAGES) {
    return null;
  }
  const validated = [];
  for (const item of history) {
    if (
      !item ||
      !["user", "assistant"].includes(item.role) ||
      typeof item.content !== "string" ||
      !item.content.trim() ||
      item.content.length > MAX_MESSAGE_LENGTH
    ) {
      return null;
    }
    validated.push({ role: item.role, content: item.content });
  }
  return validated;
}

async function getProfile(pool, userId) {
  const result = await pool.query(
    `SELECT account_type, employment_type, income_stability,
            primary_ai_goal, ai_explanation_style, save_chat_history
     FROM users WHERE id = $1`,
    [userId],
  );
  return normalizeProfile(result.rows[0]);
}

async function loadConversationHistory(pool, userId, sessionId) {
  const encryptionKey = getEncryptionSecret();
  const session = await pool.query(
    "SELECT id FROM chat_sessions WHERE id = $1 AND user_id = $2",
    [sessionId, userId],
  );
  if (session.rowCount === 0) return null;
  const messages = await pool.query(
    `SELECT role, pgp_sym_decrypt(content, $3) AS content
     FROM (
       SELECT id, role, content, created_at
       FROM chat_messages
       WHERE session_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2
     ) recent
     ORDER BY created_at ASC, id ASC`,
    [sessionId, MAX_HISTORY_MESSAGES, encryptionKey],
  );
  return messages.rows;
}

async function saveConversationExchange(pool, userId, sessionId, history, message, reply) {
  const encryptionKey = getEncryptionSecret();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await client.query(
      "SELECT save_chat_history FROM users WHERE id = $1 FOR UPDATE",
      [userId],
    );
    if (user.rows[0]?.save_chat_history !== true) {
      await client.query("COMMIT");
      return null;
    }

    let activeSessionId = sessionId;
    if (activeSessionId) {
      const session = await client.query(
        "SELECT id FROM chat_sessions WHERE id = $1 AND user_id = $2",
        [activeSessionId, userId],
      );
      if (session.rowCount === 0) {
        const error = new Error("Conversation not found.");
        error.status = 404;
        throw error;
      }
    } else {
      const count = await client.query(
        "SELECT COUNT(*) AS count FROM chat_sessions WHERE user_id = $1",
        [userId],
      );
      if (Number(count.rows[0].count) >= MAX_SAVED_CONVERSATIONS) {
        const error = new Error(
          "Delete a saved conversation before starting another one.",
        );
        error.status = 409;
        throw error;
      }
      const title = message.trim().slice(0, 100) || "Financial consultation";
      const created = await client.query(
        `INSERT INTO chat_sessions (user_id, title)
         VALUES ($1, pgp_sym_encrypt($2, $3, 'cipher-algo=aes256'))
         RETURNING id`,
        [userId, title, encryptionKey],
      );
      activeSessionId = created.rows[0].id;

      for (const item of history) {
        await client.query(
          `INSERT INTO chat_messages (session_id, role, content)
           VALUES ($1, $2, pgp_sym_encrypt($3, $4, 'cipher-algo=aes256'))`,
          [activeSessionId, item.role, item.content, encryptionKey],
        );
      }
    }

    await client.query(
      `INSERT INTO chat_messages (session_id, role, content)
       VALUES ($1, 'user', pgp_sym_encrypt($2, $3, 'cipher-algo=aes256'))`,
      [activeSessionId, message, encryptionKey],
    );
    await client.query(
      `INSERT INTO chat_messages (session_id, role, content)
       VALUES ($1, 'assistant', pgp_sym_encrypt($2, $3, 'cipher-algo=aes256'))`,
      [activeSessionId, reply, encryptionKey],
    );
    await client.query(
      "UPDATE chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = $1",
      [activeSessionId],
    );
    await client.query(
      `DELETE FROM chat_messages
       WHERE session_id = $1
         AND id NOT IN (
           SELECT id FROM chat_messages
           WHERE session_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT 100
         )`,
      [activeSessionId],
    );
    await client.query("COMMIT");
    return activeSessionId;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

module.exports = (pool) => {
  router.get("/recommendations", authenticateToken, async (req, res) => {
    const userId = req.user.userId;
    try {
      const [financialData, profile] = await Promise.all([
        loadUserFinancialData(pool, userId),
        getProfile(pool, userId),
      ]);
      const metrics = calculateMetrics(
        financialData.accounts,
        financialData.transactions,
        financialData.obligations,
        financialData.debts,
      );
      const advice = await generateFinancialAdvice(
        metrics,
        financialData.obligations,
        profile,
      );

      res.status(200).json({
        status: "success",
        data: {
          metrics,
          accounts: financialData.accounts,
          obligations: financialData.obligations,
          debts: financialData.debts,
          transactions: financialData.transactions,
          cashFlowCalendar: buildCashFlowCalendar(
            financialData.obligations,
            financialData.debts,
          ),
          aiRecommendations: advice,
          financialBasis: buildFinancialBasis(metrics),
          chatPreferences: { saveHistory: profile.save_chat_history },
        },
      });
    } catch (err) {
      res.status(500).json({ status: "error", message: err.message });
    }
  });

  router.get("/chat-preferences", authenticateToken, async (req, res) => {
    try {
      const profile = await getProfile(pool, req.user.userId);
      res.json({
        status: "success",
        data: { saveHistory: profile.save_chat_history },
      });
    } catch (err) {
      res.status(500).json({ status: "error", message: err.message });
    }
  });

  router.patch("/chat-preferences", authenticateToken, async (req, res) => {
    if (typeof req.body.saveHistory !== "boolean") {
      return res.status(400).json({
        status: "error",
        message: "Choose whether conversation history may be saved.",
      });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE users SET save_chat_history = $1 WHERE id = $2 RETURNING id",
        [req.body.saveHistory, req.user.userId],
      );
      if (result.rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ status: "error", message: "User not found." });
      }
      if (!req.body.saveHistory) {
        await client.query(
          "DELETE FROM chat_sessions WHERE user_id = $1",
          [req.user.userId],
        );
      }
      await client.query("COMMIT");
      res.json({
        status: "success",
        data: { saveHistory: req.body.saveHistory },
      });
    } catch (err) {
      await client.query("ROLLBACK");
      res.status(500).json({ status: "error", message: err.message });
    } finally {
      client.release();
    }
  });

  router.get("/conversations", authenticateToken, async (req, res) => {
    try {
      const profile = await getProfile(pool, req.user.userId);
      if (!profile.save_chat_history) {
        return res.json({
          status: "success",
          data: { enabled: false, conversations: [] },
        });
      }
      const encryptionKey = getEncryptionSecret();
      const result = await pool.query(
        `SELECT id, pgp_sym_decrypt(title, $2) AS title, updated_at
         FROM chat_sessions
         WHERE user_id = $1
         ORDER BY updated_at DESC
         LIMIT $3`,
        [req.user.userId, encryptionKey, MAX_LISTED_CONVERSATIONS],
      );
      res.json({
        status: "success",
        data: { enabled: true, conversations: result.rows },
      });
    } catch (err) {
      res.status(500).json({ status: "error", message: err.message });
    }
  });

  router.get("/conversations/:id", authenticateToken, async (req, res) => {
    if (!validConversationId(req.params.id)) {
      return res.status(400).json({ status: "error", message: "Invalid conversation ID." });
    }
    try {
      const profile = await getProfile(pool, req.user.userId);
      if (!profile.save_chat_history) {
        return res.status(403).json({ status: "error", message: "Saved history is disabled." });
      }
      const history = await loadConversationHistory(pool, req.user.userId, req.params.id);
      if (!history) {
        return res.status(404).json({ status: "error", message: "Conversation not found." });
      }
      res.json({ status: "success", data: { id: req.params.id, messages: history } });
    } catch (err) {
      res.status(500).json({ status: "error", message: err.message });
    }
  });

  router.delete("/conversations", authenticateToken, async (req, res) => {
    try {
      await pool.query("DELETE FROM chat_sessions WHERE user_id = $1", [
        req.user.userId,
      ]);
      res.json({ status: "success" });
    } catch (err) {
      res.status(500).json({ status: "error", message: err.message });
    }
  });

  router.delete("/conversations/:id", authenticateToken, async (req, res) => {
    if (!validConversationId(req.params.id)) {
      return res.status(400).json({ status: "error", message: "Invalid conversation ID." });
    }
    try {
      const result = await pool.query(
        "DELETE FROM chat_sessions WHERE id = $1 AND user_id = $2",
        [req.params.id, req.user.userId],
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ status: "error", message: "Conversation not found." });
      }
      res.json({ status: "success" });
    } catch (err) {
      res.status(500).json({ status: "error", message: err.message });
    }
  });

  router.post("/chat", authenticateToken, async (req, res) => {
    const userId = req.user.userId;
    const message = req.body.message;
    if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        status: "error",
        message: `Enter a message of 1 to ${MAX_MESSAGE_LENGTH} characters.`,
      });
    }
    const history = validateHistory(req.body.history);
    if (!history) {
      return res.status(400).json({ status: "error", message: "Conversation history is invalid." });
    }
    const sessionId = req.body.sessionId;
    if (sessionId !== undefined && sessionId !== null && !validConversationId(String(sessionId))) {
      return res.status(400).json({ status: "error", message: "Invalid conversation ID." });
    }

    try {
      const [financialData, profile] = await Promise.all([
        loadUserFinancialData(pool, userId),
        getProfile(pool, userId),
      ]);
      let contextHistory = history;
      const activeSessionId =
        sessionId === undefined || sessionId === null ? null : String(sessionId);
      if (profile.save_chat_history && activeSessionId) {
        contextHistory = await loadConversationHistory(pool, userId, activeSessionId);
        if (!contextHistory) {
          return res.status(404).json({ status: "error", message: "Conversation not found." });
        }
      } else if (profile.save_chat_history && !activeSessionId) {
        const count = await pool.query(
          "SELECT COUNT(*) AS count FROM chat_sessions WHERE user_id = $1",
          [userId],
        );
        if (Number(count.rows[0].count) >= MAX_SAVED_CONVERSATIONS) {
          return res.status(409).json({
            status: "error",
            message: "Delete a saved conversation before starting another one.",
          });
        }
      }

      const financialContext = {
        accounts: financialData.accounts,
        obligations: financialData.obligations,
        debts: financialData.debts,
        metrics: calculateMetrics(
          financialData.accounts,
          financialData.transactions,
          financialData.obligations,
          financialData.debts,
        ),
      };
      const reply = await chatWithPartner(
        message.trim(),
        financialContext,
        contextHistory,
        profile,
      );
      const replyText =
        typeof reply === "string" ? reply : reply?.reply;
      if (typeof replyText !== "string" || !replyText.trim()) {
        throw new Error("The assistant returned an invalid response.");
      }

      const savedSessionId = profile.save_chat_history
        ? await saveConversationExchange(
            pool,
            userId,
            activeSessionId,
            activeSessionId ? [] : history,
            message.trim(),
            replyText,
          )
        : null;
      res.status(200).json({
        status: "success",
        data: {
          reply,
          financialBasis: buildFinancialBasis(financialContext.metrics),
          sessionId: savedSessionId,
          historySaved: Boolean(savedSessionId),
        },
      });
    } catch (err) {
      res.status(err.status || 500).json({
        status: "error",
        message: err.message,
      });
    }
  });

  return router;
};
