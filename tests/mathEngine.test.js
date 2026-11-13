const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateMetrics, normalizeMonthlyAmount } = require("../services/mathEngine");

test("calculates liquid cash, monthly obligations, debt repayments, and forecasts", () => {
  const metrics = calculateMetrics(
    [
      { account_category: "bank", current_balance: "10000.00" },
      { account_category: "mpesa", current_balance: "5000.00" },
      { account_category: "loan", current_balance: "9000.00" },
    ],
    [],
    [
      { amount: "5000.00", type: "expense", frequency: "monthly" },
      { amount: "2000.00", type: "income", frequency: "monthly" },
    ],
    [{ minimum_monthly_payment: "500.00" }],
  );

  assert.equal(metrics.facts.totalLiquidCash, "15000.00");
  assert.equal(metrics.calculated.monthlyExpenses, "5500.00");
  assert.equal(metrics.calculated.monthlyRecurringExpenses, "5000.00");
  assert.equal(metrics.calculated.monthlyIncome, "2000.00");
  assert.equal(metrics.calculated.safeToSpend, "6000.00");
  assert.equal(metrics.calculated.safeToSpendReserve, "5500.00");
  assert.equal(metrics.calculated.netBurnRate, "3500.00");
  assert.equal(metrics.calculated.runwayMonths, "4.3");
  assert.equal(metrics.forecasts.day30.projectedClosingBalance, "11500.00");
  assert.equal(metrics.forecasts.day60.projectedClosingBalance, "8000.00");
  assert.equal(metrics.forecasts.day90.projectedClosingBalance, "4500.00");
});

test("normalizes supported recurring frequencies to monthly amounts", () => {
  assert.equal(normalizeMonthlyAmount(1200, "weekly"), 5200);
  assert.equal(normalizeMonthlyAmount(9000, "quarterly"), 3000);
  assert.equal(normalizeMonthlyAmount(12000, "yearly"), 1000);
  assert.equal(normalizeMonthlyAmount(500, "monthly"), 500);
});

test("excludes irregular cash flows from monthly projections and reports the assumption", () => {
  const metrics = calculateMetrics(
    [],
    [],
    [{ name: "Contract work", amount: 3000, type: "income", frequency: "irregular" }],
  );

  assert.equal(metrics.calculated.monthlyIncome, "0.00");
  assert.ok(metrics.calculated.warnings.some((warning) => warning.includes("Contract work")));
});

test("includes dated irregular income and expenses only in forecast horizons that reach them", () => {
  const metrics = calculateMetrics(
    [{ account_category: "bank", current_balance: 20000 }],
    [],
    [
      { amount: 4000, type: "expense", frequency: "monthly" },
      { amount: 1000, type: "income", frequency: "monthly" },
      {
        name: "Client milestone",
        amount: 5000,
        type: "income",
        frequency: "irregular",
        next_expected_date: "2026-01-20",
      },
      {
        name: "Equipment deposit",
        amount: 1500,
        type: "expense",
        frequency: "irregular",
        next_expected_date: "2026-02-20",
      },
      {
        name: "Later contract",
        amount: 7000,
        type: "income",
        frequency: "irregular",
        next_expected_date: "2026-04-01",
      },
    ],
    [],
    [],
    { asOfDate: new Date("2026-01-01T00:00:00.000Z") },
  );

  assert.equal(metrics.calculated.monthlyIncome, "1000.00");
  assert.equal(metrics.calculated.monthlyExpenses, "4000.00");
  assert.equal(metrics.forecasts.day30.expectedIrregularFlow, "5000.00");
  assert.equal(metrics.forecasts.day30.projectedClosingBalance, "22000.00");
  assert.equal(metrics.forecasts.day60.expectedIrregularFlow, "3500.00");
  assert.equal(metrics.forecasts.day60.projectedClosingBalance, "17500.00");
  assert.equal(metrics.forecasts.day90.expectedIrregularFlow, "10500.00");
  assert.equal(metrics.forecasts.day90.projectedClosingBalance, "21500.00");
  assert.ok(
    metrics.calculated.warnings.some((warning) =>
      warning.includes("Client milestone"),
    ),
  );
});

