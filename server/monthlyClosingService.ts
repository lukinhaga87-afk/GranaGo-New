import crypto from 'node:crypto';
import { checkpointDb, db, withTransaction } from './db.ts';
import {
  ServiceError,
  getEmergencyReserve,
  getMonthlyPlanning,
  listAccounts,
  listCardDetails,
  listCategories,
  listExpenses,
  listIncomes,
  listRecurringExpenses,
} from './financeService.ts';
import { getOrCreateTransportProfile } from './transportService.ts';
import type {
  MonthlyClosingActionItem,
  MonthlyClosingCategoryPerformance,
  MonthlyClosingClassification,
  MonthlyClosingDetailResponse,
  MonthlyClosingExtraordinaryItem,
  MonthlyClosingHistoryItem,
  MonthlyClosingHistoryResponse,
  MonthlyClosingRecord,
  MonthlyClosingReport,
  MonthlyClosingRevision,
  MonthlyClosingStatus,
  MonthlyClosingTrend,
  MonthlyClosingTriggerMode,
} from '../src/types/finance.ts';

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

const EXTRAORDINARY_KEYWORDS = [
  'emergencia',
  'emergencial',
  'urgencia',
  'urgente',
  'imprevisto',
  'extraordinar',
  'reparo',
  'conserto',
  'quebra',
  'sinistro',
  'guincho',
  'oficina',
  'pneu',
  'manutencao',
  'revisao',
  'hospital',
  'cirurgia',
  'pronto socorro',
  'dentista',
  'multa',
  'franquia',
];

