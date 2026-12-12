/**
 * SoloPartner AI Deterministic Financial Math Engine
 * Explicitly separates:
 * 1. Observed Facts (Bank/M-Pesa statements)
 * 2. Calculated Projections (30, 60, 90-day cash-flow forecasts)
 * 3. Data Confidence Warnings
 */

function calculateMetrics(
  accounts = [],
  transactions = [],
  obligations = [],
  debts = [],
  goals = [],
  { asOfDate = new Date() } = {},
) {
  const toAmount = (value, field) => {
    const amount = Number(value ?? 0);
    if (!Number.isFinite(amount)) {
      throw new TypeError(`${field} must be a finite number`);
    }
    return amount;
  };

  // 1. Facts: Calculate Liquid Cash (Excluding Debt accounts)
  const liquidAccounts = accounts.filter(
    (acc) => acc.account_category !== "loan",
  );
  const liquidCash = liquidAccounts.reduce(
    (sum, acc) => sum + toAmount(acc.current_balance, "Account balance"),
    0,
  );

  // 2. Compute Recurring Income & Expenses from Obligations
  let monthlyExpenses = 0;
  let monthlyIncome = 0;
  let irregularIncomeTotal = 0;
  let irregularExpenseTotal = 0;
  const warnings = [];
  const datedFlows = [];

  obligations.forEach((ob) => {
    const amount = toAmount(ob.amount, "Obligation amount");
    if (ob.frequency === "irregular") {
      if (ob.type === "income") {
        irregularIncomeTotal += amount;
      } else if (ob.type === "expense") {
        irregularExpenseTotal += amount;
      }
      const expectedDate = normalizeDate(ob.next_expected_date);
      const today = asOfDate.toISOString().slice(0, 10);
      if (!expectedDate) {
        warnings.push(
          `Irregular ${ob.type || "cash flow"} "${ob.name || "unnamed"}" has no valid expected date and is excluded from forecasts.`,
        );
      } else if (expectedDate < today) {
        warnings.push(
          `Irregular ${ob.type || "cash flow"} "${ob.name || "unnamed"}" is overdue and excluded from forecasts; update its expected date.`,
        );
      } else {
        datedFlows.push({
          amount,
          date: expectedDate,
          type: ob.type,
          name: ob.name,
        });
        warnings.push(
          `Expected irregular ${ob.type || "cash flow"} "${ob.name || "unnamed"}" on ${expectedDate} is included only in forecast horizons that reach that date.`,
        );
      }
      return;
    }
    const monthlyAmount = normalizeMonthlyAmount(amount, ob.frequency);
    if (ob.type === "expense") {
      monthlyExpenses += monthlyAmount;
    } else if (ob.type === "income") {
      monthlyIncome += monthlyAmount;
    }
  });

  // Include Debt repayments in monthly expenses
  const monthlyDebtRepayments = debts.reduce(
    (sum, debt) =>
      sum + toAmount(debt.minimum_monthly_payment, "Minimum debt payment"),
    0,
  );
  monthlyExpenses += monthlyDebtRepayments;

  // Positive means a shortfall; negative means a surplus.
  const netBurnRate = monthlyExpenses - monthlyIncome;
  const monthlyRecurringExpenses = monthlyExpenses - monthlyDebtRepayments;

  // 3. Survival Runway Calculation
  let runwayMonths = 0;
  if (netBurnRate <= 0) {
    runwayMonths = "Infinite (Cash Flow Positive)";
  } else {
    runwayMonths = (liquidCash / netBurnRate).toFixed(1);
  }

  // 4. Data Confidence Score Calculation (Safeguard)
  let confidenceScore = 100;

  if (transactions.length < 15) {
    confidenceScore -= 25;
    warnings.push(
      "Limited transaction history available (< 15 entries). Forecast precision is reduced.",
    );
  }
  if (accounts.some((acc) => !acc.is_verified_integration)) {
    confidenceScore -= 10;
    warnings.push(
      "Unverified manual balances in use. Verify bank or M-Pesa statement balances.",
    );
  }

  // Additional solopreneur cash-flow & credit pressure diagnostics
  const totalInflowsRecorded = monthlyIncome + irregularIncomeTotal;
  if (totalInflowsRecorded > 0 && irregularIncomeTotal > 0) {
    const irregularShare = Math.round(
      (irregularIncomeTotal / totalInflowsRecorded) * 100,
    );
    if (irregularShare >= 35) {
      warnings.push(
        `Irregular inflows make up ${irregularShare}% of recorded inflows; recurring monthly runway does not rely on unconfirmed irregular payments.`,
      );
    }
  }

  if (monthlyIncome > 0 && monthlyDebtRepayments > 0) {
    const debtShare = Math.round((monthlyDebtRepayments / monthlyIncome) * 100);
    if (debtShare >= 25) {
      warnings.push(
        `Minimum monthly debt payments consume ${debtShare}% of recurring monthly income, tightening buffer room for bills or stock.`,
      );
    }
  }

  if (
    typeof runwayMonths !== "string" &&
    Number(runwayMonths) < 2 &&
    netBurnRate > 0 &&
    liquidCash > 0
  ) {
    warnings.push(
      `Cash buffer is under 2 months (${runwayMonths} months) at the current monthly shortfall; small recurring bill trims or near-term inflows will have an outsized impact.`,
    );
  }

  // 5. 30, 60, 90 Day Cash-Flow Forecasts
  const forecast30 = calculatePeriodForecast(
    liquidCash,
    monthlyIncome,
    monthlyExpenses,
    30,
    datedFlows,
    asOfDate,
  );
  const forecast60 = calculatePeriodForecast(
    liquidCash,
    monthlyIncome,
    monthlyExpenses,
    60,
    datedFlows,
    asOfDate,
  );
  const forecast90 = calculatePeriodForecast(
    liquidCash,
    monthlyIncome,
    monthlyExpenses,
    90,
    datedFlows,
    asOfDate,
  );
  const safeToSpend =
    liquidAccounts.length === 0 || monthlyExpenses <= 0
      ? null
      : Math.max(
          0,
          Math.min(liquidCash, Number(forecast30.projectedClosingBalance)) -
            monthlyExpenses,
        ).toFixed(2);

  return {
    facts: {
      totalLiquidCash: liquidCash.toFixed(2),
      accountCount: accounts.length,
      obligationCount: obligations.length,
      transactionCount: transactions.length,
      verifiedAccounts: accounts.filter((a) => a.is_verified_integration)
        .length,
      irregularIncomeTotal: irregularIncomeTotal.toFixed(2),
      irregularExpenseTotal: irregularExpenseTotal.toFixed(2),
    },
    calculated: {
      monthlyExpenses: monthlyExpenses.toFixed(2),
      monthlyRecurringExpenses: monthlyRecurringExpenses.toFixed(2),
      monthlyIncome: monthlyIncome.toFixed(2),
      monthlyDebtRepayments: monthlyDebtRepayments.toFixed(2),
      safeToSpend,
      safeToSpendReserve:
        monthlyExpenses > 0 ? monthlyExpenses.toFixed(2) : null,
      netBurnRate: netBurnRate.toFixed(2),
      runwayMonths: runwayMonths,
      dataConfidenceScore: Math.max(confidenceScore, 30),
      warnings,
    },
    forecasts: {
      day30: forecast30,
      day60: forecast60,
      day90: forecast90,
    },
  };
}

