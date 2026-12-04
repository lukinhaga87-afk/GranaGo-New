import { db, checkpointDb } from './db.ts';
import {
  ServiceError,
  ensureRecurringExpensesUpTo,
  getDashboardData,
  getEmergencyReserve,
  getMonthlyPlanning,
  listAccounts,
  listCardDetails,
  listCategories,
  listExpenses,
  listGoals,
  listIncomes,
  listRecurringExpenses,
  updateEmergencyReserveConfig,
} from './financeService.ts';
import { listReceipts } from './receiptService.ts';
import { buildTransportIntelligence } from './transportService.ts';
import { buildSmartBudgetDistribution } from './smartBudgetService.ts';
import type {
  AssistantAlert,
  AssistantCategoryInsight,
  AssistantMetricChip,
  AssistantMonthlyDiagnostic,
  AssistantProjectionMonth,
  AssistantReserveAnalysis,
  AssistantScenarioType,
  AssistantSimulationInput,
  AssistantSimulationResult,
} from '../src/types/finance.ts';

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthBounds(ym: string): { start: string; end: string } {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, '0');
  return { start: `${ym}-01`, end: `${ym}-${lastDay}` };
}

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const SHORT_MONTHS_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const name = MONTH_NAMES_PT[(m || 1) - 1] || ym;
  return `${name} de ${y}`;
}

function formatShortMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const name = SHORT_MONTHS_PT[(m || 1) - 1] || ym;
  return `${name}/${String(y).slice(-2)}`;
}

