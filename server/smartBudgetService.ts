import crypto from 'node:crypto';
import { checkpointDb, db, withTransaction } from './db.ts';
import {
  ServiceError,
  ensureRecurringExpensesUpTo,
  ensureTransportSubcategories,
  getMonthlyPlanning,
  listCardDetails,
  listCategories,
  listExpenses,
  listIncomes,
  upsertMonthlyBudget,
} from './financeService.ts';
import { getOrCreateTransportProfile } from './transportService.ts';
import type {
  AssistantReserveAnalysis,
  SmartBudgetCategoryAllocation,
  SmartBudgetDecisionRecord,
  SmartBudgetDiagnosticSummary,
  SmartBudgetDistribution,
  TransportBudgetIntelligence,
} from '../src/types/finance.ts';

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

function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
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

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTH_NAMES_PT[(m || 1) - 1] || ym} de ${y}`;
}

function normalizeMonth(month?: string): string {
  if (month && /^\d{4}-\d{2}$/.test(month.trim())) {
    return month.trim();
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Distributes `pool` proportionally across items' `weight` using penny-exact
 * largest-remainder rounding so the sum NEVER exceeds `pool` or each item's `weight`.
 */
function distributeProportionallyCents(
  items: Array<{ id: string; weight: number }>,
  pool: number,
): Map<string, number> {
  const result = new Map<string, number>();
  const poolCents = Math.max(0, Math.floor(roundMoney(pool) * 100 + 1e-6));
  const validItems = items.filter((i) => i.weight > 0);
  if (poolCents <= 0 || validItems.length === 0) return result;

  const totalWeight = validItems.reduce((s, i) => s + i.weight, 0);
  if (totalWeight <= 0) return result;

  if (pool >= totalWeight - 0.0001) {
    for (const item of validItems) {
      result.set(item.id, roundMoney(item.weight));
    }
    return result;
  }

  const shares = validItems.map((item) => {
    const capCents = Math.round(roundMoney(item.weight) * 100);
    const exactCents = (poolCents * item.weight) / totalWeight;
    const baseCents = Math.min(capCents, Math.floor(exactCents));
    return {
      id: item.id,
      capCents,
      baseCents,
      fraction: exactCents - Math.floor(exactCents),
    };
  });

  let assigned = shares.reduce((s, sh) => s + sh.baseCents, 0);
  let leftover = poolCents - assigned;

  shares.sort((a, b) => b.fraction - a.fraction);
  for (const sh of shares) {
    if (leftover <= 0) break;
    if (sh.baseCents < sh.capCents) {
      sh.baseCents += 1;
      leftover -= 1;
      assigned += 1;
    }
  }

  for (const sh of shares) {
    result.set(sh.id, roundMoney(sh.baseCents / 100));
  }
  return result;
}

interface SmartBudgetDecisionRow {
  id: string;
  user_id: string;
  month: string;
  status: 'approved' | 'rejected';
  received_income_snapshot: number;
  reserve_amount: number;
  maintenance_provision: number;
  extraordinary_provision: number;
  allocations_json: string;
  notes: string;
  created_at: string;
}

function getLatestDecision(userId: string, month: string): SmartBudgetDecisionRecord | null {
  const row = db
    .prepare(
      `SELECT id, user_id, month, status, received_income_snapshot, reserve_amount,
              maintenance_provision, extraordinary_provision, allocations_json, notes, created_at
       FROM smart_budget_decisions
       WHERE user_id = ? AND month = ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .get(userId, month) as unknown as SmartBudgetDecisionRow | undefined;

  if (!row) return null;
  return {
    id: row.id,
    month: row.month,
    status: row.status,
    receivedIncomeSnapshot: roundMoney(row.received_income_snapshot),
    reserveAmount: roundMoney(row.reserve_amount),
    maintenanceProvision: roundMoney(row.maintenance_provision),
    extraordinaryProvision: roundMoney(row.extraordinary_provision),
    notes: row.notes || '',
    createdAt: row.created_at,
  };
}

export interface SmartBudgetContext {
  reserveAnalysis: AssistantReserveAnalysis;
  transport: TransportBudgetIntelligence;
}

