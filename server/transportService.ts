import { checkpointDb, db, withTransaction } from './db.ts';
import {
  ServiceError,
  ensureRecurringExpensesUpTo,
  ensureTransportSubcategories,
  getMonthlyPlanning,
  listCardDetails,
  listCategories,
  listExpenses,
  upsertMonthlyBudget,
} from './financeService.ts';
import type {
  AssistantAlert,
  AssistantReserveAnalysis,
  FinancialProvisionsSummary,
  TransportBudgetIntelligence,
  TransportDistributionProposal,
  TransportFuelMonthPoint,
  TransportSubcategoryCode,
} from '../src/types/finance.ts';

export const DEFAULT_TRANSPORT_BUDGET_REFERENCE = 1650;

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function formatBRLServer(value: number): string {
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
  return `${MONTH_NAMES_PT[(m || 1) - 1] || ym} de ${y}`;
}

function formatShortMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${SHORT_MONTHS_PT[(m || 1) - 1] || ym}/${String(y).slice(-2)}`;
}

interface TransportProfileRow {
  user_id: string;
  total_budget_reference: number;
  financing_monthly_amount: number | null;
  financing_due_day: number | null;
  financing_remaining_installments: number | null;
  financing_contract_notes: string;
  maintenance_provision_monthly: number;
  maintenance_provision_balance: number;
  extraordinary_provision_monthly: number;
  extraordinary_provision_balance: number;
  distribution_approved_at: string | null;
  updated_at: string;
}

export function getOrCreateTransportProfile(userId: string): TransportProfileRow {
  const existing = db
    .prepare('SELECT * FROM transport_budget_profiles WHERE user_id = ?')
    .get(userId) as TransportProfileRow | undefined;
  if (existing) return existing;

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO transport_budget_profiles
      (user_id, total_budget_reference, financing_monthly_amount, financing_due_day,
       financing_remaining_installments, financing_contract_notes,
       maintenance_provision_monthly, maintenance_provision_balance,
       extraordinary_provision_monthly, extraordinary_provision_balance,
       distribution_approved_at, updated_at)
     VALUES (?, ?, NULL, NULL, NULL, '', 0, 0, 0, 0, NULL, ?)`,
  ).run(userId, DEFAULT_TRANSPORT_BUDGET_REFERENCE, now);

  return db
    .prepare('SELECT * FROM transport_budget_profiles WHERE user_id = ?')
    .get(userId) as unknown as TransportProfileRow;
}

const FINANCING_KEYWORDS = [
  'financiamento',
  'parcela carro',
  'parcela moto',
  'parcela veiculo',
  'prestacao carro',
  'prestacao moto',
  'prestacao veiculo',
  'consorcio',
  'leasing',
  'bv financeira',
  'santander financ',
  'itau veic',
  'banco pan',
  'bradesco financ',
  'financiamento veiculo',
];

const FUEL_KEYWORDS = [
  'combustivel',
  'gasolina',
  'etanol',
  'alcool',
  'diesel',
  'gnv',
  'abastec',
  'posto',
  'shell',
  'ipiranga',
  'petrobras',
  'br mania',
];

const MAINTENANCE_KEYWORDS = [
  'manutencao',
  'revisao',
  'reparo',
  'pneu',
  'peca',
  'oficina',
  'mecanico',
  'mecanica',
  'troca de oleo',
  'oleo motor',
  'freio',
  'pastilha',
  'bateria',
  'alinhamento',
  'balanceamento',
  'funilaria',
  'borracharia',
  'autopeca',
  'filtro',
  'correia',
  'amortecedor',
];

function classifyTransportEntry(
  categoryId: string,
  description: string,
  notes: string,
  ids: { parentId: string; financingId: string; fuelId: string; maintenanceId: string },
): TransportSubcategoryCode | 'other' | null {
  if (categoryId === ids.financingId) return 'financing';
  if (categoryId === ids.fuelId) return 'fuel';
  if (categoryId === ids.maintenanceId) return 'maintenance';
  if (categoryId !== ids.parentId) return null;

  const text = normalizeText(`${description} ${notes}`);
  if (FINANCING_KEYWORDS.some((kw) => text.includes(kw))) return 'financing';
  if (FUEL_KEYWORDS.some((kw) => text.includes(kw))) return 'fuel';
  if (MAINTENANCE_KEYWORDS.some((kw) => text.includes(kw))) return 'maintenance';
  return 'other';
}

