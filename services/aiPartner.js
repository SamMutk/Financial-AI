const OpenAI = require("openai");
require("dotenv").config();

const openai = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

const GROQ_MODELS = [
  "openai/gpt-oss-20b",
  "llama-3.3-70b-versatile",
  "qwen/qwen3-32b",
  "llama-3.1-8b-instant",
];
const profileGuidance = {
  goals: {
    stop_running_out_of_money: {
      advice:
        "Prioritize reducing the risk of a cash shortfall and protecting essential obligations.",
      chat: "Focus on reducing shortfall risk and protecting essential obligations.",
    },
    improve_cash_flow: {
      advice:
        "Prioritize practical changes that improve the timing or reliability of cash flow.",
      chat: "Focus on practical cash-flow timing and reliability.",
    },
    pay_off_debt: {
      advice:
        "Prioritize debt decisions only after accounting for essential expenses and the available cash buffer.",
      chat:
        "Discuss debt choices in the context of essential expenses and the cash buffer.",
    },
    build_savings: {
      advice:
        "Prioritize building a reserve without assuming that unrecorded cash is available.",
      chat: "Discuss a sustainable reserve without assuming unrecorded cash is available.",
    },
  },
  explanations: {
    simple: {
      advice: "Use plain language and explain financial terms briefly.",
      chat: "Use plain language and define financial terms briefly.",
    },
    detailed: {
      advice: "Give a clear explanation of the reasoning and the relevant trade-offs.",
      chat: "Explain reasoning and trade-offs clearly.",
    },
    numbers: {
      advice: "Emphasize the supplied figures and show simple calculations where useful.",
      chat: "Emphasize supplied figures and show simple calculations where useful.",
    },
  },
};

async function createCompletionWithFallback(messages, temperature = 0.7) {
  let lastError = null;
  for (const model of GROQ_MODELS) {
    try {
      const response = await openai.chat.completions.create({
        model,
        messages,
        temperature,
        response_format: { type: "json_object" },
      });
      return response.choices[0].message.content;
    } catch (err) {
      lastError = err;
      if (err.status === 404 || err.message.includes("does not exist"))
        continue;
      throw err;
    }
  }
  throw lastError;
}

/**
 * Generates the 3-Pillar Initial Diagnostic Report
 */
