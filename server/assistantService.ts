import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { checkpointDb, db, withTransaction } from './db.ts';
import { ServiceError } from './financeService.ts';
import {
  buildMonthlyDiagnostic,
  formatBRLServer,
  runFinancialSimulation,
} from './assistantEngine.ts';
import { getLatestMonthlyClosingSummaryForAssistant } from './monthlyClosingService.ts';
import type {
  AssistantConversation,
  AssistantMessage,
  AssistantMetricChip,
  AssistantMonthlyDiagnostic,
  AssistantSimulationInput,
  AssistantSimulationResult,
} from '../src/types/finance.ts';

interface ModelAttempt {
  model: string;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  retryDelayMs?: number;
}

// Valid active Gemini models per @google/genai SDK guidelines (with retry + fallback)
const ASSISTANT_MODEL_CHAIN: ModelAttempt[] = [
  { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 18000 },
  { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 22000, retryDelayMs: 600 },
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 24000, retryDelayMs: 500 },
];

type MetricKey =
  | 'available_balance'
  | 'safe_to_spend'
  | 'projected_month_end'
  | 'income_commitment'
  | 'reserve_accumulated'
  | 'reserve_recommended'
  | 'reserve_reference'
  | 'reserve_projected_3m'
  | 'avg_income_3m'
  | 'month_expenses'
  | 'card_invoices'
  | 'next_3m_balance'
  | 'vehicle_monthly_cost'
  | 'maintenance_provision'
  | 'received_income_month'
  | 'planned_remaining_balance';

const VALID_METRIC_KEYS: MetricKey[] = [
  'available_balance',
  'safe_to_spend',
  'projected_month_end',
  'income_commitment',
  'reserve_accumulated',
  'reserve_recommended',
  'reserve_reference',
  'reserve_projected_3m',
  'avg_income_3m',
  'month_expenses',
  'card_invoices',
  'next_3m_balance',
  'vehicle_monthly_cost',
  'maintenance_provision',
  'received_income_month',
  'planned_remaining_balance',
];

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new ServiceError(
      'O Assistente Financeiro com IA está temporariamente indisponível porque a chave da API Gemini não está configurada no servidor. Você ainda pode consultar o Diagnóstico Mensal e o Simulador normalmente.',
      503,
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getUserFirstName(userId: string): string {
  const row = db.prepare('SELECT name FROM users WHERE id = ?').get(userId) as
    | { name?: string }
    | undefined;
  const full = String(row?.name || '').trim();
  if (!full) return 'Usuário';
  return full.split(/\s+/)[0] || 'Usuário';
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function deriveConversationTitle(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  if (clean.length <= 52) return clean;
  return `${clean.slice(0, 49).trimEnd()}...`;
}

// ---------- Conversation CRUD (strictly scoped by user_id) ----------

export function listAssistantConversations(userId: string): AssistantConversation[] {
  const rows = db
    .prepare(
      `SELECT
         c.id,
         c.title,
         c.created_at,
         c.updated_at,
         (SELECT COUNT(*) FROM assistant_messages m WHERE m.conversation_id = c.id AND m.user_id = c.user_id) AS message_count,
         (SELECT m2.content FROM assistant_messages m2 WHERE m2.conversation_id = c.id AND m2.user_id = c.user_id ORDER BY m2.created_at DESC LIMIT 1) AS last_message
       FROM assistant_conversations c
       WHERE c.user_id = ?
       ORDER BY c.updated_at DESC
       LIMIT 40`,
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    created_at: string;
    updated_at: string;
    message_count: number;
    last_message: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: Number(r.message_count || 0),
    lastMessagePreview: r.last_message
      ? r.last_message.replace(/\s+/g, ' ').trim().slice(0, 90)
      : undefined,
  }));
}

export function createAssistantConversation(userId: string, rawTitle?: string): AssistantConversation {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = String(rawTitle || '').trim().slice(0, 80) || 'Nova conversa';

  db.prepare(
    'INSERT INTO assistant_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, userId, title, now, now);
  checkpointDb('PASSIVE');

  return {
    id,
    title,
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
  };
}

function assertConversationOwnership(
  userId: string,
  conversationId: string,
): { id: string; title: string; created_at: string; updated_at: string } {
  const row = db
    .prepare(
      'SELECT id, title, created_at, updated_at FROM assistant_conversations WHERE id = ? AND user_id = ?',
    )
    .get(conversationId, userId) as
    | { id: string; title: string; created_at: string; updated_at: string }
    | undefined;
  if (!row) {
    throw new ServiceError('Conversa não encontrada.', 404);
  }
  return row;
}

export function getAssistantConversationMessages(
  userId: string,
  conversationId: string,
): AssistantMessage[] {
  assertConversationOwnership(userId, conversationId);
  const rows = db
    .prepare(
      `SELECT id, conversation_id, role, content, metrics_json, recommendations_json, simulation_json, created_at
       FROM assistant_messages
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at ASC`,
    )
    .all(conversationId, userId) as Array<{
    id: string;
    conversation_id: string;
    role: 'user' | 'assistant';
    content: string;
    metrics_json: string | null;
    recommendations_json: string | null;
    simulation_json: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    role: r.role,
    content: r.content,
    metrics: safeJsonParse<AssistantMetricChip[]>(r.metrics_json, []),
    recommendations: safeJsonParse<string[]>(r.recommendations_json, []),
    simulationSummary: safeJsonParse<AssistantSimulationResult | null>(r.simulation_json, null),
    createdAt: r.created_at,
  }));
}

export function deleteAssistantConversation(userId: string, conversationId: string): void {
  assertConversationOwnership(userId, conversationId);
  withTransaction(() => {
    db.prepare('DELETE FROM assistant_messages WHERE conversation_id = ? AND user_id = ?').run(
      conversationId,
      userId,
    );
    db.prepare('DELETE FROM assistant_conversations WHERE id = ? AND user_id = ?').run(
      conversationId,
      userId,
    );
  });
  checkpointDb('PASSIVE');
}

// ---------- Deterministic Metric Chips & Inline Purchase Helper ----------

