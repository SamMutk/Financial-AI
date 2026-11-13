const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateMetrics } = require("../services/mathEngine");
const { buildFinancialBasis } = require("../services/financialExplanation");

test("builds a traceable basis from recorded values, calculations, and assumptions", () => {
  const metrics = calculateMetrics(
    [{ account_category: "bank", current_balance: 12000 }],
    [{ id: 1 }, { id: 2 }],
    [
      { amount: 5000, type: "expense", frequency: "monthly" },
      { amount: 1000, type: "income", frequency: "monthly" },
      {
        name: "Client milestone",
        amount: 2000,
        type: "income",
        frequency: "irregular",
        next_expected_date: "2026-01-15",
      },
    ],
    [{ minimum_monthly_payment: 500 }],
    [],
    { asOfDate: new Date("2026-01-01T00:00:00.000Z") },
  );

  const basis = buildFinancialBasis(metrics);
  assert.ok(basis.recorded.some((item) => item.includes("KSh 12000.00")));
  assert.ok(basis.recorded.some((item) => item.includes("2.")));
  assert.ok(
    basis.recorded.some((item) =>
      item.includes("including debt repayments: KSh 5500.00"),
    ),
  );
  assert.ok(
    basis.calculations.some((item) =>
      item.includes("30-day projected closing cash: KSh 9500.00"),
    ),
  );
  assert.ok(
    basis.calculations.some((item) =>
      item.includes("dated one-off flows contribute KSh 2000.00"),
    ),
  );
  assert.ok(
    basis.assumptions.some((item) =>
      item.includes("Recurring amounts are normalized"),
    ),
  );
  assert.ok(
    basis.assumptions.some((item) =>
      item.includes("Client milestone"),
    ),
  );
});

test("explainability does not claim a safe-to-spend amount when the estimate is unavailable", () => {
  const basis = buildFinancialBasis(calculateMetrics());

  assert.ok(
    basis.calculations.some((item) =>
      item.includes("Safe-to-spend is not estimated"),
    ),
  );
});