function normalizeMonthlyAmount(amount, frequency = "monthly") {
  switch (frequency) {
    case "weekly":
      return (amount * 52) / 12;
    case "quarterly":
      return amount / 3;
    case "yearly":
    case "annually":
      return amount / 12;
    case "monthly":
    case undefined:
    case null:
      return amount;
    case "irregular":
      throw new TypeError("Irregular amounts cannot be normalized monthly");
    default:
      throw new TypeError(`Unsupported obligation frequency: ${frequency}`);
  }
}

function calculatePeriodForecast(
  startingCash,
  monthlyIncome,
  monthlyExpenses,
  days,
  datedFlows = [],
  asOfDate = new Date(),
) {
  const months = days / 30;
  const projectedInflow = monthlyIncome * months;
  const projectedOutflow = monthlyExpenses * months;
  const startDate = asOfDate.toISOString().slice(0, 10);
  const horizonDate = new Date(asOfDate);
  horizonDate.setUTCDate(horizonDate.getUTCDate() + days);
  const endDate = horizonDate.toISOString().slice(0, 10);
  const expectedFlow = datedFlows
    .filter((flow) => flow.date >= startDate && flow.date <= endDate)
    .reduce(
      (total, flow) =>
        total + (flow.type === "income" ? flow.amount : -flow.amount),
      0,
    );
  const projectedClosing =
    startingCash + projectedInflow - projectedOutflow + expectedFlow;
  const isShortfall = projectedClosing < 0;

  return {
    days,
    projectedInflow: (projectedInflow + Math.max(0, expectedFlow)).toFixed(2),
    projectedOutflow: (projectedOutflow + Math.max(0, -expectedFlow)).toFixed(2),
    projectedClosingBalance: projectedClosing.toFixed(2),
    expectedIrregularFlow: expectedFlow.toFixed(2),
    hasShortfall: isShortfall,
    shortfallAmount: isShortfall
      ? Math.abs(projectedClosing).toFixed(2)
      : "0.00",
  };
}

function normalizeDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString().slice(0, 10);
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

module.exports = { calculateMetrics, normalizeMonthlyAmount };
