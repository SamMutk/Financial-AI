const test = require("node:test");
const assert = require("node:assert/strict");

test("uses onboarding goals and explanation style in both AI prompts", async (t) => {
  const originalGroqKey = process.env.GROQ_API_KEY;
  const openaiPath = require.resolve("openai");
  const aiPartnerPath = require.resolve("../services/aiPartner");
  const originalOpenAI = require.cache[openaiPath];
  const originalAiPartner = require.cache[aiPartnerPath];
  const completions = [];
  process.env.GROQ_API_KEY = "ai-partner-test-key";
  require.cache[openaiPath] = {
    id: openaiPath,
    filename: openaiPath,
    loaded: true,
    exports: class MockOpenAI {
      constructor() {
        this.chat = {
          completions: {
            async create(completion) {
              completions.push(completion);
              return {
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        whereMoneyGoes: "Test summary",
                        whereAmIHeading: "Test forecast",
                        whatToDoNext: {
                          prioritizedAction: "Test action",
                          targetDeadline: "Next 7 Days",
                          measurableTarget: "Test target",
                        },
                        auditTrail: {},
                        reply: "Test reply",
                        suggestedNextSteps: [],
                      }),
                    },
                  },
                ],
              };
            },
          },
        };
      }
    },
  };
  delete require.cache[aiPartnerPath];
  const { generateFinancialAdvice, chatWithPartner } = require("../services/aiPartner");

  t.after(() => {
    delete require.cache[aiPartnerPath];
    if (originalAiPartner) require.cache[aiPartnerPath] = originalAiPartner;
    if (originalOpenAI) require.cache[openaiPath] = originalOpenAI;
    else delete require.cache[openaiPath];
    if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalGroqKey;
  });

  const profile = {
    primary_ai_goal: "build_savings",
    account_type: "personal",
    employment_type: "freelancer",
    income_stability: "irregular",
    ai_explanation_style: "numbers",
  };
  const metrics = {
    facts: { totalLiquidCash: 1000, accountCount: 1 },
    calculated: {
      monthlyIncome: 100,
      monthlyExpenses: 80,
      runwayMonths: 12.5,
      dataConfidenceScore: 100,
    },
    forecasts: {
      day30: { projectedClosingBalance: 1020, expectedIrregularFlow: 0 },
      day60: { projectedClosingBalance: 1040, expectedIrregularFlow: 0 },
      day90: { projectedClosingBalance: 1060, expectedIrregularFlow: 0 },
    },
  };

  await generateFinancialAdvice(metrics, [], profile);
  await chatWithPartner("How much should I save?", {}, [], profile);

  assert.match(completions[0].messages[0].content, /building a reserve/);
  assert.match(completions[0].messages[0].content, /show simple calculations/);
  assert.match(completions[1].messages[0].content, /build_savings/);
  assert.match(completions[1].messages[0].content, /show simple calculations/);
});