const MAINTENANCE_KEYWORDS = [
  'manutencao',
  'oficina',
  'mecanico',
  'mecanica',
  'pneu',
  'pneus',
  'revisao',
  'oleo',
  'freio',
  'peca',
  'pecas',
  'funilaria',
  'alinhamento',
  'balanceamento',
  'bateria',
  'troca de oleo',
];

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function formatBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function normalizeUserTimeZone(raw?: string): string {
  const candidate = String(raw || '').trim();
  if (!candidate || candidate.length > 64) return DEFAULT_TIMEZONE;
  try {
    Intl.DateTimeFormat('en-CA', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function getLocalYearMonth(timeZone?: string, referenceDate: Date = new Date()): string {
  const tz = normalizeUserTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(referenceDate);
  const year = parts.find((p) => p.type === 'year')?.value || String(referenceDate.getUTCFullYear());
  const month =
    parts.find((p) => p.type === 'month')?.value ||
    String(referenceDate.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function assertValidMonth(month: string): string {
  const clean = String(month || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(clean)) {
    throw new ServiceError('Período inválido. Use o formato AAAA-MM (ex.: 2026-11).', 400);
  }
  return clean;
}

function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTH_NAMES_PT[(m || 1) - 1] || ym} de ${y}`;
}

function formatShortMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${SHORT_MONTHS_PT[(m || 1) - 1] || ym}/${String(y).slice(-2)}`;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getUserReserveTargetPercent(userId: string): number {
  const row = db
    .prepare('SELECT monthly_reserve_percent FROM emergency_reserves WHERE user_id = ?')
    .get(userId) as { monthly_reserve_percent?: number } | undefined;
  const pct = Number(row?.monthly_reserve_percent);
  if (!Number.isFinite(pct) || pct <= 0) return 10;
  return Math.min(60, Math.max(1, roundMoney(pct)));
}

interface ReserveMovementRow {
  type: 'aporte_reserva' | 'retirada_reserva';
  amount: number;
  date: string;
  description: string;
  notes: string;
}

function listReserveMovements(userId: string): ReserveMovementRow[] {
  return db
    .prepare(
      `SELECT type, amount, date, description, notes
       FROM movements
       WHERE user_id = ? AND type IN ('aporte_reserva', 'retirada_reserva')
       ORDER BY date ASC, created_at ASC`,
    )
    .all(userId) as unknown as ReserveMovementRow[];
}

function getClassificationLabel(classification: MonthlyClosingClassification): string {
  if (classification === 'positivo') return 'Gestão Positiva';
  if (classification === 'negativo') return 'Gestão Negativa';
  return 'Dados Insuficientes';
}

function getTrendLabel(trend: MonthlyClosingTrend): string {
  if (trend === 'melhorando') return 'Em melhoria';
  if (trend === 'piorando') return 'Em piora';
  if (trend === 'estavel') return 'Estável';
  return 'Sem base histórica suficiente';
}

/**
 * Computes a deterministic SHA-256 fingerprint of all financial records affecting `month`
 * without mutating any table. Used to detect post-closing edits/corrections.
 */
function computeMonthDataFingerprint(userId: string, month: string): string {
  const incomes = db
    .prepare(
      `SELECT id, amount, status, receive_date, effective_date, category_id
       FROM incomes
       WHERE user_id = ?
         AND (substr(COALESCE(effective_date, receive_date), 1, 7) = ? OR substr(receive_date, 1, 7) = ?)
       ORDER BY id ASC`,
    )
    .all(userId, month, month);

  const expenses = db
    .prepare(
      `SELECT id, amount, status, date, due_date, effective_date, category_id, recurrence_id
       FROM expenses
       WHERE user_id = ?
         AND (substr(COALESCE(effective_date, date), 1, 7) = ? OR substr(due_date, 1, 7) = ? OR substr(date, 1, 7) = ?)
       ORDER BY id ASC`,
    )
    .all(userId, month, month, month);

  const installments = db
    .prepare(
      `SELECT id, amount, status, competence, due_date, purchase_id
       FROM card_installments
       WHERE user_id = ? AND competence = ?
       ORDER BY id ASC`,
    )
    .all(userId, month);

  const budgets = db
    .prepare(
      `SELECT category_id, limit_amount
       FROM monthly_budgets
       WHERE user_id = ? AND month = ?
       ORDER BY category_id ASC`,
    )
    .all(userId, month);

  const reserveMoves = db
    .prepare(
      `SELECT id, type, amount, date
       FROM movements
       WHERE user_id = ? AND type IN ('aporte_reserva', 'retirada_reserva') AND substr(date, 1, 7) = ?
       ORDER BY id ASC`,
    )
    .all(userId, month);

  const payload = JSON.stringify({ incomes, expenses, installments, budgets, reserveMoves });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Pure read-only financial evaluation for a given user and YYYY-MM month.
 * NEVER mutates incomes, expenses, budgets, accounts, cards, reserves, or provisions.
 */
export function computeMonthlyClosingReport(
  userId: string,
  requestedMonth: string,
): { report: MonthlyClosingReport; fingerprint: string } {
  const month = assertValidMonth(requestedMonth);
  const [yearNum, monthNum] = month.split('-').map(Number);
  const prev1 = addMonths(month, -1);
  const prev2 = addMonths(month, -2);
  const prev3 = addMonths(month, -3);
  const prev3Months = [prev3, prev2, prev1];
  const next3Months = [addMonths(month, 1), addMonths(month, 2), addMonths(month, 3)];

  // Strictly read-only queries over existing GRANA GO data sources
  const accounts = listAccounts(userId);
  const categories = listCategories(userId);
  const incomes = listIncomes(userId);
  const expenses = listExpenses(userId);
  const cardDetails = listCardDetails(userId);
  const recurrences = listRecurringExpenses(userId);
  const reserveConfig = getEmergencyReserve(userId);
  const budgets = getMonthlyPlanning(userId, month);
  const reserveMovements = listReserveMovements(userId);
  const transportProfile = getOrCreateTransportProfile(userId);
  const reserveTargetPercent = getUserReserveTargetPercent(userId);

  const catById = new Map(categories.map((c) => [c.id, c]));
  const topLevelExpenseCats = categories.filter((c) => c.kind === 'expense' && !c.parentCategoryId);
  const toTopLevelId = (catId: string): string => {
    const c = catById.get(catId);
    if (!c) return catId;
    if (c.parentCategoryId && catById.has(c.parentCategoryId)) {
      return c.parentCategoryId;
    }
    return c.id;
  };

  const cardById = new Map(cardDetails.cards.map((c) => [c.id, c]));
  const purchaseById = new Map(cardDetails.purchases.map((p) => [p.id, p]));
  const allInstallments = cardDetails.installments.map((inst) => ({
    ...inst,
    cardName: cardById.get(inst.cardId)?.name || 'Cartão',
    purchaseDescription: purchaseById.get(inst.purchaseId)?.description || 'Compra no cartão',
    categoryId: purchaseById.get(inst.purchaseId)?.categoryId || '',
  }));

  // Helper to compute monthly received income and realized expenses for any month
  const getReceivedIncomeForMonth = (ym: string): number =>
    roundMoney(
      incomes
        .filter((i) => i.status === 'recebido' && (i.effectiveDate || i.receiveDate || '').slice(0, 7) === ym)
        .reduce((s, i) => s + i.amount, 0),
    );

  const getExpectedIncomeForMonth = (ym: string): number =>
    roundMoney(
      incomes
        .filter((i) => i.status === 'pendente' && (i.receiveDate || i.competenceDate || '').slice(0, 7) === ym)
        .reduce((s, i) => s + i.amount, 0),
    );

  const getPaidCashExpensesForMonth = (ym: string) =>
    expenses.filter((e) => e.status === 'paga' && (e.effectiveDate || e.date || '').slice(0, 7) === ym);

  const getPendingCashExpensesForMonth = (ym: string) =>
    expenses.filter((e) => e.status === 'pendente' && (e.dueDate || e.date || '').slice(0, 7) === ym);

  const getCardInstallmentsForMonth = (ym: string) =>
    allInstallments.filter((inst) => inst.competence === ym);

  // =========================================================================
  // A. RECEITAS
  // =========================================================================
  const receivedIncome = getReceivedIncomeForMonth(month);
  const expectedIncome = getExpectedIncomeForMonth(month);
  const totalPlannedIncome = roundMoney(receivedIncome + expectedIncome);
  const expectedVsReceivedDiff = roundMoney(receivedIncome - totalPlannedIncome);
  const receivedRatioPercent =
    totalPlannedIncome > 0 ? roundMoney((receivedIncome / totalPlannedIncome) * 100) : 0;

  const prevMonthReceived = getReceivedIncomeForMonth(prev1);
  const prev3ReceivedList = prev3Months.map((m) => getReceivedIncomeForMonth(m));
  const nonZeroPrev3Incomes = prev3ReceivedList.filter((v) => v > 0);
  const avgLast3MonthsReceived =
    nonZeroPrev3Incomes.length > 0
      ? roundMoney(nonZeroPrev3Incomes.reduce((s, v) => s + v, 0) / nonZeroPrev3Incomes.length)
      : 0;

  const vsPreviousMonthPercent =
    prevMonthReceived > 0
      ? roundMoney(((receivedIncome - prevMonthReceived) / prevMonthReceived) * 100)
      : null;
  const vsAvg3mPercent =
    avgLast3MonthsReceived > 0
      ? roundMoney(((receivedIncome - avgLast3MonthsReceived) / avgLast3MonthsReceived) * 100)
      : null;

  let incomeRegularity: 'regular' | 'parcial' | 'irregular' | 'sem_dados' = 'sem_dados';
  let incomeRegularityNote = 'Não há receitas registradas no período analisado.';
  if (totalPlannedIncome > 0) {
    if (expectedIncome > 0 && receivedIncome < totalPlannedIncome) {
      incomeRegularity = 'parcial';
      incomeRegularityNote = `Apenas ${receivedRatioPercent.toFixed(1)}% das receitas previstas foram efetivamente recebidas; ${formatBRL(expectedIncome)} permanecem pendentes e não entram como dinheiro disponível.`;
    } else if (nonZeroPrev3Incomes.length >= 2) {
      const maxInc = Math.max(...nonZeroPrev3Incomes, receivedIncome);
      const minInc = Math.min(...nonZeroPrev3Incomes, receivedIncome);
      const spread = maxInc > 0 ? (maxInc - minInc) / maxInc : 0;
      if (spread <= 0.2) {
        incomeRegularity = 'regular';
        incomeRegularityNote = 'Entradas financeiras regulares e consistentes nos últimos meses.';
      } else {
        incomeRegularity = 'irregular';
        incomeRegularityNote = 'Receitas apresentaram variação relevante em relação à média dos últimos 3 meses.';
      }
    } else {
      incomeRegularity = 'regular';
      incomeRegularityNote = 'Receitas do mês efetivamente recebidas (histórico anterior ainda em construção).';
    }
  }

  // =========================================================================
  // B. DESPESAS (Efetivamente realizadas vs Pendentes — jamais misturar!)
  // =========================================================================
  const paidCashList = getPaidCashExpensesForMonth(month);
  const pendingCashList = getPendingCashExpensesForMonth(month);
  const monthInstallments = getCardInstallmentsForMonth(month);
  const paidInstallmentsList = monthInstallments.filter((i) => i.status === 'paga');
  const openInstallmentsList = monthInstallments.filter((i) => i.status === 'pendente');

  const paidCashExpenses = roundMoney(paidCashList.reduce((s, e) => s + e.amount, 0));
  const paidCardInstallments = roundMoney(paidInstallmentsList.reduce((s, i) => s + i.amount, 0));
  const realizedExpenses = roundMoney(paidCashExpenses + paidCardInstallments);

  const pendingExpenses = roundMoney(pendingCashList.reduce((s, e) => s + e.amount, 0));
  const openCardInstallments = roundMoney(openInstallmentsList.reduce((s, i) => s + i.amount, 0));
  const pendingTotal = roundMoney(pendingExpenses + openCardInstallments);

  // Compute realized & pending per top-level category (no subcategory double-counting)
  const categoryRealizedMap = new Map<string, number>();
  const categoryPendingMap = new Map<string, number>();
  const categoryPrevMonthMap = new Map<string, number>();
  const categoryPrev3SumMap = new Map<string, number>();
  const categoryPrev3CountMap = new Map<string, number>();

  const addToMap = (map: Map<string, number>, key: string, amount: number) => {
    map.set(key, roundMoney((map.get(key) || 0) + amount));
  };

  for (const e of paidCashList) {
    addToMap(categoryRealizedMap, toTopLevelId(e.categoryId), e.amount);
  }
  for (const inst of paidInstallmentsList) {
    if (inst.categoryId) addToMap(categoryRealizedMap, toTopLevelId(inst.categoryId), inst.amount);
  }
  for (const e of pendingCashList) {
    addToMap(categoryPendingMap, toTopLevelId(e.categoryId), e.amount);
  }
  for (const inst of openInstallmentsList) {
    if (inst.categoryId) addToMap(categoryPendingMap, toTopLevelId(inst.categoryId), inst.amount);
  }

  // Historical category spending (M-3, M-2, M-1)
  for (const pm of prev3Months) {
    const pmTotals = new Map<string, number>();
    for (const e of getPaidCashExpensesForMonth(pm)) {
      addToMap(pmTotals, toTopLevelId(e.categoryId), e.amount);
    }
    for (const inst of getCardInstallmentsForMonth(pm).filter((i) => i.status === 'paga')) {
      if (inst.categoryId) addToMap(pmTotals, toTopLevelId(inst.categoryId), inst.amount);
    }
    for (const [catId, amt] of pmTotals.entries()) {
      if (pm === prev1) {
        categoryPrevMonthMap.set(catId, amt);
      }
      addToMap(categoryPrev3SumMap, catId, amt);
      categoryPrev3CountMap.set(catId, (categoryPrev3CountMap.get(catId) || 0) + 1);
    }
  }

  let essentialTotal = 0;
  let nonEssentialTotal = 0;
  for (const e of paidCashList) {
    const cat = catById.get(e.categoryId) || catById.get(toTopLevelId(e.categoryId));
    if (cat?.isEssential) essentialTotal += e.amount;
    else nonEssentialTotal += e.amount;
  }
  for (const inst of paidInstallmentsList) {
    const cat = catById.get(inst.categoryId) || catById.get(toTopLevelId(inst.categoryId));
    if (cat?.isEssential) essentialTotal += inst.amount;
    else nonEssentialTotal += inst.amount;
  }
  essentialTotal = roundMoney(essentialTotal);
  nonEssentialTotal = roundMoney(nonEssentialTotal);

  // Detect extraordinary & unplanned expenses
  const extraordinaryItems: MonthlyClosingExtraordinaryItem[] = [];
  let maintenanceSpentInMonth = 0;
  for (const e of paidCashList) {
    const cat = catById.get(e.categoryId);
    const parentCat = cat?.parentCategoryId ? catById.get(cat.parentCategoryId) : cat;
    const textNorm = normalizeText(`${e.description} ${e.notes || ''}`);
    const isMaintSubcat = cat?.systemCode === 'transport_maintenance' || normalizeText(cat?.name || '').includes('manutencao');
    const matchesMaintKw = MAINTENANCE_KEYWORDS.some((kw) => textNorm.includes(kw));
    if (isMaintSubcat || matchesMaintKw) {
      maintenanceSpentInMonth = roundMoney(maintenanceSpentInMonth + e.amount);
    }

    const matchesExtraKw = EXTRAORDINARY_KEYWORDS.some((kw) => textNorm.includes(kw));
    const topId = toTopLevelId(e.categoryId);
    const histCount = categoryPrev3CountMap.get(topId) || 0;
    const histAvg = histCount > 0 ? (categoryPrev3SumMap.get(topId) || 0) / histCount : 0;
    const isNonRecurringOutlier =
      !e.recurrenceId &&
      histCount >= 1 &&
      histAvg > 0 &&
      e.amount >= 300 &&
      e.amount >= histAvg * 2.2;

    if (!e.recurrenceId && (matchesExtraKw || isMaintSubcat || isNonRecurringOutlier)) {
      extraordinaryItems.push({
        id: e.id,
        description: e.description,
        categoryName: parentCat?.name || cat?.name || 'Outros Gastos',
        amount: roundMoney(e.amount),
        date: e.effectiveDate || e.date,
        reason: isMaintSubcat || matchesMaintKw
          ? 'Despesa eventual de manutenção/reparo'
          : matchesExtraKw
            ? 'Despesa extraordinária ou emergencial identificada'
            : 'Valor pontual bem acima da média histórica da categoria',
      });
    }
  }
  const extraordinaryTotal = roundMoney(extraordinaryItems.reduce((s, item) => s + item.amount, 0));

  // Recurring total in month
  const activeRecurrences = recurrences.filter((r) => r.status === 'active' && r.startMonth <= month);
  const recurringInMonthFromExpenses = roundMoney(
    [...paidCashList, ...pendingCashList]
      .filter((e) => Boolean(e.recurrenceId))
      .reduce((s, e) => s + e.amount, 0),
  );
  const activeRecurrencesSum = roundMoney(activeRecurrences.reduce((s, r) => s + r.amount, 0));
  const recurringTotal = roundMoney(Math.max(recurringInMonthFromExpenses, activeRecurrencesSum));

  // Top-level budgets (avoid subcategory double-counting)
  const topBudgetMap = new Map<string, number>();
  for (const b of budgets) {
    if (!b.parentCategoryId && b.limitAmount > 0) {
      topBudgetMap.set(b.categoryId, roundMoney(b.limitAmount));
    }
  }
  const approvedBudgetTotal = roundMoney(
    Array.from(topBudgetMap.values()).reduce((s, v) => s + v, 0),
  );
  const budgetVariance = roundMoney(realizedExpenses - approvedBudgetTotal);

  // =========================================================================
  // F. ORÇAMENTO (por categoria)
  // =========================================================================
  const budgetCategories: MonthlyClosingCategoryPerformance[] = topLevelExpenseCats
    .map((cat) => {
      const plannedLimit = topBudgetMap.get(cat.id) || 0;
      const realizedAmount = roundMoney(categoryRealizedMap.get(cat.id) || 0);
      const pendingAmount = roundMoney(categoryPendingMap.get(cat.id) || 0);
      const prevMonthAmount = roundMoney(categoryPrevMonthMap.get(cat.id) || 0);
      const histCount = categoryPrev3CountMap.get(cat.id) || 0;
      const avg3mAmount =
        histCount > 0 ? roundMoney((categoryPrev3SumMap.get(cat.id) || 0) / histCount) : 0;
      const deltaVsAvg3mPercent =
        avg3mAmount > 0 ? roundMoney(((realizedAmount - avg3mAmount) / avg3mAmount) * 100) : null;
      const utilizationPercent =
        plannedLimit > 0 ? roundMoney((realizedAmount / plannedLimit) * 100) : 0;
      const remainingAmount = plannedLimit > 0 ? roundMoney(plannedLimit - realizedAmount) : 0;

      let status: 'dentro' | 'atencao' | 'acima' | 'sem_limite' = 'sem_limite';
      if (plannedLimit > 0) {
        if (realizedAmount > plannedLimit + 0.01) status = 'acima';
        else if (utilizationPercent >= 85) status = 'atencao';
        else status = 'dentro';
      }

      return {
        categoryId: cat.id,
        categoryName: cat.name,
        color: cat.color,
        isEssential: cat.isEssential,
        plannedLimit,
        realizedAmount,
        pendingAmount,
        utilizationPercent,
        remainingAmount,
        prevMonthAmount,
        avg3mAmount,
        deltaVsAvg3mPercent,
        status,
      };
    })
    .filter((c) => c.plannedLimit > 0 || c.realizedAmount > 0 || c.pendingAmount > 0 || c.avg3mAmount > 0)
    .sort((a, b) => b.realizedAmount - a.realizedAmount || b.plannedLimit - a.plannedLimit);

  const overBudgetCats = budgetCategories.filter((c) => c.status === 'acima');
  const withinBudgetCats = budgetCategories.filter((c) => c.status === 'dentro' || c.status === 'atencao');
  const unusedBalanceCats = budgetCategories.filter((c) => c.plannedLimit > 0 && c.remainingAmount > 0.01);

  const reductionOpportunities: string[] = [];
  for (const cat of budgetCategories) {
    if (!cat.isEssential && (cat.status === 'acima' || (cat.deltaVsAvg3mPercent !== null && cat.deltaVsAvg3mPercent >= 20 && cat.realizedAmount >= 150))) {
      if (cat.status === 'acima') {
        reductionOpportunities.push(
          `${cat.categoryName}: ultrapassou o teto em ${formatBRL(cat.realizedAmount - cat.plannedLimit)} (${cat.utilizationPercent.toFixed(0)}% do limite).`,
        );
      } else {
        reductionOpportunities.push(
          `${cat.categoryName}: subiu ${cat.deltaVsAvg3mPercent?.toFixed(0)}% frente à média dos últimos 3 meses (${formatBRL(cat.realizedAmount)} vs ${formatBRL(cat.avg3mAmount)}).`,
        );
      }
    }
  }
  if (recurringTotal > 0 && receivedIncome > 0 && recurringTotal / receivedIncome >= 0.45) {
    reductionOpportunities.push(
      `Despesas recorrentes somam ${formatBRL(recurringTotal)} (${((recurringTotal / receivedIncome) * 100).toFixed(0)}% da receita recebida) — vale revisar assinaturas e planos não essenciais.`,
    );
  }

  // =========================================================================
  // C. COMPROMISSOS FINANCEIROS
  // =========================================================================
  const financingMonthly = roundMoney(Number(transportProfile.financing_monthly_amount || 0));
  const cardInstallmentsInMonthTotal = roundMoney(monthInstallments.reduce((s, i) => s + i.amount, 0));
  const financingAndInstallmentsTotal = roundMoney(financingMonthly + cardInstallmentsInMonthTotal);
  const fixedAndRecurringTotal = recurringTotal;

  // Future obligations over next 3 months (scheduled installments + active recurrences + financing)
  let futureObligationsNext3Months = 0;
  for (const fm of next3Months) {
    const fmInstallments = allInstallments
      .filter((i) => i.competence === fm && i.status === 'pendente')
      .reduce((s, i) => s + i.amount, 0);
    const fmPendingExpenses = expenses
      .filter((e) => e.status === 'pendente' && !e.recurrenceId && (e.dueDate || e.date || '').slice(0, 7) === fm)
      .reduce((s, e) => s + e.amount, 0);
    const fmRecurring = activeRecurrences
      .filter((r) => r.startMonth <= fm)
      .reduce((s, r) => s + r.amount, 0);
    const fmFinancing =
      financingMonthly > 0 &&
      (transportProfile.financing_remaining_installments === null ||
        transportProfile.financing_remaining_installments === undefined ||
        transportProfile.financing_remaining_installments > 0)
        ? financingMonthly
        : 0;
    futureObligationsNext3Months += fmInstallments + fmPendingExpenses + fmRecurring + fmFinancing;
  }
  futureObligationsNext3Months = roundMoney(futureObligationsNext3Months);
  const futureMonthlyAverage = roundMoney(futureObligationsNext3Months / 3);

  const incomeBaseForFuture = receivedIncome > 0 ? receivedIncome : avgLast3MonthsReceived;
  const futureCommitmentRatioPercent =
    incomeBaseForFuture > 0 ? roundMoney((futureMonthlyAverage / incomeBaseForFuture) * 100) : 0;

  const unpaidCommitmentsTotal = pendingTotal;
  const unpaidCount = pendingCashList.length + openInstallmentsList.length;

  // Total commitments in month without double-counting recurring expenses that are already in pending/paid
  const totalCommitments = roundMoney(
    Math.max(
      fixedAndRecurringTotal + financingAndInstallmentsTotal,
      unpaidCommitmentsTotal + financingAndInstallmentsTotal,
    ),
  );
  const totalOutflowPressure = roundMoney(realizedExpenses + unpaidCommitmentsTotal);
  const incomeCommitmentPercent =
    receivedIncome > 0
      ? roundMoney((Math.max(totalCommitments, totalOutflowPressure) / receivedIncome) * 100)
      : totalOutflowPressure > 0
        ? 100
        : 0;

  let commitmentImpactNote = 'Compromissos sob controle em relação à renda recebida.';
  if (futureCommitmentRatioPercent >= 65) {
    commitmentImpactNote = `Compromissos futuros elevados: média prevista de ${formatBRL(futureMonthlyAverage)}/mês nos próximos 3 meses (${futureCommitmentRatioPercent.toFixed(1)}% da renda de referência).`;
  } else if (unpaidCommitmentsTotal > 0) {
    commitmentImpactNote = `Existem ${unpaidCount} compromisso(s) ainda não pago(s) no mês, totalizando ${formatBRL(unpaidCommitmentsTotal)}.`;
  } else if (incomeCommitmentPercent >= 75) {
    commitmentImpactNote = `Comprometimento de ${incomeCommitmentPercent.toFixed(1)}% da renda recebida deixa pouca margem para imprevistos.`;
  }

  // =========================================================================
  // D. RESERVA FINANCEIRA (Estritamente aportes/retiradas efetivos — nunca planejado!)
  // =========================================================================
  const monthReserveMoves = reserveMovements.filter((m) => (m.date || '').slice(0, 7) === month);
  const effectiveReserveContribution = roundMoney(
    monthReserveMoves
      .filter((m) => m.type === 'aporte_reserva')
      .reduce((s, m) => s + m.amount, 0),
  );
  const reserveWithdrawals = roundMoney(
    monthReserveMoves
      .filter((m) => m.type === 'retirada_reserva')
      .reduce((s, m) => s + m.amount, 0),
  );
  const withdrawalReasons = monthReserveMoves
    .filter((m) => m.type === 'retirada_reserva')
    .map((m) => {
      const detail = [m.description, m.notes].filter(Boolean).join(' — ');
      return detail ? `${formatBRL(m.amount)}: ${detail}` : `${formatBRL(m.amount)} sem justificativa detalhada`;
    });

  const netReserveMonthChange = roundMoney(effectiveReserveContribution - reserveWithdrawals);
  const referenceTargetAmount = roundMoney(receivedIncome * (reserveTargetPercent / 100));
  const achievedPercentOfIncome =
    receivedIncome > 0 ? roundMoney((effectiveReserveContribution / receivedIncome) * 100) : 0;
  const metReference10Percent =
    receivedIncome > 0 &&
    effectiveReserveContribution >= referenceTargetAmount - 0.01 &&
    reserveWithdrawals <= 0;

  const getReserveContribForMonth = (ym: string) =>
    roundMoney(
      reserveMovements
        .filter((m) => m.type === 'aporte_reserva' && (m.date || '').slice(0, 7) === ym)
        .reduce((s, m) => s + m.amount, 0),
    );
  const getReserveWithdrawalsForMonth = (ym: string) =>
    roundMoney(
      reserveMovements
        .filter((m) => m.type === 'retirada_reserva' && (m.date || '').slice(0, 7) === ym)
        .reduce((s, m) => s + m.amount, 0),
    );

  const prevMonthReserveContrib = getReserveContribForMonth(prev1);
  const prev3ReserveContribs = prev3Months.map((m) => getReserveContribForMonth(m));
  const avgLast3MonthsReserveContrib = roundMoney(
    prev3ReserveContribs.reduce((s, v) => s + v, 0) / 3,
  );

  const priorWithdrawalsCount = [prev1, prev2].filter((m) => getReserveWithdrawalsForMonth(m) > 0).length;
  const recurringReserveDrain =
    reserveWithdrawals > 0 &&
    (priorWithdrawalsCount >= 1 || (extraordinaryTotal === 0 && reserveWithdrawals > effectiveReserveContribution));

  let reserveEvolutionStatus: 'cresceu' | 'estavel' | 'reduziu' = 'estavel';
  if (netReserveMonthChange > 0.01) reserveEvolutionStatus = 'cresceu';
  else if (netReserveMonthChange < -0.01) reserveEvolutionStatus = 'reduziu';

  let reserveNote = '';
  if (receivedIncome === 0) {
    reserveNote = 'Sem receita efetivamente recebida no mês para calcular a meta de 10%.';
  } else if (metReference10Percent) {
    reserveNote = `Meta cumprida: ${formatBRL(effectiveReserveContribution)} efetivamente aportados (${achievedPercentOfIncome.toFixed(1)}% da receita recebida, acima da referência de ${reserveTargetPercent}%).`;
  } else if (reserveWithdrawals > 0) {
    reserveNote = `Houve retirada de ${formatBRL(reserveWithdrawals)} da reserva no mês${extraordinaryTotal > 0 ? ' em período com gasto extraordinário' : ' sem despesa extraordinária registrada'}.`;
  } else {
    reserveNote = `Aporte efetivo de ${formatBRL(effectiveReserveContribution)} (${achievedPercentOfIncome.toFixed(1)}% da receita recebida), abaixo da referência inicial de ${reserveTargetPercent}% (${formatBRL(referenceTargetAmount)}).`;
  }

  // =========================================================================
  // E. PROVISÕES (Manutenção de veículo + Despesas extraordinárias)
  // =========================================================================
  const maintMonthlyPlanned = roundMoney(Number(transportProfile.maintenance_provision_monthly || 0));
  const maintAccumulated = roundMoney(Number(transportProfile.maintenance_provision_balance || 0));
  const maintSufficient =
    maintenanceSpentInMonth === 0
      ? maintAccumulated > 0 || maintMonthlyPlanned > 0
      : maintAccumulated + maintMonthlyPlanned >= maintenanceSpentInMonth;
  const maintStatusNote =
    maintenanceSpentInMonth > 0
      ? maintSufficient
        ? `Provisão de manutenção (${formatBRL(maintAccumulated)} acumulados) suficiente para cobrir ${formatBRL(maintenanceSpentInMonth)} gastos no mês.`
        : `Gasto de manutenção (${formatBRL(maintenanceSpentInMonth)}) superou a provisão disponível (${formatBRL(maintAccumulated)}).`
      : maintMonthlyPlanned > 0 || maintAccumulated > 0
        ? `Provisão preventiva ativa (${formatBRL(maintAccumulated)} acumulados · ${formatBRL(maintMonthlyPlanned)}/mês planejados).`
        : 'Nenhuma provisão mensal configurada para manutenção do veículo.';

  const extraMonthlyPlanned = roundMoney(Number(transportProfile.extraordinary_provision_monthly || 0));
  const extraAccumulated = roundMoney(Number(transportProfile.extraordinary_provision_balance || 0));
  const nonMaintExtraordinary = roundMoney(Math.max(0, extraordinaryTotal - maintenanceSpentInMonth));
  const extraSufficient =
    nonMaintExtraordinary === 0
      ? extraAccumulated > 0 || extraMonthlyPlanned > 0
      : extraAccumulated + extraMonthlyPlanned >= nonMaintExtraordinary;
  const extraStatusNote =
    nonMaintExtraordinary > 0
      ? extraSufficient
        ? `Provisão extraordinária (${formatBRL(extraAccumulated)}) absorve os imprevistos do mês (${formatBRL(nonMaintExtraordinary)}).`
        : `Despesas extraordinárias (${formatBRL(nonMaintExtraordinary)}) superaram a provisão específica (${formatBRL(extraAccumulated)}).`
      : extraMonthlyPlanned > 0 || extraAccumulated > 0
        ? `Provisão extraordinária ativa (${formatBRL(extraAccumulated)} acumulados · ${formatBRL(extraMonthlyPlanned)}/mês).`
        : 'Nenhuma provisão configurada para despesas extraordinárias.';

  const provisionsAccumulated = roundMoney(maintAccumulated + extraAccumulated);
  const provisionsUsedInMonth = roundMoney(Math.min(provisionsAccumulated, extraordinaryTotal));
  const overallProvisionSufficiency: 'adequada' | 'parcial' | 'insuficiente' =
    maintSufficient && extraSufficient
      ? 'adequada'
      : maintSufficient || extraSufficient
        ? 'parcial'
        : 'insuficiente';

  // =========================================================================
  // BALANCES & BUDGET DISTRIBUTION (F cont.)
  // =========================================================================
  const effectiveBalance = roundMoney(receivedIncome - realizedExpenses);
  const actualAvailableBalance = roundMoney(
    receivedIncome - realizedExpenses - effectiveReserveContribution + reserveWithdrawals,
  );
  const plannedBalance = roundMoney(totalPlannedIncome - approvedBudgetTotal);
  const plannedVsActualGap = roundMoney(actualAvailableBalance - plannedBalance);
  const distributionAdequate =
    approvedBudgetTotal > 0
      ? approvedBudgetTotal <= totalPlannedIncome + 0.01 && overBudgetCats.length === 0
      : effectiveBalance >= 0;
  const distributionNote =
    approvedBudgetTotal === 0
      ? 'Ainda não há tetos orçamentários aprovados para este mês — recomendamos configurar limites em Orçamentos.'
      : overBudgetCats.length === 0
        ? `Todas as ${withinBudgetCats.length} categoria(s) orçadas ficaram dentro do limite aprovado.`
        : `${overBudgetCats.length} categoria(s) ultrapassaram o limite aprovado (${overBudgetCats.map((c) => c.categoryName).join(', ')}).`;

  // =========================================================================
  // CLASSIFICATION RULES (Section 3 — Holistic Multi-Indicator Evaluation)
  // =========================================================================
  const totalBankBalance = roundMoney(accounts.reduce((s, a) => s + a.currentBalance, 0));
  const regularExpenses = roundMoney(Math.max(0, realizedExpenses - extraordinaryTotal));
  const hasAnyFinancialData =
    receivedIncome > 0 || expectedIncome > 0 || realizedExpenses > 0 || pendingTotal > 0;
  const hasInsufficientData = !hasAnyFinancialData;

  const limitations: string[] = [];
  if (hasInsufficientData) {
    limitations.push('Não há receitas, despesas ou faturas registradas neste mês para emitir uma classificação conclusiva.');
  }
  if (expectedIncome > 0) {
    limitations.push(
      `Existem ${formatBRL(expectedIncome)} em receitas ainda previstas/pendentes, desconsideradas do saldo efetivamente recebido.`,
    );
  }
  if (pendingTotal > 0) {
    limitations.push(
      `Existem ${unpaidCount} lançamento(s) pendente(s) somando ${formatBRL(pendingTotal)} que ainda não foram pagos e podem alterar o resultado final.`,
    );
  }
  if (approvedBudgetTotal === 0 && hasAnyFinancialData) {
    limitations.push('Nenhum orçamento por categoria foi aprovado para este mês, limitando a comparação planejado x realizado.');
  }
  if (nonZeroPrev3Incomes.length === 0 && hasAnyFinancialData) {
    limitations.push('Histórico de meses anteriores ainda incompleto para comparação trimestral plena.');
  }

  // Extraordinary sustainability check:
  // Do NOT auto-classify as negative if expenses exceeded income ONLY due to justified extraordinary spend
  // AND regular spending stayed within income AND liquid cushion covers the extraordinary outlay sustainably.
  const sustainabilityCushion = roundMoney(
    Math.max(0, totalBankBalance) + provisionsAccumulated + reserveConfig.currentAmount,
  );
  const extraordinarySustainable =
    extraordinaryTotal > 0 &&
    receivedIncome > 0 &&
    regularExpenses <= receivedIncome &&
    sustainabilityCushion >= extraordinaryTotal &&
    unpaidCommitmentsTotal <= receivedIncome * 0.2 &&
    futureCommitmentRatioPercent < 65 &&
    !recurringReserveDrain;

  const classificationReasons: string[] = [];
  const negativeSignals: string[] = [];
  const positiveSignals: string[] = [];

  if (!hasInsufficientData) {
    // 1. Income vs realized expenses
    if (receivedIncome === 0 && realizedExpenses > 0) {
      negativeSignals.push(
        `Houve ${formatBRL(realizedExpenses)} em despesas realizadas sem nenhuma receita efetivamente recebida no mês.`,
      );
    } else if (receivedIncome === 0 && expectedIncome > 0) {
      negativeSignals.push(
        `Nenhuma das receitas previstas (${formatBRL(expectedIncome)}) foi efetivamente recebida no período.`,
      );
    } else if (realizedExpenses > receivedIncome) {
      if (extraordinarySustainable) {
        positiveSignals.push(
          `Embora as despesas totais (${formatBRL(realizedExpenses)}) tenham superado a receita recebida (${formatBRL(receivedIncome)}), o excesso decorreu de gasto extraordinário justificado (${formatBRL(extraordinaryTotal)}), enquanto os gastos regulares (${formatBRL(regularExpenses)}) permaneceram dentro da renda e com lastro sustentável.`,
        );
      } else {
        negativeSignals.push(
          `Despesas efetivamente realizadas (${formatBRL(realizedExpenses)}) superaram as receitas recebidas (${formatBRL(receivedIncome)}) em ${formatBRL(realizedExpenses - receivedIncome)}.`,
        );
      }
    } else {
      positiveSignals.push(
        `Receitas efetivamente recebidas (${formatBRL(receivedIncome)}) cobriram integralmente as despesas realizadas (${formatBRL(realizedExpenses)}), gerando saldo efetivo de ${formatBRL(effectiveBalance)}.`,
      );
    }

    // 2. Future commitments & income commitment pressure (even when current balance is positive!)
    if (futureCommitmentRatioPercent >= 65) {
      negativeSignals.push(
        `Compromissos futuros elevados: média prevista de ${formatBRL(futureMonthlyAverage)}/mês nos próximos 3 meses (${futureCommitmentRatioPercent.toFixed(1)}% da renda), ameaçando o equilíbrio dos próximos meses mesmo com saldo atual.`,
      );
    } else if (incomeCommitmentPercent >= 80 && !extraordinarySustainable) {
      negativeSignals.push(
        `Comprometimento elevado da renda (${incomeCommitmentPercent.toFixed(1)}%), deixando margem insuficiente para reserva e imprevistos.`,
      );
    } else if (receivedIncome > 0) {
      positiveSignals.push(
        `Compromissos financeiros e obrigações futuras sob controle (${futureCommitmentRatioPercent.toFixed(1)}% de comprometimento futuro projetado).`,
      );
    }

    // 3. Unpaid obligations accumulation
    if (
      unpaidCommitmentsTotal > 0 &&
      (receivedIncome === 0 ||
        unpaidCommitmentsTotal >= receivedIncome * 0.2 ||
        unpaidCount >= 3 ||
        effectiveBalance - unpaidCommitmentsTotal < 0)
    ) {
      negativeSignals.push(
        `Acúmulo de obrigações não pagas no mês: ${unpaidCount} compromisso(s) pendente(s) somando ${formatBRL(unpaidCommitmentsTotal)}.`,
      );
    } else if (unpaidCommitmentsTotal === 0) {
      positiveSignals.push('Todos os compromissos do mês foram quitados sem pendências acumuladas.');
    }

    // 4. Reserve discipline (never count planned budget; check 10% target & recurring drain)
    if (recurringReserveDrain) {
      negativeSignals.push(
        `Uso recorrente ou não justificado da reserva financeira (${formatBRL(reserveWithdrawals)} retirados) para cobrir despesas comuns.`,
      );
    } else if (receivedIncome > 0 && !metReference10Percent) {
      if (extraordinarySustainable && reserveWithdrawals <= extraordinaryTotal) {
        positiveSignals.push(
          'Reserva financeira preservada frente ao evento extraordinário do mês.',
        );
      } else {
        // Reserve below 10% reference!
        const hasEstablishedReserve =
          reserveConfig.monthlyEssentialExpense > 0
            ? reserveConfig.currentAmount >= reserveConfig.monthlyEssentialExpense * 3
            : reserveConfig.currentAmount >= receivedIncome * 3;
        if (!hasEstablishedReserve && achievedPercentOfIncome < reserveTargetPercent) {
          negativeSignals.push(
            `Aporte efetivo na reserva (${formatBRL(effectiveReserveContribution)} · ${achievedPercentOfIncome.toFixed(1)}%) ficou abaixo da referência de ${reserveTargetPercent}% (${formatBRL(referenceTargetAmount)}), comprometendo a construção da segurança financeira.`,
          );
        }
      }
    } else if (metReference10Percent) {
      positiveSignals.push(
        `Reserva financeira fortalecida com aporte efetivo de ${formatBRL(effectiveReserveContribution)} (${achievedPercentOfIncome.toFixed(1)}% da receita recebida).`,
      );
    }

    // 5. Partial income receipts creating cash strain
    if (expectedIncome > 0 && receivedIncome > 0 && receivedRatioPercent < 70 && effectiveBalance < unpaidCommitmentsTotal) {
      negativeSignals.push(
        `Recebimento parcial das receitas (${receivedRatioPercent.toFixed(1)}% recebido) pressionou o fluxo de caixa do mês.`,
      );
    }

    // 6. Budget control
    if (overBudgetCats.length >= 2 || (approvedBudgetTotal > 0 && realizedExpenses > approvedBudgetTotal * 1.15 && !extraordinarySustainable)) {
      negativeSignals.push(
        `Descontrole orçamentário: ${overBudgetCats.length} categoria(s) acima do teto aprovado (${overBudgetCats.map((c) => c.categoryName).join(', ')}).`,
      );
    } else if (approvedBudgetTotal > 0 && overBudgetCats.length === 0) {
      positiveSignals.push('Execução orçamentária disciplinada, mantendo todas as categorias dentro dos limites aprovados.');
    }
  }

  let classification: MonthlyClosingClassification;
  if (hasInsufficientData) {
    classification = 'insuficiente';
    classificationReasons.push(
      'Sem lançamentos suficientes no período para classificar a gestão financeira como positiva ou negativa.',
    );
  } else if (negativeSignals.length > 0) {
    classification = 'negativo';
    classificationReasons.push(...negativeSignals);
  } else {
    classification = 'positivo';
    classificationReasons.push(...positiveSignals);
  }

  // Executive summary tailored to real indicators
  let executiveSummary = '';
  if (classification === 'insuficiente') {
    executiveSummary = `Em ${formatMonthLabel(month)}, não houve base suficiente de receitas, despesas ou compromissos registrados para emitir um diagnóstico conclusivo. Registre seus lançamentos reais para acompanhar o desempenho mensal.`;
  } else if (classification === 'positivo') {
    executiveSummary = extraordinarySustainable
      ? `Em ${formatMonthLabel(month)}, a gestão financeira foi classificada como POSITIVA com ressalva de evento extraordinário: os gastos regulares (${formatBRL(regularExpenses)}) ficaram abaixo da receita recebida (${formatBRL(receivedIncome)}) e a despesa extraordinária de ${formatBRL(extraordinaryTotal)} foi absorvida de forma sustentável sem comprometer o equilíbrio futuro.`
      : `Em ${formatMonthLabel(month)}, a gestão financeira foi classificada como POSITIVA: você recebeu ${formatBRL(receivedIncome)}, realizou ${formatBRL(realizedExpenses)} em despesas (saldo efetivo de ${formatBRL(effectiveBalance)}), manteve os compromissos sob controle e fortaleceu sua reserva financeira com ${formatBRL(effectiveReserveContribution)} (${achievedPercentOfIncome.toFixed(1)}%).`;
  } else {
    executiveSummary = `Em ${formatMonthLabel(month)}, a gestão financeira foi classificada como NEGATIVA: ${negativeSignals[0]} Com receita recebida de ${formatBRL(receivedIncome)}, despesas realizadas de ${formatBRL(realizedExpenses)} e aporte efetivo na reserva de ${formatBRL(effectiveReserveContribution)} (${achievedPercentOfIncome.toFixed(1)}%), o próximo mês exige ajustes objetivos no orçamento e nos compromissos.`;
  }

  // =========================================================================
  // QUALITATIVE HIGHLIGHTS (Items 10-13 of Report)
  // =========================================================================
  const bestPerformingCategories = budgetCategories
    .filter((c) => c.plannedLimit > 0 && c.status === 'dentro')
    .sort((a, b) => b.remainingAmount - a.remainingAmount)
    .slice(0, 4)
    .map((c) => ({
      categoryName: c.categoryName,
      utilizationPercent: c.utilizationPercent,
      savedAmount: c.remainingAmount,
      note: `Utilizou ${c.utilizationPercent.toFixed(0)}% do teto (${formatBRL(c.realizedAmount)} de ${formatBRL(c.plannedLimit)}), preservando ${formatBRL(c.remainingAmount)}.`,
    }));

  const attentionCategories = budgetCategories
    .filter((c) => c.status === 'acima' || c.status === 'atencao' || (c.deltaVsAvg3mPercent !== null && c.deltaVsAvg3mPercent >= 25))
    .sort((a, b) => b.utilizationPercent - a.utilizationPercent || b.realizedAmount - a.realizedAmount)
    .slice(0, 4)
    .map((c) => ({
      categoryName: c.categoryName,
      realizedAmount: c.realizedAmount,
      plannedLimit: c.plannedLimit,
      utilizationPercent: c.utilizationPercent,
      note:
        c.status === 'acima'
          ? `Acima do teto em ${formatBRL(c.realizedAmount - c.plannedLimit)} (${c.utilizationPercent.toFixed(0)}%).`
          : c.status === 'atencao'
            ? `Próxima do limite (${c.utilizationPercent.toFixed(0)}% utilizado).`
            : `Alta de ${c.deltaVsAvg3mPercent?.toFixed(0)}% frente à média dos últimos 3 meses.`,
    }));

  const strengths: string[] = [...positiveSignals];
  if (bestPerformingCategories.length > 0 && strengths.length < 4) {
    strengths.push(
      `Destaque positivo no controle de ${bestPerformingCategories.map((c) => c.categoryName).slice(0, 2).join(' e ')}.`,
    );
  }
  if (strengths.length === 0 && !hasInsufficientData) {
    strengths.push('Registro consistente dos lançamentos no GRANA GO permitiu identificar rapidamente os pontos de melhoria.');
  }

  const managementMistakes: string[] = [...negativeSignals];
  if (approvedBudgetTotal === 0 && hasAnyFinancialData) {
    managementMistakes.push('Ausência de tetos orçamentários aprovados dificulta o monitoramento preventivo dos gastos.');
  }
  if (overallProvisionSufficiency === 'insuficiente' && hasAnyFinancialData) {
    managementMistakes.push('Provisões preventivas (manutenção do veículo e despesas extraordinárias) ainda não estão constituídas.');
  }

  // =========================================================================
  // HISTORICAL COMPARISON (Section 5)
  // =========================================================================
  const prevMonthRealizedExpenses = roundMoney(
    getPaidCashExpensesForMonth(prev1).reduce((s, e) => s + e.amount, 0) +
      getCardInstallmentsForMonth(prev1)
        .filter((i) => i.status === 'paga')
        .reduce((s, i) => s + i.amount, 0),
  );
  const prev3ExpensesList = prev3Months.map((pm) =>
    roundMoney(
      getPaidCashExpensesForMonth(pm).reduce((s, e) => s + e.amount, 0) +
        getCardInstallmentsForMonth(pm)
          .filter((i) => i.status === 'paga')
          .reduce((s, i) => s + i.amount, 0),
    ),
  );
  const nonZeroPrev3Expenses = prev3ExpensesList.filter((v) => v > 0);
  const avg3mExpenses =
    nonZeroPrev3Expenses.length > 0
      ? roundMoney(nonZeroPrev3Expenses.reduce((s, v) => s + v, 0) / nonZeroPrev3Expenses.length)
      : 0;

  const prevMonthCommitmentPct =
    prevMonthReceived > 0 ? roundMoney((prevMonthRealizedExpenses / prevMonthReceived) * 100) : null;
  const commitmentDeltaPp =
    prevMonthCommitmentPct !== null && receivedIncome > 0
      ? roundMoney(incomeCommitmentPercent - prevMonthCommitmentPct)
      : null;

  const incomeDeltaVsPrev = roundMoney(receivedIncome - prevMonthReceived);
  const expenseDeltaVsPrev = roundMoney(realizedExpenses - prevMonthRealizedExpenses);
  const incomeDeltaVsAvg3m = roundMoney(receivedIncome - avgLast3MonthsReceived);
  const expenseDeltaVsAvg3m = roundMoney(realizedExpenses - avg3mExpenses);
  const reserveDeltaVsPrev = roundMoney(effectiveReserveContribution - prevMonthReserveContrib);

  let trend: MonthlyClosingTrend = 'sem_base';
  let trendSummary = 'Ainda não há histórico suficiente em meses anteriores para definir a tendência.';
  if (prevMonthReceived > 0 || prevMonthRealizedExpenses > 0) {
    let score = 0;
    const prevBalance = prevMonthReceived - prevMonthRealizedExpenses;
    if (effectiveBalance > prevBalance + 50) score += 1;
    else if (effectiveBalance < prevBalance - 50) score -= 1;

    if (effectiveReserveContribution > prevMonthReserveContrib + 20) score += 1;
    else if (effectiveReserveContribution < prevMonthReserveContrib - 20) score -= 1;

    if (commitmentDeltaPp !== null) {
      if (commitmentDeltaPp <= -3) score += 1;
      else if (commitmentDeltaPp >= 3) score -= 1;
    }

    if (score >= 1) {
      trend = 'melhorando';
      trendSummary = `Sua gestão financeira está em melhoria frente a ${formatMonthLabel(prev1)}, com evolução positiva no equilíbrio entre saldo, comprometimento e reserva.`;
    } else if (score <= -1) {
      trend = 'piorando';
      trendSummary = `Sua gestão financeira apresentou piora em relação a ${formatMonthLabel(prev1)}, exigindo retomada do controle de despesas e reforço da reserva.`;
    } else {
      trend = 'estavel';
      trendSummary = `Sua gestão financeira permaneceu estável em comparação a ${formatMonthLabel(prev1)}.`;
    }
  }

  const categoryEvolution = budgetCategories.slice(0, 8).map((c) => {
    let direction: 'subiu' | 'estavel' | 'caiu' = 'estavel';
    if (c.deltaVsAvg3mPercent !== null) {
      if (c.deltaVsAvg3mPercent >= 10) direction = 'subiu';
      else if (c.deltaVsAvg3mPercent <= -10) direction = 'caiu';
    } else if (c.prevMonthAmount > 0) {
      if (c.realizedAmount > c.prevMonthAmount * 1.1) direction = 'subiu';
      else if (c.realizedAmount < c.prevMonthAmount * 0.9) direction = 'caiu';
    }
    return {
      categoryName: c.categoryName,
      monthAmount: c.realizedAmount,
      prevMonthAmount: c.prevMonthAmount,
      avg3mAmount: c.avg3mAmount,
      deltaVsAvg3mPercent: c.deltaVsAvg3mPercent,
      direction,
    };
  });

  // =========================================================================
  // ACTION PLAN FOR NEXT MONTH (Section 6 — Preserves essential & contracts!)
  // =========================================================================
  const actionPlan: MonthlyClosingActionItem[] = [];
  const recommendations: string[] = [];

  if (receivedIncome > 0 && !metReference10Percent) {
    const gap = roundMoney(Math.max(0, referenceTargetAmount - effectiveReserveContribution));
    actionPlan.push({
      id: 'act_reserve',
      priority: 'alta',
      area: 'reserva',
      title: `Reforçar aporte mensal da reserva para ${reserveTargetPercent}%`,
      description: `Reserve ${formatBRL(referenceTargetAmount)} logo após receber sua renda no próximo mês (faltaram ${formatBRL(gap)} neste período).`,
      suggestedTargetAmount: referenceTargetAmount,
      preservesEssential: true,
      requiresUserApproval: false,
      linkedRoute: 'goals',
    });
    recommendations.push(
      `Priorize aportar ao menos ${formatBRL(referenceTargetAmount)} (${reserveTargetPercent}% da receita recebida) na reserva financeira assim que a renda entrar.`,
    );
  }

  // Only suggest cutting NON-ESSENTIAL over-budget categories!
  const nonEssentialOver = overBudgetCats.filter((c) => !c.isEssential);
  if (nonEssentialOver.length > 0) {
    const targetNames = nonEssentialOver.map((c) => c.categoryName).join(', ');
    const excessSum = roundMoney(
      nonEssentialOver.reduce((s, c) => s + Math.max(0, c.realizedAmount - c.plannedLimit), 0),
    );
    actionPlan.push({
      id: 'act_trim_non_essential',
      priority: 'alta',
      area: 'gastos',
      title: `Reduzir gastos não essenciais em ${targetNames}`,
      description: `Essas categorias ultrapassaram o teto em ${formatBRL(excessSum)}. Reavalie os limites no módulo de Orçamentos (toda alteração depende da sua aprovação), preservando gastos essenciais.`,
      suggestedTargetAmount: excessSum,
      preservesEssential: true,
      requiresUserApproval: true,
      linkedRoute: 'planning',
    });
    recommendations.push(
      `Reduza em até ${formatBRL(excessSum)} os gastos não essenciais (${targetNames}) no próximo mês, sem cortar categorias essenciais.`,
    );
  }

  const essentialOver = overBudgetCats.filter((c) => c.isEssential);
  if (essentialOver.length > 0) {
    const essNames = essentialOver.map((c) => c.categoryName).join(', ');
    actionPlan.push({
      id: 'act_rebalance_essential',
      priority: 'media',
      area: 'orcamento',
      title: `Readequar limites de categorias essenciais (${essNames})`,
      description: `Gastos essenciais superaram o teto planejado. Em vez de cortar itens indispensáveis ou compromissos contratuais, proponha uma redistribuição do orçamento global mediante sua aprovação.`,
      preservesEssential: true,
      requiresUserApproval: true,
      linkedRoute: 'planning',
    });
    recommendations.push(
      `Revise os limites das categorias essenciais (${essNames}) compensando em categorias discricionárias, sempre com sua aprovação prévia.`,
    );
  }

  if (unpaidCommitmentsTotal > 0) {
    actionPlan.push({
      id: 'act_settle_pending',
      priority: 'alta',
      area: 'compromissos',
      title: `Regularizar ${unpaidCount} compromisso(s) pendente(s)`,
      description: `Quite ou renegocie ${formatBRL(unpaidCommitmentsTotal)} ainda em aberto antes de assumir novas compras parceladas.`,
      suggestedTargetAmount: unpaidCommitmentsTotal,
      preservesEssential: true,
      requiresUserApproval: false,
      linkedRoute: 'expenses',
    });
    recommendations.push(
      `Regularize os ${formatBRL(unpaidCommitmentsTotal)} em compromissos pendentes para evitar acúmulo de juros ou bola de neve no próximo mês.`,
    );
  }

  if (futureCommitmentRatioPercent >= 60) {
    actionPlan.push({
      id: 'act_hold_installments',
      priority: 'alta',
      area: 'compromissos',
      title: 'Evitar novos parcelamentos pelos próximos 90 dias',
      description: `Seus compromissos futuros já comprometem ${futureCommitmentRatioPercent.toFixed(1)}% da renda (${formatBRL(futureMonthlyAverage)}/mês). Mantenha contratos vigentes em dia e evite novas parcelas até aliviar a folha mensal.`,
      suggestedTargetAmount: futureMonthlyAverage,
      preservesEssential: true,
      requiresUserApproval: false,
      linkedRoute: 'assistant',
    });
    recommendations.push(
      `Evite novas compras parceladas: seus compromissos já previstos somam ${formatBRL(futureMonthlyAverage)}/mês nos próximos 3 meses.`,
    );
  }

  if (overallProvisionSufficiency !== 'adequada' && receivedIncome > 0) {
    const suggestedMaint = maintMonthlyPlanned > 0 ? maintMonthlyPlanned : roundMoney(Math.max(150, receivedIncome * 0.03));
    actionPlan.push({
      id: 'act_provisions',
      priority: 'media',
      area: 'provisoes',
      title: 'Ajustar provisões de manutenção e imprevistos',
      description: `Separe provisões preventivas (ex.: ${formatBRL(suggestedMaint)}/mês para manutenção e imprevistos) fora da reserva principal para absorver gastos extraordinários sem desequilibrar o mês.`,
      suggestedTargetAmount: suggestedMaint,
      preservesEssential: true,
      requiresUserApproval: true,
      linkedRoute: 'planning',
    });
    recommendations.push(
      'Mantenha provisões separadas para manutenção de veículo e despesas extraordinárias, protegendo sua reserva principal.',
    );
  }

  if (approvedBudgetTotal === 0 && hasAnyFinancialData) {
    actionPlan.push({
      id: 'act_setup_budget',
      priority: 'media',
      area: 'orcamento',
      title: 'Aprovar limites no Orçamento Inteligente',
      description: 'Revise e aprove a distribuição sugerida de receita recebida entre suas categorias na tela de Orçamentos.',
      preservesEssential: true,
      requiresUserApproval: true,
      linkedRoute: 'planning',
    });
    recommendations.push('Aprovar limites por categoria em Orçamentos para acompanhar desvios em tempo real.');
  }

  if (actionPlan.length === 0 && classification === 'positivo') {
    actionPlan.push({
      id: 'act_keep_momentum',
      priority: 'baixa',
      area: 'reserva',
      title: 'Manter consistência e avaliar antecipação vantajosa',
      description: 'Com o mês equilibrado e reserva em dia, avalie reforçar metas de médio prazo ou antecipar compromissos apenas quando houver desconto real.',
      preservesEssential: true,
      requiresUserApproval: false,
      linkedRoute: 'goals',
    });
    recommendations.push(
      'Mantenha a disciplina atual de gastos e aportes na reserva; avalie direcionar excedentes para metas ou antecipações com desconto real.',
    );
  }

  // =========================================================================
  // CHARTS DATA (Section 4)
  // =========================================================================
  const chartMonths = [prev3, prev2, prev1, month];
  const incomeVsExpenseChart = chartMonths.map((cm) => {
    const rec = getReceivedIncomeForMonth(cm);
    const paidExp = roundMoney(
      getPaidCashExpensesForMonth(cm).reduce((s, e) => s + e.amount, 0) +
        getCardInstallmentsForMonth(cm)
          .filter((i) => i.status === 'paga')
          .reduce((s, i) => s + i.amount, 0),
    );
    const pendExp = roundMoney(
      getPendingCashExpensesForMonth(cm).reduce((s, e) => s + e.amount, 0) +
        getCardInstallmentsForMonth(cm)
          .filter((i) => i.status === 'pendente')
          .reduce((s, i) => s + i.amount, 0),
    );
    return {
      month: cm,
      label: formatShortMonthLabel(cm),
      receivedIncome: rec,
      realizedExpenses: paidExp,
      pendingExpenses: pendExp,
    };
  });

  const budgetPlannedVsRealizedChart = budgetCategories
    .filter((c) => c.plannedLimit > 0 || c.realizedAmount > 0)
    .slice(0, 10)
    .map((c) => ({
      categoryId: c.categoryId,
      categoryName: c.categoryName,
      color: c.color,
      planned: c.plannedLimit,
      realized: c.realizedAmount,
      utilizationPercent: c.utilizationPercent,
    }));

  const report: MonthlyClosingReport = {
    month,
    year: yearNum,
    monthNumber: monthNum,
    monthLabel: formatMonthLabel(month),
    classification,
    classificationLabel: getClassificationLabel(classification),
    executiveSummary,
    classificationReasons,
    limitations,
    hasPendingEntries: pendingTotal > 0 || expectedIncome > 0,
    hasInsufficientData,
    extraordinarySustainable,

    receivedIncome,
    realizedExpenses,
    totalCommitments,
    effectiveReserveContribution,
    provisionsAccumulated,
    provisionsUsedInMonth,
    effectiveBalance,

    incomesIndicator: {
      receivedTotal: receivedIncome,
      expectedTotal: expectedIncome,
      totalPlanned: totalPlannedIncome,
      expectedVsReceivedDiff,
      receivedRatioPercent,
      previousMonthReceived: prevMonthReceived,
      avgLast3MonthsReceived,
      vsPreviousMonthPercent,
      vsAvg3mPercent,
      regularity: incomeRegularity,
      regularityNote: incomeRegularityNote,
    },

    expensesIndicator: {
      paidCashExpenses,
      paidCardInstallments,
      realizedTotal: realizedExpenses,
      pendingExpenses,
      openCardInstallments,
      pendingTotal,
      approvedBudgetTotal,
      budgetVariance,
      overBudgetCategories: overBudgetCats.map((c) => c.categoryName),
      essentialTotal,
      nonEssentialTotal,
      extraordinaryTotal,
      extraordinaryItems,
      recurringTotal,
      reductionOpportunities,
    },

    commitmentsIndicator: {
      fixedAndRecurringTotal,
      financingAndInstallmentsTotal,
      futureObligationsNext3Months,
      futureMonthlyAverage,
      futureCommitmentRatioPercent,
      unpaidCommitmentsTotal,
      unpaidCount,
      incomeCommitmentPercent,
      impactNote: commitmentImpactNote,
    },

    reserveIndicator: {
      effectiveContribution: effectiveReserveContribution,
      withdrawals: reserveWithdrawals,
      netMonthChange: netReserveMonthChange,
      withdrawalReasons,
      referenceTargetPercent: reserveTargetPercent,
      referenceTargetAmount,
      achievedPercentOfIncome,
      metReference10Percent,
      accumulatedBalance: roundMoney(reserveConfig.currentAmount),
      previousMonthContribution: prevMonthReserveContrib,
      avgLast3MonthsContribution: avgLast3MonthsReserveContrib,
      evolutionStatus: reserveEvolutionStatus,
      recurringReserveDrain,
      note: reserveNote,
    },

    provisionsIndicator: {
      vehicleMaintenance: {
        monthlyPlanned: maintMonthlyPlanned,
        accumulatedBalance: maintAccumulated,
        usedInMonth: maintenanceSpentInMonth,
        sufficient: maintSufficient,
        statusNote: maintStatusNote,
      },
      extraordinary: {
        monthlyPlanned: extraMonthlyPlanned,
        accumulatedBalance: extraAccumulated,
        usedInMonth: nonMaintExtraordinary,
        sufficient: extraSufficient,
        statusNote: extraStatusNote,
      },
      totalAccumulated: provisionsAccumulated,
      totalUsedInMonth: provisionsUsedInMonth,
      overallSufficiency: overallProvisionSufficiency,
    },

    budgetIndicator: {
      totalPlannedLimit: approvedBudgetTotal,
      totalRealizedInBudgeted: roundMoney(
        budgetCategories
          .filter((c) => c.plannedLimit > 0)
          .reduce((s, c) => s + c.realizedAmount, 0),
      ),
      categoriesWithinLimit: withinBudgetCats.length,
      categoriesOverLimit: overBudgetCats.length,
      categoriesWithUnusedBalance: unusedBalanceCats.length,
      plannedBalance,
      actualAvailableBalance,
      plannedVsActualGap,
      distributionAdequate,
      distributionNote,
      categories: budgetCategories,
    },

    bestPerformingCategories,
    attentionCategories,
    strengths,
    managementMistakes,
    recommendations,

    historicalComparison: {
      previousMonth: prev1,
      previousMonthLabel: formatMonthLabel(prev1),
      incomeDeltaVsPrev,
      expenseDeltaVsPrev,
      incomeDeltaVsAvg3m,
      expenseDeltaVsAvg3m,
      reserveDeltaVsPrev,
      commitmentDeltaPp,
      trend,
      trendLabel: getTrendLabel(trend),
      trendSummary,
      categoryEvolution,
    },

    actionPlan,

    charts: {
      incomeVsExpense: incomeVsExpenseChart,
      budgetPlannedVsRealized: budgetPlannedVsRealizedChart,
    },
  };

  const fingerprint = computeMonthDataFingerprint(userId, month);
  return { report, fingerprint };
}

// =============================================================================
// PERSISTENCE, DUPLICATE PREVENTION, REVISION TRACKING & AUTO-CLOSING
// =============================================================================

interface MonthlyClosingRow {
  id: string;
  user_id: string;
  month: string;
  classification: MonthlyClosingClassification;
  trigger_mode: MonthlyClosingTriggerMode;
  user_timezone: string;
  status: MonthlyClosingStatus;
  revision_count: number;
  data_fingerprint: string;
  report_json: string;
  original_report_json: string;
  generated_at: string;
  last_revised_at: string | null;
}

interface MonthlyClosingRevisionRow {
  id: string;
  closing_id: string;
  user_id: string;
  month: string;
  revision_number: number;
  previous_classification: MonthlyClosingClassification;
  new_classification: MonthlyClosingClassification;
  reason: string;
  snapshot_json: string;
  revised_at: string;
}

function listRevisionsForClosing(userId: string, closingId: string): MonthlyClosingRevision[] {
  const rows = db
    .prepare(
      `SELECT id, closing_id, user_id, month, revision_number, previous_classification, new_classification, reason, revised_at
       FROM monthly_closing_revisions
       WHERE closing_id = ? AND user_id = ?
       ORDER BY revision_number DESC`,
    )
    .all(closingId, userId) as unknown as MonthlyClosingRevisionRow[];

  return rows.map((r) => ({
    id: r.id,
    closingId: r.closing_id,
    month: r.month,
    revisionNumber: Number(r.revision_number),
    previousClassification: r.previous_classification,
    newClassification: r.new_classification,
    reason: r.reason || 'Atualização após correção de lançamentos',
    revisedAt: r.revised_at,
  }));
}

function hydrateClosingRow(userId: string, row: MonthlyClosingRow): MonthlyClosingRecord {
  const report = safeJsonParse<MonthlyClosingReport>(row.report_json, {} as MonthlyClosingReport);
  const originalReport = safeJsonParse<MonthlyClosingReport>(row.original_report_json, report);
  const currentFingerprint = computeMonthDataFingerprint(userId, row.month);
  const hasPostClosingChanges = currentFingerprint !== row.data_fingerprint;
  const revisions = listRevisionsForClosing(userId, row.id);

  return {
    id: row.id,
    month: row.month,
    monthLabel: report.monthLabel || formatMonthLabel(row.month),
    classification: row.classification,
    triggerMode: row.trigger_mode,
    userTimeZone: row.user_timezone || DEFAULT_TIMEZONE,
    status: row.status,
    revisionCount: Number(row.revision_count || 0),
    generatedAt: row.generated_at,
    lastRevisedAt: row.last_revised_at,
    hasPostClosingChanges,
    report,
    originalClassification: originalReport.classification || row.classification,
    revisions,
  };
}

function getClosingRow(userId: string, month: string): MonthlyClosingRow | undefined {
  return db
    .prepare('SELECT * FROM monthly_closings WHERE user_id = ? AND month = ?')
    .get(userId, month) as unknown as MonthlyClosingRow | undefined;
}

export function generateMonthlyClosing(
  userId: string,
  requestedMonth: string,
  options: {
    mode?: MonthlyClosingTriggerMode;
    timeZone?: string;
    forceRevision?: boolean;
    revisionReason?: string;
  } = {},
): { closing: MonthlyClosingRecord; created: boolean; revised: boolean; message: string } {
  const month = assertValidMonth(requestedMonth);
  const mode: MonthlyClosingTriggerMode = options.mode === 'auto' ? 'auto' : 'manual';
  const timeZone = normalizeUserTimeZone(options.timeZone);
  const forceRevision = Boolean(options.forceRevision);
  const reason =
    String(options.revisionReason || '').trim().slice(0, 200) ||
    'Revisão registrada após correção ou inclusão de lançamentos no período.';

  const existing = getClosingRow(userId, month);

  // Duplicate prevention: never overwrite an already-closed month unless explicit revision is requested!
  if (existing && !forceRevision) {
    const hydrated = hydrateClosingRow(userId, existing);
    return {
      closing: hydrated,
      created: false,
      revised: false,
      message: `O fechamento de ${hydrated.monthLabel} já existe e foi preservado sem duplicação.`,
    };
  }

  const { report, fingerprint } = computeMonthlyClosingReport(userId, month);
  const now = new Date().toISOString();

  if (existing && forceRevision) {
    const nextRevisionNumber = Number(existing.revision_count || 0) + 1;
    const revId = crypto.randomUUID();
    const reportJson = JSON.stringify(report);

    withTransaction(() => {
      db.prepare(
        `INSERT INTO monthly_closing_revisions
          (id, closing_id, user_id, month, revision_number, previous_classification, new_classification, reason, snapshot_json, revised_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        revId,
        existing.id,
        userId,
        month,
        nextRevisionNumber,
        existing.classification,
        report.classification,
        reason,
        reportJson,
        now,
      );

      // Preserve original_report_json immutable; update active snapshot and revision metadata
      db.prepare(
        `UPDATE monthly_closings
         SET classification = ?, status = 'revised', revision_count = ?, data_fingerprint = ?,
             report_json = ?, last_revised_at = ?, user_timezone = ?
         WHERE id = ? AND user_id = ?`,
      ).run(
        report.classification,
        nextRevisionNumber,
        fingerprint,
        reportJson,
        now,
        timeZone,
        existing.id,
        userId,
      );
    });
    checkpointDb('PASSIVE');

    const updatedRow = getClosingRow(userId, month)!;
    return {
      closing: hydrateClosingRow(userId, updatedRow),
      created: false,
      revised: true,
      message: `Revisão #${nextRevisionNumber} registrada para ${report.monthLabel} preservando o histórico original.`,
    };
  }

  // Create permanent new monthly closing record (UNIQUE(user_id, month) protects against races)
  const id = crypto.randomUUID();
  const reportJson = JSON.stringify(report);

  try {
    withTransaction(() => {
      db.prepare(
        `INSERT INTO monthly_closings
          (id, user_id, month, classification, trigger_mode, user_timezone, status, revision_count,
           data_fingerprint, report_json, original_report_json, generated_at, last_revised_at)
         VALUES (?, ?, ?, ?, ?, ?, 'closed', 0, ?, ?, ?, ?, NULL)`,
      ).run(
        id,
        userId,
        month,
        report.classification,
        mode,
        timeZone,
        fingerprint,
        reportJson,
        reportJson,
        now,
      );
    });
    checkpointDb('PASSIVE');
  } catch (err) {
    // Handle race condition gracefully without duplicating
    const raced = getClosingRow(userId, month);
    if (raced) {
      const hydrated = hydrateClosingRow(userId, raced);
      return {
        closing: hydrated,
        created: false,
        revised: false,
        message: `O fechamento de ${hydrated.monthLabel} já havia sido encerrado.`,
      };
    }
    throw err;
  }

  const createdRow = getClosingRow(userId, month)!;
  return {
    closing: hydrateClosingRow(userId, createdRow),
    created: true,
    revised: false,
    message: `Diagnóstico financeiro de ${report.monthLabel} gerado e salvo permanentemente.`,
  };
}

function userHasActivityInMonth(userId: string, month: string): boolean {
  const inc = db
    .prepare(
      `SELECT 1 FROM incomes
       WHERE user_id = ? AND (substr(COALESCE(effective_date, receive_date), 1, 7) = ? OR substr(receive_date, 1, 7) = ?)
       LIMIT 1`,
    )
    .get(userId, month, month);
  if (inc) return true;

  const exp = db
    .prepare(
      `SELECT 1 FROM expenses
       WHERE user_id = ? AND (substr(COALESCE(effective_date, date), 1, 7) = ? OR substr(due_date, 1, 7) = ? OR substr(date, 1, 7) = ?)
       LIMIT 1`,
    )
    .get(userId, month, month, month);
  if (exp) return true;

  const inst = db
    .prepare('SELECT 1 FROM card_installments WHERE user_id = ? AND competence = ? LIMIT 1')
    .get(userId, month);
  return Boolean(inst);
}

/**
 * Automatically closes the previous completed calendar month according to the user's local timezone.
 * Never duplicates an already-closed month and only auto-closes when the user existed or has records in that month.
 */
export function runAutoClosingForUser(
  userId: string,
  timeZone?: string,
  referenceDate: Date = new Date(),
): { currentLocalMonth: string; previousCompletedMonth: string; userTimeZone: string; autoGeneratedMonth: string | null } {
  const tz = normalizeUserTimeZone(timeZone);
  const currentLocalMonth = getLocalYearMonth(tz, referenceDate);
  const previousCompletedMonth = addMonths(currentLocalMonth, -1);

  const existing = getClosingRow(userId, previousCompletedMonth);
  if (existing) {
    return {
      currentLocalMonth,
      previousCompletedMonth,
      userTimeZone: tz,
      autoGeneratedMonth: null,
    };
  }

  // Only auto-generate for the completed month if user has records in it OR account existed before current month
  const userRow = db
    .prepare('SELECT created_at FROM users WHERE id = ?')
    .get(userId) as { created_at?: string } | undefined;
  const userCreatedYM = userRow?.created_at
    ? getLocalYearMonth(tz, new Date(userRow.created_at))
    : currentLocalMonth;

  if (userHasActivityInMonth(userId, previousCompletedMonth) || userCreatedYM <= previousCompletedMonth) {
    const result = generateMonthlyClosing(userId, previousCompletedMonth, {
      mode: 'auto',
      timeZone: tz,
    });
    return {
      currentLocalMonth,
      previousCompletedMonth,
      userTimeZone: tz,
      autoGeneratedMonth: result.created ? previousCompletedMonth : null,
    };
  }

  return {
    currentLocalMonth,
    previousCompletedMonth,
    userTimeZone: tz,
    autoGeneratedMonth: null,
  };
}

export function getMonthlyClosingHistory(
  userId: string,
  timeZone?: string,
): MonthlyClosingHistoryResponse {
  const autoInfo = runAutoClosingForUser(userId, timeZone);

  const rows = db
    .prepare(
      `SELECT * FROM monthly_closings
       WHERE user_id = ?
       ORDER BY month DESC
       LIMIT 36`,
    )
    .all(userId) as unknown as MonthlyClosingRow[];

  const closings: MonthlyClosingHistoryItem[] = rows.map((row) => {
    const report = safeJsonParse<MonthlyClosingReport>(row.report_json, {} as MonthlyClosingReport);
    const currentFingerprint = computeMonthDataFingerprint(userId, row.month);
    return {
      id: row.id,
      month: row.month,
      monthLabel: report.monthLabel || formatMonthLabel(row.month),
      classification: row.classification,
      classificationLabel: report.classificationLabel || getClassificationLabel(row.classification),
      triggerMode: row.trigger_mode,
      status: row.status,
      revisionCount: Number(row.revision_count || 0),
      generatedAt: row.generated_at,
      lastRevisedAt: row.last_revised_at,
      receivedIncome: roundMoney(report.receivedIncome || 0),
      realizedExpenses: roundMoney(report.realizedExpenses || 0),
      effectiveBalance: roundMoney(report.effectiveBalance || 0),
      effectiveReserveContribution: roundMoney(report.effectiveReserveContribution || 0),
      reserveAchievedPercent: roundMoney(report.reserveIndicator?.achievedPercentOfIncome || 0),
      incomeCommitmentPercent: roundMoney(report.commitmentsIndicator?.incomeCommitmentPercent || 0),
      trend: report.historicalComparison?.trend || 'sem_base',
      executiveSummary: report.executiveSummary || '',
      hasPendingEntries: Boolean(report.hasPendingEntries),
      hasPostClosingChanges: currentFingerprint !== row.data_fingerprint,
    };
  });

  return {
    currentLocalMonth: autoInfo.currentLocalMonth,
    previousCompletedMonth: autoInfo.previousCompletedMonth,
    userTimeZone: autoInfo.userTimeZone,
    autoGeneratedMonth: autoInfo.autoGeneratedMonth,
    closings,
  };
}

export function getMonthlyClosingDetail(
  userId: string,
  requestedMonth: string,
): MonthlyClosingDetailResponse {
  const month = assertValidMonth(requestedMonth);
  const existing = getClosingRow(userId, month);
  const { report: livePreview } = computeMonthlyClosingReport(userId, month);

  if (!existing) {
    return {
      month,
      isClosed: false,
      closing: null,
      preview: livePreview,
      hasPostClosingChanges: false,
      revisions: [],
    };
  }

  const hydrated = hydrateClosingRow(userId, existing);
  return {
    month,
    isClosed: true,
    closing: hydrated,
    preview: livePreview,
    hasPostClosingChanges: hydrated.hasPostClosingChanges,
    revisions: hydrated.revisions,
  };
}

export function getLatestMonthlyClosingSummaryForAssistant(userId: string): string | null {
  const row = db
    .prepare(
      `SELECT * FROM monthly_closings
       WHERE user_id = ?
       ORDER BY month DESC
       LIMIT 1`,
    )
    .get(userId) as unknown as MonthlyClosingRow | undefined;

  if (!row) return null;
  const report = safeJsonParse<MonthlyClosingReport>(row.report_json, {} as MonthlyClosingReport);
  return [
    `Último fechamento mensal salvo (${report.monthLabel || row.month}): ${report.classificationLabel || row.classification.toUpperCase()}${row.status === 'revised' ? ` (Revisado v${row.revision_count + 1})` : ''}.`,
    `Receita recebida: ${formatBRL(report.receivedIncome)} | Despesas realizadas: ${formatBRL(report.realizedExpenses)} | Saldo efetivo: ${formatBRL(report.effectiveBalance)} | Reserva efetiva: ${formatBRL(report.effectiveReserveContribution)} (${(report.reserveIndicator?.achievedPercentOfIncome || 0).toFixed(1)}%).`,
    `Resumo: ${report.executiveSummary}`,
  ].join(' ');
}

/**
 * Background scheduler sweep: safely runs automatic closing for all users who have completed months
 * not yet closed, respecting each user's last recorded timezone (or America/Sao_Paulo default).
 */
export function runScheduledMonthlyClosingSweep(): void {
  try {
    const users = db
      .prepare(
        `SELECT u.id,
                (SELECT mc.user_timezone FROM monthly_closings mc WHERE mc.user_id = u.id ORDER BY mc.generated_at DESC LIMIT 1) AS last_tz
         FROM users u`,
      )
      .all() as Array<{ id: string; last_tz: string | null }>;

    for (const u of users) {
      try {
        runAutoClosingForUser(u.id, u.last_tz || DEFAULT_TIMEZONE);
      } catch (err) {
        console.warn(`Monthly auto-closing skipped for user ${u.id}:`, err);
      }
    }
  } catch (err) {
    console.warn('Scheduled monthly closing sweep warning:', err);
  }
}