function buildMetricChipFromKey(
  key: MetricKey,
  diag: AssistantMonthlyDiagnostic,
): AssistantMetricChip {
  const s = diag.summary;
  const r = diag.reserve;
  const lastProj = diag.projectionNext3Months[diag.projectionNext3Months.length - 1];

  switch (key) {
    case 'available_balance':
      return {
        label: 'Saldo disponível',
        value: formatBRLServer(s.availableBalance),
        tone: s.availableBalance >= 0 ? 'positive' : 'danger',
      };
    case 'safe_to_spend':
      return {
        label: 'Livre para gastar no mês',
        value: formatBRLServer(s.safeToSpendThisMonth),
        tone: s.safeToSpendThisMonth > 0 ? 'positive' : 'warning',
        hint: 'Após contas pendentes e reserva',
      };
    case 'projected_month_end':
      return {
        label: 'Fechamento projetado',
        value: formatBRLServer(s.projectedMonthEndBalance),
        tone: s.projectedMonthEndBalance >= 0 ? 'positive' : 'danger',
      };
    case 'income_commitment':
      return {
        label: 'Comprometimento da renda',
        value: `${s.incomeCommitmentPercent.toFixed(0)}%`,
        tone:
          s.incomeCommitmentPercent >= 85
            ? 'danger'
            : s.incomeCommitmentPercent >= 70
              ? 'warning'
              : 'positive',
      };
    case 'reserve_accumulated':
      return {
        label: 'Reserva acumulada',
        value: formatBRLServer(r.accumulatedReserve),
        tone: r.accumulatedReserve > 0 ? 'positive' : 'neutral',
        hint: r.emergencyTargetAmount > 0 ? `Meta: ${formatBRLServer(r.emergencyTargetAmount)}` : undefined,
      };
    case 'reserve_recommended':
      return {
        label: 'Aporte recomendado no mês',
        value: formatBRLServer(r.recommendedMonthlyContribution),
        tone: r.recommendedMonthlyContribution > 0 ? 'positive' : 'warning',
        hint: `Ref. ${r.percentTarget}%: ${formatBRLServer(r.referenceMonthlyContribution)}`,
      };
    case 'reserve_reference':
      return {
        label: `Referência (${r.percentTarget}% média 3m)`,
        value: formatBRLServer(r.referenceMonthlyContribution),
        tone: 'neutral',
        hint: `Média 3m: ${formatBRLServer(r.averageMonthlyIncome3m)}`,
      };
    case 'reserve_projected_3m':
      return {
        label: 'Reserva projetada (3m)',
        value: formatBRLServer(r.projectedReserve3Months),
        tone: 'positive',
        hint: `12m: ${formatBRLServer(r.projectedReserve12Months)}`,
      };
    case 'avg_income_3m':
      return {
        label: 'Receita média (3 meses)',
        value: formatBRLServer(r.averageMonthlyIncome3m),
        tone: 'neutral',
        hint: `Total 3m: ${formatBRLServer(r.lastThreeMonthsIncomeTotal)}`,
      };
    case 'month_expenses':
      return {
        label: 'Despesas do mês',
        value: formatBRLServer(s.totalMonthExpenses),
        tone: s.incomeCommitmentPercent >= 80 ? 'warning' : 'neutral',
        hint: `Pendentes: ${formatBRLServer(s.pendingExpenses)}`,
      };
    case 'card_invoices':
      return {
        label: 'Faturas de cartão (mês)',
        value: formatBRLServer(s.cardInvoicesMonth),
        tone: s.cardInvoicesMonth > 0 ? 'warning' : 'neutral',
      };
    case 'next_3m_balance':
      return {
        label: lastProj ? `Projeção (${lastProj.label})` : 'Projeção (3 meses)',
        value: formatBRLServer(lastProj ? lastProj.projectedEndingBalance : s.projectedMonthEndBalance),
        tone: lastProj && lastProj.projectedEndingBalance < 0 ? 'danger' : 'positive',
      };
    case 'vehicle_monthly_cost': {
      const tr = diag.transport;
      return {
        label: 'Custo do veículo (mês)',
        value: formatBRLServer(tr ? tr.totals.totalRealizedAndPendingVehicleCost : 0),
        tone:
          tr && tr.totals.vehicleWithProvisionIncomeImpactPercent >= 30
            ? 'danger'
            : tr && tr.totals.vehicleWithProvisionIncomeImpactPercent >= 22
              ? 'warning'
              : 'neutral',
        hint: tr
          ? `${tr.totals.vehicleIncomeImpactPercent.toFixed(0)}% da renda · Ref. ${formatBRLServer(tr.totalBudgetReference)}`
          : undefined,
      };
    }
    case 'maintenance_provision': {
      const tr = diag.transport;
      const monthly = tr ? tr.subcategories.maintenance.monthlyProvision : 0;
      const suggested = tr ? tr.subcategories.maintenance.suggestedMonthlyProvision : 0;
      return {
        label: 'Provisão manutenção',
        value: formatBRLServer(monthly > 0 ? monthly : suggested),
        tone: monthly > 0 ? 'positive' : 'warning',
        hint: monthly > 0 ? 'Separada da reserva 10%' : 'Sugestão preventiva/mês',
      };
    }
    case 'received_income_month': {
      const sb = diag.smartBudget;
      const rec = sb ? sb.incomeSummary.receivedIncomeMonth : s.receivedIncome;
      const pend = sb ? sb.incomeSummary.pendingIncomeMonth : s.expectedIncome;
      return {
        label: 'Receita recebida (mês)',
        value: formatBRLServer(rec),
        tone: rec > 0 ? 'positive' : 'warning',
        hint: pend > 0 ? `${formatBRLServer(pend)} pendente (excluída)` : 'Base real da distribuição',
      };
    }
    case 'planned_remaining_balance': {
      const sb = diag.smartBudget;
      const rem = sb ? sb.diagnostic.plannedRemainingBalance : 0;
      const disc = sb ? sb.diagnostic.strictlyDiscretionaryAvailable : 0;
      return {
        label: 'Saldo planejado restante',
        value: formatBRLServer(rem),
        tone: rem > 0 ? 'neutral' : 'warning',
        hint: rem > 0 ? `Folga discricionária: até ${formatBRLServer(disc)}` : '100% alocado/comprometido',
      };
    }
  }
}

