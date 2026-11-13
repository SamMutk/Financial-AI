const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCashFlowCalendar } = require("../services/cashFlowCalendar");

test("schedules dated one-off and recurring cash flows with monthly debt payments", () => {
  const calendar = buildCashFlowCalendar(
    [
      {
        id: 1,
        name: "Client retainer",
        amount: 12000,
        type: "income",
        frequency: "monthly",
        next_expected_date: "2026-01-20",
      },
      {
        id: 2,
        name: "Weekly transport",
        amount: 1000,
        type: "expense",
        frequency: "weekly",
        next_expected_date: "2026-01-17",
      },
      {
        id: 3,
        name: "Project milestone",
        amount: 5000,
        type: "income",
        frequency: "irregular",
        next_expected_date: "2026-02-01",
      },
      {
        id: 4,
        name: "Old invoice",
        amount: 7000,
        type: "income",
        frequency: "irregular",
        next_expected_date: "2026-01-10",
      },
    ],
    [
      {
        id: 5,
        lender_name: "Loan",
        minimum_monthly_payment: 2500,
        due_date_monthly: 31,
      },
    ],
    { asOfDate: new Date("2026-01-15T00:00:00.000Z"), days: 45 },
  );

  assert.equal(calendar.startDate, "2026-01-15");
  assert.equal(calendar.endDate, "2026-02-28");
  assert.deepEqual(
    calendar.events.map(({ date, label, type, amount }) => ({
      date,
      label,
      type,
      amount,
    })),
    [
      {
        date: "2026-01-17",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
      {
        date: "2026-01-20",
        label: "Client retainer",
        type: "income",
        amount: "12000.00",
      },
      {
        date: "2026-01-24",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
      {
        date: "2026-01-31",
        label: "Loan payment",
        type: "expense",
        amount: "2500.00",
      },
      {
        date: "2026-01-31",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
      {
        date: "2026-02-01",
        label: "Project milestone",
        type: "income",
        amount: "5000.00",
      },
      {
        date: "2026-02-07",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
      {
        date: "2026-02-14",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
      {
        date: "2026-02-20",
        label: "Client retainer",
        type: "income",
        amount: "12000.00",
      },
      {
        date: "2026-02-21",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
      {
        date: "2026-02-28",
        label: "Loan payment",
        type: "expense",
        amount: "2500.00",
      },
      {
        date: "2026-02-28",
        label: "Weekly transport",
        type: "expense",
        amount: "1000.00",
      },
    ],
  );
  assert.deepEqual(calendar.next30Days, {
    income: "17000.00",
    expenses: "6500.00",
    net: "10500.00",
    eventCount: 7,
  });
});

test("clamps monthly and annual dates to month end and rejects invalid ranges", () => {
  const calendar = buildCashFlowCalendar(
    [
      {
        id: 1,
        name: "Month end bill",
        amount: 300,
        type: "expense",
        frequency: "monthly",
        next_expected_date: "2026-01-31",
      },
      {
        id: 2,
        name: "Annual renewal",
        amount: 600,
        type: "expense",
        frequency: "yearly",
        next_expected_date: "2024-02-29",
      },
    ],
    [],
    { asOfDate: new Date("2026-02-01T00:00:00.000Z"), days: 60 },
  );

  assert.deepEqual(
    calendar.events.map(({ date, label }) => ({ date, label })),
    [
      { date: "2026-02-28", label: "Annual renewal" },
      { date: "2026-02-28", label: "Month end bill" },
      { date: "2026-03-31", label: "Month end bill" },
    ],
  );
  assert.throws(
    () => buildCashFlowCalendar([], [], { days: 0 }),
    /between 1 and 366 days/,
  );
});