export function buildSmartBudgetDistribution(
  userId: string,
  requestedMonth: string,
  ctx: SmartBudgetContext,
): SmartBudgetDistribution {
  const month = normalizeMonth(requestedMonth);
  const transportIds = ensureTransportSubcategories(userId);
  ensureRecurringExpensesUpTo(userId, month);

  const categories = listCategories(userId);
  const incomes = listIncomes(userId);
  const expenses = listExpenses(userId, month);
  const cardDetails = listCardDetails(userId);
  const budgets = getMonthlyPlanning(userId, month);

  const budgetMap = new Map(budgets.map((b) => [b.categoryId, b]));
  const catById = new Map(categories.map((c) => [c.id, c]));

  // Top-level expense categories only — subcategories (Financiamento, Combustível, Manutenção)
  // roll up into their parent (Transporte) so there is ZERO double-counting.
  const topLevelExpenseCategories = categories.filter(
    (c) => c.kind === 'expense' && !c.parentCategoryId,
  );

  // Map any category ID (including subcategories) to its top-level category ID
  const toTopLevelId = (categoryId: string): string => {
    const cat = catById.get(categoryId);
    if (!cat) return categoryId;
    if (cat.parentCategoryId && catById.has(cat.parentCategoryId)) {
      return cat.parentCategoryId;
    }
    return cat.id;
  };

  // ---------- 1. Strictly Effectively Received Income ONLY ----------
  const receivedIncomesMonth = incomes.filter(
    (inc) =>
      inc.status === 'recebido' &&
      (inc.effectiveDate || inc.receiveDate || '').slice(0, 7) === month,
  );
  const pendingIncomesMonth = incomes.filter(
    (inc) => inc.status === 'pendente' && (inc.receiveDate || '').slice(0, 7) === month,
  );

  const receivedIncomeMonth = roundMoney(
    receivedIncomesMonth.reduce((sum, inc) => sum + inc.amount, 0),
  );
  const pendingIncomeMonth = roundMoney(
    pendingIncomesMonth.reduce((sum, inc) => sum + inc.amount, 0),
  );
  const hasReceivedIncome = receivedIncomeMonth > 0;

  const pendingExcludedNote =
    pendingIncomeMonth > 0
      ? `${pendingIncomesMonth.length} receita(s) prevista(s)/pendente(s) somando ${formatBRL(pendingIncomeMonth)} foram excluídas da distribuição até o recebimento efetivo.`
      : 'Somente receitas efetivamente recebidas entram na distribuição; receitas previstas, pendentes ou canceladas não são tratadas como dinheiro disponível.';

  // ---------- 2. Per-Category Real Spending, Fixed Commitments & 3-Month History ----------
  const prev3Months = [addMonths(month, -3), addMonths(month, -2), addMonths(month, -1)];
  const prev3Set = new Set(prev3Months);

  const currentSpentByTop = new Map<string, number>();
  const fixedFromRecurringAndCardsByTop = new Map<string, number>();
  const nonFinancingFixedTransport = { amount: 0 };
  const prevMonthlyTotalsByTop = new Map<string, Map<string, number>>();

  const addHistoryPoint = (topId: string, ym: string, amount: number) => {
    let mMap = prevMonthlyTotalsByTop.get(topId);
    if (!mMap) {
      mMap = new Map<string, number>();
      prevMonthlyTotalsByTop.set(topId, mMap);
    }
    mMap.set(ym, roundMoney((mMap.get(ym) || 0) + amount));
  };

  for (const exp of expenses) {
    const ym = (exp.dueDate || exp.date || '').slice(0, 7);
    const topId = toTopLevelId(exp.categoryId);
    if (ym === month) {
      currentSpentByTop.set(topId, roundMoney((currentSpentByTop.get(topId) || 0) + exp.amount));
      if (exp.recurrenceId) {
        fixedFromRecurringAndCardsByTop.set(
          topId,
          roundMoney((fixedFromRecurringAndCardsByTop.get(topId) || 0) + exp.amount),
        );
        if (topId === transportIds.parentId && exp.categoryId !== transportIds.financingId) {
          nonFinancingFixedTransport.amount = roundMoney(
            nonFinancingFixedTransport.amount + exp.amount,
          );
        }
      }
    } else if (prev3Set.has(ym)) {
      addHistoryPoint(topId, ym, exp.amount);
    }
  }

  for (const inst of cardDetails.installments) {
    const ym = inst.competence;
    const topId = toTopLevelId(inst.categoryId);
    if (ym === month) {
      currentSpentByTop.set(topId, roundMoney((currentSpentByTop.get(topId) || 0) + inst.amount));
      // Card installments already contracted for the month are fixed commitments
      fixedFromRecurringAndCardsByTop.set(
        topId,
        roundMoney((fixedFromRecurringAndCardsByTop.get(topId) || 0) + inst.amount),
      );
      if (topId === transportIds.parentId && inst.categoryId !== transportIds.financingId) {
        nonFinancingFixedTransport.amount = roundMoney(
          nonFinancingFixedTransport.amount + inst.amount,
        );
      }
    } else if (prev3Set.has(ym)) {
      addHistoryPoint(topId, ym, inst.amount);
    }
  }

  interface CategoryWorkItem {
    categoryId: string;
    categoryName: string;
    categoryColor: string;
    isEssential: boolean;
    systemCode: string | null;
    isTransportRoot: boolean;
    fixedAndRecurringAmount: number;
    currentMonthSpent: number;
    historicalAvg3m: number;
    monthsWithHistory: number;
    currentApprovedLimit: number;
    hasSufficientHistory: boolean;
    isContractualProtected: boolean;
    targetLimit: number;
    extraVariableNeed: number;
    recommendedLimit: number;
  }

  const workItems: CategoryWorkItem[] = topLevelExpenseCategories.map((cat) => {
    const isTransportRoot = cat.id === transportIds.parentId || cat.systemCode === 'transport_root';
    const currentMonthSpent = roundMoney(currentSpentByTop.get(cat.id) || 0);
    const histMap = prevMonthlyTotalsByTop.get(cat.id);
    const activeHistValues = histMap
      ? Array.from(histMap.values()).filter((v) => v > 0)
      : [];
    const monthsWithHistory = activeHistValues.length;
    const historicalAvg3m =
      monthsWithHistory > 0
        ? roundMoney(activeHistValues.reduce((s, v) => s + v, 0) / monthsWithHistory)
        : 0;

    let fixedAndRecurringAmount = roundMoney(fixedFromRecurringAndCardsByTop.get(cat.id) || 0);
    let currentApprovedLimit = roundMoney(budgetMap.get(cat.id)?.limitAmount || 0);

    if (isTransportRoot) {
      // Exact contractual financing + any non-financing recurring/card fixed transport items (no double-counting)
      const transportFixedFromEngine = roundMoney(ctx.transport.totals.fixedVehicleCosts);
      fixedAndRecurringAmount = roundMoney(
        Math.max(
          fixedAndRecurringAmount,
          roundMoney(transportFixedFromEngine + nonFinancingFixedTransport.amount),
        ),
      );

      // If parent budget isn't set directly but user approved subcategories, reflect their sum without double-counting
      if (currentApprovedLimit <= 0 && ctx.transport.hasConfiguredSubcategoryLimits) {
        currentApprovedLimit = roundMoney(
          ctx.transport.subcategories.financing.configuredLimit +
            ctx.transport.subcategories.fuel.configuredLimit +
            ctx.transport.subcategories.maintenance.configuredLimit,
        );
      }
    }

    const isContractualProtected =
      (isTransportRoot && ctx.transport.totals.fixedVehicleCosts > 0) ||
      fixedAndRecurringAmount > 0;

    const hasSufficientHistory =
      isTransportRoot ||
      fixedAndRecurringAmount > 0 ||
      currentMonthSpent > 0 ||
      historicalAvg3m > 0 ||
      currentApprovedLimit > 0;

    let targetLimit = 0;
    if (hasSufficientHistory) {
      if (isTransportRoot) {
        if (ctx.transport.hasConfiguredSubcategoryLimits && currentApprovedLimit > 0) {
          targetLimit = roundMoney(
            Math.max(fixedAndRecurringAmount, currentApprovedLimit, currentMonthSpent),
          );
        } else {
          // Preserve R$ 1.650,00 (or user's Transport total reference) until user approves subcategory split
          targetLimit = roundMoney(
            Math.max(
              fixedAndRecurringAmount,
              ctx.transport.totalBudgetReference,
              currentMonthSpent,
            ),
          );
        }
      } else {
        const histWithBuffer = historicalAvg3m > 0 ? roundMoney(historicalAvg3m * 1.05) : 0;
        targetLimit = roundMoney(
          Math.max(fixedAndRecurringAmount, histWithBuffer, currentMonthSpent, currentApprovedLimit),
        );
      }
    }

    const extraVariableNeed = roundMoney(Math.max(0, targetLimit - fixedAndRecurringAmount));

    return {
      categoryId: cat.id,
      categoryName: cat.name,
      categoryColor: cat.color,
      isEssential: Boolean(cat.isEssential),
      systemCode: cat.systemCode || null,
      isTransportRoot,
      fixedAndRecurringAmount,
      currentMonthSpent,
      historicalAvg3m,
      monthsWithHistory,
      currentApprovedLimit,
      hasSufficientHistory,
      isContractualProtected,
      targetLimit,
      extraVariableNeed,
      recommendedLimit: 0,
    };
  });

  // ---------- 3. Strict Conservation Global Allocation Engine ----------
  const totalFixedCommitments = roundMoney(
    workItems.reduce((s, w) => s + w.fixedAndRecurringAmount, 0),
  );

  const mainReservePercent = ctx.reserveAnalysis.percentTarget || 10;
  const mainReserveReferenceMonth = roundMoney(receivedIncomeMonth * (mainReservePercent / 100));
  const mainReserveReference3m = roundMoney(ctx.reserveAnalysis.referenceMonthlyContribution);

  let mainReserveRecommended = 0;
  let maintenanceProvisionRecommended = 0;
  let extraordinaryProvisionRecommended = 0;
  let isIncomeSufficient = true;
  let deficitAmount = 0;

  if (!hasReceivedIncome) {
    // No received income yet: do not distribute pending/expected money
    isIncomeSufficient = totalFixedCommitments <= 0;
    deficitAmount = roundMoney(totalFixedCommitments);
    mainReserveRecommended = 0;
    maintenanceProvisionRecommended = 0;
    extraordinaryProvisionRecommended = 0;
    for (const w of workItems) {
      w.recommendedLimit = 0;
    }
  } else if (receivedIncomeMonth < totalFixedCommitments) {
    // Partial/insufficient received income: cover fixed commitments up to available received income
    // WITHOUT recommending automatic cuts on contractual commitments, and flag exact deficit!
    isIncomeSufficient = false;
    deficitAmount = roundMoney(totalFixedCommitments - receivedIncomeMonth);
    mainReserveRecommended = 0;
    maintenanceProvisionRecommended = 0;
    extraordinaryProvisionRecommended = 0;

    const fixedAlloc = distributeProportionallyCents(
      workItems
        .filter((w) => w.fixedAndRecurringAmount > 0)
        .map((w) => ({ id: w.categoryId, weight: w.fixedAndRecurringAmount })),
      receivedIncomeMonth,
    );
    for (const w of workItems) {
      w.recommendedLimit = roundMoney(fixedAlloc.get(w.categoryId) || 0);
    }
  } else {
    // Received income covers fixed commitments!
    isIncomeSufficient = true;
    deficitAmount = 0;

    // Priority 1: Preserve 100% of fixed & recurring commitments
    for (const w of workItems) {
      w.recommendedLimit = w.fixedAndRecurringAmount;
    }
    let remaining = roundMoney(receivedIncomeMonth - totalFixedCommitments);

    // Priority 2: Main Financial Reserve (10% ref. on effectively received income)
    mainReserveRecommended = roundMoney(Math.min(mainReserveReferenceMonth, remaining));
    remaining = roundMoney(remaining - mainReserveRecommended);

    // Priority 3: Separated Provisions (NOT realized expenses, tracked as planning commitments)
    const configuredMaintProv = roundMoney(
      Math.max(0, ctx.transport.subcategories.maintenance.monthlyProvision),
    );
    const hasVehicleActivity =
      ctx.transport.totals.totalRealizedAndPendingVehicleCost > 0 ||
      ctx.transport.subcategories.maintenance.realizedLast6MonthsTotal > 0;
    const maintProvTarget =
      configuredMaintProv > 0
        ? configuredMaintProv
        : hasVehicleActivity
          ? roundMoney(ctx.transport.subcategories.maintenance.suggestedMonthlyProvision)
          : 0;

    maintenanceProvisionRecommended = roundMoney(Math.min(maintProvTarget, remaining));
    remaining = roundMoney(remaining - maintenanceProvisionRecommended);

    const configuredExtraProv = roundMoney(
      Math.max(0, ctx.transport.provisions.extraordinaryProvision.monthlyProvision),
    );
    const extraProvTarget =
      configuredExtraProv > 0
        ? configuredExtraProv
        : roundMoney(Math.min(300, receivedIncomeMonth * 0.03));

    extraordinaryProvisionRecommended = roundMoney(Math.min(extraProvTarget, remaining));
    remaining = roundMoney(remaining - extraordinaryProvisionRecommended);

    // Priority 4: Individualized Essential Categories Variable/Reference Budgets
    if (remaining > 0) {
      const essentialExtras = workItems
        .filter((w) => w.hasSufficientHistory && w.isEssential && w.extraVariableNeed > 0)
        .map((w) => ({ id: w.categoryId, weight: w.extraVariableNeed }));
      const essAlloc = distributeProportionallyCents(essentialExtras, remaining);
      let essUsed = 0;
      for (const w of workItems) {
        const add = essAlloc.get(w.categoryId) || 0;
        if (add > 0) {
          w.recommendedLimit = roundMoney(w.recommendedLimit + add);
          essUsed = roundMoney(essUsed + add);
        }
      }
      remaining = roundMoney(Math.max(0, remaining - essUsed));
    }

    // Priority 5: Individualized Non-Essential Categories Variable Budgets
    if (remaining > 0) {
      const nonEssentialExtras = workItems
        .filter((w) => w.hasSufficientHistory && !w.isEssential && w.extraVariableNeed > 0)
        .map((w) => ({ id: w.categoryId, weight: w.extraVariableNeed }));
      const nonEssAlloc = distributeProportionallyCents(nonEssentialExtras, remaining);
      let nonEssUsed = 0;
      for (const w of workItems) {
        const add = nonEssAlloc.get(w.categoryId) || 0;
        if (add > 0) {
          w.recommendedLimit = roundMoney(w.recommendedLimit + add);
          nonEssUsed = roundMoney(nonEssUsed + add);
        }
      }
      remaining = roundMoney(Math.max(0, remaining - nonEssUsed));
    }

    // Categories with hasSufficientHistory === false remain at recommendedLimit = 0 (NO arbitrary split!)
  }

  // ---------- 4. Build Per-Category Allocations & Justifications ----------
  const allocations: SmartBudgetCategoryAllocation[] = workItems.map((w) => {
    const needsUserEvaluation = !w.hasSufficientHistory;
    let nature: SmartBudgetCategoryAllocation['nature'] = 'variable';
    if (needsUserEvaluation) {
      nature = 'needs_evaluation';
    } else if (w.fixedAndRecurringAmount > 0 && w.extraVariableNeed <= 0.01 && w.currentMonthSpent <= w.fixedAndRecurringAmount + 0.01) {
      nature = 'fixed';
    } else if (w.fixedAndRecurringAmount > 0) {
      nature = 'mixed';
    } else {
      nature = 'variable';
    }

    const sharePercent =
      receivedIncomeMonth > 0
        ? roundMoney((w.recommendedLimit / receivedIncomeMonth) * 100)
        : 0;

    let pressureLevel: SmartBudgetCategoryAllocation['pressureLevel'] = 'none';
    if (w.recommendedLimit > 0 || w.fixedAndRecurringAmount > 0) {
      const effectiveRef = Math.max(w.recommendedLimit, w.fixedAndRecurringAmount);
      const effectiveShare =
        receivedIncomeMonth > 0 ? (effectiveRef / receivedIncomeMonth) * 100 : 0;
      if (
        effectiveShare >= 25 ||
        (w.recommendedLimit > 0 && w.currentMonthSpent > w.recommendedLimit) ||
        (!isIncomeSufficient && w.fixedAndRecurringAmount > 0)
      ) {
        pressureLevel = 'high';
      } else if (effectiveShare >= 15 || (w.recommendedLimit > 0 && w.currentMonthSpent >= w.recommendedLimit * 0.8)) {
        pressureLevel = 'moderate';
      } else {
        pressureLevel = 'low';
      }
    }

    let justification = '';
    if (!hasReceivedIncome) {
      if (w.fixedAndRecurringAmount > 0) {
        justification = `Compromisso fixo/recorrente de ${formatBRL(w.fixedAndRecurringAmount)} identificado, aguardando receita efetivamente recebida para cobertura.`;
      } else if (w.isTransportRoot) {
        justification = `Referência de Transporte mantida em ${formatBRL(ctx.transport.totalBudgetReference)} (sem divisão automática das subcategorias). Aguardando receita recebida no mês.`;
      } else if (needsUserEvaluation) {
        justification = 'Sem histórico suficiente nesta categoria. Nenhum valor arbitrário foi atribuído — avalie e defina se precisar após receber sua receita.';
      } else {
        justification = `Histórico/uso identificado (${formatBRL(Math.max(w.historicalAvg3m, w.currentMonthSpent))}), aguardando confirmação de receita recebida.`;
      }
    } else if (!isIncomeSufficient) {
      if (w.fixedAndRecurringAmount > 0) {
        const uncovered = roundMoney(Math.max(0, w.fixedAndRecurringAmount - w.recommendedLimit));
        justification = `Compromisso fixo contratual de ${formatBRL(w.fixedAndRecurringAmount)} preservado sem corte automático. A receita recebida parcial cobre ${formatBRL(w.recommendedLimit)} (faltam ${formatBRL(uncovered)}).`;
      } else if (needsUserEvaluation) {
        justification = 'Sem histórico suficiente e com receita parcial abaixo dos compromissos fixos. Nenhum valor arbitrário foi alocado.';
      } else {
        justification = 'Priorizada a cobertura dos compromissos fixos primeiro porque a receita efetivamente recebida ainda é inferior às obrigações fixas.';
      }
    } else if (needsUserEvaluation) {
      justification = 'Sem histórico suficiente nos últimos 3 meses nem limite anterior. Nenhum valor arbitrário foi atribuído — avalie se deseja definir um teto manual antes de aprovar.';
    } else if (w.isTransportRoot) {
      const fin = ctx.transport.totals.fixedVehicleCosts;
      const fuel = ctx.transport.subcategories.fuel.currentMonthAmount;
      const maint = ctx.transport.subcategories.maintenance.realizedCurrentMonth;
      if (ctx.transport.hasConfiguredSubcategoryLimits) {
        justification = `Transporte consolidado (Financiamento fixo ${formatBRL(fin)}, Combustível ${formatBRL(fuel)}, Manutenção realizada ${formatBRL(maint)}) respeitando os limites aprovados das subcategorias sem duplicidade.`;
      } else if (w.recommendedLimit < ctx.transport.totalBudgetReference) {
        justification = `Referência de Transporte de ${formatBRL(ctx.transport.totalBudgetReference)} ajustada para ${formatBRL(w.recommendedLimit)} para caber na receita recebida (preservando financiamento fixo de ${formatBRL(fin)} sem corte automático e sem dividir subcategorias automaticamente).`;
      } else {
        justification = `Mantida a referência de ${formatBRL(ctx.transport.totalBudgetReference)} para Transporte (Financiamento fixo ${formatBRL(fin)}, Combustível ${formatBRL(fuel)}, Manutenção ${formatBRL(maint)}), sem divisão automática entre subcategorias até aprovação.`;
      }
    } else if (w.fixedAndRecurringAmount > 0 && w.recommendedLimit > w.fixedAndRecurringAmount) {
      const variablePart = roundMoney(w.recommendedLimit - w.fixedAndRecurringAmount);
      justification = `Inclui ${formatBRL(w.fixedAndRecurringAmount)} em compromissos fixos/recorrentes preservados + ${formatBRL(variablePart)} de margem variável baseada no histórico (${w.monthsWithHistory > 0 ? `média 3m: ${formatBRL(w.historicalAvg3m)}` : `gasto atual: ${formatBRL(w.currentMonthSpent)}`}).`;
    } else if (w.fixedAndRecurringAmount > 0) {
      justification = `Compromisso fixo/recorrente de ${formatBRL(w.fixedAndRecurringAmount)} integralmente preservado antes da distribuição do saldo variável.`;
    } else if (w.recommendedLimit < w.targetLimit - 0.5) {
      justification = `Necessidade estimada de ${formatBRL(w.targetLimit)} (${w.monthsWithHistory > 0 ? `média 3m: ${formatBRL(w.historicalAvg3m)}` : `gasto no mês: ${formatBRL(w.currentMonthSpent)}`}), ajustada para ${formatBRL(w.recommendedLimit)} para respeitar a receita efetivamente recebida.`;
    } else if (w.monthsWithHistory > 0) {
      justification = `Limite individualizado calculado a partir da média real dos últimos ${w.monthsWithHistory} mês(es) (${formatBRL(w.historicalAvg3m)}) e do uso no mês (${formatBRL(w.currentMonthSpent)}).`;
    } else if (w.currentMonthSpent > 0) {
      justification = `Baseado nos gastos reais já registrados neste mês (${formatBRL(w.currentMonthSpent)}).`;
    } else {
      justification = `Mantido conforme limite anteriormente configurado pelo usuário (${formatBRL(w.currentApprovedLimit)}).`;
    }

    return {
      categoryId: w.categoryId,
      categoryName: w.categoryName,
      categoryColor: w.categoryColor,
      isEssential: w.isEssential,
      systemCode: w.systemCode,
      nature,
      fixedAndRecurringAmount: w.fixedAndRecurringAmount,
      currentMonthSpent: w.currentMonthSpent,
      historicalAvg3m: w.historicalAvg3m,
      monthsWithHistory: w.monthsWithHistory,
      currentApprovedLimit: w.currentApprovedLimit,
      recommendedLimit: roundMoney(w.recommendedLimit),
      shareOfReceivedIncomePercent: sharePercent,
      pressureLevel,
      hasSufficientHistory: w.hasSufficientHistory,
      needsUserEvaluation,
      isContractualProtected: w.isContractualProtected,
      justification,
      ...(w.isTransportRoot
        ? {
            transportSubcategoriesSummary: {
              totalReference: ctx.transport.totalBudgetReference,
              autoSplitApplied: false as const,
              financingFixed: ctx.transport.totals.fixedVehicleCosts,
              fuelVariable: ctx.transport.subcategories.fuel.currentMonthAmount,
              maintenanceRealized: ctx.transport.subcategories.maintenance.realizedCurrentMonth,
              maintenanceProvision: maintenanceProvisionRecommended,
              subcategoriesApproved: ctx.transport.hasConfiguredSubcategoryLimits,
            },
          }
        : {}),
    };
  });

  // Sort clearly: allocated categories desc, then fixed commitments desc, then alphabetical
  allocations.sort((a, b) => {
    if (b.recommendedLimit !== a.recommendedLimit) return b.recommendedLimit - a.recommendedLimit;
    if (b.fixedAndRecurringAmount !== a.fixedAndRecurringAmount) {
      return b.fixedAndRecurringAmount - a.fixedAndRecurringAmount;
    }
    return a.categoryName.localeCompare(b.categoryName, 'pt-BR');
  });

  // ---------- 5. Global Totals & Conservation Check ----------
  const totalCategoriesRecommended = roundMoney(
    allocations.reduce((s, a) => s + a.recommendedLimit, 0),
  );
  const totalReserveAndProvisions = roundMoney(
    mainReserveRecommended + maintenanceProvisionRecommended + extraordinaryProvisionRecommended,
  );
  const totalAllocated = roundMoney(totalCategoriesRecommended + totalReserveAndProvisions);
  const plannedRemainingBalance = roundMoney(receivedIncomeMonth - totalAllocated);
  const withinAvailableIncome = totalAllocated <= roundMoney(receivedIncomeMonth + 0.01);

  // ---------- 6. Financial Diagnostic (NEVER classify all remaining balance as free spending money) ----------
  const categoriesNeedingEvaluation = allocations
    .filter((a) => a.needsUserEvaluation)
    .map((a) => a.categoryName);

  const pressuredCategories = allocations
    .filter((a) => a.pressureLevel === 'high' || (a.pressureLevel === 'moderate' && a.shareOfReceivedIncomePercent >= 18))
    .slice(0, 4)
    .map((a) => ({
      categoryId: a.categoryId,
      categoryName: a.categoryName,
      recommendedLimit: a.recommendedLimit,
      sharePercent: a.shareOfReceivedIncomePercent,
      reason:
        !isIncomeSufficient && a.fixedAndRecurringAmount > 0
          ? `Compromisso fixo de ${formatBRL(a.fixedAndRecurringAmount)} pressiona a receita parcial recebida.`
          : a.currentMonthSpent > a.recommendedLimit && a.recommendedLimit > 0
            ? `Gasto atual (${formatBRL(a.currentMonthSpent)}) já ultrapassa o limite sugerido (${formatBRL(a.recommendedLimit)}).`
            : `Representa ${a.shareOfReceivedIncomePercent.toFixed(1)}% da receita efetivamente recebida.`,
    }));

  const variableBudgetsTotal = roundMoney(
    allocations.reduce(
      (s, a) => s + Math.max(0, roundMoney(a.recommendedLimit - Math.min(a.recommendedLimit, a.fixedAndRecurringAmount))),
      0,
    ),
  );

  // Safeguard: NEVER classify 100% of plannedRemainingBalance as free money to spend
  let safetyMarginRetained = 0;
  let strictlyDiscretionaryAvailable = 0;
  let remainingBalanceNote = '';

  if (plannedRemainingBalance > 0) {
    if (plannedRemainingBalance <= 100) {
      safetyMarginRetained = plannedRemainingBalance;
      strictlyDiscretionaryAvailable = 0;
      remainingBalanceNote = `O saldo planejado restante (${formatBRL(plannedRemainingBalance)}) foi mantido integralmente como margem de segurança — não o considere dinheiro livre para gastar.`;
    } else {
      const retentionRatio = categoriesNeedingEvaluation.length > 0 ? 0.5 : 0.35;
      safetyMarginRetained = roundMoney(plannedRemainingBalance * retentionRatio);
      strictlyDiscretionaryAvailable = roundMoney(
        Math.max(0, plannedRemainingBalance - safetyMarginRetained),
      );
      remainingBalanceNote = `O saldo planejado restante de ${formatBRL(plannedRemainingBalance)} NÃO é todo dinheiro livre para gastar: retemos ${formatBRL(safetyMarginRetained)} (${Math.round(retentionRatio * 100)}%) como margem de segurança${
        categoriesNeedingEvaluation.length > 0
          ? ` (incluindo folga para ${categoriesNeedingEvaluation.length} categoria(s) ainda em avaliação)`
          : ' para oscilações variáveis'
      }, deixando no máximo ${formatBRL(strictlyDiscretionaryAvailable)} de espaço realmente discricionário.`;
    }
  } else {
    remainingBalanceNote = hasReceivedIncome
      ? 'Toda a receita efetivamente recebida está comprometida entre reserva, provisões e orçamentos das categorias. Não há sobra discricionária adicional neste mês.'
      : 'Sem receita efetivamente recebida neste mês, não há saldo disponível para distribuição nem espaço discricionário.';
  }

  let sufficiencyExplanation = '';
  if (!hasReceivedIncome) {
    if (pendingIncomeMonth > 0) {
      sufficiencyExplanation = `Ainda não há receita efetivamente recebida em ${formatMonthLabel(month)}. Há ${formatBRL(pendingIncomeMonth)} em receita(s) pendente(s) que permanecem fora da distribuição até confirmação.${
        totalFixedCommitments > 0
          ? ` Compromissos fixos identificados no mês: ${formatBRL(totalFixedCommitments)}.`
          : ''
      }`;
    } else {
      sufficiencyExplanation = `Nenhuma receita efetivamente recebida foi registrada em ${formatMonthLabel(month)}. Assim que uma receita for marcada como recebida, a proposta global será recalculada automaticamente.`;
    }
  } else if (!isIncomeSufficient) {
    sufficiencyExplanation = `A receita efetivamente recebida (${formatBRL(receivedIncomeMonth)}) ainda NÃO cobre todos os compromissos fixos do mês (${formatBRL(totalFixedCommitments)}), gerando um déficit de ${formatBRL(deficitAmount)}. Reserva e provisões foram pausadas temporariamente até nova entrada confirmada.`;
  } else {
    sufficiencyExplanation = `A receita efetivamente recebida (${formatBRL(receivedIncomeMonth)}) cobre integralmente os ${formatBRL(totalFixedCommitments)} de compromissos fixos, permite reservar ${formatBRL(mainReserveRecommended)} para a reserva principal e separar ${formatBRL(roundMoney(maintenanceProvisionRecommended + extraordinaryProvisionRecommended))} em provisões, alocando ${formatBRL(totalCategoriesRecommended)} nas categorias com histórico.`;
  }

  const balanceAdjustments: string[] = [];
  if (!hasReceivedIncome && pendingIncomeMonth > 0) {
    balanceAdjustments.push(
      `Confirme o recebimento das receitas pendentes (${formatBRL(pendingIncomeMonth)}) assim que o dinheiro cair na conta para liberar a distribuição completa.`,
    );
  }
  if (!isIncomeSufficient && hasReceivedIncome) {
    balanceAdjustments.push(
      `Priorize quitar os compromissos essenciais e aguarde ${formatBRL(deficitAmount)} em novas receitas efetivamente recebidas antes de assumir gastos variáveis.`,
    );
  }
  if (hasReceivedIncome && mainReserveRecommended < mainReserveReferenceMonth) {
    const gap = roundMoney(mainReserveReferenceMonth - mainReserveRecommended);
    balanceAdjustments.push(
      `Sua reserva principal recebeu ${formatBRL(mainReserveRecommended)} contra a referência de ${mainReservePercent}% (${formatBRL(mainReserveReferenceMonth)}). Reduzir despesas variáveis não essenciais pode recompor os ${formatBRL(gap)} restantes.`,
    );
  }
  if (pressuredCategories.length > 0) {
    const top = pressuredCategories[0];
    balanceAdjustments.push(
      `Monitore "${top.categoryName}" (${top.sharePercent.toFixed(0)}% da receita recebida), avaliando apenas itens variáveis sem cortar compromissos contratuais fixos.`,
    );
  }
  if (categoriesNeedingEvaluation.length > 0 && hasReceivedIncome) {
    balanceAdjustments.push(
      `Revise as ${categoriesNeedingEvaluation.length} categoria(s) sem histórico suficiente (${categoriesNeedingEvaluation.slice(0, 4).join(', ')}${categoriesNeedingEvaluation.length > 4 ? ' e outras' : ''}) — você pode definir limites manuais antes de aprovar ou mantê-las em R$ 0,00.`,
    );
  }
  if (balanceAdjustments.length === 0 && hasReceivedIncome) {
    balanceAdjustments.push(
      'Distribuição equilibrada: revise os tetos sugeridos e aprove para ativar o acompanhamento mensal em todas as categorias.',
    );
  }

  const diagnostic: SmartBudgetDiagnosticSummary = {
    isIncomeSufficient,
    deficitAmount,
    sufficiencyExplanation,
    reservedTotal: totalReserveAndProvisions,
    committedTotal: totalCategoriesRecommended,
    fixedCommitmentsTotal: totalFixedCommitments,
    variableBudgetsTotal,
    plannedRemainingBalance,
    safetyMarginRetained,
    strictlyDiscretionaryAvailable,
    remainingBalanceNote,
    pressuredCategories,
    categoriesNeedingEvaluation,
    balanceAdjustments,
  };

  // ---------- 7. Proposal Status vs Latest User Decision ----------
  const latestDecision = getLatestDecision(userId, month);
  let proposalStatus: SmartBudgetDistribution['proposalStatus'] = 'pending_approval';
  if (!hasReceivedIncome) {
    proposalStatus = 'awaiting_income';
  } else if (!latestDecision) {
    proposalStatus = 'pending_approval';
  } else if (Math.abs(latestDecision.receivedIncomeSnapshot - receivedIncomeMonth) >= 0.01) {
    // New income received, edited, cancelled, or reversed since last user approval/rejection!
    proposalStatus = 'needs_review';
  } else {
    proposalStatus = latestDecision.status;
  }

  return {
    month,
    monthLabel: formatMonthLabel(month),
    assistedMode: true,
    proposalStatus,
    hasReceivedIncome,
    incomeSummary: {
      receivedIncomeMonth,
      receivedIncomesCount: receivedIncomesMonth.length,
      pendingIncomeMonth,
      pendingIncomesCount: pendingIncomesMonth.length,
      averageMonthlyIncome3m: ctx.reserveAnalysis.averageMonthlyIncome3m,
      lastThreeMonthsIncomeTotal: ctx.reserveAnalysis.lastThreeMonthsIncomeTotal,
      pendingExcludedNote,
    },
    reserveAndProvisions: {
      mainReservePercent,
      mainReserveReferenceMonth,
      mainReserveReference3m,
      mainReserveRecommended,
      maintenanceProvisionRecommended,
      extraordinaryProvisionRecommended,
      totalReserveAndProvisions,
      provisionsExcludedFromExpensesNote:
        'Reserva financeira principal (10%), provisão preventiva de manutenção do veículo e provisão para despesas extraordinárias permanecem separadas e NÃO são contabilizadas como despesas realizadas.',
    },
    categories: allocations,
    totals: {
      receivedIncomeMonth,
      totalFixedCommitments,
      totalCategoriesRecommended,
      totalReserveAndProvisions,
      totalAllocated,
      plannedRemainingBalance,
      withinAvailableIncome,
    },
    diagnostic,
    latestDecision,
    transport: ctx.transport,
    provisions: ctx.transport.provisions,
  };
}