test("excludes overdue or invalid-dated one-off flows and explains why", () => {
  const metrics = calculateMetrics(
    [{ account_category: "bank", current_balance: 10000 }],
    [],
    [
      {
        name: "Overdue invoice",
        amount: 2500,
        type: "income",
        frequency: "irregular",
        next_expected_date: "2025-12-31",
      },
      {
        name: "Undated gig",
        amount: 1000,
        type: "income",
        frequency: "irregular",
        next_expected_date: "not-a-date",
      },
    ],
    [],
    [],
    { asOfDate: new Date("2026-01-01T00:00:00.000Z") },
  );

  assert.equal(metrics.forecasts.day90.expectedIrregularFlow, "0.00");
  assert.ok(
    metrics.calculated.warnings.some((warning) => warning.includes("overdue")),
  );
  assert.ok(
    metrics.calculated.warnings.some((warning) =>
      warning.includes("no valid expected date"),
    ),
  );
});

test("handles empty financial data and positive cash flow", () => {
  const emptyMetrics = calculateMetrics();
  assert.equal(emptyMetrics.facts.totalLiquidCash, "0.00");
  assert.equal(emptyMetrics.calculated.runwayMonths, "Infinite (Cash Flow Positive)");
  assert.equal(emptyMetrics.calculated.safeToSpend, null);
  assert.equal(emptyMetrics.forecasts.day90.projectedClosingBalance, "0.00");

  const positiveCashFlow = calculateMetrics(
    [{ account_category: "cash", current_balance: 100 }],
    [],
    [{ amount: 200, type: "income", frequency: "monthly" }],
  );
  assert.equal(
    positiveCashFlow.calculated.runwayMonths,
    "Infinite (Cash Flow Positive)",
  );
  assert.equal(
    positiveCashFlow.forecasts.day90.projectedClosingBalance,
    "700.00",
  );
  assert.equal(positiveCashFlow.calculated.safeToSpend, null);
});

test("limits safe-to-spend to cash remaining after the 30-day forecast and one-month reserve", () => {
  const metrics = calculateMetrics(
    [{ account_category: "bank", current_balance: 10000 }],
    [],
    [
      { amount: 4000, type: "expense", frequency: "monthly" },
      { amount: 1000, type: "income", frequency: "monthly" },
    ],
  );

  assert.equal(metrics.forecasts.day30.projectedClosingBalance, "7000.00");
  assert.equal(metrics.calculated.safeToSpend, "3000.00");
  assert.equal(metrics.calculated.safeToSpendReserve, "4000.00");

  const shortfall = calculateMetrics(
    [{ account_category: "bank", current_balance: 1000 }],
    [],
    [{ amount: 4000, type: "expense", frequency: "monthly" }],
  );
  assert.equal(shortfall.calculated.safeToSpend, "0.00");
});

test("does not report a safe-to-spend estimate without recorded recurring expenses", () => {
  const metrics = calculateMetrics(
    [{ account_category: "bank", current_balance: 10000 }],
    [],
    [{ amount: 3000, type: "income", frequency: "monthly" }],
  );

  assert.equal(metrics.calculated.safeToSpend, null);
  assert.equal(metrics.calculated.safeToSpendReserve, null);
});

test("rejects invalid monetary inputs and unsupported frequencies", () => {
  assert.throws(
    () =>
      calculateMetrics([{ account_category: "bank", current_balance: "not-money" }]),
    /Account balance must be a finite number/,
  );
  assert.throws(
    () =>
      calculateMetrics([], [], [
        { amount: 100, type: "expense", frequency: "fortnightly" },
      ]),
    /Unsupported obligation frequency/,
  );
});
