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
      chat: "Discuss debt choices in the context of essential expenses and the cash buffer.",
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
      advice:
        "Give a clear explanation of the reasoning and the relevant trade-offs.",
      chat: "Explain reasoning and trade-offs clearly.",
    },
    numbers: {
      advice:
        "Emphasize the supplied figures and show simple calculations where useful.",
      chat: "Emphasize supplied figures and show simple calculations where useful.",
    },
  },
};

function formatKes(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return "KSh 0.00";
  return `KSh ${numeric.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function buildFallbackAdvice(metrics, obligations = [], userProfile = {}) {
  const facts = metrics?.facts || {};
  const calc = metrics?.calculated || {};
  const forecasts = metrics?.forecasts || {};

  const liquidCash = Number(facts.totalLiquidCash ?? 0);
  const monthlyIncome = Number(calc.monthlyIncome ?? 0);
  const monthlyExpenses = Number(calc.monthlyExpenses ?? 0);
  const monthlyDebt = Number(calc.monthlyDebtRepayments ?? 0);
  const netBurn = Number(calc.netBurnRate ?? monthlyExpenses - monthlyIncome);
  const day30 = Number(
    forecasts.day30?.projectedClosingBalance ?? liquidCash - netBurn,
  );
  const day60 = Number(
    forecasts.day60?.projectedClosingBalance ?? liquidCash - netBurn * 2,
  );
  const day90 = Number(
    forecasts.day90?.projectedClosingBalance ?? liquidCash - netBurn * 3,
  );

  const hasObligations = Array.isArray(obligations) && obligations.length > 0;
  const whereMoneyGoes =
    monthlyIncome > 0 || monthlyExpenses > 0
      ? `Recorded recurring monthly income is ${formatKes(monthlyIncome)} against ${formatKes(monthlyExpenses)} in total monthly obligations${monthlyDebt > 0 ? ` (including ${formatKes(monthlyDebt)} in minimum debt payments)` : ""}.`
      : hasObligations
        ? "Your recorded cash flows are irregular or dated rather than normalized to a recurring monthly rate."
        : "No recurring income or monthly obligations are recorded yet; add your cash pools and regular bills to compare inflows against outflows.";

  const whereAmIHeading =
    netBurn > 0
      ? `At the current recurring rate, projected cash is ${formatKes(day30)} at 30 days, ${formatKes(day60)} at 60 days, and ${formatKes(day90)} at 90 days.`
      : `Recurring inflows cover recorded monthly obligations, with a projected 30-day balance of ${formatKes(day30)} and 60-day balance of ${formatKes(day60)}.`;

  let prioritizedAction =
    "Review your upcoming bills and confirm recurring income before making a large purchase.";
  let measurableTarget = "Confirm the next 30 days of expected cash flows";
  let proposedChange = "No unverified adjustment assumed";

  if (facts.accountCount === 0) {
    prioritizedAction =
      "Add your current M-Pesa, bank, or physical cash balance so the forecast can estimate your available buffer.";
    measurableTarget = "Record at least 1 cash pool balance";
  } else if (netBurn > 0) {
    const trimTarget = Math.max(500, Math.round(netBurn * 0.15));
    prioritizedAction = `Your monthly shortfall is ${formatKes(netBurn)}. Look for ways to trim recurring expenses or bring in ${formatKes(trimTarget)} this week to slow cash draw-down.`;
    measurableTarget = `Reduce monthly shortfall by ${formatKes(trimTarget)}`;
    proposedChange = `Target ${formatKes(trimTarget)}/mo improvement via expense trim or additional inflow`;
  } else if (userProfile.primary_ai_goal === "pay_off_debt") {
    prioritizedAction =
      "Review recorded debt payments alongside essential expenses before committing extra cash to debt payoff.";
    measurableTarget = "Verify essential monthly expenses before extra debt payment";
  } else if (userProfile.primary_ai_goal === "build_savings") {
    prioritizedAction =
      "Set aside a modest reserve target only after protecting essential monthly expenses and upcoming bills.";
    measurableTarget = "Confirm one month of essential expenses first";
  } else if (calc.safeToSpend != null && Number(calc.safeToSpend) > 0) {
    prioritizedAction = `After protecting one month of recorded expenses, up to ${formatKes(calc.safeToSpend)} is estimated available without dipping into your buffer.`;
    measurableTarget = `Keep non-essential spending within ${formatKes(calc.safeToSpend)}`;
  }

  return {
    whereMoneyGoes,
    whereAmIHeading,
    whatToDoNext: {
      prioritizedAction,
      targetDeadline: "Next 7 Days",
      measurableTarget,
    },
    auditTrail: {
      item:
        netBurn > 0
          ? "Monthly cash-flow shortfall"
          : "Recorded monthly cash flow",
      currentValue: `${formatKes(monthlyIncome)} income, ${formatKes(monthlyExpenses)} obligations, and ${formatKes(liquidCash)} liquid cash`,
      proposedChange,
      reasoning:
        "Grounded strictly in recorded balances, normalized recurring obligations, minimum debt repayments, and 30/60/90-day projections without inferring unrecorded categories.",
    },
  };
}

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
    You are SoloPartner AI (Mutk-G Fin-ai), a financial partner for freelancers, informal merchants, and small businesses in Kenya.
    All monetary units MUST be expressed strictly in Kenyan Shillings (KSh). Never use USD ($).
    Do not invent account activity, spending categories, bill names, guaranteed income, or payment dates. Use only the metrics supplied below.
    Keep in mind Kenya solopreneur realities (such as M-Pesa / float liquidity, irregular client payments, and short-term credit/loan obligations) ONLY when supported by the supplied figures or warnings—never invent specific loan providers, rates, or unrecorded balances.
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
    - Monthly Debt Repayments: KSh ${metrics.calculated.monthlyDebtRepayments ?? "0.00"}
    - Estimated Safe-to-Spend: ${metrics.calculated.safeToSpend == null ? "Not estimated" : `KSh ${metrics.calculated.safeToSpend}`}
    - Survival Runway: ${metrics.calculated.runwayMonths}
    - 30-Day Projected Cash Balance: KSh ${metrics.forecasts.day30.projectedClosingBalance}
    - 60-Day Projected Cash Balance: KSh ${metrics.forecasts.day60.projectedClosingBalance}
    - 90-Day Projected Cash Balance: KSh ${metrics.forecasts.day90.projectedClosingBalance}
    - Data Confidence Score: ${metrics.calculated.dataConfidenceScore}%
    - Forecast warnings & notes: ${(metrics.calculated.warnings || []).join(" | ") || "None"}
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
    const parsed = JSON.parse(rawContent);
    const fallback = buildFallbackAdvice(metrics, obligations, userProfile);
    return {
      whereMoneyGoes:
        typeof parsed.whereMoneyGoes === "string" && parsed.whereMoneyGoes.trim()
          ? parsed.whereMoneyGoes
          : fallback.whereMoneyGoes,
      whereAmIHeading:
        typeof parsed.whereAmIHeading === "string" &&
        parsed.whereAmIHeading.trim()
          ? parsed.whereAmIHeading
          : fallback.whereAmIHeading,
      whatToDoNext: {
        prioritizedAction:
          typeof parsed.whatToDoNext?.prioritizedAction === "string" &&
          parsed.whatToDoNext.prioritizedAction.trim()
            ? parsed.whatToDoNext.prioritizedAction
            : fallback.whatToDoNext.prioritizedAction,
        targetDeadline:
          typeof parsed.whatToDoNext?.targetDeadline === "string" &&
          parsed.whatToDoNext.targetDeadline.trim()
            ? parsed.whatToDoNext.targetDeadline
            : fallback.whatToDoNext.targetDeadline,
        measurableTarget:
          typeof parsed.whatToDoNext?.measurableTarget === "string" &&
          parsed.whatToDoNext.measurableTarget.trim()
            ? parsed.whatToDoNext.measurableTarget
            : fallback.whatToDoNext.measurableTarget,
      },
      auditTrail: {
        item:
          typeof parsed.auditTrail?.item === "string" &&
          parsed.auditTrail.item.trim()
            ? parsed.auditTrail.item
            : fallback.auditTrail.item,
        currentValue:
          typeof parsed.auditTrail?.currentValue === "string" &&
          parsed.auditTrail.currentValue.trim()
            ? parsed.auditTrail.currentValue
            : fallback.auditTrail.currentValue,
        proposedChange:
          typeof parsed.auditTrail?.proposedChange === "string" &&
          parsed.auditTrail.proposedChange.trim()
            ? parsed.auditTrail.proposedChange
            : fallback.auditTrail.proposedChange,
        reasoning:
          typeof parsed.auditTrail?.reasoning === "string" &&
          parsed.auditTrail.reasoning.trim()
            ? parsed.auditTrail.reasoning
            : fallback.auditTrail.reasoning,
      },
    };
  } catch (err) {
    return buildFallbackAdvice(metrics, obligations, userProfile);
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
    Keep replies concise and easy to scan inside a narrow chat panel:
    - Start with a 1-2 sentence direct answer.
    - Follow with at most 3 short bullet points (using "- ") separating recorded facts, calculated projections, and practical recommendations.
    - End with 1 clear next step. Avoid long multi-paragraph essays.
    Only state facts present in the supplied financial context. Do not infer spending categories, transaction patterns, guaranteed income, or payment timing that is not provided.
    Label estimates and assumptions clearly. When recommending an action, cite the supplied amounts or say when the available data is insufficient to support a specific target.
    Keep advice practical for solopreneurs managing cash pools (like M-Pesa, bank, or cash on hand), irregular client or sales inflows, and recurring bills or debt repayments—without inventing external facts.
    User goal: ${userProfile.primary_ai_goal || "improve_cash_flow"}.
    Goal priority: ${profileGuidance.goals[userProfile.primary_ai_goal]?.chat || profileGuidance.goals.improve_cash_flow.chat}
    Income pattern: ${userProfile.income_stability || "not specified"}.
    Account scope: ${userProfile.account_type || "not specified"}.
    Explanation preference: ${profileGuidance.explanations[userProfile.ai_explanation_style]?.chat || "Use clear, concise language and explain the reasoning."}
    Treat these preferences as priorities for framing the guidance, never as financial facts.
    Financial Context: ${JSON.stringify(financialContext, null, 2)}

    Respond in JSON:
    {
      "reply": "Concise, empathetic answer in KSh using short bullets where helpful",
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