function pickDefaultMetricKeysForQuestion(message: string): MetricKey[] {
  const lower = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (
    lower.includes('distribuir') ||
    lower.includes('distribuicao') ||
    lower.includes('orcamento') ||
    lower.includes('todas as categorias') ||
    lower.includes('receita recebida')
  ) {
    return ['received_income_month', 'reserve_recommended', 'maintenance_provision', 'planned_remaining_balance'];
  }

  if (
    lower.includes('veiculo') ||
    lower.includes('carro') ||
    lower.includes('moto') ||
    lower.includes('transporte') ||
    lower.includes('combustivel') ||
    lower.includes('manutencao') ||
    lower.includes('financiamento')
  ) {
    return ['vehicle_monthly_cost', 'maintenance_provision', 'reserve_recommended', 'safe_to_spend'];
  }

  if (lower.includes('reserva') || lower.includes('guardar') || lower.includes('poupar')) {
    return ['reserve_accumulated', 'reserve_recommended', 'reserve_reference', 'reserve_projected_3m'];
  }
  if (lower.includes('gastando demais') || lower.includes('categoria') || lower.includes('reduzir')) {
    return ['month_expenses', 'income_commitment', 'card_invoices', 'safe_to_spend'];
  }
  if (lower.includes('tres meses') || lower.includes('3 meses') || lower.includes('futuro') || lower.includes('projecao')) {
    return ['projected_month_end', 'next_3m_balance', 'income_commitment', 'reserve_projected_3m'];
  }
  if (lower.includes('comprar') || lower.includes('parcelar') || lower.includes('a vista')) {
    return ['safe_to_spend', 'projected_month_end', 'income_commitment', 'reserve_recommended'];
  }
  return ['available_balance', 'safe_to_spend', 'income_commitment', 'reserve_recommended'];
}

function parseBrazilianAmount(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, '').replace(/^r\$/i, '');
  if (!cleaned) return null;
  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0 || num > 100_000_000) return null;
  return Math.round(num * 100) / 100;
}

interface InlinePurchaseAnalysis {
  amount: number;
  installments: number;
  cashSimulation: AssistantSimulationResult;
  installmentSimulation: AssistantSimulationResult;
}