function inferRemainingInstallmentsFromText(text: string): number | null {
  const match = text.match(/\b(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/i);
  if (!match) return null;
  const current = Number(match[1]);
  const total = Number(match[2]);
  if (total >= 2 && total <= 96 && current >= 1 && current <= total) {
    return Math.max(0, total - current);
  }
  return null;
}

export interface TransportCalculationContext {
  reserveAnalysis: AssistantReserveAnalysis;
  referenceIncome: number;
  availableAfterObligations: number;
}

export function buildTransportIntelligence(
  userId: string,
  month: string,
  ctx: TransportCalculationContext,
): TransportBudgetIntelligence {
  const ids = ensureTransportSubcategories(userId);
  const profile = getOrCreateTransportProfile(userId);
  ensureRecurringExpensesUpTo(userId, month);

  const categories = listCategories(userId);
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const budgets = getMonthlyPlanning(userId, month);
  const budgetMap = new Map(budgets.map((b) => [b.categoryId, b]));
  const expenses = listExpenses(userId, month);
  const cardDetails = listCardDetails(userId);

  const parentBudget = budgetMap.get(ids.parentId)?.limitAmount || 0;
  const financingLimit = budgetMap.get(ids.financingId)?.limitAmount || 0;
  const fuelLimit = budgetMap.get(ids.fuelId)?.limitAmount || 0;
  const maintenanceLimit = budgetMap.get(ids.maintenanceId)?.limitAmount || 0;

  const totalBudgetReference = roundMoney(
    profile.total_budget_reference > 0
      ? profile.total_budget_reference
      : parentBudget > 0
        ? parentBudget
        : DEFAULT_TRANSPORT_BUDGET_REFERENCE,
  );

  // Build unified normalized list of transport transactions (expenses + card installments)
  interface NormalizedTransportTx {
    ym: string;
    bucket: TransportSubcategoryCode | 'other';
    amount: number;
    dueDate: string;
    description: string;
    remainingFromCard?: number | null;
  }

  const transportTxs: NormalizedTransportTx[] = [];
  for (const exp of expenses) {
    const bucket = classifyTransportEntry(exp.categoryId, exp.description, exp.notes || '', ids);
    if (!bucket) continue;
    const ym = (exp.dueDate || exp.date || '').slice(0, 7);
    transportTxs.push({
      ym,
      bucket,
      amount: roundMoney(exp.amount),
      dueDate: exp.dueDate || exp.date || '',
      description: exp.description || '',
    });
  }

  const purchaseMap = new Map(cardDetails.purchases.map((p) => [p.id, p]));
  for (const inst of cardDetails.installments) {
    const purchase = purchaseMap.get(inst.purchaseId);
    const desc = purchase?.description || inst.description || '';
    const bucket = classifyTransportEntry(inst.categoryId, desc, '', ids);
    if (!bucket) continue;
    const remainingFromCard =
      inst.totalInstallments && inst.installmentNumber
        ? Math.max(0, inst.totalInstallments - inst.installmentNumber)
        : null;
    transportTxs.push({
      ym: inst.competence,
      bucket,
      amount: roundMoney(inst.amount),
      dueDate: `${inst.competence}-01`,
      description: desc,
      remainingFromCard,
    });
  }

  const last3Months = [addMonths(month, -2), addMonths(month, -1), month];
  const last3Set = new Set(last3Months);
  const last6Months = [
    addMonths(month, -5),
    addMonths(month, -4),
    addMonths(month, -3),
    addMonths(month, -2),
    addMonths(month, -1),
    month,
  ];
  const last6Set = new Set(last6Months);

  // ---- A. Financiamento (Fixed commitment) ----
  const financingMonthTxs = transportTxs.filter((t) => t.ym === month && t.bucket === 'financing');
  const financingRecentTxs = transportTxs.filter((t) => last3Set.has(t.ym) && t.bucket === 'financing');
  const observedFinancingMonth = roundMoney(financingMonthTxs.reduce((s, t) => s + t.amount, 0));
  const financingMonthAmount =
    observedFinancingMonth > 0
      ? observedFinancingMonth
      : profile.financing_monthly_amount && profile.financing_monthly_amount > 0
        ? roundMoney(profile.financing_monthly_amount)
        : 0;

  let inferredDueDay: number | null = profile.financing_due_day ?? null;
  if (!inferredDueDay && financingMonthTxs.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(financingMonthTxs[0].dueDate)) {
    inferredDueDay = Number(financingMonthTxs[0].dueDate.slice(8, 10)) || null;
  }

  let inferredRemaining: number | null = profile.financing_remaining_installments ?? null;
  if (inferredRemaining === null) {
    for (const tx of financingMonthTxs.length > 0 ? financingMonthTxs : financingRecentTxs) {
      if (tx.remainingFromCard !== undefined && tx.remainingFromCard !== null) {
        inferredRemaining = tx.remainingFromCard;
        break;
      }
      const fromText = inferRemainingInstallmentsFromText(tx.description);
      if (fromText !== null) {
        inferredRemaining = fromText;
        break;
      }
    }
  }

  // ---- B. Combustível (Variable + 3-month comparison) ----
  const fuelLast3Months: TransportFuelMonthPoint[] = last3Months.map((ym) => {
    const items = transportTxs.filter((t) => t.ym === ym && t.bucket === 'fuel');
    return {
      month: ym,
      label: formatShortMonthLabel(ym),
      amount: roundMoney(items.reduce((s, t) => s + t.amount, 0)),
      entriesCount: items.length,
    };
  });

  const fuelCurrentMonth = fuelLast3Months[2].amount;
  const fuelCurrentCount = fuelLast3Months[2].entriesCount;
  const prevFuelMonthsWithData = fuelLast3Months.slice(0, 2).filter((p) => p.amount > 0);
  const allFuelMonthsWithData = fuelLast3Months.filter((p) => p.amount > 0);
  const fuelAvg3m =
    allFuelMonthsWithData.length > 0
      ? roundMoney(
          allFuelMonthsWithData.reduce((s, p) => s + p.amount, 0) / allFuelMonthsWithData.length,
        )
      : 0;
  const fuelPrevAvg =
    prevFuelMonthsWithData.length > 0
      ? roundMoney(
          prevFuelMonthsWithData.reduce((s, p) => s + p.amount, 0) / prevFuelMonthsWithData.length,
        )
      : 0;

  let fuelDeltaPercent: number | null = null;
  let fuelVariationStatus: TransportBudgetIntelligence['subcategories']['fuel']['variationStatus'] =
    'insufficient_data';

  if (fuelPrevAvg > 0 && fuelCurrentMonth > 0) {
    fuelDeltaPercent = roundMoney(((fuelCurrentMonth - fuelPrevAvg) / fuelPrevAvg) * 100);
    if (fuelDeltaPercent >= 20) fuelVariationStatus = 'spike';
    else if (fuelDeltaPercent >= 8) fuelVariationStatus = 'rising';
    else if (fuelDeltaPercent <= -10) fuelVariationStatus = 'saving';
    else fuelVariationStatus = 'stable';
  } else if (fuelCurrentMonth > 0) {
    fuelVariationStatus = 'insufficient_data';
  }

  const fuelSavingsOpportunities: string[] = [];
  if (fuelDeltaPercent !== null && fuelDeltaPercent >= 15) {
    const excess = roundMoney(fuelCurrentMonth - fuelPrevAvg);
    fuelSavingsOpportunities.push(
      `Seu gasto com combustível subiu ${fuelDeltaPercent.toFixed(0)}% em relação aos meses anteriores (+${formatBRLServer(excess)}). Avaliar rotas, calibragem dos pneus e comparar preço etanol/gasolina pode recuperar parte desse valor.`,
    );
  } else if (fuelCurrentMonth >= 400) {
    const potential10 = roundMoney(fuelCurrentMonth * 0.1);
    fuelSavingsOpportunities.push(
      `Com ${formatBRLServer(fuelCurrentMonth)}/mês em combustível, otimizar trajetos e programas de desconto de postos (10% de economia) liberaria cerca de ${formatBRLServer(potential10)}/mês.`,
    );
  } else if (fuelCurrentCount === 0 && fuelAvg3m === 0) {
    fuelSavingsOpportunities.push(
      'Registre os abastecimentos na subcategoria Combustível para acompanhar a variação dos últimos 3 meses e detectar oportunidades de economia.',
    );
  }

  // ---- C. Manutenção (Realized vs Preventive Provision) ----
  const maintMonthTxs = transportTxs.filter((t) => t.ym === month && t.bucket === 'maintenance');
  const maintLast6Txs = transportTxs.filter((t) => last6Set.has(t.ym) && t.bucket === 'maintenance');
  const maintRealizedMonth = roundMoney(maintMonthTxs.reduce((s, t) => s + t.amount, 0));
  const maintRealized6mTotal = roundMoney(maintLast6Txs.reduce((s, t) => s + t.amount, 0));
  const maintMonthsSpan = Math.max(
    1,
    Math.min(6, new Set(transportTxs.filter((t) => last6Set.has(t.ym)).map((t) => t.ym)).size || 1),
  );
  const maintAvg6m = roundMoney(maintRealized6mTotal / 6);

  const hasVehicleActivity =
    financingMonthAmount > 0 ||
    fuelAvg3m > 0 ||
    maintRealized6mTotal > 0 ||
    totalBudgetReference > 0;

  // Deterministic preventive provision suggestion (separate from realized expenses)
  const baselinePreventive = hasVehicleActivity ? Math.max(150, roundMoney(totalBudgetReference * 0.12)) : 0;
  const suggestedMaintenanceProvision = roundMoney(
    Math.max(baselinePreventive, maintRealized6mTotal > 0 ? roundMoney(maintRealized6mTotal / Math.max(3, maintMonthsSpan)) : 0),
  );
  const configuredMaintenanceProvision = roundMoney(Math.max(0, profile.maintenance_provision_monthly || 0));
  const effectiveMaintenanceProvision =
    configuredMaintenanceProvision > 0 ? configuredMaintenanceProvision : 0;
  const maintenanceProvisionBalance = roundMoney(Math.max(0, profile.maintenance_provision_balance || 0));
  const maintenanceProvisionForProjection =
    effectiveMaintenanceProvision > 0 ? effectiveMaintenanceProvision : suggestedMaintenanceProvision;
  const projectedMaintenanceProvision12m = roundMoney(
    maintenanceProvisionBalance + maintenanceProvisionForProjection * 12,
  );

  // ---- Other generic Transporte entries ----
  const otherMonthTxs = transportTxs.filter((t) => t.ym === month && t.bucket === 'other');
  const otherTransportAmount = roundMoney(otherMonthTxs.reduce((s, t) => s + t.amount, 0));

  // ---- Totals & Income Impact (Fixed vs Variable; Realized vs Provision) ----
  const fixedVehicleCosts = roundMoney(financingMonthAmount);
  const variableVehicleCosts = roundMoney(fuelCurrentMonth + maintRealizedMonth + otherTransportAmount);
  const totalRealizedAndPendingVehicleCost = roundMoney(fixedVehicleCosts + variableVehicleCosts);
  // Provisions are NOT counted as realized expenses, only as planning commitment
  const totalMonthlyVehicleCommitment = roundMoney(
    totalRealizedAndPendingVehicleCost + effectiveMaintenanceProvision,
  );
  const budgetReferenceRemaining = roundMoney(totalBudgetReference - totalRealizedAndPendingVehicleCost);
  const budgetReferenceUsedPercent =
    totalBudgetReference > 0
      ? roundMoney((totalRealizedAndPendingVehicleCost / totalBudgetReference) * 100)
      : 0;

  const referenceIncome = roundMoney(ctx.referenceIncome);
  const vehicleIncomeImpactPercent =
    referenceIncome > 0
      ? roundMoney((totalRealizedAndPendingVehicleCost / referenceIncome) * 100)
      : 0;
  const vehicleWithProvisionIncomeImpactPercent =
    referenceIncome > 0
      ? roundMoney((totalMonthlyVehicleCommitment / referenceIncome) * 100)
      : 0;

  // ---- Assisted Mode Distribution Proposal (NEVER auto-splits without real data) ----
  const hasRealFinancingData = financingRecentTxs.length > 0 || (profile.financing_monthly_amount || 0) > 0;
  const hasRealFuelData = allFuelMonthsWithData.length > 0;
  const hasRealMaintData = maintLast6Txs.length > 0 || configuredMaintenanceProvision > 0;
  const populatedSubcategoriesCount =
    (hasRealFinancingData ? 1 : 0) + (hasRealFuelData ? 1 : 0) + (hasRealMaintData ? 1 : 0);
  const totalClassifiedEntries =
    financingRecentTxs.length +
    fuelLast3Months.reduce((s, p) => s + p.entriesCount, 0) +
    maintLast6Txs.length;

  const proposalReady =
    populatedSubcategoriesCount >= 2 && (totalClassifiedEntries >= 2 || (hasRealFinancingData && hasRealFuelData));

  let proposedFinancing = 0;
  let proposedFuel = 0;
  let proposedMaintenance = 0;
  let proposalReason = '';

  if (!proposalReady) {
    proposalReason =
      'Mantendo R$ 1.650,00 como referência total de Transporte sem divisão automática. Cadastre lançamentos reais em pelo menos duas subcategorias (ex.: Financiamento e Combustível) para que o GRANA GO gere uma proposta personalizada para sua aprovação.';
  } else {
    // Anchor fixed financing first (never arbitrarily cut fixed contract)
    const finHistAvg =
      financingRecentTxs.length > 0
        ? roundMoney(
            financingRecentTxs.reduce((s, t) => s + t.amount, 0) /
              Math.max(1, new Set(financingRecentTxs.map((t) => t.ym)).size),
          )
        : financingMonthAmount;
    proposedFinancing = roundMoney(Math.max(financingMonthAmount, finHistAvg));

    // Fuel based on 3-month observed average with small 5% buffer
    const fuelBase = fuelAvg3m > 0 ? roundMoney(fuelAvg3m * 1.05) : roundMoney(Math.max(0, totalBudgetReference - proposedFinancing) * 0.65);
    proposedFuel = roundMoney(Math.max(0, fuelBase));

    // Maintenance limit reflects preventive monthly provision + observed maintenance baseline
    const maintBase =
      effectiveMaintenanceProvision > 0
        ? effectiveMaintenanceProvision
        : Math.max(suggestedMaintenanceProvision, maintAvg6m);
    proposedMaintenance = roundMoney(Math.max(0, maintBase));

    // If total fits within reference, check if there is modest unallocated slack; if exceeds, report transparently
    const rawSum = roundMoney(proposedFinancing + proposedFuel + proposedMaintenance);
    if (rawSum <= totalBudgetReference) {
      proposalReason = `Com base nos seus lançamentos reais (Financiamento fixo + média de Combustível + provisão preventiva de Manutenção), a proposta totaliza ${formatBRLServer(rawSum)}, dentro da referência de ${formatBRLServer(totalBudgetReference)}. Aprove abaixo se desejar aplicar estes limites individuais.`;
    } else {
      proposalReason = `Seus custos reais + provisão preventiva somam ${formatBRLServer(rawSum)}, acima da referência de ${formatBRLServer(totalBudgetReference)} (+${formatBRLServer(roundMoney(rawSum - totalBudgetReference))}). Revise os valores abaixo antes de aprovar a nova distribuição.`;
    }
  }

  const proposedTotal = roundMoney(proposedFinancing + proposedFuel + proposedMaintenance);
  const distributionProposal: TransportDistributionProposal = {
    ready: proposalReady,
    autoSplitApplied: false,
    reason: proposalReason,
    totalReference: totalBudgetReference,
    proposedTotal,
    financingLimit: proposedFinancing,
    fuelLimit: proposedFuel,
    maintenanceLimit: proposedMaintenance,
    suggestedMaintenanceProvision,
    exceedsReferenceBy: roundMoney(Math.max(0, proposedTotal - totalBudgetReference)),
    alreadyApprovedAt: profile.distribution_approved_at || null,
  };

  // ---- Separated 3-Pillar Reserve & Provisions (Section 4) ----
  const extraordinaryProvisionMonthly = roundMoney(Math.max(0, profile.extraordinary_provision_monthly || 0));
  const extraordinaryProvisionBalance = roundMoney(Math.max(0, profile.extraordinary_provision_balance || 0));
  const totalMonthlyProvisions = roundMoney(effectiveMaintenanceProvision + extraordinaryProvisionMonthly);
  const totalMonthlyPlanningCommitments = roundMoney(
    ctx.reserveAnalysis.recommendedMonthlyContribution + totalMonthlyProvisions,
  );
  const safeToSpendAfterProvisions = roundMoney(
    Math.max(0, ctx.availableAfterObligations - totalMonthlyPlanningCommitments),
  );

  const provisions: FinancialProvisionsSummary = {
    mainReserve: {
      label: 'Reserva financeira principal (10% ref.)',
      percentTarget: ctx.reserveAnalysis.percentTarget,
      referenceMonthly: ctx.reserveAnalysis.referenceMonthlyContribution,
      recommendedMonthly: ctx.reserveAnalysis.recommendedMonthlyContribution,
      accumulatedBalance: ctx.reserveAnalysis.accumulatedReserve,
      projected3m: ctx.reserveAnalysis.projectedReserve3Months,
      projected12m: ctx.reserveAnalysis.projectedReserve12Months,
    },
    vehicleMaintenanceProvision: {
      label: 'Provisão preventiva de manutenção do veículo',
      monthlyProvision: effectiveMaintenanceProvision,
      suggestedMonthlyProvision: suggestedMaintenanceProvision,
      accumulatedBalance: maintenanceProvisionBalance,
      projected3m: roundMoney(maintenanceProvisionBalance + effectiveMaintenanceProvision * 3),
      projected12m: roundMoney(maintenanceProvisionBalance + effectiveMaintenanceProvision * 12),
      countedAsRealizedExpense: false,
    },
    extraordinaryProvision: {
      label: 'Provisão para despesas extraordinárias',
      monthlyProvision: extraordinaryProvisionMonthly,
      accumulatedBalance: extraordinaryProvisionBalance,
      projected3m: roundMoney(extraordinaryProvisionBalance + extraordinaryProvisionMonthly * 3),
      projected12m: roundMoney(extraordinaryProvisionBalance + extraordinaryProvisionMonthly * 12),
      countedAsRealizedExpense: false,
    },
    totalMonthlyProvisions,
    totalMonthlyPlanningCommitments,
    safeToSpendAfterProvisions,
  };

  // ---- Reduction Opportunities (respecting contractual Financing rule!) ----
  const reductionOpportunities: string[] = [...fuelSavingsOpportunities];
  if (otherTransportAmount >= 120) {
    reductionOpportunities.push(
      `Você teve ${formatBRLServer(otherTransportAmount)} em outros gastos de transporte (apps/pedágio/estacionamento) neste mês — revisar deslocamentos curtos pode gerar economia imediata.`,
    );
  }
  if (effectiveMaintenanceProvision === 0 && (fixedVehicleCosts > 0 || fuelCurrentMonth > 0)) {
    reductionOpportunities.push(
      `Criar uma provisão preventiva mensal de ${formatBRLServer(suggestedMaintenanceProvision)} evita que revisões ou troca de pneus virem dívidas no cartão de crédito.`,
    );
  }
  if (fixedVehicleCosts > 0) {
    reductionOpportunities.push(
      `O financiamento (${formatBRLServer(fixedVehicleCosts)}/mês) é um compromisso fixo contratual — qualquer tentativa de redução deve passar antes pela análise do contrato (amortização com desconto ou portabilidade de taxa).`,
    );
  }

  // ---- Transport-Specific Proactive Alerts ----
  const alerts: AssistantAlert[] = [];
  if (referenceIncome > 0 && vehicleWithProvisionIncomeImpactPercent >= 25) {
    alerts.push({
      id: 'alert_vehicle_income_impact',
      severity: vehicleWithProvisionIncomeImpactPercent >= 35 ? 'critical' : 'warning',
      category: 'high_commitment',
      title: 'Custo do veículo pesa na sua renda mensal',
      description: `O veículo compromete ${vehicleWithProvisionIncomeImpactPercent.toFixed(0)}% da sua renda de referência (${formatBRLServer(totalMonthlyVehicleCommitment)}/mês considerando fixos, variáveis e provisão de manutenção).`,
      metricLabel: 'Impacto na renda',
      metricValue: `${vehicleWithProvisionIncomeImpactPercent.toFixed(0)}%`,
      actionRoute: 'planning',
    });
  }

  if (totalRealizedAndPendingVehicleCost > totalBudgetReference) {
    const over = roundMoney(totalRealizedAndPendingVehicleCost - totalBudgetReference);
    alerts.push({
      id: 'alert_transport_over_reference',
      severity: 'warning',
      category: 'overspending',
      title: 'Transporte acima da referência de orçamento',
      description: `Os gastos do mês em transporte (${formatBRLServer(totalRealizedAndPendingVehicleCost)}) superam em ${formatBRLServer(over)} a referência de ${formatBRLServer(totalBudgetReference)}.`,
      metricLabel: 'Excesso no mês',
      metricValue: `+${formatBRLServer(over)}`,
      actionRoute: 'planning',
    });
  }

  if (fuelDeltaPercent !== null && fuelDeltaPercent >= 20 && fuelCurrentMonth >= 100) {
    alerts.push({
      id: 'alert_fuel_spike',
      severity: 'warning',
      category: 'overspending',
      title: 'Consumo de combustível acima dos últimos meses',
      description: `Combustível atingiu ${formatBRLServer(fuelCurrentMonth)}, ${fuelDeltaPercent.toFixed(0)}% acima da média anterior de ${formatBRLServer(fuelPrevAvg)}.`,
      metricLabel: 'Combustível',
      metricValue: `+${fuelDeltaPercent.toFixed(0)}%`,
      actionRoute: 'planning',
    });
  }

  if (
    effectiveMaintenanceProvision === 0 &&
    (fixedVehicleCosts > 0 || fuelCurrentMonth > 0 || maintRealized6mTotal > 0)
  ) {
    alerts.push({
      id: 'alert_missing_maint_provision',
      severity: 'info',
      category: 'low_reserve',
      title: 'Provisão preventiva de manutenção ainda zerada',
      description: `Separar cerca de ${formatBRLServer(suggestedMaintenanceProvision)}/mês (fora da reserva principal de 10%) protege seu orçamento contra revisões e pneus.`,
      metricLabel: 'Sugestão/mês',
      metricValue: formatBRLServer(suggestedMaintenanceProvision),
      actionRoute: 'planning',
    });
  }

  return {
    month,
    monthLabel: formatMonthLabel(month),
    parentCategoryId: ids.parentId,
    parentCategoryName: catMap.get(ids.parentId)?.name || 'Transporte',
    totalBudgetReference,
    hasConfiguredSubcategoryLimits: financingLimit > 0 || fuelLimit > 0 || maintenanceLimit > 0,
    distributionApprovedAt: profile.distribution_approved_at || null,
    subcategories: {
      financing: {
        categoryId: ids.financingId,
        categoryName: catMap.get(ids.financingId)?.name || 'Financiamento (Transporte)',
        nature: 'fixed',
        currentMonthAmount: financingMonthAmount,
        configuredLimit: financingLimit,
        dueDay: inferredDueDay,
        remainingInstallments: inferredRemaining,
        contractNotes: profile.financing_contract_notes || '',
        entriesCount: financingMonthTxs.length,
        contractProtectionNote:
          'Compromisso financeiro fixo e contratual. Não recomendamos corte sem avaliar previamente juros, amortização, portabilidade ou multas do contrato.',
      },
      fuel: {
        categoryId: ids.fuelId,
        categoryName: catMap.get(ids.fuelId)?.name || 'Combustível',
        nature: 'variable',
        currentMonthAmount: fuelCurrentMonth,
        configuredLimit: fuelLimit,
        last3Months: fuelLast3Months,
        average3m: fuelAvg3m,
        deltaPercentVs3m: fuelDeltaPercent,
        variationStatus: fuelVariationStatus,
        entriesCount: fuelCurrentCount,
        savingsOpportunities: fuelSavingsOpportunities,
      },
      maintenance: {
        categoryId: ids.maintenanceId,
        categoryName: catMap.get(ids.maintenanceId)?.name || 'Manutenção (Veículo)',
        nature: 'variable_with_provision',
        realizedCurrentMonth: maintRealizedMonth,
        realizedLast6MonthsTotal: maintRealized6mTotal,
        realizedMonthlyAverage6m: maintAvg6m,
        configuredLimit: maintenanceLimit,
        monthlyProvision: effectiveMaintenanceProvision,
        suggestedMonthlyProvision: suggestedMaintenanceProvision,
        accumulatedProvisionBalance: maintenanceProvisionBalance,
        projectedProvision12m: projectedMaintenanceProvision12m,
        entriesCount: maintMonthTxs.length,
        provisionAccountingNote:
          'Provisão preventiva é tratada como compromisso de planejamento, separada da reserva principal de 10% e não contabilizada como despesa realizada.',
      },
    },
    otherTransportAmount,
    otherTransportCount: otherMonthTxs.length,
    totals: {
      fixedVehicleCosts,
      variableVehicleCosts,
      totalRealizedAndPendingVehicleCost,
      monthlyMaintenanceProvision: effectiveMaintenanceProvision,
      totalMonthlyVehicleCommitment,
      budgetReferenceRemaining,
      budgetReferenceUsedPercent,
      referenceIncome,
      vehicleIncomeImpactPercent,
      vehicleWithProvisionIncomeImpactPercent,
    },
    distributionProposal,
    reductionOpportunities,
    alerts,
    provisions,
  };
}

// ---------- User-Confirmed Updates (Assisted Mode) ----------

export function updateTransportProfile(
  userId: string,
  input: {
    totalBudgetReference?: number;
    financingMonthlyAmount?: number | null;
    financingDueDay?: number | null;
    financingRemainingInstallments?: number | null;
    financingContractNotes?: string;
    maintenanceProvisionMonthly?: number;
    maintenanceProvisionBalance?: number;
    extraordinaryProvisionMonthly?: number;
    extraordinaryProvisionBalance?: number;
  },
): void {
  ensureTransportSubcategories(userId);
  const current = getOrCreateTransportProfile(userId);

  const nextTotalRef =
    input.totalBudgetReference !== undefined
      ? roundMoney(Math.max(100, Number(input.totalBudgetReference) || DEFAULT_TRANSPORT_BUDGET_REFERENCE))
      : current.total_budget_reference;

  const nextFinAmt =
    input.financingMonthlyAmount === null
      ? null
      : input.financingMonthlyAmount !== undefined
        ? roundMoney(Math.max(0, Number(input.financingMonthlyAmount) || 0)) || null
        : current.financing_monthly_amount;

  let nextDueDay = current.financing_due_day;
  if (input.financingDueDay === null) {
    nextDueDay = null;
  } else if (input.financingDueDay !== undefined) {
    const d = Math.trunc(Number(input.financingDueDay));
    if (!Number.isFinite(d) || d < 1 || d > 31) {
      throw new ServiceError('O dia de vencimento do financiamento deve estar entre 1 e 31.', 400);
    }
    nextDueDay = d;
  }

  let nextRemInst = current.financing_remaining_installments;
  if (input.financingRemainingInstallments === null) {
    nextRemInst = null;
  } else if (input.financingRemainingInstallments !== undefined) {
    const r = Math.trunc(Number(input.financingRemainingInstallments));
    if (!Number.isFinite(r) || r < 0 || r > 240) {
      throw new ServiceError('Informe um número válido de parcelas restantes (0 a 240).', 400);
    }
    nextRemInst = r;
  }

  const nextContractNotes =
    input.financingContractNotes !== undefined
      ? String(input.financingContractNotes || '').trim().slice(0, 300)
      : current.financing_contract_notes;

  const nextMaintMonthly =
    input.maintenanceProvisionMonthly !== undefined
      ? roundMoney(Math.max(0, Number(input.maintenanceProvisionMonthly) || 0))
      : current.maintenance_provision_monthly;

  const nextMaintBal =
    input.maintenanceProvisionBalance !== undefined
      ? roundMoney(Math.max(0, Number(input.maintenanceProvisionBalance) || 0))
      : current.maintenance_provision_balance;

  const nextExtraMonthly =
    input.extraordinaryProvisionMonthly !== undefined
      ? roundMoney(Math.max(0, Number(input.extraordinaryProvisionMonthly) || 0))
      : current.extraordinary_provision_monthly;

  const nextExtraBal =
    input.extraordinaryProvisionBalance !== undefined
      ? roundMoney(Math.max(0, Number(input.extraordinaryProvisionBalance) || 0))
      : current.extraordinary_provision_balance;

  db.prepare(
    `UPDATE transport_budget_profiles
     SET total_budget_reference = ?,
         financing_monthly_amount = ?,
         financing_due_day = ?,
         financing_remaining_installments = ?,
         financing_contract_notes = ?,
         maintenance_provision_monthly = ?,
         maintenance_provision_balance = ?,
         extraordinary_provision_monthly = ?,
         extraordinary_provision_balance = ?,
         updated_at = ?
     WHERE user_id = ?`,
  ).run(
    nextTotalRef,
    nextFinAmt,
    nextDueDay,
    nextRemInst,
    nextContractNotes,
    nextMaintMonthly,
    nextMaintBal,
    nextExtraMonthly,
    nextExtraBal,
    new Date().toISOString(),
    userId,
  );
  checkpointDb('PASSIVE');
}

export function approveTransportDistribution(
  userId: string,
  input: {
    month: string;
    confirmed: boolean;
    financingLimit: number;
    fuelLimit: number;
    maintenanceLimit: number;
    maintenanceProvisionMonthly?: number;
    totalBudgetReference?: number;
  },
): void {
  if (input.confirmed !== true) {
    throw new ServiceError(
      'Modo assistido ativo: é necessária aprovação explícita do usuário antes de alterar os limites orçamentários.',
      400,
    );
  }
  const month = /^\d{4}-\d{2}$/.test(String(input.month || '').trim())
    ? String(input.month).trim()
    : `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

  const finLim = roundMoney(Math.max(0, Number(input.financingLimit) || 0));
  const fuelLim = roundMoney(Math.max(0, Number(input.fuelLimit) || 0));
  const maintLim = roundMoney(Math.max(0, Number(input.maintenanceLimit) || 0));

  if (finLim <= 0 && fuelLim <= 0 && maintLim <= 0) {
    throw new ServiceError('Informe ao menos um limite positivo para aprovar a distribuição.', 400);
  }

  const ids = ensureTransportSubcategories(userId);
  const current = getOrCreateTransportProfile(userId);
  const nextTotalRef =
    input.totalBudgetReference && input.totalBudgetReference > 0
      ? roundMoney(input.totalBudgetReference)
      : roundMoney(Math.max(current.total_budget_reference, finLim + fuelLim + maintLim));
  const nextMaintProv =
    input.maintenanceProvisionMonthly !== undefined
      ? roundMoney(Math.max(0, Number(input.maintenanceProvisionMonthly) || 0))
      : current.maintenance_provision_monthly;
  const now = new Date().toISOString();

  withTransaction(() => {
    upsertMonthlyBudget(userId, { categoryId: ids.financingId, month, limitAmount: finLim });
    upsertMonthlyBudget(userId, { categoryId: ids.fuelId, month, limitAmount: fuelLim });
    upsertMonthlyBudget(userId, { categoryId: ids.maintenanceId, month, limitAmount: maintLim });

    db.prepare(
      `UPDATE transport_budget_profiles
       SET total_budget_reference = ?,
           maintenance_provision_monthly = ?,
           distribution_approved_at = ?,
           updated_at = ?
       WHERE user_id = ?`,
    ).run(nextTotalRef, nextMaintProv, now, now, userId);
  });
  checkpointDb('PASSIVE');
}
