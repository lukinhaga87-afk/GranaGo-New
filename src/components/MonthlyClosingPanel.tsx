import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  History,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import { formatBRL, formatDateBR, getCurrentYearMonth } from '../utils/format';
import type { AppRoute } from '../pages/DashboardPage';
import type {
  MonthlyClosingClassification,
  MonthlyClosingDetailResponse,
  MonthlyClosingHistoryItem,
  MonthlyClosingHistoryResponse,
  MonthlyClosingReport,
} from '../types/finance';

type ClosingSubTab = 'report' | 'indicators' | 'plan' | 'history';

interface MonthlyClosingPanelProps {
  initialMonth?: string;
  refreshKey?: number;
  onNavigate?: (route: AppRoute) => void;
  onAskAssistant?: (question: string) => void;
}

function getPreviousMonthYM(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 2, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

function formatDateTimeBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

function classificationStyles(classification: MonthlyClosingClassification) {
  if (classification === 'positivo') {
    return {
      surface: 'bg-emerald-50/70 border-emerald-200',
      labelColor: 'text-[#16A34A]',
      headingColor: 'text-[#0B3B2B]',
      text: 'POSITIVA',
      Icon: CheckCircle2,
    };
  }
  if (classification === 'negativo') {
    return {
      surface: 'bg-rose-50/70 border-rose-200',
      labelColor: 'text-[#DC2626]',
      headingColor: 'text-rose-950',
      text: 'NEGATIVA',
      Icon: AlertTriangle,
    };
  }
  return {
    surface: 'bg-amber-50/70 border-amber-200',
    labelColor: 'text-[#D97706]',
    headingColor: 'text-amber-950',
    text: 'DADOS INSUFICIENTES',
    Icon: Info,
  };
}

export function MonthlyClosingPanel({
  initialMonth,
  refreshKey = 0,
  onNavigate,
  onAskAssistant,
}: MonthlyClosingPanelProps) {
  const { showToast } = useToast();
  const userTimeZone = useMemo(() => getBrowserTimeZone(), []);
  const defaultMonth = useMemo(
    () => initialMonth || getPreviousMonthYM(getCurrentYearMonth()),
    [initialMonth],
  );

  const [selectedMonth, setSelectedMonth] = useState<string>(defaultMonth);
  const [subTab, setSubTab] = useState<ClosingSubTab>('report');
  const [historyData, setHistoryData] = useState<MonthlyClosingHistoryResponse | null>(null);
  const [detail, setDetail] = useState<MonthlyClosingDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeChartBar, setActiveChartBar] = useState<number | null>(null);
  const [revisionReason, setRevisionReason] = useState('');
  const [showRevisionInput, setShowRevisionInput] = useState(false);

  const loadClosingData = useCallback(
    async (targetMonth: string) => {
      setLoading(true);
      try {
        const [histRes, detRes] = await Promise.all([
          apiRequest<MonthlyClosingHistoryResponse>(
            `/api/monthly-closing/history?tz=${encodeURIComponent(userTimeZone)}`,
          ),
          apiRequest<MonthlyClosingDetailResponse>(
            `/api/monthly-closing/${encodeURIComponent(targetMonth)}`,
          ),
        ]);
        setHistoryData(histRes);
        setDetail(detRes);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Não foi possível carregar o fechamento mensal.',
          'error',
        );
      } finally {
        setLoading(false);
      }
    },
    [userTimeZone, showToast],
  );

  useEffect(() => {
    loadClosingData(selectedMonth);
  }, [selectedMonth, refreshKey, loadClosingData]);

  const handleGenerateClosing = async (forceRevision = false) => {
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        closing: MonthlyClosingDetailResponse['closing'];
        created: boolean;
        revised: boolean;
        message: string;
      }>('/api/monthly-closing/generate', {
        method: 'POST',
        body: JSON.stringify({
          month: selectedMonth,
          mode: 'manual',
          timeZone: userTimeZone,
          forceRevision,
          revisionReason: forceRevision ? revisionReason.trim() || undefined : undefined,
        }),
      });
      showToast(res.message);
      setShowRevisionInput(false);
      setRevisionReason('');
      await loadClosingData(selectedMonth);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Erro ao gerar o diagnóstico mensal.',
        'error',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const activeReport: MonthlyClosingReport | null = detail?.closing?.report || detail?.preview || null;
  const isClosed = Boolean(detail?.isClosed && detail.closing);
  const clsStyle = activeReport ? classificationStyles(activeReport.classification) : null;
  const ClsIcon = clsStyle?.Icon || Info;

  return (
    <div className="space-y-5">
      {/* Control Header */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#0B3B2B]">
              Fechamento e Diagnóstico Financeiro Mensal
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Análise automática no encerramento de cada mês e geração manual sob demanda, sem alterar seus lançamentos ou tetos aprovados.
            </p>
            <p className="text-xs text-slate-400 mt-1.5 font-mono tabular-nums">
              Fuso local: {userTimeZone}
              {historyData?.previousCompletedMonth ? ` · Último mês encerrado: ${historyData.previousCompletedMonth}` : ''}
              {isClosed && detail?.closing
                ? ` · ${detail.closing.status === 'revised' ? `Revisado (v${detail.closing.revisionCount + 1})` : 'Encerrado'} em ${formatDateTimeBR(detail.closing.lastRevisedAt || detail.closing.generatedAt)}`
                : ' · Prévia somente leitura (ainda não encerrado)'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              type="month"
              aria-label="Selecionar mês para diagnóstico mensal"
              value={selectedMonth}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedMonth(e.target.value);
                  setShowRevisionInput(false);
                }
              }}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-[#0B3B2B] font-mono tabular-nums"
            />

            {!isClosed ? (
              <button
                type="button"
                disabled={submitting || loading}
                onClick={() => handleGenerateClosing(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardCheck className="w-4 h-4" />}
                <span>Gerar diagnóstico</span>
              </button>
            ) : detail?.hasPostClosingChanges ? (
              <button
                type="button"
                disabled={submitting || loading}
                onClick={() => setShowRevisionInput((prev) => !prev)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#D97706] hover:bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Registrar revisão</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || loading}
                onClick={() => setShowRevisionInput((prev) => !prev)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-[#0B3B2B] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Revisar fechamento</span>
              </button>
            )}
          </div>
        </div>

        {/* Post-closing change notice or revision confirmation form */}
        {isClosed && detail?.hasPostClosingChanges ? (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>
              Foram detectadas alterações em lançamentos ou orçamentos de <strong>{activeReport?.monthLabel}</strong> após o fechamento original. O diagnóstico encerrado não é sobrescrito automaticamente — você pode registrar uma revisão preservando o histórico original.
            </span>
          </div>
        ) : null}

        {showRevisionInput && isClosed ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <p className="text-xs font-semibold text-[#0B3B2B]">
              Registrar revisão do fechamento de {activeReport?.monthLabel} (o diagnóstico original permanece preservado no histórico)
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={revisionReason}
                onChange={(e) => setRevisionReason(e.target.value)}
                placeholder="Motivo da revisão (ex.: pagamento de conta pendente ou ajuste de receita)"
                className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleGenerateClosing(true)}
                  className="min-h-[42px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  {submitting ? 'Salvando...' : 'Confirmar revisão'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowRevisionInput(false)}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Segmented Sub-Navigation */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-slate-100 rounded-xl">
          {(
            [
              { id: 'report', label: 'Relatório e Gráficos', icon: BarChart3 },
              { id: 'indicators', label: 'Indicadores (A–F)', icon: ClipboardCheck },
              { id: 'plan', label: 'Evolução e Ações', icon: TrendingUp },
              {
                id: 'history',
                label: `Histórico (${historyData?.closings.length || 0})`,
                icon: History,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[42px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white text-[#0B3B2B] shadow-sm'
                    : 'text-slate-600 hover:text-[#0B3B2B]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {loading ? (
        <div className="space-y-4">
          <div className="h-36 rounded-2xl bg-slate-200/80 animate-pulse" />
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="h-24 rounded-2xl bg-slate-200/80 animate-pulse" />
            <div className="h-24 rounded-2xl bg-slate-200/80 animate-pulse" />
            <div className="h-24 rounded-2xl bg-slate-200/80 animate-pulse" />
          </div>
        </div>
      ) : !activeReport ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
          <p className="font-display text-base font-bold text-[#0B3B2B]">
            Não foi possível carregar o relatório deste mês.
          </p>
          <button
            type="button"
            onClick={() => loadClosingData(selectedMonth)}
            className="min-h-[42px] px-4 rounded-xl bg-[#0B3B2B] text-white text-sm font-semibold"
          >
            Tentar novamente
          </button>
        </div>
      ) : (
        <>
          {/* =============================================================== */}
          {/* TAB 1: RELATÓRIO EXECUTIVO E GRÁFICOS                           */}
          {/* =============================================================== */}
          {subTab === 'report' ? (
            <div className="space-y-5">
              {/* Executive Classification Card */}
              <section className={`rounded-2xl border p-5 space-y-4 ${clsStyle?.surface || 'bg-white border-slate-200'}`}>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                      <span className={`inline-flex items-center gap-1.5 font-bold ${clsStyle?.labelColor}`}>
                        <ClsIcon className="w-4 h-4 shrink-0" />
                        <span>Classificação: {clsStyle?.text}</span>
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-600">{activeReport.monthLabel}</span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-600">
                        {isClosed
                          ? detail?.closing?.triggerMode === 'auto'
                            ? 'Fechamento automático'
                            : 'Fechamento manual'
                          : 'Prévia em aberto'}
                      </span>
                    </div>
                    <h3 className={`font-display text-xl font-extrabold ${clsStyle?.headingColor}`}>
                      {activeReport.classificationLabel} — {activeReport.monthLabel}
                    </h3>
                    <p className="text-sm text-slate-700 leading-relaxed max-w-4xl">
                      {activeReport.executiveSummary}
                    </p>
                  </div>

                  {onAskAssistant ? (
                    <button
                      type="button"
                      onClick={() =>
                        onAskAssistant(
                          `Analise meu fechamento financeiro de ${activeReport.monthLabel} (classificação ${activeReport.classificationLabel}) e me diga as 3 ações mais importantes para melhorar no próximo mês.`,
                        )
                      }
                      className="min-h-[42px] px-4 rounded-xl bg-white border border-slate-200 hover:border-[#16A34A] text-[#0B3B2B] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>Discutir no Assistente</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>

                {activeReport.limitations.length > 0 ? (
                  <div className="pt-3 border-t border-slate-200/70 space-y-1">
                    <p className="text-xs font-bold text-slate-700">Limitações e pendências sinalizadas</p>
                    <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                      {activeReport.limitations.map((lim, idx) => (
                        <li key={idx}>{lim}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>

              {/* 6-Metric Executive Financial Strip */}
              <section className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Receita efetivamente recebida</p>
                  <p className="font-mono tabular-nums text-lg sm:text-xl font-extrabold text-[#16A34A] mt-1">
                    {formatBRL(activeReport.receivedIncome)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Previsto pendente: {formatBRL(activeReport.incomesIndicator.expectedTotal)}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Despesas realizadas</p>
                  <p className="font-mono tabular-nums text-lg sm:text-xl font-extrabold text-[#0B3B2B] mt-1">
                    {formatBRL(activeReport.realizedExpenses)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Pendentes: {formatBRL(activeReport.expensesIndicator.pendingTotal)}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Saldo financeiro efetivo</p>
                  <p
                    className={`font-mono tabular-nums text-lg sm:text-xl font-extrabold mt-1 ${
                      activeReport.effectiveBalance >= 0 ? 'text-[#0B3B2B]' : 'text-[#DC2626]'
                    }`}
                  >
                    {formatBRL(activeReport.effectiveBalance)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Comprometimento: {activeReport.commitmentsIndicator.incomeCommitmentPercent.toFixed(1)}%
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Compromissos financeiros</p>
                  <p className="font-mono tabular-nums text-lg sm:text-xl font-extrabold text-[#0B3B2B] mt-1">
                    {formatBRL(activeReport.totalCommitments)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Próx. 3 meses: {formatBRL(activeReport.commitmentsIndicator.futureMonthlyAverage)}/mês
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Destinado à reserva</p>
                  <p
                    className={`font-mono tabular-nums text-lg sm:text-xl font-extrabold mt-1 ${
                      activeReport.reserveIndicator.metReference10Percent
                        ? 'text-[#16A34A]'
                        : 'text-[#D97706]'
                    }`}
                  >
                    {formatBRL(activeReport.effectiveReserveContribution)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    {activeReport.reserveIndicator.achievedPercentOfIncome.toFixed(1)}% da receita · Ref. {activeReport.reserveIndicator.referenceTargetPercent}%
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500">Provisões (acumuladas / uso)</p>
                  <p className="font-mono tabular-nums text-lg sm:text-xl font-extrabold text-[#0B3B2B] mt-1">
                    {formatBRL(activeReport.provisionsAccumulated)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Usado no mês: {formatBRL(activeReport.provisionsUsedInMonth)}
                  </p>
                </div>
              </section>

              {/* Charts: Income vs Expense & Planned vs Realized Budget */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Chart 1: Receitas x Despesas (últimos 4 meses) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                        Receitas x Despesas
                      </h3>
                      <p className="text-xs text-slate-500">
                        Evolução dos últimos 4 meses (valores efetivamente realizados)
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" />
                        Recebidas
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#0B3B2B]" />
                        Realizadas
                      </span>
                    </div>
                  </div>

                  {activeChartBar !== null && activeReport.charts.incomeVsExpense[activeChartBar] ? (
                    <div className="mb-3 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#0B3B2B]">
                        {activeReport.charts.incomeVsExpense[activeChartBar].label}
                      </span>
                      <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                        <span className="text-[#16A34A] font-semibold">
                          +{formatBRL(activeReport.charts.incomeVsExpense[activeChartBar].receivedIncome)}
                        </span>
                        <span className="text-[#0B3B2B] font-semibold">
                          -{formatBRL(activeReport.charts.incomeVsExpense[activeChartBar].realizedExpenses)}
                        </span>
                        {activeReport.charts.incomeVsExpense[activeChartBar].pendingExpenses > 0 ? (
                          <span className="text-[#D97706]">
                            Pend.: {formatBRL(activeReport.charts.incomeVsExpense[activeChartBar].pendingExpenses)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {(() => {
                    const series = activeReport.charts.incomeVsExpense;
                    const maxVal = Math.max(
                      100,
                      ...series.flatMap((s) => [s.receivedIncome, s.realizedExpenses]),
                    );
                    return (
                      <div className="grid grid-cols-4 gap-3 items-end h-44 pt-2">
                        {series.map((pt, idx) => {
                          const incH = Math.round((pt.receivedIncome / maxVal) * 100);
                          const expH = Math.round((pt.realizedExpenses / maxVal) * 100);
                          const isCurrent = pt.month === activeReport.month;
                          const isSelected = activeChartBar === idx;
                          return (
                            <button
                              key={pt.month}
                              type="button"
                              onClick={() => setActiveChartBar(isSelected ? null : idx)}
                              className={`flex flex-col items-center h-full justify-end rounded-xl p-1.5 transition-colors ${
                                isSelected || isCurrent ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                              }`}
                            >
                              <div className="w-full flex items-end justify-center gap-1.5 flex-1 min-h-0">
                                <div
                                  className="w-4 sm:w-5 bg-[#16A34A] rounded-t-md transition-all duration-200"
                                  style={{ height: `${Math.max(pt.receivedIncome > 0 ? 6 : 2, incH)}%` }}
                                  title={`Recebidas: ${formatBRL(pt.receivedIncome)}`}
                                />
                                <div
                                  className="w-4 sm:w-5 bg-[#0B3B2B] rounded-t-md transition-all duration-200"
                                  style={{ height: `${Math.max(pt.realizedExpenses > 0 ? 6 : 2, expH)}%` }}
                                  title={`Despesas realizadas: ${formatBRL(pt.realizedExpenses)}`}
                                />
                              </div>
                              <span
                                className={`mt-2 text-[11px] font-mono tabular-nums ${
                                  isCurrent ? 'font-bold text-[#0B3B2B]' : 'text-slate-500'
                                }`}
                              >
                                {pt.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

                {/* Chart 2: Orçamento Planejado x Realizado */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                        Orçamento Planejado x Realizado
                      </h3>
                      <p className="text-xs text-slate-500">
                        Comparativo por categoria em {activeReport.monthLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
                        Planejado
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" />
                        Realizado
                      </span>
                    </div>
                  </div>

                  {activeReport.charts.budgetPlannedVsRealized.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-500">
                      Sem categorias com orçamento ou despesa realizada neste mês.
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                      {(() => {
                        const rows = activeReport.charts.budgetPlannedVsRealized;
                        const maxCat = Math.max(
                          100,
                          ...rows.flatMap((r) => [r.planned, r.realized]),
                        );
                        return rows.map((row) => {
                          const planPct = Math.round((row.planned / maxCat) * 100);
                          const realPct = Math.round((row.realized / maxCat) * 100);
                          const over = row.planned > 0 && row.realized > row.planned + 0.01;
                          return (
                            <div key={row.categoryId} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-800 truncate">
                                  {row.categoryName}
                                </span>
                                <span className="font-mono tabular-nums text-slate-600 shrink-0">
                                  {formatBRL(row.realized)}
                                  {row.planned > 0 ? ` / ${formatBRL(row.planned)} (${row.utilizationPercent.toFixed(0)}%)` : ' (sem teto)'}
                                </span>
                              </div>
                              <div className="space-y-1">
                                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-slate-300 rounded-full"
                                    style={{ width: `${row.planned > 0 ? Math.max(3, planPct) : 0}%` }}
                                  />
                                </div>
                                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${over ? 'bg-[#DC2626]' : 'bg-[#16A34A]'}`}
                                    style={{ width: `${row.realized > 0 ? Math.max(3, realPct) : 0}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              </section>

              {/* Qualitative Highlights (Items 10-13) */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                      Principais acertos e melhores categorias
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Evidências positivas registradas no período
                    </p>
                  </div>

                  {activeReport.strengths.length > 0 ? (
                    <ul className="space-y-2 text-xs text-slate-700">
                      {activeReport.strengths.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">Sem destaques positivos suficientes neste mês.</p>
                  )}

                  {activeReport.bestPerformingCategories.length > 0 ? (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <p className="text-xs font-bold text-[#0B3B2B]">Categorias com melhor desempenho</p>
                      {activeReport.bestPerformingCategories.map((c) => (
                        <div key={c.categoryName} className="flex items-start justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-800">{c.categoryName}</span>
                          <span className="text-slate-600 text-right font-mono tabular-nums">
                            {c.utilizationPercent.toFixed(0)}% usado · {formatBRL(c.savedAmount)} livre
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                      Pontos de atenção e erros de gestão
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Desvios que demandam ajuste no próximo ciclo
                    </p>
                  </div>

                  {activeReport.managementMistakes.length > 0 ? (
                    <ul className="space-y-2 text-xs text-slate-700">
                      {activeReport.managementMistakes.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-600">
                      Nenhum erro crítico de gestão identificado no fechamento deste mês.
                    </p>
                  )}

                  {activeReport.attentionCategories.length > 0 ? (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <p className="text-xs font-bold text-[#0B3B2B]">Categorias que exigem atenção</p>
                      {activeReport.attentionCategories.map((c) => (
                        <div key={c.categoryName} className="text-xs space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800">{c.categoryName}</span>
                            <span className="font-mono tabular-nums text-[#DC2626] font-semibold">
                              {formatBRL(c.realizedAmount)}
                            </span>
                          </div>
                          <p className="text-slate-500">{c.note}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </section>
            </div>
          ) : null}

          {/* =============================================================== */}
          {/* TAB 2: INDICADORES OBRIGATÓRIOS (A–F)                           */}
          {/* =============================================================== */}
          {subTab === 'indicators' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* A. Receitas */}
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0B3B2B]">A. Receitas</h3>
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Efetivamente recebidas</dt>
                      <dd className="font-mono tabular-nums font-bold text-[#16A34A]">
                        {formatBRL(activeReport.incomesIndicator.receivedTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Previstas / pendentes (fora do caixa)</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-700">
                        {formatBRL(activeReport.incomesIndicator.expectedTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Diferença previsto x recebido</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-800">
                        {formatBRL(activeReport.incomesIndicator.expectedVsReceivedDiff)} ({activeReport.incomesIndicator.receivedRatioPercent.toFixed(1)}% recebido)
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Mês anterior / Média 3 meses</dt>
                      <dd className="font-mono tabular-nums text-slate-700">
                        {formatBRL(activeReport.incomesIndicator.previousMonthReceived)} · {formatBRL(activeReport.incomesIndicator.avgLast3MonthsReceived)}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-slate-600 leading-relaxed pt-1">
                    {activeReport.incomesIndicator.regularityNote}
                  </p>
                </section>

                {/* B. Despesas */}
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0B3B2B]">B. Despesas</h3>
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Total efetivamente gasto (conta + cartão pago)</dt>
                      <dd className="font-mono tabular-nums font-bold text-[#0B3B2B]">
                        {formatBRL(activeReport.expensesIndicator.realizedTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Essenciais / Não essenciais</dt>
                      <dd className="font-mono tabular-nums text-slate-700">
                        {formatBRL(activeReport.expensesIndicator.essentialTotal)} · {formatBRL(activeReport.expensesIndicator.nonEssentialTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Extraordinárias / não planejadas</dt>
                      <dd className="font-mono tabular-nums font-semibold text-[#D97706]">
                        {formatBRL(activeReport.expensesIndicator.extraordinaryTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Recorrentes / Pendentes (não pagas)</dt>
                      <dd className="font-mono tabular-nums text-slate-700">
                        {formatBRL(activeReport.expensesIndicator.recurringTotal)} · {formatBRL(activeReport.expensesIndicator.pendingTotal)}
                      </dd>
                    </div>
                  </dl>

                  {activeReport.expensesIndicator.extraordinaryItems.length > 0 ? (
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      <p className="text-xs font-bold text-slate-700">Despesas extraordinárias detectadas</p>
                      {activeReport.expensesIndicator.extraordinaryItems.map((it) => (
                        <p key={it.id} className="text-xs text-slate-600 flex justify-between gap-2">
                          <span className="truncate">{it.description} ({it.categoryName})</span>
                          <span className="font-mono tabular-nums font-semibold shrink-0">{formatBRL(it.amount)}</span>
                        </p>
                      ))}
                    </div>
                  ) : null}

                  {activeReport.expensesIndicator.reductionOpportunities.length > 0 ? (
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      <p className="text-xs font-bold text-slate-700">Oportunidades de redução</p>
                      {activeReport.expensesIndicator.reductionOpportunities.map((op, i) => (
                        <p key={i} className="text-xs text-slate-600">{op}</p>
                      ))}
                    </div>
                  ) : null}
                </section>

                {/* C. Compromissos Financeiros */}
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                    C. Compromissos Financeiros
                  </h3>
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Fixas e recorrentes</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-800">
                        {formatBRL(activeReport.commitmentsIndicator.fixedAndRecurringTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Financiamentos e parcelas no mês</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-800">
                        {formatBRL(activeReport.commitmentsIndicator.financingAndInstallmentsTotal)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Obrigações futuras (próx. 3 meses)</dt>
                      <dd className="font-mono tabular-nums font-bold text-[#0B3B2B]">
                        {formatBRL(activeReport.commitmentsIndicator.futureObligationsNext3Months)} ({activeReport.commitmentsIndicator.futureCommitmentRatioPercent.toFixed(1)}%/mês)
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Compromissos ainda não pagos</dt>
                      <dd className="font-mono tabular-nums font-semibold text-[#DC2626]">
                        {formatBRL(activeReport.commitmentsIndicator.unpaidCommitmentsTotal)} ({activeReport.commitmentsIndicator.unpaidCount})
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-slate-600 leading-relaxed pt-1">
                    {activeReport.commitmentsIndicator.impactNote}
                  </p>
                </section>

                {/* D. Reserva Financeira */}
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                    D. Reserva Financeira
                  </h3>
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Aporte efetivo no mês</dt>
                      <dd className="font-mono tabular-nums font-bold text-[#16A34A]">
                        {formatBRL(activeReport.reserveIndicator.effectiveContribution)} ({activeReport.reserveIndicator.achievedPercentOfIncome.toFixed(1)}%)
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Referência de {activeReport.reserveIndicator.referenceTargetPercent}% da receita</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-800">
                        {formatBRL(activeReport.reserveIndicator.referenceTargetAmount)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Retiradas no mês</dt>
                      <dd className="font-mono tabular-nums font-semibold text-[#DC2626]">
                        {formatBRL(activeReport.reserveIndicator.withdrawals)}
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-2">
                      <dt className="text-slate-500">Saldo acumulado atual</dt>
                      <dd className="font-mono tabular-nums font-bold text-[#0B3B2B]">
                        {formatBRL(activeReport.reserveIndicator.accumulatedBalance)}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-slate-600 leading-relaxed pt-1">
                    {activeReport.reserveIndicator.note}
                  </p>
                  {activeReport.reserveIndicator.withdrawalReasons.length > 0 ? (
                    <div className="pt-1 space-y-1 text-xs text-rose-700">
                      <p className="font-semibold">Retiradas identificadas:</p>
                      {activeReport.reserveIndicator.withdrawalReasons.map((r, i) => (
                        <p key={i}>{r}</p>
                      ))}
                    </div>
                  ) : null}
                </section>
              </div>

              {/* E. Provisões */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-[#0B3B2B]">E. Provisões</h3>
                  <span className="text-xs font-semibold text-slate-600">
                    Suficiência geral: {activeReport.provisionsIndicator.overallSufficiency}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5 border-t border-slate-100 pt-3">
                    <p className="text-xs font-bold text-[#0B3B2B]">Manutenção do veículo</p>
                    <p className="text-xs font-mono tabular-nums text-slate-700">
                      Acumulado: {formatBRL(activeReport.provisionsIndicator.vehicleMaintenance.accumulatedBalance)} · Planejado/mês: {formatBRL(activeReport.provisionsIndicator.vehicleMaintenance.monthlyPlanned)} · Uso no mês: {formatBRL(activeReport.provisionsIndicator.vehicleMaintenance.usedInMonth)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {activeReport.provisionsIndicator.vehicleMaintenance.statusNote}
                    </p>
                  </div>
                  <div className="space-y-1.5 border-t border-slate-100 pt-3">
                    <p className="text-xs font-bold text-[#0B3B2B]">Despesas extraordinárias</p>
                    <p className="text-xs font-mono tabular-nums text-slate-700">
                      Acumulado: {formatBRL(activeReport.provisionsIndicator.extraordinary.accumulatedBalance)} · Planejado/mês: {formatBRL(activeReport.provisionsIndicator.extraordinary.monthlyPlanned)} · Uso no mês: {formatBRL(activeReport.provisionsIndicator.extraordinary.usedInMonth)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {activeReport.provisionsIndicator.extraordinary.statusNote}
                    </p>
                  </div>
                </div>
              </section>

              {/* F. Orçamento (Tabela por categoria) */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0B3B2B]">F. Orçamento</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {activeReport.budgetIndicator.distributionNote}
                    </p>
                  </div>
                  <p className="text-xs font-mono tabular-nums text-slate-600">
                    Saldo planejado: {formatBRL(activeReport.budgetIndicator.plannedBalance)} · Disponível real: {formatBRL(activeReport.budgetIndicator.actualAvailableBalance)}
                  </p>
                </div>

                {activeReport.budgetIndicator.categories.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    Nenhuma categoria com limite ou gasto registrado neste período.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2.5 pr-3 font-semibold">Categoria</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Planejado</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Realizado</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Pendente</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Uso</th>
                          <th className="py-2.5 pl-3 font-semibold text-right">Situação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeReport.budgetIndicator.categories.map((cat) => (
                          <tr key={cat.categoryId} className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-3 font-semibold text-slate-800">
                              {cat.categoryName}
                              {cat.isEssential ? (
                                <span className="text-[11px] font-normal text-slate-400"> · Essencial</span>
                              ) : null}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {cat.plannedLimit > 0 ? formatBRL(cat.plannedLimit) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0B3B2B]">
                              {formatBRL(cat.realizedAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                              {cat.pendingAmount > 0 ? formatBRL(cat.pendingAmount) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {cat.plannedLimit > 0 ? `${cat.utilizationPercent.toFixed(0)}%` : '—'}
                            </td>
                            <td
                              className={`py-2.5 pl-3 text-right font-semibold ${
                                cat.status === 'acima'
                                  ? 'text-[#DC2626]'
                                  : cat.status === 'atencao'
                                    ? 'text-[#D97706]'
                                    : cat.status === 'dentro'
                                      ? 'text-[#16A34A]'
                                      : 'text-slate-400'
                              }`}
                            >
                              {cat.status === 'acima'
                                ? 'Acima do limite'
                                : cat.status === 'atencao'
                                  ? 'Próximo do teto'
                                  : cat.status === 'dentro'
                                    ? 'Dentro do limite'
                                    : 'Sem limite'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {/* =============================================================== */}
          {/* TAB 3: COMPARAÇÃO HISTÓRICA E PLANO DE AÇÃO                     */}
          {/* =============================================================== */}
          {subTab === 'plan' ? (
            <div className="space-y-5">
              {/* Historical Comparison */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                      Comparação Histórica
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {activeReport.historicalComparison.trendSummary}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                      activeReport.historicalComparison.trend === 'melhorando'
                        ? 'text-[#16A34A]'
                        : activeReport.historicalComparison.trend === 'piorando'
                          ? 'text-[#DC2626]'
                          : 'text-slate-600'
                    }`}
                  >
                    {activeReport.historicalComparison.trend === 'melhorando' ? (
                      <TrendingUp className="w-4 h-4" />
                    ) : activeReport.historicalComparison.trend === 'piorando' ? (
                      <TrendingDown className="w-4 h-4" />
                    ) : null}
                    <span>Tendência: {activeReport.historicalComparison.trendLabel}</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                  <div className="border-t border-slate-100 pt-3">
                    <p className="text-[11px] text-slate-500">Receita vs mês anterior</p>
                    <p className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B] mt-0.5">
                      {activeReport.historicalComparison.incomeDeltaVsPrev >= 0 ? '+' : ''}
                      {formatBRL(activeReport.historicalComparison.incomeDeltaVsPrev)}
                    </p>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <p className="text-[11px] text-slate-500">Despesa vs mês anterior</p>
                    <p className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B] mt-0.5">
                      {activeReport.historicalComparison.expenseDeltaVsPrev >= 0 ? '+' : ''}
                      {formatBRL(activeReport.historicalComparison.expenseDeltaVsPrev)}
                    </p>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <p className="text-[11px] text-slate-500">Despesa vs média 3 meses</p>
                    <p className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B] mt-0.5">
                      {activeReport.historicalComparison.expenseDeltaVsAvg3m >= 0 ? '+' : ''}
                      {formatBRL(activeReport.historicalComparison.expenseDeltaVsAvg3m)}
                    </p>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <p className="text-[11px] text-slate-500">Aporte reserva vs mês anterior</p>
                    <p className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B] mt-0.5">
                      {activeReport.historicalComparison.reserveDeltaVsPrev >= 0 ? '+' : ''}
                      {formatBRL(activeReport.historicalComparison.reserveDeltaVsPrev)}
                    </p>
                  </div>
                </div>

                {activeReport.historicalComparison.categoryEvolution.length > 0 ? (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3 font-semibold">Categoria</th>
                          <th className="py-2 px-3 font-semibold text-right">Mês analisado</th>
                          <th className="py-2 px-3 font-semibold text-right">Mês anterior</th>
                          <th className="py-2 px-3 font-semibold text-right">Média 3m</th>
                          <th className="py-2 pl-3 font-semibold text-right">Evolução</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeReport.historicalComparison.categoryEvolution.map((ce) => (
                          <tr key={ce.categoryName}>
                            <td className="py-2 pr-3 font-semibold text-slate-800">{ce.categoryName}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#0B3B2B]">
                              {formatBRL(ce.monthAmount)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                              {formatBRL(ce.prevMonthAmount)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                              {formatBRL(ce.avg3mAmount)}
                            </td>
                            <td
                              className={`py-2 pl-3 text-right font-semibold inline-flex items-center justify-end gap-1 w-full ${
                                ce.direction === 'subiu'
                                  ? 'text-[#DC2626]'
                                  : ce.direction === 'caiu'
                                    ? 'text-[#16A34A]'
                                    : 'text-slate-500'
                              }`}
                            >
                              {ce.direction === 'subiu' ? (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              ) : ce.direction === 'caiu' ? (
                                <ArrowDownRight className="w-3.5 h-3.5" />
                              ) : null}
                              <span>
                                {ce.deltaVsAvg3mPercent !== null
                                  ? `${ce.deltaVsAvg3mPercent > 0 ? '+' : ''}${ce.deltaVsAvg3mPercent.toFixed(0)}%`
                                  : ce.direction === 'subiu'
                                    ? 'Subiu'
                                    : ce.direction === 'caiu'
                                      ? 'Reduziu'
                                      : 'Estável'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>

              {/* Next-Month Action Plan */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                      Plano de Ação para o Próximo Mês
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Ações práticas respeitando categorias essenciais e contratos vigentes. Qualquer alteração de limite orçamentário exige sua aprovação explícita.
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-slate-100">
                  {activeReport.actionPlan.map((act) => (
                    <div
                      key={act.id}
                      className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-bold ${
                              act.priority === 'alta'
                                ? 'text-[#DC2626]'
                                : act.priority === 'media'
                                  ? 'text-[#D97706]'
                                  : 'text-[#16A34A]'
                            }`}
                          >
                            Prioridade {act.priority}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="text-slate-500">Preserva essenciais</span>
                          {act.requiresUserApproval ? (
                            <>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="text-slate-500">Requer sua aprovação</span>
                            </>
                          ) : null}
                        </div>
                        <p className="text-sm font-bold text-[#0B3B2B]">{act.title}</p>
                        <p className="text-xs text-slate-600 leading-relaxed">{act.description}</p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {onNavigate && act.linkedRoute !== 'assistant' ? (
                          <button
                            type="button"
                            onClick={() => onNavigate(act.linkedRoute)}
                            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 hover:border-[#16A34A] text-[#0B3B2B] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            <span>
                              {act.linkedRoute === 'planning'
                                ? 'Abrir Orçamentos'
                                : act.linkedRoute === 'goals'
                                  ? 'Abrir Reserva'
                                  : 'Ver Lançamentos'}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                        {onAskAssistant ? (
                          <button
                            type="button"
                            onClick={() =>
                              onAskAssistant(
                                `Sobre o plano de ação "${act.title}" do diagnóstico de ${activeReport.monthLabel}: como aplicar isso na prática no próximo mês?`,
                              )
                            }
                            className="min-h-[40px] px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-[#0B3B2B] text-xs font-semibold whitespace-nowrap transition-colors"
                          >
                            Detalhar
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          ) : null}

          {/* =============================================================== */}
          {/* TAB 4: HISTÓRICO FINANCEIRO MENSAL                              */}
          {/* =============================================================== */}
          {subTab === 'history' ? (
            <div className="space-y-4">
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0B3B2B]">
                      Histórico Financeiro Mensal
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Registros permanentes de cada fechamento mensal encerrado. Revisões pós-fechamento preservam a avaliação original.
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {historyData?.closings.length || 0} fechamento(s) salvo(s)
                  </span>
                </div>

                {!historyData || historyData.closings.length === 0 ? (
                  <div className="py-10 text-center space-y-3">
                    <CalendarCheck className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-sm font-semibold text-slate-700">
                      Nenhum fechamento mensal salvo ainda.
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      O sistema gera automaticamente o fechamento no encerramento de cada mês, ou você pode gerar manualmente o diagnóstico do mês selecionado agora.
                    </p>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleGenerateClosing(false)}
                      className="min-h-[42px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-semibold"
                    >
                      Gerar diagnóstico de {activeReport.monthLabel}
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {historyData.closings.map((item: MonthlyClosingHistoryItem) => {
                      const st = classificationStyles(item.classification);
                      const isActive = item.month === selectedMonth;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSelectedMonth(item.month);
                            setSubTab('report');
                          }}
                          className={`w-full text-left py-4 px-3 -mx-3 rounded-xl transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            isActive ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-display text-sm font-bold text-[#0B3B2B]">
                                {item.monthLabel}
                              </span>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className={`font-bold ${st.labelColor}`}>{st.text}</span>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="text-slate-500">
                                {item.status === 'revised'
                                  ? `Revisado (v${item.revisionCount + 1})`
                                  : item.triggerMode === 'auto'
                                    ? 'Automático'
                                    : 'Manual'}
                              </span>
                              {item.hasPostClosingChanges ? (
                                <>
                                  <span className="text-slate-300" aria-hidden="true">·</span>
                                  <span className="text-[#D97706] font-semibold">
                                    Lançamentos alterados após fechamento
                                  </span>
                                </>
                              ) : null}
                            </div>
                            <p className="text-xs text-slate-600 line-clamp-2">
                              {item.executiveSummary}
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                              Gerado em {formatDateTimeBR(item.generatedAt)}
                              {item.lastRevisedAt ? ` · Revisado em ${formatDateTimeBR(item.lastRevisedAt)}` : ''}
                            </p>
                          </div>

                          <div className="flex sm:flex-col items-end justify-between gap-1 shrink-0 font-mono tabular-nums text-xs">
                            <span className="font-bold text-[#16A34A]">
                              +{formatBRL(item.receivedIncome)}
                            </span>
                            <span className="text-slate-700">
                              -{formatBRL(item.realizedExpenses)}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              Reserva: {item.reserveAchievedPercent.toFixed(1)}%
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Revision Audit Trail for currently selected closed month */}
              {isClosed && detail?.revisions && detail.revisions.length > 0 ? (
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
                    <h3 className="font-display text-sm font-bold text-[#0B3B2B]">
                      Histórico de revisões de {activeReport.monthLabel}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    Classificação original preservada:{' '}
                    <strong className="text-slate-800 uppercase">
                      {detail.closing?.originalClassification}
                    </strong>
                    {' · '}Gerado originalmente em {formatDateBR(detail.closing?.generatedAt.slice(0, 10) || '')}
                  </p>
                  <div className="divide-y divide-slate-100 text-xs">
                    {detail.revisions.map((rev) => (
                      <div key={rev.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <div>
                          <span className="font-bold text-[#0B3B2B]">Revisão #{rev.revisionNumber}</span>
                          <span className="text-slate-400"> · </span>
                          <span className="text-slate-700">
                            {rev.previousClassification.toUpperCase()} → {rev.newClassification.toUpperCase()}
                          </span>
                          <p className="text-slate-500 mt-0.5">{rev.reason}</p>
                        </div>
                        <span className="font-mono tabular-nums text-slate-400 shrink-0">
                          {formatDateTimeBR(rev.revisedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
