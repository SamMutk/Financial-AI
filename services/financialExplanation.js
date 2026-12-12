function buildFinancialBasis(metrics) {
  const netBurn = Number(metrics.calculated.netBurnRate);
  const monthlyDebt = Number(metrics.calculated.monthlyDebtRepayments ?? 0);
  const monthlyPosition =
    netBurn > 0
      ? `A monthly shortfall of KSh ${metrics.calculated.netBurnRate} is estimated by subtracting recurring income from recurring expenses.`
      : `A monthly surplus of KSh ${Math.abs(netBurn).toFixed(2)} is estimated by subtracting recurring expenses from recurring income.`;

  const recorded = [
    `Liquid cash entered: KSh ${metrics.facts.totalLiquidCash} across ${metrics.facts.accountCount} account(s).`,
    `Recurring monthly income used: KSh ${metrics.calculated.monthlyIncome}.`,
    `Recurring monthly expenses, including debt repayments: KSh ${metrics.calculated.monthlyExpenses}.`,
  ];

  if (monthlyDebt > 0) {
    recorded.push(
      `Minimum monthly debt payments included in monthly expenses: KSh ${metrics.calculated.monthlyDebtRepayments}.`,
    );
  }

  recorded.push(`Transaction records available: ${metrics.facts.transactionCount}.`);

  return {
    recorded,
    calculations: [
      monthlyPosition,
      `Estimated runway: ${metrics.calculated.runwayMonths} months.`,
      `30-day projected closing cash: KSh ${metrics.forecasts.day30.projectedClosingBalance}; dated one-off flows contribute KSh ${metrics.forecasts.day30.expectedIrregularFlow}.`,
      `60-day projected closing cash: KSh ${metrics.forecasts.day60.projectedClosingBalance}; dated one-off flows contribute KSh ${metrics.forecasts.day60.expectedIrregularFlow}.`,
      `90-day projected closing cash: KSh ${metrics.forecasts.day90.projectedClosingBalance}; dated one-off flows contribute KSh ${metrics.forecasts.day90.expectedIrregularFlow}.`,
      metrics.calculated.safeToSpend === null
        ? "Safe-to-spend is not estimated because a cash balance and recurring expenses are both needed."
        : `Estimated safe-to-spend: KSh ${metrics.calculated.safeToSpend}, after protecting KSh ${metrics.calculated.safeToSpendReserve} for one month of recorded expenses.`,
    ],
    assumptions: [
      "Recurring amounts are normalized to monthly values and projected evenly; actual payment dates can differ.",
      "Irregular flows are included only when their expected date falls within a forecast horizon; they are not treated as recurring income.",
      "Forecasts exclude spending and income that have not been recorded.",
      `Data confidence indicator: ${metrics.calculated.dataConfidenceScore}%.`,
      ...metrics.calculated.warnings,
    ],
  };
}

module.exports = { buildFinancialBasis };
