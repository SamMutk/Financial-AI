function normalizeDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function occurrenceFor(anchor, frequency, occurrence) {
  const date = new Date(`${anchor}T00:00:00.000Z`);
  if (frequency === "weekly") {
    date.setUTCDate(date.getUTCDate() + occurrence * 7);
    return date.toISOString().slice(0, 10);
  }

  const monthsPerOccurrence =
    frequency === "quarterly" ? 3 :
      frequency === "yearly" || frequency === "annually" ? 12 : 1;
  const targetMonth = date.getUTCMonth() + occurrence * monthsPerOccurrence;
  const year = date.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = targetMonth % 12;
  const day = date.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

function firstOccurrenceIndex(anchor, frequency, startDate) {
  const anchorDate = new Date(`${anchor}T00:00:00.000Z`);
  const start = new Date(`${startDate}T00:00:00.000Z`);
  let occurrence;
  if (frequency === "weekly") {
    occurrence = Math.max(
      0,
      Math.floor((start.getTime() - anchorDate.getTime()) / (7 * 86400000)),
    );
  } else {
    const monthsPerOccurrence =
      frequency === "quarterly" ? 3 :
        frequency === "yearly" || frequency === "annually" ? 12 : 1;
    const monthsApart =
      (start.getUTCFullYear() - anchorDate.getUTCFullYear()) * 12 +
      start.getUTCMonth() -
      anchorDate.getUTCMonth();
    occurrence = Math.max(0, Math.floor(monthsApart / monthsPerOccurrence));
  }
  while (occurrenceFor(anchor, frequency, occurrence) < startDate) {
    occurrence += 1;
  }
  return occurrence;
}

function buildCashFlowCalendar(
  obligations = [],
  debts = [],
  { asOfDate = new Date(), days = 90 } = {},
) {
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    throw new RangeError("Calendar range must be between 1 and 366 days.");
  }
  const startDate = normalizeDate(asOfDate);
  if (!startDate) throw new TypeError("Calendar start date must be valid.");
  const endDate = addDays(startDate, days - 1);
  const events = [];

  const addEvent = (event) => {
    const amount = Number(event.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new TypeError("Calendar event amount must be a non-negative number.");
    }
    events.push({ ...event, amount: amount.toFixed(2) });
  };

  for (const obligation of obligations) {
    const amount = Number(obligation.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new TypeError("Cash-flow amount must be a non-negative number.");
    }
    const anchor = normalizeDate(obligation.next_expected_date);
    if (!anchor) continue;
    const type = obligation.type === "income" ? "income" : "expense";

    if (obligation.frequency === "irregular") {
      if (anchor >= startDate && anchor <= endDate) {
        addEvent({
          id: `obligation-${obligation.id}-${anchor}`,
          date: anchor,
          label: obligation.name || "One-off cash flow",
          type,
          amount,
          frequency: "irregular",
          source: "cash-flow",
        });
      }
      continue;
    }

    if (
      !["weekly", "monthly", "quarterly", "yearly", "annually"].includes(
        obligation.frequency,
      )
    ) {
      continue;
    }

    const firstOccurrence = firstOccurrenceIndex(
      anchor,
      obligation.frequency,
      startDate,
    );
    for (let occurrence = firstOccurrence; ; occurrence += 1) {
      const date = occurrenceFor(anchor, obligation.frequency, occurrence);
      if (date > endDate) break;
      addEvent({
        id: `obligation-${obligation.id}-${date}`,
        date,
        label: obligation.name || "Recurring cash flow",
        type,
        amount,
        frequency: obligation.frequency,
        source: "cash-flow",
      });
    }
  }

  for (const debt of debts) {
    const amount = Number(debt.minimum_monthly_payment);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const dueDay = Number(debt.due_date_monthly);
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) continue;
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);
    for (
      let month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
      month <= end;
      month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1))
    ) {
      const lastDay = new Date(
        Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0),
      ).getUTCDate();
      const date = new Date(
        Date.UTC(
          month.getUTCFullYear(),
          month.getUTCMonth(),
          Math.min(dueDay, lastDay),
        ),
      )
        .toISOString()
        .slice(0, 10);
      if (date < startDate || date > endDate) continue;
      addEvent({
        id: `debt-${debt.id}-${date}`,
        date,
        label: debt.lender_name
          ? `${debt.lender_name} payment`
          : "Debt payment",
        type: "expense",
        amount,
        frequency: "monthly",
        source: "debt",
      });
    }
  }

  events.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.type.localeCompare(right.type) ||
      left.label.localeCompare(right.label),
  );
  const next30DayEnd = addDays(startDate, Math.min(days, 30) - 1);
  const totals = events
    .filter((event) => event.date <= next30DayEnd)
    .reduce(
      (result, event) => {
        result[event.type] += Number(event.amount);
        return result;
      },
      { income: 0, expense: 0 },
    );

  return {
    startDate,
    endDate,
    days,
    events,
    next30Days: {
      income: totals.income.toFixed(2),
      expenses: totals.expense.toFixed(2),
      net: (totals.income - totals.expense).toFixed(2),
      eventCount: events.filter((event) => event.date <= next30DayEnd).length,
    },
  };
}

module.exports = { buildCashFlowCalendar };