async function generateFinancialAdvice(metrics, obligations, userProfile = {}) {
  const prompt = `
    You are SoloPartner AI (Mutk-G Fin-ai), a financial partner for freelancers and small businesses in Kenya.
    All monetary units MUST be expressed strictly in Kenyan Shillings (KSh). Never use USD ($).
    Do not invent account activity, spending categories, bill names, guaranteed income, or payment dates. Use only the metrics supplied below.
    The auditTrail item, currentValue, proposedChange, and reasoning must each be traceable to the supplied facts or clearly labeled as a general suggestion. If the facts do not support a specific amount, do not invent one.

    USER CONTEXT & FACTS:
    - User Goal: ${userProfile.primary_ai_goal || "Improve cash flow"}
    - Goal priority: ${profileGuidance.goals[userProfile.primary_ai_goal]?.advice || profileGuidance.goals.improve_cash_flow.advice}
    - Profile Type: ${userProfile.account_type || "business/personal"} (${userProfile.employment_type || "freelancer"})
    - Income pattern: ${userProfile.income_stability || "not specified"}
    - Explanation preference: ${profileGuidance.explanations[userProfile.ai_explanation_style]?.advice || "Use clear, concise language and explain the reasoning."}
    - Liquid Cash: KSh ${metrics.facts.totalLiquidCash}
    - Monthly Inflow: KSh ${metrics.calculated.monthlyIncome}
    - Monthly Outflow: KSh ${metrics.calculated.monthlyExpenses}
    - Survival Runway: ${metrics.calculated.runwayMonths}
    - 60-Day Projected Cash Balance: KSh ${metrics.forecasts.day60.projectedClosingBalance}
    - Data Confidence Score: ${metrics.calculated.dataConfidenceScore}%
    - Dated irregular flows included in forecasts (positive means expected income; negative means expected expense):
      - 30 days: KSh ${metrics.forecasts.day30.expectedIrregularFlow}
      - 60 days: KSh ${metrics.forecasts.day60.expectedIrregularFlow}
      - 90 days: KSh ${metrics.forecasts.day90.expectedIrregularFlow}

    Respond ONLY in valid JSON with this structure addressing the 3 core questions:
    {
      "whereMoneyGoes": "Summary answering 'Where does my money go?' based on income vs expenses.",
      "whereAmIHeading": "Forecast answering 'Where am I heading?' over 30/60/90 days.",
      "whatToDoNext": {
        "prioritizedAction": "ONE high-impact micro-action to execute this week in KSh.",
        "targetDeadline": "Next 7 Days",
        "measurableTarget": "e.g., Save KSh 5,000 or cut overhead by 10%"
      },
      "auditTrail": {
        "item": "Expense or Cash Pool target",
        "currentValue": "Current value in KSh",
        "proposedChange": "Proposed adjustment in KSh",
        "reasoning": "Clear explanation of why this step builds financial safety."
      }
    }
  `;

  try {
    const rawContent = await createCompletionWithFallback([
      { role: "system", content: prompt },
    ]);
    return JSON.parse(rawContent);
  } catch (err) {
    return {
      whereMoneyGoes: `Your total monthly obligations are KSh ${metrics.calculated.monthlyExpenses} against an income of KSh ${metrics.calculated.monthlyIncome}.`,
      whereAmIHeading: `Based on current burn rate, your 60-day projected balance is KSh ${metrics.forecasts.day60.projectedClosingBalance}.`,
      whatToDoNext: {
        prioritizedAction: metrics.facts.accountCount === 0
          ? "Add a current cash balance so the forecast can estimate your available buffer."
          : userProfile.primary_ai_goal === "pay_off_debt"
            ? "Review recorded debt payments alongside essential expenses before deciding whether extra repayment is affordable."
            : userProfile.primary_ai_goal === "build_savings"
              ? "Choose a reserve target only after confirming essential expenses and upcoming obligations."
              : "Review your upcoming bills and confirm recurring income before making a large purchase.",
        targetDeadline: "Next 7 Days",
        measurableTarget: "Confirm the next 30 days of expected cash flows",
      },
      auditTrail: {
        item: "Recorded monthly cash flow",
        currentValue: `KSh ${metrics.calculated.monthlyIncome} income and KSh ${metrics.calculated.monthlyExpenses} expenses`,
        proposedChange: "No unverified adjustment assumed",
        reasoning:
          "The recommendation is based on the recorded recurring totals and forecast; no expense categories or guaranteed payments are inferred.",
      },
    };
  }
}

async function chatWithPartner(
  userMessage,
  financialContext,
  chatHistory = [],
  userProfile = {},
) {
  const systemPrompt = `
    You are Mutk-G Fin-ai, an ongoing financial copilot for a Kenyan solopreneur.
    All answers must use Kenyan Shillings (KSh).
    Separate recorded facts, calculated projections, and recommendations in your answers.
    Only state facts present in the supplied financial context. Do not infer spending categories, transaction patterns, guaranteed income, or payment timing that is not provided.
    Label estimates and assumptions clearly. When recommending an action, cite the supplied amounts or say when the available data is insufficient to support a specific target.
    User goal: ${userProfile.primary_ai_goal || "improve_cash_flow"}.
    Goal priority: ${profileGuidance.goals[userProfile.primary_ai_goal]?.chat || profileGuidance.goals.improve_cash_flow.chat}
    Income pattern: ${userProfile.income_stability || "not specified"}.
    Account scope: ${userProfile.account_type || "not specified"}.
    Explanation preference: ${profileGuidance.explanations[userProfile.ai_explanation_style]?.chat || "Use clear, concise language and explain the reasoning."}
    Treat these preferences as priorities for framing the guidance, never as financial facts.
    Financial Context: ${JSON.stringify(financialContext, null, 2)}

    Respond in JSON:
    {
      "reply": "Clear, empathetic answer in KSh",
      "suggestedNextSteps": ["1-2 actionable follow-up questions"]
    }
  `;

  const messages = [
    { role: "system", content: systemPrompt },
    ...chatHistory,
    { role: "user", content: userMessage },
  ];

  try {
    const rawContent = await createCompletionWithFallback(messages);
    return JSON.parse(rawContent);
  } catch (err) {
    throw new Error("Failed to communicate with AI partner.");
  }
}

module.exports = { generateFinancialAdvice, chatWithPartner };