function detectInlinePurchaseQuery(
  userId: string,
  message: string,
  month?: string,
): InlinePurchaseAnalysis | null {
  const lower = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const isPurchaseQuestion =
    lower.includes('comprar') ||
    lower.includes('compra') ||
    lower.includes('parcelar') ||
    lower.includes('parcelado') ||
    lower.includes('a vista') ||
    lower.includes('adquirir');

  if (!isPurchaseQuestion) return null;

  // Match R$ 1.200,50 or R$600 or "de 1500 reais"
  const amountMatch =
    message.match(/r\$\s*([\d.]+(?:,\d{1,2})?)/i) ||
    message.match(/\b(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*(?:reais|real)\b/i) ||
    message.match(/\bde\s+(\d{2,6}(?:[.,]\d{1,2})?)\b/i);

  if (!amountMatch) return null;
  const amount = parseBrazilianAmount(amountMatch[1]);
  if (!amount || amount < 10) return null;

  const instMatch = message.match(/\b(\d{1,2})\s*(?:x|vezes|parcelas?)\b/i);
  const installments = instMatch ? Math.min(36, Math.max(2, Number(instMatch[1]) || 3)) : 3;

  try {
    const cashSimulation = runFinancialSimulation(
      userId,
      {
        scenarioType: 'purchase_cash',
        description: 'Compra avaliada (à vista)',
        amount,
      },
      month,
    );
    const installmentSimulation = runFinancialSimulation(
      userId,
      {
        scenarioType: 'installment_purchase',
        description: `Compra avaliada (${installments}x)`,
        amount,
        installments,
      },
      month,
    );
    return {
      amount,
      installments,
      cashSimulation,
      installmentSimulation,
    };
  } catch {
    return null;
  }
}

// ---------- Gemini Prompt & Structured Call ----------

function buildSanitizedContextPayload(
  firstName: string,
  diag: AssistantMonthlyDiagnostic,
  attachedSimulation: AssistantSimulationResult | null,
  inlinePurchase: InlinePurchaseAnalysis | null,
  latestMonthlyClosingSummary: string | null,
) {
  return {
    usuarioPrimeiroNome: firstName,
    mesReferencia: diag.monthLabel,
    completudeDados: diag.dataCompleteness,
    ...(latestMonthlyClosingSummary ? { ultimoFechamentoMensal: latestMonthlyClosingSummary } : {}),
    resumoMensal: {
      saldoDisponivel: formatBRLServer(diag.summary.availableBalance),
      receitasRecebidasNoMes: formatBRLServer(diag.summary.receivedIncome),
      receitasPrevistasNoMes: formatBRLServer(diag.summary.expectedIncome),
      totalReceitasNoMes: formatBRLServer(diag.summary.totalMonthIncome),
      despesasPagasNoMes: formatBRLServer(diag.summary.paidExpenses),
      despesasPendentesNoMes: formatBRLServer(diag.summary.pendingExpenses),
      faturasCartaoNoMes: formatBRLServer(diag.summary.cardInvoicesMonth),
      compromissosRecorrentesNoMes: formatBRLServer(diag.summary.recurringCommitmentsMonth),
      totalDespesasNoMes: formatBRLServer(diag.summary.totalMonthExpenses),
      despesasEssenciaisNoMes: formatBRLServer(diag.summary.essentialExpenses),
      despesasNaoEssenciaisNoMes: formatBRLServer(diag.summary.nonEssentialExpenses),
      saldoProjetadoFimDoMes: formatBRLServer(diag.summary.projectedMonthEndBalance),
      quantoPodeGastarComSegurancaNoMes: formatBRLServer(diag.summary.safeToSpendThisMonth),
      comprometimentoDaRendaPercent: `${diag.summary.incomeCommitmentPercent.toFixed(1)}%`,
      capacidadeDeEconomiaNoMes: formatBRLServer(diag.summary.savingsCapacity),
      notaSaudeFinanceira: `${diag.summary.healthScore}/100 (${diag.summary.healthLabel})`,
      cartoesAtivos: diag.activeCardsCount,
      limiteDisponivelCartoes: formatBRLServer(diag.cardAvailableLimit),
      recorrenciasAtivas: diag.recurringCount,
      comprovantesArquivados: diag.receiptsCount,
    },
    reservaFinanceira: {
      percentualConfigurado: `${diag.reserve.percentTarget}%`,
      mesesConsideradosNaMedia: diag.reserve.lastThreeMonthsLabels,
      mesesComReceitaRecebida: `${diag.reserve.monthsWithIncomeData} de 3`,
      totalRecebidoUltimos3Meses: formatBRLServer(diag.reserve.lastThreeMonthsIncomeTotal),
      receitaMediaUltimos3Meses: formatBRLServer(diag.reserve.averageMonthlyIncome3m),
      reservaDeReferenciaMensal: formatBRLServer(diag.reserve.referenceMonthlyContribution),
      disponibilidadeRealAposCompromissos: formatBRLServer(diag.reserve.availableAfterObligations),
      aporteRecomendadoNesteMes: formatBRLServer(diag.reserve.recommendedMonthlyContribution),
      reservaAcumuladaAtual: formatBRLServer(diag.reserve.accumulatedReserve),
      metaTotalReservaEmergencia: formatBRLServer(diag.reserve.emergencyTargetAmount),
      metaEmMesesDeEssenciais: diag.reserve.targetMonths,
      reservaProjetadaEm3Meses: formatBRLServer(diag.reserve.projectedReserve3Months),
      reservaProjetadaEm12Meses: formatBRLServer(diag.reserve.projectedReserve12Months),
      mesesEstimadosParaMeta: diag.reserve.monthsToReachTarget,
      statusReserva: diag.reserve.status,
    },
    gastosPorCategoria: diag.categories.slice(0, 8).map((c) => ({
      categoria: c.categoryName,
      essencial: c.isEssential,
      valorNoMes: formatBRLServer(c.currentAmount),
      mediaHistorica3Meses: formatBRLServer(c.historicalAvg3m),
      variacaoVsMedia: c.deltaPercent !== null ? `${c.deltaPercent > 0 ? '+' : ''}${c.deltaPercent.toFixed(0)}%` : 'sem histórico anterior',
      participacaoNoMes: `${c.sharePercent.toFixed(0)}%`,
      limiteOrcamento: c.budgetLimit !== null ? formatBRLServer(c.budgetLimit) : 'não definido',
    })),
    projecaoProximos3Meses: diag.projectionNext3Months.map((p) => ({
      mes: p.label,
      receitaPrevista: formatBRLServer(p.expectedIncome),
      despesasFixasERecorrentes: formatBRLServer(p.fixedAndRecurringExpenses),
      faturasEParcelas: formatBRLServer(p.cardInvoicesAndInstallments),
      despesasVariaveisEstimadas: formatBRLServer(p.variableEstimatedExpenses),
      totalDespesasProjetadas: formatBRLServer(p.totalProjectedExpenses),
      resultadoMensalProjetado: formatBRLServer(p.projectedNet),
      saldoFinalProjetado: formatBRLServer(p.projectedEndingBalance),
      riscoSaldoNegativo: p.riskOfNegativeBalance,
    })),
    compromissosProximos: diag.upcomingCommitments.slice(0, 6).map((c) => ({
      titulo: c.title,
      valor: formatBRLServer(c.amount),
      vencimento: c.dueDate,
      tipo: c.kind === 'invoice' ? 'fatura de cartão' : 'despesa',
      urgencia: c.urgency,
    })),
    metasFinanceiras: diag.goalsSummary.map((g) => ({
      nome: g.name,
      acumulado: formatBRLServer(g.currentAmount),
      meta: formatBRLServer(g.targetAmount),
      falta: formatBRLServer(g.remainingAmount),
      concluido: `${g.percentCompleted.toFixed(0)}%`,
      prazo: g.targetDate || 'sem prazo definido',
      necessarioPorMesParaPrazo:
        g.monthlyNeededToHitTarget !== null ? formatBRLServer(g.monthlyNeededToHitTarget) : null,
    })),
    alertasAtivos: diag.alerts.map((a) => ({
      severidade: a.severity,
      titulo: a.title,
      detalhe: a.description,
    })),
    ...(diag.transport
      ? {
          transporteEVeiculo: {
            orcamentoReferenciaTotal: formatBRLServer(diag.transport.totalBudgetReference),
            divisaoAutomaticaAplicada: false,
            subcategoriasAprovadasPeloUsuario: diag.transport.hasConfiguredSubcategoryLimits,
            custoMensalTotalRealizadoEPendente: formatBRLServer(
              diag.transport.totals.totalRealizedAndPendingVehicleCost,
            ),
            despesasFixasVeiculo: formatBRLServer(diag.transport.totals.fixedVehicleCosts),
            despesasVariaveisVeiculo: formatBRLServer(diag.transport.totals.variableVehicleCosts),
            provisaoMensalManutencao: formatBRLServer(diag.transport.totals.monthlyMaintenanceProvision),
            comprometimentoTotalVeiculoComProvisao: formatBRLServer(
              diag.transport.totals.totalMonthlyVehicleCommitment,
            ),
            impactoVeiculoSobreRendaPercent: `${diag.transport.totals.vehicleIncomeImpactPercent.toFixed(1)}%`,
            impactoVeiculoComProvisaoSobreRendaPercent: `${diag.transport.totals.vehicleWithProvisionIncomeImpactPercent.toFixed(1)}%`,
            financiamento: {
              natureza: 'compromisso financeiro fixo contratual',
              valorMensal: formatBRLServer(diag.transport.subcategories.financing.currentMonthAmount),
              diaVencimento: diag.transport.subcategories.financing.dueDay,
              parcelasRestantes: diag.transport.subcategories.financing.remainingInstallments,
              regraContratual: diag.transport.subcategories.financing.contractProtectionNote,
            },
            combustivel: {
              natureza: 'despesa variável',
              valorMesAtual: formatBRLServer(diag.transport.subcategories.fuel.currentMonthAmount),
              media3Meses: formatBRLServer(diag.transport.subcategories.fuel.average3m),
              variacaoVsMesesAnteriores:
                diag.transport.subcategories.fuel.deltaPercentVs3m !== null
                  ? `${diag.transport.subcategories.fuel.deltaPercentVs3m > 0 ? '+' : ''}${diag.transport.subcategories.fuel.deltaPercentVs3m.toFixed(0)}%`
                  : 'histórico insuficiente',
              historico3Meses: diag.transport.subcategories.fuel.last3Months.map((p) => ({
                mes: p.label,
                valor: formatBRLServer(p.amount),
              })),
            },
            manutencao: {
              realizadoNoMes: formatBRLServer(diag.transport.subcategories.maintenance.realizedCurrentMonth),
              realizadoUltimos6Meses: formatBRLServer(
                diag.transport.subcategories.maintenance.realizedLast6MonthsTotal,
              ),
              provisaoMensalConfigurada: formatBRLServer(
                diag.transport.subcategories.maintenance.monthlyProvision,
              ),
              provisaoMensalPreventivaSugerida: formatBRLServer(
                diag.transport.subcategories.maintenance.suggestedMonthlyProvision,
              ),
              saldoProvisaoAcumulado: formatBRLServer(
                diag.transport.subcategories.maintenance.accumulatedProvisionBalance,
              ),
              projecaoProvisao12Meses: formatBRLServer(
                diag.transport.subcategories.maintenance.projectedProvision12m,
              ),
              regraContabil: diag.transport.subcategories.maintenance.provisionAccountingNote,
            },
            propostaDistribuicaoAssistida: {
              prontaParaAprovacao: diag.transport.distributionProposal.ready,
              motivo: diag.transport.distributionProposal.reason,
              propostaFinanciamento: formatBRLServer(diag.transport.distributionProposal.financingLimit),
              propostaCombustivel: formatBRLServer(diag.transport.distributionProposal.fuelLimit),
              propostaManutencao: formatBRLServer(diag.transport.distributionProposal.maintenanceLimit),
            },
            oportunidadesReducao: diag.transport.reductionOpportunities,
          },
          reservaEProvisoesSeparadas: {
            reservaFinanceiraPrincipal: {
              percentual: `${diag.transport.provisions.mainReserve.percentTarget}%`,
              referenciaMensal: formatBRLServer(diag.transport.provisions.mainReserve.referenceMonthly),
              aporteRecomendadoMes: formatBRLServer(diag.transport.provisions.mainReserve.recommendedMonthly),
              saldoAcumulado: formatBRLServer(diag.transport.provisions.mainReserve.accumulatedBalance),
            },
            provisaoManutencaoVeiculo: {
              mensalConfigurado: formatBRLServer(
                diag.transport.provisions.vehicleMaintenanceProvision.monthlyProvision,
              ),
              sugeridoMensal: formatBRLServer(
                diag.transport.provisions.vehicleMaintenanceProvision.suggestedMonthlyProvision,
              ),
              saldoAcumulado: formatBRLServer(
                diag.transport.provisions.vehicleMaintenanceProvision.accumulatedBalance,
              ),
              contabilizadaComoDespesaRealizada: false,
            },
            provisaoDespesasExtraordinarias: {
              mensalConfigurado: formatBRLServer(
                diag.transport.provisions.extraordinaryProvision.monthlyProvision,
              ),
              saldoAcumulado: formatBRLServer(
                diag.transport.provisions.extraordinaryProvision.accumulatedBalance,
              ),
              contabilizadaComoDespesaRealizada: false,
            },
            totalProvisoesMensais: formatBRLServer(diag.transport.provisions.totalMonthlyProvisions),
            totalComprometidoNoPlanejamento: formatBRLServer(
              diag.transport.provisions.totalMonthlyPlanningCommitments,
            ),
            margemLivreAposReservaEProvisoes: formatBRLServer(
              diag.transport.provisions.safeToSpendAfterProvisions,
            ),
          },
        }
      : {}),
    ...(diag.smartBudget
      ? {
          orcamentoInteligenteGlobal: {
            modoAssistido: true,
            statusProposta: diag.smartBudget.proposalStatus,
            receitaEfetivamenteRecebidaNoMes: formatBRLServer(
              diag.smartBudget.incomeSummary.receivedIncomeMonth,
            ),
            quantidadeReceitasRecebidas: diag.smartBudget.incomeSummary.receivedIncomesCount,
            receitasPendentesExcluidas: formatBRLServer(
              diag.smartBudget.incomeSummary.pendingIncomeMonth,
            ),
            notaPendenciasExcluidas: diag.smartBudget.incomeSummary.pendingExcludedNote,
            reservaPrincipalRecomendada: formatBRLServer(
              diag.smartBudget.reserveAndProvisions.mainReserveRecommended,
            ),
            reservaPrincipalReferencia10PctMes: formatBRLServer(
              diag.smartBudget.reserveAndProvisions.mainReserveReferenceMonth,
            ),
            provisaoManutencaoVeiculoRecomendada: formatBRLServer(
              diag.smartBudget.reserveAndProvisions.maintenanceProvisionRecommended,
            ),
            provisaoExtraordinariaRecomendada: formatBRLServer(
              diag.smartBudget.reserveAndProvisions.extraordinaryProvisionRecommended,
            ),
            totalReservaEProvisoes: formatBRLServer(
              diag.smartBudget.reserveAndProvisions.totalReserveAndProvisions,
            ),
            totalCompromissosFixos: formatBRLServer(diag.smartBudget.totals.totalFixedCommitments),
            totalCategoriasRecomendado: formatBRLServer(
              diag.smartBudget.totals.totalCategoriesRecommended,
            ),
            totalGeralAlocado: formatBRLServer(diag.smartBudget.totals.totalAllocated),
            respeitaReceitaDisponivel: diag.smartBudget.totals.withinAvailableIncome,
            saldoPlanejadoRestante: formatBRLServer(
              diag.smartBudget.diagnostic.plannedRemainingBalance,
            ),
            margemSegurancaRetida: formatBRLServer(
              diag.smartBudget.diagnostic.safetyMarginRetained,
            ),
            espacoEstritamenteDiscricionario: formatBRLServer(
              diag.smartBudget.diagnostic.strictlyDiscretionaryAvailable,
            ),
            notaSaldoRestante: diag.smartBudget.diagnostic.remainingBalanceNote,
            receitaCobreCompromissos: diag.smartBudget.diagnostic.isIncomeSufficient,
            deficitCompromissos: formatBRLServer(diag.smartBudget.diagnostic.deficitAmount),
            explicacaoSuficiencia: diag.smartBudget.diagnostic.sufficiencyExplanation,
            categoriasDistribuidas: diag.smartBudget.categories.map((c) => ({
              categoria: c.categoryName,
              essencial: c.isEssential,
              natureza: c.nature,
              compromissoFixo: formatBRLServer(c.fixedAndRecurringAmount),
              gastoMesAtual: formatBRLServer(c.currentMonthSpent),
              mediaHistorica3Meses: formatBRLServer(c.historicalAvg3m),
              limiteRecomendado: formatBRLServer(c.recommendedLimit),
              participacaoReceita: `${c.shareOfReceivedIncomePercent.toFixed(1)}%`,
              pressao: c.pressureLevel,
              precisaAvaliacaoUsuario: c.needsUserEvaluation,
              justificativa: c.justification,
            })),
            categoriasMaiorPressao: diag.smartBudget.diagnostic.pressuredCategories.map((p) => ({
              categoria: p.categoryName,
              limite: formatBRLServer(p.recommendedLimit),
              participacao: `${p.sharePercent.toFixed(1)}%`,
              motivo: p.reason,
            })),
            categoriasSemHistoricoAguardandoAvaliacao:
              diag.smartBudget.diagnostic.categoriesNeedingEvaluation,
            ajustesParaEquilibrio: diag.smartBudget.diagnostic.balanceAdjustments,
          },
        }
      : {}),
    ...(attachedSimulation
      ? {
          simulacaoSolicitadaPeloUsuario: {
            somenteLeitura: true,
            cenario: attachedSimulation.input.description,
            tipo: attachedSimulation.input.scenarioType,
            valor: formatBRLServer(attachedSimulation.input.amount),
            parcelas: attachedSimulation.input.installments || 1,
            vereditoCalculado: attachedSimulation.verdict,
            tituloVeredito: attachedSimulation.verdictTitle,
            resumoCalculado: attachedSimulation.summaryText,
            notaAVistaVsParcelado: attachedSimulation.comparison.cashVsInstallmentNote,
            impacto4Meses: attachedSimulation.monthlyImpact.map((m) => ({
              mes: m.label,
              saldoAtual: formatBRLServer(m.baselineBalance),
              saldoSimulado: formatBRLServer(m.simulatedBalance),
              riscoNegativo: m.riskOfNegative,
            })),
            consequenciasCalculadas: attachedSimulation.consequences,
          },
        }
      : {}),
    ...(inlinePurchase && !attachedSimulation
      ? {
          comparativoCompraDetectadaNaPergunta: {
            somenteLeitura: true,
            valorTotal: formatBRLServer(inlinePurchase.amount),
            aVista: {
              veredito: inlinePurchase.cashSimulation.verdict,
              fechamentoDoMesSimulado: formatBRLServer(
                inlinePurchase.cashSimulation.comparison.simulatedMonthEndBalance,
              ),
              comprometimentoSimulado: `${inlinePurchase.cashSimulation.comparison.simulatedCommitmentPercent.toFixed(0)}%`,
              consequencias: inlinePurchase.cashSimulation.consequences,
            },
            parcelado: {
              parcelas: inlinePurchase.installments,
              valorParcela: formatBRLServer(inlinePurchase.amount / inlinePurchase.installments),
              veredito: inlinePurchase.installmentSimulation.verdict,
              fechamentoDoMesSimulado: formatBRLServer(
                inlinePurchase.installmentSimulation.comparison.simulatedMonthEndBalance,
              ),
              comprometimentoSimulado: `${inlinePurchase.installmentSimulation.comparison.simulatedCommitmentPercent.toFixed(0)}%`,
              notaComparativa: inlinePurchase.installmentSimulation.comparison.cashVsInstallmentNote,
              consequencias: inlinePurchase.installmentSimulation.consequences,
            },
          },
        }
      : {}),
  };
}

const SYSTEM_INSTRUCTION = `Você é o Assistente Financeiro Inteligente do aplicativo GRANA GO.
Sua função é atuar como um consultor financeiro pessoal claro, direto, prático e empático em português do Brasil, interpretando exclusivamente os números pré-calculados pelo motor financeiro determinístico fornecidos em DADOS_CALCULADOS.

REGRAS INVIOLÁVEIS:
1. NUNCA invente valores, saldos, porcentagens, metas, faturas ou projeções. Use SOMENTE os números presentes em DADOS_CALCULADOS.
2. Quando os dados estiverem incompletos (por exemplo, sem receitas cadastradas, sem despesas ou menos de 3 meses de histórico), deixe isso explícito de forma transparente e oriente o usuário sobre o que cadastrar para melhorar a precisão.
3. Sempre responda com justificativas, valores exatos e consequências práticas para o orçamento do mês e dos próximos meses.
4. Ao falar sobre reserva financeira, diferencie claramente: reserva acumulada, reserva recomendada (citando a referência de percentual sobre a média de receitas recebidas nos últimos 3 meses e o aporte viável no mês) e reserva projetada (3 e 12 meses).
5. Ao responder sobre compras ou parcelamento, compare impacto à vista vs. parcelado com base nos cálculos fornecidos.
6. NUNCA afirme que você alterou saldos, pagou contas, transferiu dinheiro, alterou limites orçamentários ou modificou registros reais. Todas as análises e simulações são somente leitura e operam em modo assistido (qualquer mudança exige aprovação explícita do usuário).
7. Ao analisar Transporte e Veículo:
   - Diferencie claramente despesas fixas (Financiamento) de despesas variáveis (Combustível, Manutenção realizada e outros).
   - NUNCA recomende cortar ou cancelar o financiamento sem alertar para a avaliação prévia das condições contratuais (juros, amortização, portabilidade ou multas).
   - Mantenha estritamente separadas a Reserva financeira principal (10%), a Provisão preventiva de manutenção do veículo e a Provisão para despesas extraordinárias, deixando claro que provisões não são despesas já realizadas, mas compromissos de planejamento.
   - Não divida automaticamente o orçamento total de Transporte (referência inicial R$ 1.650,00) sem dados reais; quando houver dados suficientes, apresente a proposta apenas para aprovação do usuário.
8. Ao analisar o Orçamento Inteligente Global e a distribuição da receita recebida:
   - Baseie a distribuição EXCLUSIVAMENTE na receita efetivamente recebida no mês (NUNCA considere receitas previstas, pendentes ou canceladas como dinheiro disponível).
   - Contemple TODAS as categorias do usuário (Alimentação, Assinaturas, Compras, Contas Básicas, Educação, Lazer, Moradia, Outros Gastos, Saúde, Transporte e demais categorias existentes) + Reserva principal (10%) + Provisão de manutenção do veículo + Provisão extraordinária, sem duplicidade.
   - Nunca divida valores igualmente entre categorias e nunca atribua valores arbitrários a categorias sem histórico suficiente — indique claramente quais categorias precisam de avaliação do usuário.
   - Explique se a receita recebida cobre os compromissos, quais categorias mais pressionam o orçamento, quanto foi reservado, quanto está comprometido e quais ajustes melhoram o equilíbrio.
   - NUNCA classifique todo o saldo planejado restante como dinheiro livre para gastar — diferencie sempre o saldo planejado restante, a margem de segurança retida e o espaço estritamente discricionário.
9. Escreva em linguagem natural limpa, organizada em parágrafos curtos (sem tabelas Markdown complexas e sem excesso de asteriscos).
10. Retorne JSON válido conforme o schema solicitado, escolhendo de 2 a 4 chaves em highlightMetricKeys que melhor ilustram sua resposta.`;

interface ParsedAssistantReply {
  answer: string;
  recommendations: string[];
  highlightMetricKeys: MetricKey[];
}

async function callGeminiWithTimeout(
  ai: GoogleGenAI,
  attempt: ModelAttempt,
  contents: string,
): Promise<ParsedAssistantReply> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('TIMEOUT')), attempt.timeoutMs);
  });

  const config: Record<string, unknown> = {
    systemInstruction: SYSTEM_INSTRUCTION,
    thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: {
          type: Type.STRING,
          description:
            'Resposta contextualizada em português do Brasil, clara e direta, baseada exclusivamente nos números pré-calculados.',
        },
        recommendations: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'De 1 a 4 recomendações práticas e objetivas para o usuário aplicar neste mês.',
        },
        highlightMetricKeys: {
          type: Type.ARRAY,
          items: {
            type: Type.STRING,
            enum: VALID_METRIC_KEYS,
          },
          description: 'De 2 a 4 chaves de indicadores determinísticos mais relevantes para exibir junto à resposta.',
        },
      },
      required: ['answer', 'recommendations', 'highlightMetricKeys'],
    },
  };

  let response;
  try {
    response = await Promise.race([
      ai.models.generateContent({
        model: attempt.model,
        contents,
        config,
      }),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('EMPTY_RESPONSE');
  }

  let parsed: {
    answer?: unknown;
    recommendations?: unknown;
    highlightMetricKeys?: unknown;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const start = rawText.indexOf('{');
    const end = rawText.lastIndexOf('}');
    if (start !== -1 && end > start) {
      parsed = JSON.parse(rawText.slice(start, end + 1));
    } else {
      throw new Error('INVALID_JSON');
    }
  }

  const answer = String(parsed.answer || '').trim();
  if (!answer) {
    throw new Error('EMPTY_ANSWER');
  }

  const recommendations = Array.isArray(parsed.recommendations)
    ? parsed.recommendations
        .map((r) => String(r || '').trim())
        .filter((r) => r.length > 0)
        .slice(0, 4)
    : [];

  const highlightMetricKeys = Array.isArray(parsed.highlightMetricKeys)
    ? (parsed.highlightMetricKeys
        .map((k) => String(k || '').trim())
        .filter((k): k is MetricKey => VALID_METRIC_KEYS.includes(k as MetricKey))
        .slice(0, 4))
    : [];

  return { answer, recommendations, highlightMetricKeys };
}

export async function sendAssistantMessage(
  userId: string,
  conversationId: string,
  input: {
    message: string;
    month?: string;
    simulation?: AssistantSimulationInput;
  },
): Promise<{
  conversation: AssistantConversation;
  userMessage: AssistantMessage;
  assistantMessage: AssistantMessage;
}> {
  const convRow = assertConversationOwnership(userId, conversationId);
  const cleanMessage = String(input.message || '').trim();
  if (!cleanMessage) {
    throw new ServiceError('Digite uma pergunta para conversar com o Assistente Financeiro.', 400);
  }
  if (cleanMessage.length > 2000) {
    throw new ServiceError('A mensagem excede o limite máximo de 2.000 caracteres.', 400);
  }

  // 1. Deterministic Financial Engine (100% isolated by userId)
  const diagnostic = buildMonthlyDiagnostic(userId, input.month);
  let attachedSimulation: AssistantSimulationResult | null = null;
  if (input.simulation) {
    attachedSimulation = runFinancialSimulation(userId, input.simulation, input.month);
  }
  const inlinePurchase = !attachedSimulation
    ? detectInlinePurchaseQuery(userId, cleanMessage, input.month)
    : null;

  // 2. Load recent conversation history for continuity (last 8 messages, no PII)
  const historyRows = db
    .prepare(
      `SELECT role, content
       FROM assistant_messages
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC
       LIMIT 8`,
    )
    .all(conversationId, userId) as Array<{ role: 'user' | 'assistant'; content: string }>;

  const historyLines = historyRows
    .reverse()
    .map((h) => `${h.role === 'user' ? 'Usuário' : 'Assistente'}: ${h.content.slice(0, 450)}`);

  const firstName = getUserFirstName(userId);
  const latestMonthlyClosingSummary = getLatestMonthlyClosingSummaryForAssistant(userId);
  const contextPayload = buildSanitizedContextPayload(
    firstName,
    diagnostic,
    attachedSimulation,
    inlinePurchase,
    latestMonthlyClosingSummary,
  );

  const promptParts = [
    'DADOS_CALCULADOS (fonte única de verdade, já calculada pelo motor determinístico):',
    JSON.stringify(contextPayload),
  ];
  if (historyLines.length > 0) {
    promptParts.push('', 'HISTORICO_RECENTE_DA_CONVERSA:', ...historyLines);
  }
  promptParts.push('', `PERGUNTA_ATUAL_DO_USUARIO: ${cleanMessage}`);
  const fullPrompt = promptParts.join('\n');

  // 3. Call Gemini API server-side (no fake fallback if AI is genuinely down)
  const ai = getGenAIClient();
  let aiReply: ParsedAssistantReply | null = null;
  let lastError: unknown = null;

  for (const attempt of ASSISTANT_MODEL_CHAIN) {
    if (attempt.retryDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, attempt.retryDelayMs));
    }
    try {
      aiReply = await callGeminiWithTimeout(ai, attempt, fullPrompt);
      break;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('API_KEY_INVALID') || msg.includes('401') || msg.includes('403')) {
        throw new ServiceError(
          'A chave da API Gemini configurada no servidor é inválida ou não tem permissão. Verifique a configuração de ambiente.',
          503,
        );
      }
      console.warn(`Assistant model attempt failed (${attempt.model}):`, msg);
    }
  }

  if (!aiReply) {
    const errMsg = lastError instanceof Error ? lastError.message : '';
    if (errMsg === 'TIMEOUT') {
      throw new ServiceError(
        'O Assistente Financeiro demorou além do esperado para responder. Tente enviar sua pergunta novamente.',
        504,
      );
    }
    if (errMsg.includes('429') || errMsg.toLowerCase().includes('quota')) {
      throw new ServiceError(
        'Limite temporário de requisições de IA atingido. Aguarde alguns instantes e tente novamente.',
        503,
      );
    }
    throw new ServiceError(
      'Não foi possível obter resposta do Assistente Financeiro no momento. Tente novamente em instantes.',
      502,
    );
  }

  // 4. Map deterministic metric chips strictly from pre-calculated diagnostic / simulation
  const metricKeys =
    aiReply.highlightMetricKeys.length >= 2
      ? aiReply.highlightMetricKeys
      : pickDefaultMetricKeysForQuestion(cleanMessage);

  const uniqueKeys = Array.from(new Set(metricKeys)).slice(0, 4);
  const metrics: AssistantMetricChip[] = attachedSimulation
    ? attachedSimulation.metrics
    : uniqueKeys.map((k) => buildMetricChipFromKey(k, diagnostic));

  // 5. Persist messages atomically and update conversation metadata
  const nowUser = new Date().toISOString();
  const nowAssistant = new Date(Date.now() + 5).toISOString();
  const userMsgId = crypto.randomUUID();
  const assistantMsgId = crypto.randomUUID();

  const shouldRename = convRow.title === 'Nova conversa' || !convRow.title.trim();
  const nextTitle = shouldRename ? deriveConversationTitle(cleanMessage) : convRow.title;

  withTransaction(() => {
    db.prepare(
      `INSERT INTO assistant_messages
        (id, conversation_id, user_id, role, content, metrics_json, recommendations_json, simulation_json, created_at)
       VALUES (?, ?, ?, 'user', ?, '[]', '[]', ?, ?)`,
    ).run(
      userMsgId,
      conversationId,
      userId,
      cleanMessage,
      attachedSimulation ? JSON.stringify(attachedSimulation) : null,
      nowUser,
    );

    db.prepare(
      `INSERT INTO assistant_messages
        (id, conversation_id, user_id, role, content, metrics_json, recommendations_json, simulation_json, created_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)`,
    ).run(
      assistantMsgId,
      conversationId,
      userId,
      aiReply.answer,
      JSON.stringify(metrics),
      JSON.stringify(aiReply.recommendations),
      attachedSimulation ? JSON.stringify(attachedSimulation) : null,
      nowAssistant,
    );

    db.prepare(
      'UPDATE assistant_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    ).run(nextTitle, nowAssistant, conversationId, userId);
  });
  checkpointDb('PASSIVE');

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM assistant_messages WHERE conversation_id = ? AND user_id = ?')
    .get(conversationId, userId) as { cnt: number };

  return {
    conversation: {
      id: conversationId,
      title: nextTitle,
      createdAt: convRow.created_at,
      updatedAt: nowAssistant,
      messageCount: Number(countRow?.cnt || 2),
      lastMessagePreview: aiReply.answer.replace(/\s+/g, ' ').trim().slice(0, 90),
    },
    userMessage: {
      id: userMsgId,
      conversationId,
      role: 'user',
      content: cleanMessage,
      metrics: [],
      recommendations: [],
      simulationSummary: attachedSimulation,
      createdAt: nowUser,
    },
    assistantMessage: {
      id: assistantMsgId,
      conversationId,
      role: 'assistant',
      content: aiReply.answer,
      metrics,
      recommendations: aiReply.recommendations,
      simulationSummary: attachedSimulation,
      createdAt: nowAssistant,
    },
  };
}