export function formatBRLServer(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function normalizeTargetMonth(month?: string): string {
  if (month && /^\d{4}-\d{2}$/.test(month.trim())) {
    return month.trim();
  }
  return getCurrentYearMonth();
}

export function getUserReservePercent(userId: string): number {
  const row = db
    .prepare('SELECT monthly_reserve_percent FROM emergency_reserves WHERE user_id = ?')
    .get(userId) as { monthly_reserve_percent?: number } | undefined;
  const pct = Number(row?.monthly_reserve_percent);
  if (!Number.isFinite(pct) || pct <= 0) return 10;
  return Math.min(60, Math.max(1, roundMoney(pct)));
}

export function updateAssistantReserveSettings(
  userId: string,
  input: {
    reserveTargetPercent?: number;
    targetMonths?: 3 | 6 | 12;
    monthlyEssentialExpense?: number;
  },
): AssistantReserveAnalysis {
  // Ensure reserve row exists
  const currentReserve = getEmergencyReserve(userId);

  if (input.targetMonths !== undefined || input.monthlyEssentialExpense !== undefined) {
    const nextMonths =
      input.targetMonths === 3 || input.targetMonths === 6 || input.targetMonths === 12
        ? input.targetMonths
        : currentReserve.targetMonths;
    const nextEssential =
      input.monthlyEssentialExpense !== undefined
        ? Math.max(0, Number(input.monthlyEssentialExpense) || 0)
        : currentReserve.monthlyEssentialExpense;
    updateEmergencyReserveConfig(userId, {
      targetMonths: nextMonths,
      monthlyEssentialExpense: nextEssential,
    });
  }

  if (input.reserveTargetPercent !== undefined) {
    const pct = Number(input.reserveTargetPercent);
    if (!Number.isFinite(pct) || pct < 1 || pct > 60) {
      throw new ServiceError('O percentual da reserva mensal deve estar entre 1% e 60%.', 400);
    }
    db.prepare('UPDATE emergency_reserves SET monthly_reserve_percent = ?, updated_at = ? WHERE user_id = ?').run(
      roundMoney(pct),
      new Date().toISOString(),
      userId,
    );
    checkpointDb('PASSIVE');
  }

  const diag = buildMonthlyDiagnostic(userId);
  return diag.reserve;
}

export function buildMonthlyDiagnostic(userId: string, requestedMonth?: string): AssistantMonthlyDiagnostic {
  const month = normalizeTargetMonth(requestedMonth);
  const { start, end } = getMonthBounds(month);
  const horizonMonth = addMonths(month, 3);

  // Materialize controlled rolling recurring expenses up to +3 months
  ensureRecurringExpensesUpTo(userId, horizonMonth);

  const accounts = listAccounts(userId);
  const categories = listCategories(userId);
  const incomes = listIncomes(userId);
  const expenses = listExpenses(userId, horizonMonth);
  const cardDetails = listCardDetails(userId);
  const recurrences = listRecurringExpenses(userId);
  const goals = listGoals(userId);
  const reserveConfig = getEmergencyReserve(userId);
  const budgets = getMonthlyPlanning(userId, month);
  const receipts = listReceipts(userId, {});
  const dashboard = getDashboardData(userId, start, end);

  const percentTarget = getUserReservePercent(userId);
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const budgetMap = new Map(budgets.map((b) => [b.categoryId, b]));

  // Current month incomes (received aligned with effectiveDate/receiveDate; pending strictly separate)
  const receivedIncome = roundMoney(
    incomes
      .filter(
        (i) =>
          i.status === 'recebido' &&
          (i.effectiveDate || i.receiveDate || '').slice(0, 7) === month,
      )
      .reduce((s, i) => s + i.amount, 0),
  );
  const expectedIncome = roundMoney(
    incomes
      .filter((i) => i.status === 'pendente' && (i.receiveDate || '').slice(0, 7) === month)
      .reduce((s, i) => s + i.amount, 0),
  );
  const totalMonthIncome = roundMoney(receivedIncome + expectedIncome);

  // Current month expenses (non-card)
  const monthExpenses = expenses.filter((exp) => (exp.dueDate || exp.date || '').slice(0, 7) === month);
  const paidExpenses = roundMoney(
    monthExpenses.filter((e) => e.status === 'paga').reduce((s, e) => s + e.amount, 0),
  );
  const pendingExpenses = roundMoney(
    monthExpenses.filter((e) => e.status === 'pendente').reduce((s, e) => s + e.amount, 0),
  );
  const recurringCommitmentsMonth = roundMoney(
    monthExpenses.filter((e) => Boolean(e.recurrenceId)).reduce((s, e) => s + e.amount, 0),
  );

  // Current month credit card invoices & installments
  const monthInvoices = cardDetails.invoices.filter((inv) => inv.competence === month);
  const cardInvoicesMonth = roundMoney(monthInvoices.reduce((s, inv) => s + inv.totalAmount, 0));
  const unpaidCardInvoicesMonth = roundMoney(
    monthInvoices.filter((inv) => inv.status !== 'paga').reduce((s, inv) => s + inv.totalAmount, 0),
  );
  const monthInstallments = cardDetails.installments.filter((inst) => inst.competence === month);

  // Essential vs Non-essential
  let essentialExpenses = 0;
  let nonEssentialExpenses = 0;
  for (const exp of monthExpenses) {
    const isEss = exp.isEssential ?? catMap.get(exp.categoryId)?.isEssential ?? false;
    if (isEss) essentialExpenses += exp.amount;
    else nonEssentialExpenses += exp.amount;
  }
  for (const inst of monthInstallments) {
    const isEss = catMap.get(inst.categoryId)?.isEssential ?? false;
    if (isEss) essentialExpenses += inst.amount;
    else nonEssentialExpenses += inst.amount;
  }
  essentialExpenses = roundMoney(essentialExpenses);
  nonEssentialExpenses = roundMoney(nonEssentialExpenses);

  const totalMonthExpenses = roundMoney(paidExpenses + pendingExpenses + cardInvoicesMonth);
  const totalAccountsBalance = roundMoney(accounts.reduce((s, a) => s + a.currentBalance, 0));
  const availableBalance = roundMoney(dashboard.availableBalance);

  // Last 3 months effectively received income (exact formula from spec Section 4)
  const last3Months = [addMonths(month, -2), addMonths(month, -1), month];
  const last3MonthsSet = new Set(last3Months);
  const receivedByMonth = new Map<string, number>();
  for (const m of last3Months) receivedByMonth.set(m, 0);

  for (const inc of incomes) {
    if (inc.status !== 'recebido') continue;
    const effMonth = (inc.effectiveDate || inc.receiveDate || '').slice(0, 7);
    if (last3MonthsSet.has(effMonth)) {
      receivedByMonth.set(effMonth, roundMoney((receivedByMonth.get(effMonth) || 0) + inc.amount));
    }
  }

  const lastThreeMonthsIncomeTotal = roundMoney(
    Array.from(receivedByMonth.values()).reduce((s, v) => s + v, 0),
  );
  const monthsWithIncomeData = Array.from(receivedByMonth.values()).filter((v) => v > 0).length;
  // Exact formula: Receita média = total recebido nos últimos três meses / 3
  const averageMonthlyIncome3m = roundMoney(lastThreeMonthsIncomeTotal / 3);
  // Exact formula: Reserva de referência = receita média × percentual (padrão 10%)
  const referenceMonthlyContribution = roundMoney(averageMonthlyIncome3m * (percentTarget / 100));

  // Real availability after obligations — strictly excludes unreceived (pending) income
  const availableAfterObligations = roundMoney(
    availableBalance - pendingExpenses - unpaidCardInvoicesMonth,
  );
  // Forecasted end-of-month balance including expected (pending) income separately for projection alerts
  const projectedMonthEndBalance = roundMoney(
    availableBalance + expectedIncome - pendingExpenses - unpaidCardInvoicesMonth,
  );

  // Feasible recommended monthly contribution considering real availability and received income only
  let recommendedMonthlyContribution = 0;
  let reserveStatus: AssistantReserveAnalysis['status'] = 'on_track';

  const effectiveTargetRef =
    referenceMonthlyContribution > 0
      ? referenceMonthlyContribution
      : receivedIncome > 0
        ? roundMoney(receivedIncome * (percentTarget / 100))
        : 0;

  if (reserveConfig.targetAmount > 0 && reserveConfig.currentAmount >= reserveConfig.targetAmount) {
    reserveStatus = 'goal_reached';
    recommendedMonthlyContribution =
      availableAfterObligations > 0
        ? roundMoney(Math.min(effectiveTargetRef, availableAfterObligations))
        : 0;
  } else if (lastThreeMonthsIncomeTotal <= 0 && receivedIncome <= 0) {
    reserveStatus = 'insufficient_data';
    recommendedMonthlyContribution = 0;
  } else if (availableAfterObligations <= 0) {
    reserveStatus = 'below_reference';
    recommendedMonthlyContribution = 0;
  } else if (availableAfterObligations >= effectiveTargetRef) {
    reserveStatus = 'on_track';
    recommendedMonthlyContribution = roundMoney(effectiveTargetRef);
  } else {
    // Keep at least a small safety cushion (20%) if funds are tight, recommending what is realistically possible
    reserveStatus = 'below_reference';
    recommendedMonthlyContribution = roundMoney(Math.max(0, availableAfterObligations * 0.8));
  }

  const accumulatedReserve = roundMoney(reserveConfig.currentAmount);
  const projectedReserve3Months = roundMoney(accumulatedReserve + recommendedMonthlyContribution * 3);
  const projectedReserve12Months = roundMoney(accumulatedReserve + recommendedMonthlyContribution * 12);
  const remainingForReserveTarget = Math.max(0, roundMoney(reserveConfig.targetAmount - accumulatedReserve));
  const monthsToReachTarget =
    remainingForReserveTarget === 0
      ? 0
      : recommendedMonthlyContribution > 0
        ? Math.ceil(remainingForReserveTarget / recommendedMonthlyContribution)
        : null;

  const reserve: AssistantReserveAnalysis = {
    percentTarget,
    lastThreeMonthsLabels: last3Months.map(formatShortMonthLabel),
    lastThreeMonthsIncomeTotal,
    averageMonthlyIncome3m,
    monthsWithIncomeData,
    referenceMonthlyContribution,
    availableAfterObligations,
    recommendedMonthlyContribution,
    accumulatedReserve,
    emergencyTargetAmount: roundMoney(reserveConfig.targetAmount),
    targetMonths: reserveConfig.targetMonths,
    monthlyEssentialExpense: roundMoney(
      reserveConfig.monthlyEssentialExpense || reserveConfig.suggestedMonthlyEssentialExpense || essentialExpenses,
    ),
    projectedReserve3Months,
    projectedReserve12Months,
    monthsToReachTarget,
    status: reserveStatus,
  };

  // Safe to spend & commitment metrics — based strictly on received income and real available balance
  const baseIncomeForCommitment =
    receivedIncome > 0 ? receivedIncome : averageMonthlyIncome3m > 0 ? averageMonthlyIncome3m : 0;
  const incomeCommitmentPercent =
    baseIncomeForCommitment > 0
      ? roundMoney((totalMonthExpenses / baseIncomeForCommitment) * 100)
      : totalMonthExpenses > 0
        ? 100
        : 0;

  const safeToSpendThisMonth = roundMoney(Math.max(0, availableAfterObligations - recommendedMonthlyContribution));
  const savingsCapacity = roundMoney(Math.max(0, availableAfterObligations));

  // Category insights vs previous 3 months (-3, -2, -1)
  const prev3Months = [addMonths(month, -3), addMonths(month, -2), addMonths(month, -1)];
  const prev3Set = new Set(prev3Months);

  const currentCatTotals = new Map<string, number>();
  const prev3CatTotals = new Map<string, number>();
  const monthsWithExpenseHistorySet = new Set<string>();

  for (const exp of expenses) {
    const ym = (exp.dueDate || exp.date || '').slice(0, 7);
    if (ym === month) {
      currentCatTotals.set(exp.categoryId, roundMoney((currentCatTotals.get(exp.categoryId) || 0) + exp.amount));
    } else if (prev3Set.has(ym)) {
      monthsWithExpenseHistorySet.add(ym);
      prev3CatTotals.set(exp.categoryId, roundMoney((prev3CatTotals.get(exp.categoryId) || 0) + exp.amount));
    }
  }
  for (const inst of cardDetails.installments) {
    const ym = inst.competence;
    if (ym === month) {
      currentCatTotals.set(inst.categoryId, roundMoney((currentCatTotals.get(inst.categoryId) || 0) + inst.amount));
    } else if (prev3Set.has(ym)) {
      monthsWithExpenseHistorySet.add(ym);
      prev3CatTotals.set(inst.categoryId, roundMoney((prev3CatTotals.get(inst.categoryId) || 0) + inst.amount));
    }
  }

  const histDivisor = Math.max(1, monthsWithExpenseHistorySet.size);
  const allCatIds = new Set([...currentCatTotals.keys(), ...prev3CatTotals.keys()]);
  const categoryInsights: AssistantCategoryInsight[] = [];

  for (const cid of allCatIds) {
    const cat = catMap.get(cid);
    const currentAmt = roundMoney(currentCatTotals.get(cid) || 0);
    const prevSum = prev3CatTotals.get(cid) || 0;
    const histAvg = monthsWithExpenseHistorySet.size > 0 ? roundMoney(prevSum / histDivisor) : 0;
    if (currentAmt <= 0 && histAvg <= 0) continue;

    const deltaPercent =
      histAvg > 0 ? roundMoney(((currentAmt - histAvg) / histAvg) * 100) : null;
    const sharePercent =
      totalMonthExpenses > 0 ? roundMoney((currentAmt / totalMonthExpenses) * 100) : 0;
    const budget = budgetMap.get(cid);

    categoryInsights.push({
      categoryId: cid,
      categoryName: cat?.name || 'Outros',
      color: cat?.color || '#64748B',
      isEssential: Boolean(cat?.isEssential),
      currentAmount: currentAmt,
      historicalAvg3m: histAvg,
      deltaPercent,
      sharePercent,
      budgetLimit: budget && budget.limitAmount > 0 ? roundMoney(budget.limitAmount) : null,
      budgetStatus: budget?.alertStatus || 'unconfigured',
    });
  }
  categoryInsights.sort((a, b) => b.currentAmount - a.currentAmount);

  // 3-Month Forward Projection (month + 1, month + 2, month + 3)
  const activeRecurrences = recurrences.filter((r) => r.status === 'active');
  const prevVariableTotals = new Map<string, number>();
  for (const exp of expenses) {
    const ym = (exp.dueDate || exp.date || '').slice(0, 7);
    if (!exp.recurrenceId && (prev3Set.has(ym) || ym === month)) {
      prevVariableTotals.set(ym, roundMoney((prevVariableTotals.get(ym) || 0) + exp.amount));
    }
  }
  const variableMonthsCount = prevVariableTotals.size;
  const avgVariableExpense =
    variableMonthsCount > 0
      ? roundMoney(Array.from(prevVariableTotals.values()).reduce((s, v) => s + v, 0) / variableMonthsCount)
      : 0;

  const fallbackIncomeEstimate =
    averageMonthlyIncome3m > 0
      ? averageMonthlyIncome3m
      : totalMonthIncome > 0
        ? totalMonthIncome
        : 0;

  const projectionNext3Months: AssistantProjectionMonth[] = [];
  let runningBalance = projectedMonthEndBalance;

  for (let offset = 1; offset <= 3; offset += 1) {
    const mYm = addMonths(month, offset);
    const scheduledInc = roundMoney(
      incomes
        .filter((i) => (i.receiveDate || '').slice(0, 7) === mYm)
        .reduce((s, i) => s + i.amount, 0),
    );
    const expectedInc = scheduledInc > 0 ? scheduledInc : fallbackIncomeEstimate;

    const scheduledMonthExps = expenses.filter((e) => (e.dueDate || e.date || '').slice(0, 7) === mYm);
    const fixedAndRec = roundMoney(scheduledMonthExps.reduce((s, e) => s + e.amount, 0));

    const invTotal = roundMoney(
      cardDetails.invoices
        .filter((inv) => inv.competence === mYm && inv.status !== 'paga')
        .reduce((s, inv) => s + inv.totalAmount, 0),
    );

    const hasExplicitVariable = scheduledMonthExps.some((e) => !e.recurrenceId);
    const variableEst = hasExplicitVariable ? 0 : roundMoney(avgVariableExpense * 0.75);

    const totalProjExp = roundMoney(fixedAndRec + invTotal + variableEst);
    const projectedNet = roundMoney(expectedInc - totalProjExp);
    runningBalance = roundMoney(runningBalance + projectedNet);

    projectionNext3Months.push({
      month: mYm,
      label: formatShortMonthLabel(mYm),
      expectedIncome: expectedInc,
      fixedAndRecurringExpenses: fixedAndRec,
      cardInvoicesAndInstallments: invTotal,
      variableEstimatedExpenses: variableEst,
      totalProjectedExpenses: totalProjExp,
      projectedNet,
      projectedEndingBalance: runningBalance,
      riskOfNegativeBalance: runningBalance < 0,
    });
  }

  // Goals Summary
  const nowDate = new Date();
  const goalsSummary = goals.map((g) => {
    const remaining = Math.max(0, roundMoney(g.targetAmount - g.currentAmount));
    const pct = g.targetAmount > 0 ? Math.min(100, roundMoney((g.currentAmount / g.targetAmount) * 100)) : 0;
    let monthlyNeeded: number | null = null;
    if (remaining > 0 && g.targetDate && /^\d{4}-\d{2}-\d{2}$/.test(g.targetDate)) {
      const targetDt = new Date(`${g.targetDate}T12:00:00`);
      const monthsDiff = Math.max(
        1,
        (targetDt.getFullYear() - nowDate.getFullYear()) * 12 + (targetDt.getMonth() - nowDate.getMonth()),
      );
      monthlyNeeded = roundMoney(remaining / monthsDiff);
    }
    return {
      id: g.id,
      name: g.name,
      currentAmount: roundMoney(g.currentAmount),
      targetAmount: roundMoney(g.targetAmount),
      remainingAmount: remaining,
      percentCompleted: pct,
      targetDate: g.targetDate,
      monthlyNeededToHitTarget: monthlyNeeded,
    };
  });

  // Data completeness checks (important for incomplete-data scenarios)
  const historyMonthsSet = new Set<string>();
  for (const i of incomes) if (i.receiveDate) historyMonthsSet.add(i.receiveDate.slice(0, 7));
  for (const e of expenses) if (e.dueDate || e.date) historyMonthsSet.add((e.dueDate || e.date).slice(0, 7));

  const completenessWarnings: string[] = [];
  if (incomes.length === 0) {
    completenessWarnings.push('Nenhuma receita cadastrada ainda — cadastre suas entradas para estimar comprometimento e reserva com precisão.');
  } else if (monthsWithIncomeData < 3) {
    completenessWarnings.push(
      `Você possui receitas efetivamente recebidas em ${monthsWithIncomeData} de 3 meses recentes; a média trimestral da reserva considera os 3 meses completos (total / 3).`,
    );
  }
  if (expenses.length === 0 && cardDetails.installments.length === 0) {
    completenessWarnings.push('Nenhuma despesa registrada ainda — conforme você lançar gastos, o diagnóstico ficará mais preciso.');
  }

  // Health Score (0-100 deterministic rubric)
  let healthScore = 70;
  if (projectedMonthEndBalance < 0) healthScore -= 30;
  else if (safeToSpendThisMonth > 0) healthScore += 10;

  if (incomeCommitmentPercent > 90) healthScore -= 25;
  else if (incomeCommitmentPercent > 75) healthScore -= 12;
  else if (incomeCommitmentPercent > 0 && incomeCommitmentPercent <= 60) healthScore += 12;

  if (reserve.status === 'goal_reached') healthScore += 15;
  else if (reserve.status === 'on_track') healthScore += 8;
  else if (reserve.status === 'below_reference' && reserve.referenceMonthlyContribution > 0) healthScore -= 8;

  if (projectionNext3Months.some((p) => p.riskOfNegativeBalance)) healthScore -= 15;
  const overdueBills = dashboard.upcomingBills.filter((b) => b.urgency === 'overdue');
  if (overdueBills.length > 0) healthScore -= 10;

  healthScore = Math.max(0, Math.min(100, Math.round(healthScore)));
  const healthLabel: AssistantMonthlyDiagnostic['summary']['healthLabel'] =
    healthScore >= 80
      ? 'Excelente'
      : healthScore >= 60
        ? 'Saudável'
        : healthScore >= 40
          ? 'Atenção'
          : 'Crítico';

  // Proactive Alerts (prioritized, max 5 relevant, non-spammy)
  const alerts: AssistantAlert[] = [];

  if (projectedMonthEndBalance < 0) {
    alerts.push({
      id: 'alert_negative_month',
      severity: 'critical',
      category: 'negative_balance',
      title: 'Risco de saldo negativo neste mês',
      description: `Considerando saldo atual, receitas previstas e contas pendentes, a projeção fecha o mês em ${formatBRLServer(projectedMonthEndBalance)}.`,
      metricLabel: 'Saldo projetado',
      metricValue: formatBRLServer(projectedMonthEndBalance),
      actionRoute: 'payables',
    });
  } else {
    const firstNegFuture = projectionNext3Months.find((p) => p.riskOfNegativeBalance);
    if (firstNegFuture) {
      alerts.push({
        id: 'alert_negative_future',
        severity: 'critical',
        category: 'negative_balance',
        title: `Risco de saldo negativo em ${firstNegFuture.label}`,
        description: `Mantendo os compromissos previstos, o saldo projetado pode cair para ${formatBRLServer(firstNegFuture.projectedEndingBalance)} em ${firstNegFuture.label}.`,
        metricLabel: firstNegFuture.label,
        metricValue: formatBRLServer(firstNegFuture.projectedEndingBalance),
        actionRoute: 'planning',
      });
    }
  }

  if (baseIncomeForCommitment > 0 && incomeCommitmentPercent >= 75) {
    alerts.push({
      id: 'alert_high_commitment',
      severity: incomeCommitmentPercent >= 90 ? 'critical' : 'warning',
      category: 'high_commitment',
      title: 'Comprometimento elevado da renda',
      description: `Suas despesas e faturas do mês comprometem ${incomeCommitmentPercent.toFixed(0)}% da renda de referência, deixando pouca margem para imprevistos.`,
      metricLabel: 'Comprometimento',
      metricValue: `${incomeCommitmentPercent.toFixed(0)}%`,
      actionRoute: 'expenses',
    });
  }

  const urgentBills = dashboard.upcomingBills.filter(
    (b) => b.urgency === 'overdue' || b.urgency === 'today' || b.urgency === 'soon',
  );
  if (urgentBills.length > 0) {
    const urgentTotal = roundMoney(urgentBills.reduce((s, b) => s + b.amount, 0));
    const hasOverdue = urgentBills.some((b) => b.urgency === 'overdue');
    alerts.push({
      id: 'alert_upcoming_bills',
      severity: hasOverdue ? 'critical' : 'warning',
      category: 'upcoming_bill',
      title: hasOverdue
        ? `${urgentBills.length} conta(s) vencida(s) ou próxima(s) do vencimento`
        : `${urgentBills.length} compromisso(s) vencendo em breve`,
      description: `Total de ${formatBRLServer(urgentTotal)} em compromissos pendentes próximos (incluindo "${urgentBills[0].title}").`,
      metricLabel: 'Total próximo',
      metricValue: formatBRLServer(urgentTotal),
      actionRoute: 'payables',
    });
  }

  const overspendingCat = categoryInsights.find(
    (c) => c.deltaPercent !== null && c.deltaPercent >= 25 && c.currentAmount >= 50,
  );
  if (overspendingCat) {
    alerts.push({
      id: `alert_overspending_${overspendingCat.categoryId}`,
      severity: 'warning',
      category: 'overspending',
      title: `Gasto acima do padrão em ${overspendingCat.categoryName}`,
      description: `Você já gastou ${formatBRLServer(overspendingCat.currentAmount)} nesta categoria, ${overspendingCat.deltaPercent?.toFixed(0)}% acima da média histórica de ${formatBRLServer(overspendingCat.historicalAvg3m)}.`,
      metricLabel: 'Acima da média',
      metricValue: `+${overspendingCat.deltaPercent?.toFixed(0)}%`,
      actionRoute: 'expenses',
    });
  }

  if (reserve.emergencyTargetAmount > 0 && reserve.accumulatedReserve < reserve.emergencyTargetAmount) {
    const pctCov = roundMoney((reserve.accumulatedReserve / reserve.emergencyTargetAmount) * 100);
    if (pctCov < 100 && alerts.length < 5) {
      alerts.push({
        id: 'alert_low_reserve',
        severity: pctCov < 30 ? 'warning' : 'info',
        category: 'low_reserve',
        title: 'Reserva financeira abaixo da meta',
        description: `Você acumulou ${formatBRLServer(reserve.accumulatedReserve)} (${pctCov.toFixed(0)}% da meta de ${formatBRLServer(reserve.emergencyTargetAmount)}). Aporte sugerido no mês: ${formatBRLServer(reserve.recommendedMonthlyContribution)}.`,
        metricLabel: 'Reserva atual',
        metricValue: `${pctCov.toFixed(0)}%`,
        actionRoute: 'goals',
      });
    }
  }

  if (safeToSpendThisMonth >= 150 && alerts.length < 5) {
    alerts.push({
      id: 'alert_savings_opportunity',
      severity: 'positive',
      category: 'savings_opportunity',
      title: 'Espaço real para reforçar economia ou metas',
      description: `Mesmo após contas pendentes e a reserva recomendada (${formatBRLServer(reserve.recommendedMonthlyContribution)}), ainda restam ${formatBRLServer(safeToSpendThisMonth)} livres neste mês.`,
      metricLabel: 'Margem livre',
      metricValue: formatBRLServer(safeToSpendThisMonth),
      actionRoute: 'goals',
    });
  } else if (healthScore >= 75 && projectedMonthEndBalance > 0 && alerts.length < 5) {
    alerts.push({
      id: 'alert_positive_trend',
      severity: 'positive',
      category: 'positive_trend',
      title: 'Evolução positiva no orçamento do mês',
      description: `Seu orçamento está sob controle com saldo projetado positivo de ${formatBRLServer(projectedMonthEndBalance)} e comprometimento de ${incomeCommitmentPercent.toFixed(0)}%.`,
      metricLabel: 'Saúde financeira',
      metricValue: `${healthScore}/100`,
    });
  }

  const cardUsedLimit = roundMoney(cardDetails.cards.reduce((s, c) => s + c.usedLimit, 0));
  const cardAvailableLimit = roundMoney(cardDetails.cards.reduce((s, c) => s + c.availableLimit, 0));

  // Transport & Vehicle Intelligence + Separated 3-Pillar Provisions
  const transport = buildTransportIntelligence(userId, month, {
    reserveAnalysis: reserve,
    referenceIncome: baseIncomeForCommitment,
    availableAfterObligations,
  });

  // Merge high-priority vehicle alerts (keeping max 5 relevant, non-spammy alerts)
  const existingAlertIds = new Set(alerts.map((a) => a.id));
  for (const vAlert of transport.alerts) {
    if (alerts.length >= 5) break;
    if (!existingAlertIds.has(vAlert.id)) {
      alerts.push(vAlert);
      existingAlertIds.add(vAlert.id);
    }
  }

  // Global Smart Budget Distribution (Single Source of Truth covering ALL categories + provisions + Transport)
  const smartBudget = buildSmartBudgetDistribution(userId, month, {
    reserveAnalysis: reserve,
    transport,
  });

  const suggestedQuestions = [
    'Como devo distribuir minha receita recebida neste mês entre todas as categorias e provisões?',
    'Quanto posso gastar neste mês?',
    'Quanto devo guardar para minha reserva?',
    'Quanto custa manter meu veículo por mês e quanto devo provisionar para manutenção?',
    'Onde estou gastando demais?',
    'Como ficará meu orçamento nos próximos três meses?',
    'Posso fazer uma compra de R$ 600 agora? É melhor parcelar ou pagar à vista?',
    goalsSummary.length > 0
      ? `Quanto preciso economizar por mês para atingir a meta "${goalsSummary[0].name}"?`
      : 'Como melhorar minha situação financeira?',
  ];

  return {
    month,
    monthLabel: formatMonthLabel(month),
    dataCompleteness: {
      hasAccounts: accounts.length > 0,
      hasIncomes: incomes.length > 0,
      hasExpenses: expenses.length > 0 || cardDetails.installments.length > 0,
      monthsOfHistory: historyMonthsSet.size,
      warnings: completenessWarnings,
    },
    summary: {
      availableBalance,
      totalAccountsBalance,
      receivedIncome,
      expectedIncome,
      totalMonthIncome,
      paidExpenses,
      pendingExpenses,
      cardInvoicesMonth,
      recurringCommitmentsMonth,
      totalMonthExpenses,
      essentialExpenses,
      nonEssentialExpenses,
      projectedMonthEndBalance,
      safeToSpendThisMonth,
      incomeCommitmentPercent,
      savingsCapacity,
      healthScore,
      healthLabel,
    },
    reserve,
    categories: categoryInsights.slice(0, 10),
    projectionNext3Months,
    upcomingCommitments: dashboard.upcomingBills.slice(0, 8).map((b) => ({
      title: b.title,
      amount: roundMoney(b.amount),
      dueDate: b.dueDate,
      kind: b.kind,
      urgency: b.urgency,
    })),
    goalsSummary,
    recurringCount: activeRecurrences.length,
    activeCardsCount: cardDetails.cards.length,
    receiptsCount: receipts.length,
    cardUsedLimit,
    cardAvailableLimit,
    alerts: alerts.slice(0, 5),
    suggestedQuestions,
    transport,
    provisions: transport.provisions,
    smartBudget,
  };
}

export function getTransportIntelligenceForUser(userId: string, requestedMonth?: string) {
  const diag = buildMonthlyDiagnostic(userId, requestedMonth);
  return diag.transport!;
}

export function getSmartBudgetForUser(userId: string, requestedMonth?: string) {
  const diag = buildMonthlyDiagnostic(userId, requestedMonth);
  return diag.smartBudget!;
}

// ---------- Deterministic Read-Only Scenario Simulator (Section 6) ----------

export function runFinancialSimulation(
  userId: string,
  rawInput: AssistantSimulationInput,
  requestedMonth?: string,
): AssistantSimulationResult {
  const validScenarios: AssistantScenarioType[] = [
    'purchase_cash',
    'installment_purchase',
    'expense_reduction',
    'extra_income',
    'reserve_boost',
    'advance_payment',
  ];

  const scenarioType = validScenarios.includes(rawInput.scenarioType)
    ? rawInput.scenarioType
    : null;
  if (!scenarioType) {
    throw new ServiceError('Tipo de simulação inválido.', 400);
  }

  const amount = roundMoney(Number(rawInput.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ServiceError('Informe um valor maior que zero para simular.', 400);
  }

  const description = String(rawInput.description || '').trim() || 'Cenário simulado';
  const installments =
    scenarioType === 'installment_purchase'
      ? Math.min(48, Math.max(2, Math.trunc(Number(rawInput.installments) || 3)))
      : 1;
  const monthsDuration = Math.min(24, Math.max(1, Math.trunc(Number(rawInput.monthsDuration) || 3)));

  const diag = buildMonthlyDiagnostic(userId, rawInput.startMonth || requestedMonth);
  const baseIncome =
    diag.summary.totalMonthIncome > 0
      ? diag.summary.totalMonthIncome
      : diag.reserve.averageMonthlyIncome3m > 0
        ? diag.reserve.averageMonthlyIncome3m
        : 0;

  const currentAvailable = diag.summary.availableBalance;
  const currentMonthEnd = diag.summary.projectedMonthEndBalance;
  const currentCommitment = diag.summary.incomeCommitmentPercent;
  const currentSafe = diag.summary.safeToSpendThisMonth;
  const currentReserve3m = diag.reserve.projectedReserve3Months;

  let simAvailable = currentAvailable;
  let simMonthEnd = currentMonthEnd;
  let simExpensesMonth = diag.summary.totalMonthExpenses;
  let simIncomeMonth = baseIncome;
  let simReserveMonthly = diag.reserve.recommendedMonthlyContribution;
  let simReserve3m = currentReserve3m;
  let cashVsInstallmentNote: string | null = null;

  // Build 4-month trajectory: current month + next 3 months
  const baseTimeline = [
    {
      month: diag.month,
      label: formatShortMonthLabel(diag.month),
      baselineBalance: currentMonthEnd,
    },
    ...diag.projectionNext3Months.map((p) => ({
      month: p.month,
      label: p.label,
      baselineBalance: p.projectedEndingBalance,
    })),
  ];

  const monthlyDeltas = [0, 0, 0, 0];
  const consequences: string[] = [];

  if (scenarioType === 'purchase_cash') {
    simAvailable = roundMoney(currentAvailable - amount);
    simMonthEnd = roundMoney(currentMonthEnd - amount);
    simExpensesMonth = roundMoney(simExpensesMonth + amount);
    monthlyDeltas[0] = -amount;
    monthlyDeltas[1] = -amount;
    monthlyDeltas[2] = -amount;
    monthlyDeltas[3] = -amount;

    const parcel3 = roundMoney(amount / 3);
    const parcel6 = roundMoney(amount / 6);
    if (simMonthEnd < 0 && currentMonthEnd - parcel3 >= 0) {
      cashVsInstallmentNote = `À vista o saldo ficaria negativo (${formatBRLServer(simMonthEnd)}). Parcelar sem juros em 3x de ${formatBRLServer(parcel3)} ou 6x de ${formatBRLServer(parcel6)} preserva seu caixa atual.`;
    } else if (simMonthEnd >= diag.reserve.recommendedMonthlyContribution) {
      cashVsInstallmentNote = `Você tem caixa suficiente para pagar à vista sem comprometer faturas futuras nem a reserva recomendada (equivalente a 3x de ${formatBRLServer(parcel3)}).`;
    } else {
      cashVsInstallmentNote = `À vista consome parte da margem da reserva deste mês. Avalie parcelar sem juros em 3x de ${formatBRLServer(parcel3)} apenas se não comprometer os próximos 3 meses.`;
    }
    consequences.push(`Redução imediata de ${formatBRLServer(amount)} no saldo disponível e no fechamento do mês.`);
  } else if (scenarioType === 'installment_purchase') {
    const perMonth = roundMoney(amount / installments);
    simExpensesMonth = roundMoney(simExpensesMonth + perMonth);
    simMonthEnd = roundMoney(currentMonthEnd - perMonth);

    let cum = 0;
    for (let i = 0; i < 4; i += 1) {
      if (i < installments) cum = roundMoney(cum - perMonth);
      monthlyDeltas[i] = cum;
    }

    if (diag.activeCardsCount > 0 && amount > diag.cardAvailableLimit) {
      consequences.push(
        `Atenção: o valor total (${formatBRLServer(amount)}) supera o limite disponível atual nos cartões (${formatBRLServer(diag.cardAvailableLimit)}).`,
      );
    }
    consequences.push(
      `Parcela mensal de ${formatBRLServer(perMonth)} por ${installments} meses, somando ${formatBRLServer(amount)} ao total.`,
    );

    const cashEnd = roundMoney(currentMonthEnd - amount);
    if (cashEnd >= diag.reserve.recommendedMonthlyContribution) {
      cashVsInstallmentNote = `Comparativo: se houver desconto à vista, pagar à vista deixaria ${formatBRLServer(cashEnd)} no fechamento do mês sem comprometer os próximos ${installments} meses.`;
    } else {
      cashVsInstallmentNote = `Comparativo: pagar à vista reduziria o fechamento do mês para ${formatBRLServer(cashEnd)}; parcelar em ${installments}x de ${formatBRLServer(perMonth)} dilui o impacto no caixa, desde que sem juros.`;
    }
  } else if (scenarioType === 'expense_reduction') {
    simExpensesMonth = roundMoney(Math.max(0, simExpensesMonth - amount));
    simMonthEnd = roundMoney(currentMonthEnd + amount);
    let cum = 0;
    for (let i = 0; i < 4; i += 1) {
      if (i < monthsDuration) cum = roundMoney(cum + amount);
      monthlyDeltas[i] = cum;
    }
    simReserve3m = roundMoney(currentReserve3m + amount * Math.min(3, monthsDuration));
    consequences.push(
      `Economia acumulada de ${formatBRLServer(amount * Math.min(3, monthsDuration))} em 3 meses e ${formatBRLServer(amount * 12)} em 12 meses se mantida.`,
    );
  } else if (scenarioType === 'extra_income') {
    simAvailable = roundMoney(currentAvailable + amount);
    simMonthEnd = roundMoney(currentMonthEnd + amount);
    simIncomeMonth = roundMoney(simIncomeMonth + amount);
    for (let i = 0; i < 4; i += 1) monthlyDeltas[i] = amount;
    const suggestedExtraReserve = roundMoney(amount * (diag.reserve.percentTarget / 100));
    simReserve3m = roundMoney(currentReserve3m + suggestedExtraReserve);
    consequences.push(
      `Reforço imediato de ${formatBRLServer(amount)} no caixa. Direcionar ${diag.reserve.percentTarget}% (${formatBRLServer(suggestedExtraReserve)}) acelera sua reserva financeira.`,
    );
  } else if (scenarioType === 'reserve_boost') {
    simReserveMonthly = roundMoney(diag.reserve.recommendedMonthlyContribution + amount);
    simReserve3m = roundMoney(diag.reserve.accumulatedReserve + simReserveMonthly * 3);
    let cum = 0;
    for (let i = 0; i < 4; i += 1) {
      if (i < monthsDuration) cum = roundMoney(cum - amount);
      monthlyDeltas[i] = cum;
    }
    simMonthEnd = roundMoney(currentMonthEnd - amount);
    const remainingTarget = Math.max(0, diag.reserve.emergencyTargetAmount - diag.reserve.accumulatedReserve);
    const newMonths = simReserveMonthly > 0 ? Math.ceil(remainingTarget / simReserveMonthly) : null;
    consequences.push(
      `A reserva projetada em 3 meses sobe de ${formatBRLServer(currentReserve3m)} para ${formatBRLServer(simReserve3m)}.`,
    );
    if (newMonths !== null && diag.reserve.monthsToReachTarget !== null && newMonths < diag.reserve.monthsToReachTarget) {
      consequences.push(
        `Você atingiria sua meta de reserva em ${newMonths} mês(es) em vez de ${diag.reserve.monthsToReachTarget} mês(es).`,
      );
    }
  } else if (scenarioType === 'advance_payment') {
    // Advancing an upcoming commitment consumes cash today but relieves the next month
    simAvailable = roundMoney(currentAvailable - amount);
    simMonthEnd = roundMoney(currentMonthEnd - amount);
    monthlyDeltas[0] = -amount;
    monthlyDeltas[1] = 0;
    monthlyDeltas[2] = 0;
    monthlyDeltas[3] = 0;
    consequences.push(
      `Desembolso imediato de ${formatBRLServer(amount)} neste mês, liberando o mesmo valor no fluxo do próximo mês.`,
    );
  }

  const simCommitment =
    simIncomeMonth > 0
      ? roundMoney((simExpensesMonth / simIncomeMonth) * 100)
      : simExpensesMonth > 0
        ? 100
        : 0;

  const simSafe = roundMoney(
    Math.max(
      0,
      scenarioType === 'reserve_boost'
        ? currentMonthEnd - simReserveMonthly
        : simMonthEnd - diag.reserve.recommendedMonthlyContribution,
    ),
  );

  const monthlyImpact = baseTimeline.map((pt, idx) => {
    const simBal = roundMoney(pt.baselineBalance + monthlyDeltas[idx]);
    return {
      month: pt.month,
      label: pt.label,
      baselineBalance: pt.baselineBalance,
      simulatedBalance: simBal,
      delta: monthlyDeltas[idx],
      riskOfNegative: simBal < 0,
    };
  });

  const anyNegative = monthlyImpact.some((m) => m.riskOfNegative);
  let verdict: AssistantSimulationResult['verdict'] = 'recomendado';
  let verdictTitle = 'Decisão financeiramente saudável';

  if (scenarioType === 'expense_reduction' || scenarioType === 'extra_income') {
    verdict = 'recomendado';
    verdictTitle = 'Impacto positivo no orçamento';
  } else if (anyNegative) {
    verdict = 'desaconselhado';
    verdictTitle = 'Risco de saldo negativo — não recomendado agora';
    consequences.push('Este cenário leva o saldo projetado para o negativo dentro do horizonte de 3 meses.');
  } else if (
    simCommitment > 85 ||
    (scenarioType !== 'reserve_boost' && simMonthEnd < diag.reserve.recommendedMonthlyContribution)
  ) {
    verdict = 'cautela';
    verdictTitle = 'Viável, mas exige cautela no orçamento';
    consequences.push('O saldo permanece positivo, porém aperta o comprometimento mensal ou reduz a capacidade de aportar na reserva.');
  } else {
    verdict = 'recomendado';
    verdictTitle = 'Decisão compatível com seu orçamento';
    consequences.push('Seu saldo projetado e o plano de reserva continuam preservados nos próximos 3 meses.');
  }

  const summaryText = `Simulação "${description}" (${formatBRLServer(amount)}${
    scenarioType === 'installment_purchase' ? ` em ${installments}x` : ''
  }): o saldo projetado no fechamento do mês passa de ${formatBRLServer(currentMonthEnd)} para ${formatBRLServer(
    simMonthEnd,
  )} e o comprometimento da renda vai de ${currentCommitment.toFixed(0)}% para ${simCommitment.toFixed(0)}%. Nenhum registro real foi alterado.`;

  const metrics: AssistantMetricChip[] = [
    {
      label: 'Fechamento do mês',
      value: formatBRLServer(simMonthEnd),
      tone: simMonthEnd < 0 ? 'danger' : simMonthEnd >= currentMonthEnd ? 'positive' : 'warning',
      hint: `Atual: ${formatBRLServer(currentMonthEnd)}`,
    },
    {
      label: 'Comprometimento',
      value: `${simCommitment.toFixed(0)}%`,
      tone: simCommitment >= 85 ? 'danger' : simCommitment >= 70 ? 'warning' : 'positive',
      hint: `Atual: ${currentCommitment.toFixed(0)}%`,
    },
    {
      label: 'Margem livre',
      value: formatBRLServer(simSafe),
      tone: simSafe > 0 ? 'positive' : 'warning',
      hint: `Atual: ${formatBRLServer(currentSafe)}`,
    },
    {
      label: 'Reserva em 3 meses',
      value: formatBRLServer(simReserve3m),
      tone: simReserve3m >= currentReserve3m ? 'positive' : 'neutral',
      hint: `Atual: ${formatBRLServer(currentReserve3m)}`,
    },
  ];

  return {
    input: {
      ...rawInput,
      description,
      amount,
      installments,
      monthsDuration,
      startMonth: diag.month,
    },
    dryRun: true,
    verdict,
    verdictTitle,
    summaryText,
    comparison: {
      currentAvailableBalance: currentAvailable,
      simulatedAvailableBalance: simAvailable,
      currentMonthEndBalance: currentMonthEnd,
      simulatedMonthEndBalance: simMonthEnd,
      currentCommitmentPercent: currentCommitment,
      simulatedCommitmentPercent: simCommitment,
      currentSafeToSpend: currentSafe,
      simulatedSafeToSpend: simSafe,
      currentProjectedReserve3m: currentReserve3m,
      simulatedProjectedReserve3m: simReserve3m,
      cashVsInstallmentNote,
    },
    monthlyImpact,
    metrics,
    consequences,
  };
}