// ---------- Assisted Mode Approval & Rejection (Explicit User Confirmation Mandatory) ----------

export interface ApproveSmartBudgetInput {
  month?: string;
  confirmed: boolean;
  reserveAmount: number;
  maintenanceProvision?: number;
  extraordinaryProvision?: number;
  allocations: Array<{
    categoryId: string;
    limitAmount: number;
  }>;
  notes?: string;
}

export function approveSmartBudgetDistribution(
  userId: string,
  input: ApproveSmartBudgetInput,
): SmartBudgetDecisionRecord {
  if (input.confirmed !== true) {
    throw new ServiceError(
      'Modo assistido ativo: nenhum limite orçamentário pode ser alterado sem aprovação explícita do usuário.',
      400,
    );
  }

  const month = normalizeMonth(input.month);
  ensureTransportSubcategories(userId);
  const categories = listCategories(userId);
  const topLevelMap = new Map(
    categories
      .filter((c) => c.kind === 'expense' && !c.parentCategoryId)
      .map((c) => [c.id, c]),
  );

  // Compute current effectively received income for strict conservation check
  const incomes = listIncomes(userId);
  const receivedIncomeMonth = roundMoney(
    incomes
      .filter(
        (inc) =>
          inc.status === 'recebido' &&
          (inc.effectiveDate || inc.receiveDate || '').slice(0, 7) === month,
      )
      .reduce((s, inc) => s + inc.amount, 0),
  );

  if (receivedIncomeMonth <= 0) {
    throw new ServiceError(
      'Não há receita efetivamente recebida neste mês para aprovar a distribuição. Receitas previstas ou pendentes não podem ser distribuídas.',
      400,
    );
  }

  if (!Array.isArray(input.allocations) || input.allocations.length === 0) {
    throw new ServiceError('Informe ao menos uma categoria na proposta de distribuição.', 400);
  }

  const reserveAmount = roundMoney(Number(input.reserveAmount));
  const maintenanceProvision =
    input.maintenanceProvision !== undefined
      ? roundMoney(Number(input.maintenanceProvision))
      : 0;
  const extraordinaryProvision =
    input.extraordinaryProvision !== undefined
      ? roundMoney(Number(input.extraordinaryProvision))
      : 0;

  if (
    !Number.isFinite(reserveAmount) ||
    reserveAmount < 0 ||
    !Number.isFinite(maintenanceProvision) ||
    maintenanceProvision < 0 ||
    !Number.isFinite(extraordinaryProvision) ||
    extraordinaryProvision < 0
  ) {
    throw new ServiceError('Valores de reserva e provisões devem ser maiores ou iguais a zero.', 400);
  }

  const seenCategoryIds = new Set<string>();
  const normalizedAllocations: Array<{ categoryId: string; limitAmount: number }> = [];

  for (const item of input.allocations) {
    const cid = String(item?.categoryId || '').trim();
    if (!cid || !topLevelMap.has(cid)) {
      throw new ServiceError(
        'Categoria inválida ou subcategoria informada diretamente na distribuição global (subcategorias de Transporte são gerenciadas sem duplicidade pelo painel de Transporte).',
        400,
      );
    }
    if (seenCategoryIds.has(cid)) {
      throw new ServiceError('Categoria duplicada na proposta de distribuição.', 400);
    }
    seenCategoryIds.add(cid);

    const limitAmount = roundMoney(Number(item.limitAmount));
    if (!Number.isFinite(limitAmount) || limitAmount < 0) {
      throw new ServiceError('Os limites por categoria devem ser maiores ou iguais a zero.', 400);
    }
    normalizedAllocations.push({ categoryId: cid, limitAmount });
  }

  const totalCategories = roundMoney(
    normalizedAllocations.reduce((s, a) => s + a.limitAmount, 0),
  );
  const totalAll = roundMoney(
    reserveAmount + maintenanceProvision + extraordinaryProvision + totalCategories,
  );

  if (totalAll > roundMoney(receivedIncomeMonth + 0.01)) {
    throw new ServiceError(
      `A soma da distribuição (${formatBRL(totalAll)} = reserva + provisões + categorias) ultrapassa a receita efetivamente recebida no mês (${formatBRL(receivedIncomeMonth)}). Ajuste os valores antes de aprovar.`,
      400,
    );
  }

  const decisionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const notes = String(input.notes || '').trim().slice(0, 300);

  // Ensure transport profile exists before updating provisions
  getOrCreateTransportProfile(userId);

  withTransaction(() => {
    // 1. Update ONLY monthly_budgets (NEVER duplicates incomes/expenses/movements!)
    for (const alloc of normalizedAllocations) {
      upsertMonthlyBudget(userId, {
        categoryId: alloc.categoryId,
        month,
        limitAmount: alloc.limitAmount,
      });
    }

    // 2. Sync separated monthly provisions (without touching realized expenses or Transport subcategory split)
    if (input.maintenanceProvision !== undefined || input.extraordinaryProvision !== undefined) {
      const currentProf = getOrCreateTransportProfile(userId);
      const nextMaint =
        input.maintenanceProvision !== undefined
          ? maintenanceProvision
          : currentProf.maintenance_provision_monthly;
      const nextExtra =
        input.extraordinaryProvision !== undefined
          ? extraordinaryProvision
          : currentProf.extraordinary_provision_monthly;

      db.prepare(
        `UPDATE transport_budget_profiles
         SET maintenance_provision_monthly = ?,
             extraordinary_provision_monthly = ?,
             updated_at = ?
         WHERE user_id = ?`,
      ).run(nextMaint, nextExtra, now, userId);
    }

    // 3. Persist audit record of the user's explicit approval
    db.prepare(
      `INSERT INTO smart_budget_decisions
        (id, user_id, month, status, received_income_snapshot, reserve_amount,
         maintenance_provision, extraordinary_provision, allocations_json, notes, created_at)
       VALUES (?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      decisionId,
      userId,
      month,
      receivedIncomeMonth,
      reserveAmount,
      maintenanceProvision,
      extraordinaryProvision,
      JSON.stringify(normalizedAllocations),
      notes,
      now,
    );
  });

  checkpointDb('PASSIVE');

  return {
    id: decisionId,
    month,
    status: 'approved',
    receivedIncomeSnapshot: receivedIncomeMonth,
    reserveAmount,
    maintenanceProvision,
    extraordinaryProvision,
    notes,
    createdAt: now,
  };
}

export function rejectSmartBudgetDistribution(
  userId: string,
  input: { month?: string; confirmed: boolean; notes?: string },
): SmartBudgetDecisionRecord {
  if (input.confirmed !== true) {
    throw new ServiceError('Confirme explicitamente a rejeição da proposta.', 400);
  }

  const month = normalizeMonth(input.month);
  const incomes = listIncomes(userId);
  const receivedIncomeMonth = roundMoney(
    incomes
      .filter(
        (inc) =>
          inc.status === 'recebido' &&
          (inc.effectiveDate || inc.receiveDate || '').slice(0, 7) === month,
      )
      .reduce((s, inc) => s + inc.amount, 0),
  );

  const decisionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const notes = String(input.notes || '').trim().slice(0, 300);

  db.prepare(
    `INSERT INTO smart_budget_decisions
      (id, user_id, month, status, received_income_snapshot, reserve_amount,
       maintenance_provision, extraordinary_provision, allocations_json, notes, created_at)
     VALUES (?, ?, ?, 'rejected', ?, 0, 0, 0, '[]', ?, ?)`,
  ).run(decisionId, userId, month, receivedIncomeMonth, notes, now);

  checkpointDb('PASSIVE');

  return {
    id: decisionId,
    month,
    status: 'rejected',
    receivedIncomeSnapshot: receivedIncomeMonth,
    reserveAmount: 0,
    maintenanceProvision: 0,
    extraordinaryProvision: 0,
    notes,
    createdAt: now,
  };
}
