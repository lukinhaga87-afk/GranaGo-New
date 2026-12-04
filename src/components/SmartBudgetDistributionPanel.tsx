import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Compass,
  Edit3,
  Info,
  Lock,
  PieChart,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import { ConfirmModal } from './ConfirmModal';
import { CurrencyInput } from './CurrencyInput';
import { formatBRL, parseCurrencyInput } from '../utils/format';
import type { SmartBudgetDistribution } from '../types/finance';

interface SmartBudgetDistributionPanelProps {
  data: SmartBudgetDistribution;
  onUpdated: (next: SmartBudgetDistribution) => void;
  onAskAssistant?: (question: string) => void;
  onOpenPlanning?: () => void;
  compact?: boolean;
}

function toInputMoney(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '';
  return val.toFixed(2).replace('.', ',');
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function getStatusBadge(status: SmartBudgetDistribution['proposalStatus']) {
  switch (status) {
    case 'approved':
      return {
        label: 'Distribuição aprovada',
        className: 'bg-emerald-100 text-[#14532D] border-emerald-200',
      };
    case 'needs_review':
      return {
        label: 'Receita alterada — revisar proposta',
        className: 'bg-amber-100 text-amber-900 border-amber-300',
      };
    case 'rejected':
      return {
        label: 'Proposta rejeitada',
        className: 'bg-slate-100 text-slate-700 border-slate-200',
      };
    case 'awaiting_income':
      return {
        label: 'Aguardando receita recebida',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    default:
      return {
        label: 'Aguardando sua aprovação',
        className: 'bg-emerald-50 text-[#0B3B2B] border-emerald-200',
      };
  }
}

function getNatureBadge(nature: SmartBudgetDistribution['categories'][number]['nature']) {
  switch (nature) {
    case 'fixed':
      return { label: 'Fixo contratual', className: 'bg-[#0B3B2B]/10 text-[#0B3B2B]' };
    case 'mixed':
      return { label: 'Fixo + Variável', className: 'bg-emerald-50 text-[#14532D]' };
    case 'needs_evaluation':
      return { label: 'Avaliar categoria', className: 'bg-amber-50 text-amber-800' };
    default:
      return { label: 'Variável', className: 'bg-slate-100 text-slate-700' };
  }
}

export function SmartBudgetDistributionPanel({
  data,
  onUpdated,
  onAskAssistant,
  onOpenPlanning,
  compact = false,
}: SmartBudgetDistributionPanelProps) {
  const { showToast } = useToast();
  const [editMode, setEditMode] = useState(false);
  const [showAllCategories, setShowAllCategories] = useState(!compact);

  // Editable draft values (initialized from deterministic proposal)
  const [reserveInput, setReserveInput] = useState('');
  const [maintProvInput, setMaintProvInput] = useState('');
  const [extraProvInput, setExtraProvInput] = useState('');
  const [catInputs, setCatInputs] = useState<Record<string, string>>({});

  // Confirm modals
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setReserveInput(toInputMoney(data.reserveAndProvisions.mainReserveRecommended));
    setMaintProvInput(toInputMoney(data.reserveAndProvisions.maintenanceProvisionRecommended));
    setExtraProvInput(toInputMoney(data.reserveAndProvisions.extraordinaryProvisionRecommended));
    const map: Record<string, string> = {};
    for (const c of data.categories) {
      map[c.categoryId] = toInputMoney(c.recommendedLimit);
    }
    setCatInputs(map);
    setEditMode(false);
  }, [data]);

  const draftSummary = useMemo(() => {
    if (!editMode) {
      return {
        reserve: data.reserveAndProvisions.mainReserveRecommended,
        maintProv: data.reserveAndProvisions.maintenanceProvisionRecommended,
        extraProv: data.reserveAndProvisions.extraordinaryProvisionRecommended,
        categoriesTotal: data.totals.totalCategoriesRecommended,
        totalAllocated: data.totals.totalAllocated,
        remaining: data.totals.plannedRemainingBalance,
        exceedsIncome: !data.totals.withinAvailableIncome,
      };
    }
    const reserve = roundMoney(parseCurrencyInput(reserveInput));
    const maintProv = roundMoney(parseCurrencyInput(maintProvInput));
    const extraProv = roundMoney(parseCurrencyInput(extraProvInput));
    const categoriesTotal = roundMoney(
      data.categories.reduce(
        (sum, c) => sum + parseCurrencyInput(catInputs[c.categoryId] || ''),
        0,
      ),
    );
    const totalAllocated = roundMoney(reserve + maintProv + extraProv + categoriesTotal);
    const remaining = roundMoney(data.incomeSummary.receivedIncomeMonth - totalAllocated);
    const exceedsIncome = totalAllocated > roundMoney(data.incomeSummary.receivedIncomeMonth + 0.01);
    return {
      reserve,
      maintProv,
      extraProv,
      categoriesTotal,
      totalAllocated,
      remaining,
      exceedsIncome,
    };
  }, [editMode, reserveInput, maintProvInput, extraProvInput, catInputs, data]);

  const handleConfirmApprove = async () => {
    setSubmitting(true);
    try {
      const allocations = data.categories.map((c) => ({
        categoryId: c.categoryId,
        limitAmount: editMode
          ? roundMoney(parseCurrencyInput(catInputs[c.categoryId] || ''))
          : c.recommendedLimit,
      }));
      const res = await apiRequest<{ smartBudget: SmartBudgetDistribution }>(
        '/api/budget/smart/approve',
        {
          method: 'POST',
          body: JSON.stringify({
            month: data.month,
            confirmed: true,
            reserveAmount: draftSummary.reserve,
            maintenanceProvision: draftSummary.maintProv,
            extraordinaryProvision: draftSummary.extraProv,
            allocations,
            notes: editMode
              ? 'Proposta ajustada e aprovada manualmente pelo usuário.'
              : 'Proposta global aprovada pelo usuário.',
          }),
        },
      );
      setConfirmApproveOpen(false);
      setEditMode(false);
      onUpdated(res.smartBudget);
      showToast('Distribuição global aprovada e aplicada aos seus orçamentos mensais.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao aprovar distribuição.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReject = async () => {
    setSubmitting(true);
    try {
      const res = await apiRequest<{ smartBudget: SmartBudgetDistribution }>(
        '/api/budget/smart/reject',
        {
          method: 'POST',
          body: JSON.stringify({
            month: data.month,
            confirmed: true,
            notes: 'Proposta rejeitada pelo usuário; limites atuais preservados.',
          }),
        },
      );
      setConfirmRejectOpen(false);
      setEditMode(false);
      onUpdated(res.smartBudget);
      showToast('Proposta rejeitada. Nenhum limite orçamentário foi alterado.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao rejeitar proposta.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = getStatusBadge(data.proposalStatus);
  const visibleCategories = showAllCategories ? data.categories : data.categories.slice(0, 5);
  const allocationPercent =
    data.incomeSummary.receivedIncomeMonth > 0
      ? Math.min(100, (draftSummary.totalAllocated / data.incomeSummary.receivedIncomeMonth) * 100)
      : 0;

  return (
    <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
      {/* Top Header */}
      <div className="bg-[#0B3B2B] text-white p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FDE68A]">
                <PieChart className="w-4 h-4 text-[#D4AF37]" />
                Orçamento Inteligente Global
              </span>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-md border ${statusBadge.className}`}
              >
                {statusBadge.label}
              </span>
            </div>
            <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight">
              Distribuição da Receita Recebida · {data.monthLabel}
            </h2>
            <p className="text-xs text-emerald-100/85 leading-relaxed max-w-2xl">
              Análise global contemplando todas as suas {data.categories.length} categorias, compromissos fixos, reserva principal ({data.reserveAndProvisions.mainReservePercent}%) e provisões separadas. Modo assistido: nenhum limite é alterado sem sua aprovação.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onAskAssistant ? (
              <button
                type="button"
                onClick={() =>
                  onAskAssistant(
                    'Como devo distribuir minha receita recebida neste mês entre todas as categorias e provisões?',
                  )
                }
                className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <Bot className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>Discutir com IA</span>
              </button>
            ) : null}
            {onOpenPlanning ? (
              <button
                type="button"
                onClick={onOpenPlanning}
                className="min-h-[38px] px-3 rounded-xl bg-[#D4AF37] hover:bg-[#c6a12e] text-[#0B3B2B] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
              >
                <span>Gerenciar em Orçamentos</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* 5-Card Global Accounting Strip (Zero Double-Counting) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="rounded-xl bg-white/10 border border-white/10 p-3">
            <span className="text-[11px] text-emerald-100/80 block">Receita recebida</span>
            <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-white block mt-0.5">
              {formatBRL(data.incomeSummary.receivedIncomeMonth)}
            </span>
            <span className="text-[10px] text-emerald-200/80 block mt-0.5">
              {data.incomeSummary.receivedIncomesCount} entrada(s) confirmada(s)
            </span>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/10 p-3">
            <span className="text-[11px] text-emerald-100/80 block">
              Reserva principal ({data.reserveAndProvisions.mainReservePercent}%)
            </span>
            <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-[#22C55E] block mt-0.5">
              {formatBRL(draftSummary.reserve)}
            </span>
            <span className="text-[10px] text-emerald-200/80 block mt-0.5">
              Ref. média 3m: {formatBRL(data.reserveAndProvisions.mainReserveReference3m)}
            </span>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/10 p-3">
            <span className="text-[11px] text-emerald-100/80 block">Provisões separadas</span>
            <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-[#FDE68A] block mt-0.5">
              {formatBRL(roundMoney(draftSummary.maintProv + draftSummary.extraProv))}
            </span>
            <span className="text-[10px] text-emerald-200/80 block mt-0.5">
              Manut. {formatBRL(draftSummary.maintProv)} · Extra {formatBRL(draftSummary.extraProv)}
            </span>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/10 p-3">
            <span className="text-[11px] text-emerald-100/80 block">Orçamento categorias</span>
            <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-white block mt-0.5">
              {formatBRL(draftSummary.categoriesTotal)}
            </span>
            <span className="text-[10px] text-emerald-200/80 block mt-0.5">
              Fixos protegidos: {formatBRL(data.totals.totalFixedCommitments)}
            </span>
          </div>

          <div className="col-span-2 lg:col-span-1 rounded-xl bg-white/10 border border-white/10 p-3">
            <span className="text-[11px] text-emerald-100/80 block">Saldo planejado restante</span>
            <span
              className={`font-mono tabular-nums text-base sm:text-lg font-extrabold block mt-0.5 ${
                draftSummary.remaining < 0 ? 'text-rose-300' : 'text-white'
              }`}
            >
              {formatBRL(draftSummary.remaining)}
            </span>
            <span className="text-[10px] text-[#FDE68A] block mt-0.5">
              Não é 100% dinheiro livre
            </span>
          </div>
        </div>

        {/* Allocation Conservation Meter */}
        {data.hasReceivedIncome ? (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-emerald-100/90">
              <span>
                Total distribuído (reserva + provisões + categorias):{' '}
                <strong className="font-mono text-white">
                  {formatBRL(draftSummary.totalAllocated)}
                </strong>
              </span>
              <span className="font-mono font-bold">
                {data.incomeSummary.receivedIncomeMonth > 0
                  ? `${((draftSummary.totalAllocated / data.incomeSummary.receivedIncomeMonth) * 100).toFixed(1)}% da receita recebida`
                  : '0%'}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-white/15 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  draftSummary.exceedsIncome ? 'bg-rose-400' : 'bg-[#22C55E]'
                }`}
                style={{ width: `${allocationPercent}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Body */}
      <div className="p-5 space-y-5">
        {/* Pending Incomes Excluded Notice */}
        {data.incomeSummary.pendingIncomeMonth > 0 ? (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-950">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{data.incomeSummary.pendingExcludedNote}</span>
          </div>
        ) : null}

        {/* Diagnostic Sufficiency Banner */}
        <div
          className={`rounded-xl border p-4 space-y-2.5 ${
            !data.hasReceivedIncome
              ? 'bg-slate-50 border-slate-200'
              : data.diagnostic.isIncomeSufficient
                ? 'bg-emerald-50/60 border-emerald-200'
                : 'bg-rose-50 border-rose-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {!data.hasReceivedIncome ? (
              <Info className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            ) : data.diagnostic.isIncomeSufficient ? (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 text-xs leading-relaxed">
              <p className="font-bold text-[#0B3B2B]">Diagnóstico da distribuição</p>
              <p className="text-slate-700">{data.diagnostic.sufficiencyExplanation}</p>
            </div>
          </div>

          {/* Explicit Remaining Balance Safeguard (Never classify all remaining balance as free spending money) */}
          <div className="rounded-lg bg-white/90 border border-slate-200/80 p-3 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#0B3B2B] inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A]" />
                Proteção do saldo planejado restante
              </span>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                <span className="text-slate-600">
                  Margem retida: <strong className="text-[#0B3B2B]">{formatBRL(data.diagnostic.safetyMarginRetained)}</strong>
                </span>
                <span className="text-emerald-700">
                  Espaço discricionário máx.:{' '}
                  <strong>{formatBRL(data.diagnostic.strictlyDiscretionaryAvailable)}</strong>
                </span>
              </div>
            </div>
            <p className="text-slate-600 leading-relaxed">{data.diagnostic.remainingBalanceNote}</p>
          </div>

          {/* Pressured Categories & Adjustments */}
          {data.diagnostic.pressuredCategories.length > 0 ||
          data.diagnostic.balanceAdjustments.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {data.diagnostic.pressuredCategories.length > 0 ? (
                <div className="rounded-lg bg-white/80 border border-slate-200/80 p-3 space-y-1.5">
                  <p className="text-[11px] font-bold text-[#0B3B2B]">
                    Categorias com maior pressão no orçamento
                  </p>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {data.diagnostic.pressuredCategories.map((p) => (
                      <li key={p.categoryId} className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-[#0B3B2B]">{p.categoryName}</span>
                        <span className="font-mono text-[11px] text-amber-800 shrink-0">
                          {formatBRL(p.recommendedLimit)} ({p.sharePercent.toFixed(0)}%)
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {data.diagnostic.balanceAdjustments.length > 0 ? (
                <div className="rounded-lg bg-white/80 border border-slate-200/80 p-3 space-y-1.5">
                  <p className="text-[11px] font-bold text-[#0B3B2B] inline-flex items-center gap-1">
                    <Compass className="w-3.5 h-3.5 text-[#16A34A]" />
                    Ajustes para melhorar o equilíbrio
                  </p>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {data.diagnostic.balanceAdjustments.slice(0, 3).map((adj, idx) => (
                      <li key={idx} className="leading-relaxed">
                        • {adj}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Editable Reserve & Separated Provisions Row (Visible in Edit Mode) */}
        {editMode ? (
          <div className="rounded-xl bg-emerald-50/50 border border-emerald-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#0B3B2B]">
                Ajustar Reserva Principal e Provisões Separadas
              </p>
              <span className="text-[11px] text-slate-500">
                Provisões não contam como despesa realizada
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reserva financeira principal ({data.reserveAndProvisions.mainReservePercent}%)
                </label>
                <CurrencyInput value={reserveInput} onChange={setReserveInput} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Provisão manutenção do veículo
                </label>
                <CurrencyInput value={maintProvInput} onChange={setMaintProvInput} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Provisão despesas extraordinárias
                </label>
                <CurrencyInput value={extraProvInput} onChange={setExtraProvInput} />
              </div>
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
            <span>{data.reserveAndProvisions.provisionsExcludedFromExpensesNote}</span>
          </p>
        )}

        {/* Validation Warning if Edited Total Exceeds Received Income */}
        {editMode && draftSummary.exceedsIncome ? (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>
              O total editado ({formatBRL(draftSummary.totalAllocated)}) ultrapassa a receita efetivamente recebida ({formatBRL(data.incomeSummary.receivedIncomeMonth)}) em{' '}
              <strong>{formatBRL(Math.abs(draftSummary.remaining))}</strong>. Reduza algum valor para poder aprovar.
            </span>
          </div>
        ) : null}

        {/* Per-Category Individualized Proposal List */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-[#0B3B2B]">
              Limites recomendados por categoria ({data.categories.length} categorias)
            </h3>
            {data.diagnostic.categoriesNeedingEvaluation.length > 0 ? (
              <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                {data.diagnostic.categoriesNeedingEvaluation.length} sem histórico (sem valor arbitrário)
              </span>
            ) : null}
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {visibleCategories.map((cat) => {
              const natureBadge = getNatureBadge(cat.nature);
              return (
                <div
                  key={cat.categoryId}
                  className="p-3.5 bg-white hover:bg-slate-50/60 transition-colors space-y-2"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: cat.categoryColor }}
                        />
                        <span className="font-display text-sm font-bold text-[#0B3B2B]">
                          {cat.categoryName}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${natureBadge.className}`}
                        >
                          {natureBadge.label}
                        </span>
                        {cat.isContractualProtected ? (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 inline-flex items-center gap-0.5">
                            <Lock className="w-2.5 h-2.5" />
                            Compromisso protegido
                          </span>
                        ) : null}
                        {cat.pressureLevel === 'high' ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                            Alta pressão
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                        <span>Fixo: {formatBRL(cat.fixedAndRecurringAmount)}</span>
                        <span>Gasto mês: {formatBRL(cat.currentMonthSpent)}</span>
                        <span>Média 3m: {formatBRL(cat.historicalAvg3m)}</span>
                        {cat.currentApprovedLimit > 0 ? (
                          <span className="text-emerald-700 font-semibold">
                            Aprovado atual: {formatBRL(cat.currentApprovedLimit)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      {editMode ? (
                        <div className="w-40">
                          <CurrencyInput
                            value={catInputs[cat.categoryId] ?? ''}
                            onChange={(val) =>
                              setCatInputs((prev) => ({ ...prev, [cat.categoryId]: val }))
                            }
                          />
                        </div>
                      ) : (
                        <div className="text-right">
                          <span className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-[#0B3B2B] block">
                            {formatBRL(cat.recommendedLimit)}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500">
                            {cat.shareOfReceivedIncomePercent.toFixed(1)}% da receita
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Justification */}
                  <p className="text-xs text-slate-600 leading-relaxed">{cat.justification}</p>

                  {/* Nested Transport Subcategories Summary (Zero Double-Counting) */}
                  {cat.transportSubcategoriesSummary ? (
                    <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-bold text-[#0B3B2B]">Subcategorias de Transporte:</span>
                      <span>
                        Financiamento (fixo):{' '}
                        <strong className="font-mono text-[#0B3B2B]">
                          {formatBRL(cat.transportSubcategoriesSummary.financingFixed)}
                        </strong>
                      </span>
                      <span>
                        Combustível:{' '}
                        <strong className="font-mono text-[#0B3B2B]">
                          {formatBRL(cat.transportSubcategoriesSummary.fuelVariable)}
                        </strong>
                      </span>
                      <span>
                        Manutenção realizada:{' '}
                        <strong className="font-mono text-[#0B3B2B]">
                          {formatBRL(cat.transportSubcategoriesSummary.maintenanceRealized)}
                        </strong>
                      </span>
                      <span className="text-emerald-700 font-semibold">
                        Sem divisão automática · Sem duplicidade
                      </span>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {data.categories.length > 5 && compact ? (
            <button
              type="button"
              onClick={() => setShowAllCategories((v) => !v)}
              className="text-xs font-bold text-[#16A34A] hover:underline"
            >
              {showAllCategories
                ? 'Mostrar menos categorias'
                : `Ver todas as ${data.categories.length} categorias da distribuição`}
            </button>
          ) : null}
        </div>

        {/* Assisted Mode Approval / Edit / Reject Action Bar */}
        <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-[11px] text-slate-500">
            {data.latestDecision ? (
              <span>
                Última decisão registrada:{' '}
                <strong className="text-[#0B3B2B]">
                  {data.latestDecision.status === 'approved' ? 'Aprovada' : 'Rejeitada'}
                </strong>{' '}
                (receita base {formatBRL(data.latestDecision.receivedIncomeSnapshot)}).
              </span>
            ) : (
              <span>
                Aprovar aplica apenas os limites mensais de orçamento e provisões — sem duplicar lançamentos.
              </span>
            )}
          </div>

          {data.hasReceivedIncome ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmRejectOpen(true)}
                disabled={submitting}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <XCircle className="w-4 h-4 text-slate-400" />
                <span>Rejeitar</span>
              </button>

              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                disabled={submitting}
                className="min-h-[42px] px-3.5 rounded-xl border border-[#0B3B2B]/25 hover:bg-emerald-50 text-[#0B3B2B] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{editMode ? 'Cancelar edição' : 'Editar limites'}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmApproveOpen(true)}
                disabled={submitting || draftSummary.exceedsIncome}
                className="min-h-[42px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                <span>{editMode ? 'Salvar e aprovar ajustes' : 'Aprovar distribuição'}</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Explicit Confirmation Modal: Approve */}
      <ConfirmModal
        open={confirmApproveOpen}
        onClose={() => setConfirmApproveOpen(false)}
        onConfirm={handleConfirmApprove}
        loading={submitting}
        danger={false}
        confirmLabel="Confirmar e aplicar limites"
        title="Aprovar distribuição global do orçamento?"
        message={`Você está aprovando ${formatBRL(draftSummary.totalAllocated)} sobre sua receita efetivamente recebida de ${formatBRL(data.incomeSummary.receivedIncomeMonth)} (Reserva principal: ${formatBRL(draftSummary.reserve)}, Provisões: ${formatBRL(roundMoney(draftSummary.maintProv + draftSummary.extraProv))}, Categorias: ${formatBRL(draftSummary.categoriesTotal)}). Apenas os tetos de orçamento mensal e provisões serão atualizados — nenhum lançamento financeiro será duplicado ou alterado.`}
      />

      {/* Explicit Confirmation Modal: Reject */}
      <ConfirmModal
        open={confirmRejectOpen}
        onClose={() => setConfirmRejectOpen(false)}
        onConfirm={handleConfirmReject}
        loading={submitting}
        danger={false}
        confirmLabel="Confirmar rejeição"
        title="Rejeitar esta proposta de distribuição?"
        message="Ao rejeitar a proposta, seus limites mensais atuais e seu histórico financeiro permanecerão exatamente como estão. Você poderá revisar ou aprovar novamente a qualquer momento."
      />
    </section>
  );
}
