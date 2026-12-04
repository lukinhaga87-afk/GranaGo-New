import React, { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Award,
  BarChart3,
  Bot,
  CalendarClock,
  Camera,
  CreditCard as CreditCardIcon,
  Flame,
  History,
  Landmark,
  PiggyBank,
  Plus,
  Receipt,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
  Trophy,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import type {
  AnnualSummaryData,
  CategoryKind,
  DashboardData,
  PeriodComparisonData,
} from '../types/finance';
import {
  formatBRL,
  formatDateBR,
  formatFullMonthLabel,
  getCurrentYearMonth,
} from '../utils/format';
import {
  AnnualTwelveMonthsChart,
  BalanceEvolutionChart,
  ExpenseDistributionChart,
  GoalsProgressChart,
  IncomeExpenseChart,
  ReserveEvolutionChart,
  SavingsEvolutionChart,
} from '../components/charts/FinanceCharts';
import { useAuth } from '../context/AuthContext';
import { UserAvatar, resolveAvatarMeta } from '../components/UserAvatar';

export type AppRoute =
  | 'dashboard'
  | 'launch'
  | 'accounts'
  | 'goals'
  | 'journey'
  | 'more'
  | 'cards'
  | 'payables'
  | 'receivables'
  | 'planning'
  | 'reports'
  | 'incomes'
  | 'expenses'
  | 'history'
  | 'receipts'
  | 'assistant'
  | 'settings';

export type DashboardViewMode = 'monthly' | 'annual' | 'custom';

interface DashboardPageProps {
  data: DashboardData | null;
  annualData: AnnualSummaryData | null;
  loading: boolean;
  viewMode: DashboardViewMode;
  selectedMonth: string; // YYYY-MM
  selectedYear: number;
  customStart: string;
  customEnd: string;
  onChangeViewMode: (mode: DashboardViewMode) => void;
  onChangeSelectedMonth: (ym: string) => void;
  onChangeSelectedYear: (year: number) => void;
  onChangeCustomDates: (start: string, end: string) => void;
  onQuickLaunch: (kind: CategoryKind) => void;
  onOpenReceiptReader: () => void;
  onQuickAction: (action: 'income' | 'expense' | 'card_purchase') => void;
  onNavigate: (route: AppRoute) => void;
  onPayBill: (bill: DashboardData['upcomingBills'][number]) => void;
  refreshKey: number;
}

function getPreviousMonthYM(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 2, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function DashboardPage({
  data,
  annualData,
  loading,
  viewMode,
  selectedMonth,
  selectedYear,
  customStart,
  customEnd,
  onChangeViewMode,
  onChangeSelectedMonth,
  onChangeSelectedYear,
  onChangeCustomDates,
  onQuickLaunch,
  onOpenReceiptReader,
  onQuickAction,
  onNavigate,
  onPayBill,
  refreshKey,
}: DashboardPageProps) {
  const { user } = useAuth();
  const currentYM = getCurrentYearMonth();
  const prevYM = getPreviousMonthYM(currentYM);
  const currentYear = new Date().getFullYear();

  // Period Comparison State
  const [compMode, setCompMode] = useState<'mom' | 'yoy_month' | 'yoy_year'>('mom');
  const [compMonth, setCompMonth] = useState<string>(selectedMonth || currentYM);
  const [compYear, setCompYear] = useState<number>(selectedYear || currentYear);
  const [comparison, setComparison] = useState<PeriodComparisonData | null>(null);

  useEffect(() => {
    setCompMonth(selectedMonth);
  }, [selectedMonth]);

  useEffect(() => {
    setCompYear(selectedYear);
  }, [selectedYear]);

  useEffect(() => {
    const params = new URLSearchParams({ mode: compMode });
    if (compMode === 'yoy_year') {
      params.set('yearA', String(compYear));
      params.set('yearB', String(compYear - 1));
    } else {
      params.set('monthA', compMonth);
    }
    let active = true;
    apiRequest<PeriodComparisonData>(`/api/comparison?${params.toString()}`)
      .then((res) => {
        if (active) setComparison(res);
      })
      .catch(() => {
        // Silent fallback when initial loading happens
      });
    return () => {
      active = false;
    };
  }, [compMode, compMonth, compYear, refreshKey]);

  if (loading && !data && !annualData) {
    return (
      <div className="space-y-4">
        <div className="h-40 rounded-2xl bg-slate-200 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
        </div>
      </div>
    );
  }

  const d = data;
  const gamification = d?.gamification;
  const avatarMeta = resolveAvatarMeta(user?.avatarId, user?.avatarGender);
  const firstName = user?.name?.trim().split(/\s+/)[0] || '';
  const availableYears = annualData?.availableYears?.length
    ? annualData.availableYears
    : [currentYear, currentYear - 1, currentYear - 2];

  const xpToNext = gamification?.nextLevel
    ? Math.max(0, gamification.nextLevel.minXp - gamification.totalXp)
    : 0;

  return (
    <div className="space-y-6">
      {/* GRANA GO Welcome & Gamification Hero Strip */}
      {gamification ? (
        <section className="bg-gradient-to-br from-[#052e16] via-[#0B3B2B] to-[#14532D] text-white rounded-3xl p-4 sm:p-5 border border-[#D4AF37]/30 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0 flex-1">
              <UserAvatar
                avatarId={user?.avatarId}
                avatarGender={user?.avatarGender}
                size="lg"
                className="shadow-md"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {firstName ? (
                    <span className="font-display text-sm sm:text-base font-extrabold text-white">
                      Olá, {firstName}!
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#D4AF37]/20 border border-[#D4AF37]/40 text-[#FDE68A] text-[11px] font-bold">
                    <Trophy className="w-3 h-3" />
                    Nível {gamification.currentLevel.level} · {gamification.currentLevel.name}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-emerald-200">
                    <Zap className="w-3.5 h-3.5 text-[#D4AF37]" />
                    {gamification.totalXp} XP
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-emerald-200">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    {gamification.streakDays}d
                  </span>
                </div>

                <p className="text-xs sm:text-sm font-semibold text-white mt-1.5">
                  <span className="text-[#FDE68A]">{avatarMeta.name}:</span> {gamification.mascotMessage.title}{' '}
                  <span className="font-normal text-emerald-100/90">
                    — {gamification.mascotMessage.message}
                  </span>
                </p>

                <div className="mt-2.5 flex items-center gap-3">
                  <div className="flex-1 h-2 bg-white/15 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#22C55E] to-[#F59E0B] rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(4, gamification.progressPercent)}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#FDE68A] shrink-0">
                    {gamification.nextLevel ? `-${xpToNext} XP` : 'Máx.'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('journey')}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#c49d2b] text-[#052e16] font-display font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shrink-0 whitespace-nowrap transition-colors"
            >
              <span>Ver Jornada Grana GO</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      ) : null}

      {/* Top 1-Tap Quick Launch & Receipt Reader CTA Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onQuickLaunch('income')}
          className="min-h-[54px] px-4 py-3 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors"
        >
          <Plus className="w-5 h-5 shrink-0" />
          <span>Nova receita</span>
        </button>
        <button
          type="button"
          onClick={() => onQuickLaunch('expense')}
          className="min-h-[54px] px-4 py-3 rounded-2xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors"
        >
          <Plus className="w-5 h-5 text-[#22C55E] shrink-0" />
          <span>Nova despesa</span>
        </button>
        <button
          type="button"
          onClick={onOpenReceiptReader}
          className="col-span-2 sm:col-span-1 min-h-[54px] px-4 py-3 rounded-2xl bg-white border-2 border-[#0B3B2B]/15 hover:border-[#16A34A] text-[#0B3B2B] font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors"
        >
          <Camera className="w-5 h-5 text-[#16A34A] shrink-0" />
          <span>Ler comprovante</span>
        </button>
      </div>

      {/* Assistente Financeiro Shortcut Card */}
      <button
        type="button"
        onClick={() => onNavigate('assistant')}
        className="w-full rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors group"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#0B3B2B] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="font-display font-bold text-sm text-[#0B3B2B] group-hover:text-[#16A34A] transition-colors">
              Assistente Financeiro Inteligente
            </p>
            <p className="text-xs text-slate-500 truncate">
              Pergunte quanto pode gastar, calcule sua reserva de 10% ou simule uma compra antes de decidir.
            </p>
          </div>
        </div>
        <ArrowRight className="w-5 h-5 text-slate-400 group-hover:text-[#16A34A] shrink-0 transition-colors" />
      </button>

      {/* Period View Mode Switcher & Filter */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3">
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl min-h-[44px]">
          <button
            type="button"
            onClick={() => onChangeViewMode('monthly')}
            className={`rounded-lg text-xs sm:text-sm font-bold transition-colors ${
              viewMode === 'monthly' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600 hover:text-[#0B3B2B]'
            }`}
          >
            Mensal
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('annual')}
            className={`rounded-lg text-xs sm:text-sm font-bold transition-colors ${
              viewMode === 'annual' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600 hover:text-[#0B3B2B]'
            }`}
          >
            Anual
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('custom')}
            className={`rounded-lg text-xs sm:text-sm font-bold transition-colors ${
              viewMode === 'custom' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600 hover:text-[#0B3B2B]'
            }`}
          >
            Personalizado
          </button>
        </div>

        {viewMode === 'monthly' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeSelectedMonth(currentYM)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                  selectedMonth === currentYM
                    ? 'bg-[#16A34A] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Mês atual
              </button>
              <button
                type="button"
                onClick={() => onChangeSelectedMonth(prevYM)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                  selectedMonth === prevYM
                    ? 'bg-[#16A34A] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Mês anterior
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#0B3B2B] hidden sm:inline">
                {formatFullMonthLabel(selectedMonth)}
              </span>
              <input
                type="month"
                aria-label="Selecionar mês"
                value={selectedMonth}
                onChange={(e) => {
                  if (e.target.value) onChangeSelectedMonth(e.target.value);
                }}
                className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B]"
              />
            </div>
          </div>
        ) : viewMode === 'annual' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {availableYears.slice(0, 4).map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => onChangeSelectedYear(yr)}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold transition-colors ${
                    selectedYear === yr
                      ? 'bg-[#16A34A] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {yr === currentYear ? `${yr} (Atual)` : yr}
                </button>
              ))}
            </div>
            <select
              aria-label="Selecionar ano"
              value={selectedYear}
              onChange={(e) => onChangeSelectedYear(Number(e.target.value))}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B]"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Ano de {yr}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Data inicial</label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => onChangeCustomDates(e.target.value, customEnd)}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Data final</label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => onChangeCustomDates(customStart, e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>
          </div>
        )}
      </div>

      {/* ANNUAL SUMMARY MODE */}
      {viewMode === 'annual' && annualData ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-5 bg-[#0B3B2B] text-white rounded-2xl p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-emerald-100/80">
                    Resultado anual ({annualData.year})
                  </span>
                  <span
                    className={`text-xs font-bold ${
                      annualData.annualResult >= 0 ? 'text-[#22C55E]' : 'text-red-300'
                    }`}
                  >
                    {annualData.annualResult >= 0 ? 'Resultado positivo' : 'Resultado negativo'}
                  </span>
                </div>
                <p
                  className={`font-mono tabular-nums text-3xl sm:text-4xl font-bold tracking-tight mt-2 ${
                    annualData.annualResult >= 0 ? 'text-white' : 'text-red-300'
                  }`}
                >
                  {annualData.annualResult >= 0 ? '+' : ''}
                  {formatBRL(annualData.annualResult)}
                </p>
                <p className="text-xs text-emerald-100/75 mt-2">
                  Receitas efetivadas menos despesas pagas e compras no cartão em {annualData.year}
                </p>
              </div>

              <div className="mt-6 pt-4 border-t border-white/10 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-emerald-100/75 block">Receitas no ano</span>
                  <span className="font-mono tabular-nums font-bold text-sm text-[#22C55E]">
                    {formatBRL(annualData.totalIncome)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-emerald-100/75 block">Despesas no ano</span>
                  <span className="font-mono tabular-nums font-bold text-sm text-white">
                    {formatBRL(annualData.totalExpense)}
                  </span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-2 gap-3">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Média mensal de receitas</span>
                  <TrendingUp className="w-4 h-4 text-[#16A34A] shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(annualData.avgMonthlyIncome)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">Por mês em {annualData.year}</p>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Média mensal de despesas</span>
                  <TrendingDown className="w-4 h-4 text-red-600 shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(annualData.avgMonthlyExpense)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">Por mês em {annualData.year}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-left bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 hover:border-emerald-300 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Acumulado nas caixinhas</span>
                  <PiggyBank className="w-4 h-4 text-[#0B3B2B] shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(annualData.totalInGoals)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Aportado em {annualData.year}: {formatBRL(annualData.totalAllocatedGoalsYear)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-left bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 hover:border-emerald-300 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Reserva de emergência</span>
                  <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(annualData.emergencyReserveCurrent)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">Saldo atual protegido</p>
                </div>
              </button>
            </div>
          </div>

          {/* Best Month & Highest Expense Month */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#16A34A] flex items-center justify-center shrink-0">
                  <Award className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Melhor mês financeiro</p>
                  <p className="font-display font-bold text-base text-[#0B3B2B] truncate">
                    {annualData.bestMonth
                      ? `${annualData.bestMonth.label}/${annualData.year}`
                      : 'Sem movimentação'}
                  </p>
                </div>
              </div>
              {annualData.bestMonth ? (
                <span
                  className={`font-mono tabular-nums text-base font-bold shrink-0 ${
                    annualData.bestMonth.result >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {annualData.bestMonth.result >= 0 ? '+' : ''}
                  {formatBRL(annualData.bestMonth.result)}
                </span>
              ) : null}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <Flame className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Mês com maior despesa</p>
                  <p className="font-display font-bold text-base text-[#0B3B2B] truncate">
                    {annualData.highestExpenseMonth
                      ? `${annualData.highestExpenseMonth.label}/${annualData.year}`
                      : 'Sem despesas'}
                  </p>
                </div>
              </div>
              {annualData.highestExpenseMonth ? (
                <span className="font-mono tabular-nums text-base font-bold text-[#0B3B2B] shrink-0">
                  {formatBRL(annualData.highestExpenseMonth.expenses)}
                </span>
              ) : null}
            </div>
          </div>

          {/* 12 Months Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AnnualTwelveMonthsChart year={annualData.year} months={annualData.months} />
            <ReserveEvolutionChart
              data={annualData.months.map((m) => ({
                month: m.month,
                label: m.label,
                balance: m.reserveBalance,
                target: d?.emergencyReserve.targetAmount ?? 0,
              }))}
            />
          </div>
          {d ? (
            <GoalsProgressChart data={d.goalsProgress} />
          ) : null}
        </div>
      ) : (
        /* MONTHLY / CUSTOM SUMMARY MODE */
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-5 bg-[#0B3B2B] text-white rounded-2xl p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-emerald-100/80">Saldo total disponível</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('accounts')}
                    className="text-xs font-semibold text-[#FDE68A] hover:underline"
                  >
                    Ver contas ({d?.accountsCount ?? 0})
                  </button>
                </div>
                <p className="font-mono tabular-nums text-3xl sm:text-4xl font-bold tracking-tight mt-2">
                  {formatBRL(d?.availableBalance ?? 0)}
                </p>
                <p className="text-xs text-emerald-100/75 mt-2">
                  Apenas movimentações efetivadas nas suas contas
                </p>
              </div>

              <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-emerald-100/75 block">Saldo mensal no período</span>
                  <span
                    className={`font-semibold ${
                      (d?.monthlyResult ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-red-300'
                    }`}
                  >
                    {(d?.monthlyResult ?? 0) >= 0 ? 'Positivo (superávit)' : 'Negativo (déficit)'}
                  </span>
                </div>
                <span
                  className={`font-mono tabular-nums font-bold text-base ${
                    (d?.monthlyResult ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-red-300'
                  }`}
                >
                  {(d?.monthlyResult ?? 0) >= 0 ? '+' : ''}
                  {formatBRL(d?.monthlyResult ?? 0)}
                </span>
              </div>
            </div>

            {/* Key Metrics */}
            <div className="lg:col-span-7 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('incomes')}
                className="text-left bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 hover:border-emerald-300 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Receitas do período</span>
                  <TrendingUp className="w-4 h-4 text-[#16A34A] shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(d?.totalReceivedIncome ?? 0)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    A receber: {formatBRL(d?.totalPendingIncome ?? 0)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('expenses')}
                className="text-left bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 hover:border-emerald-300 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Despesas do período</span>
                  <TrendingDown className="w-4 h-4 text-red-600 shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(d?.totalPeriodExpenses ?? 0)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Pagas: {formatBRL(d?.totalPaidExpenses ?? 0)} · Cartão: {formatBRL(d?.totalCardPeriodExpenses ?? 0)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-left bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 hover:border-emerald-300 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Reservado nas caixinhas</span>
                  <PiggyBank className="w-4 h-4 text-[#0B3B2B] shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(d?.totalInGoals ?? 0)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Reserva: {formatBRL(d?.emergencyReserve.currentAmount ?? 0)} ({(d?.emergencyReserve.monthsCovered ?? 0).toFixed(1).replace('.', ',')}m)
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('payables')}
                className="text-left bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 hover:border-amber-300 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Dívidas e compromissos</span>
                  <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
                </div>
                <div className="mt-2">
                  <p className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#0B3B2B]">
                    {formatBRL(d?.totalDebtsAndCommitments ?? 0)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    Contas pendentes e faturas em aberto
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Contas pagas / pendentes / faturas do mês */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-3 divide-x divide-slate-100">
            <button
              type="button"
              onClick={() => onNavigate('expenses')}
              className="px-2 sm:px-4 text-left hover:bg-slate-50 rounded-l-xl py-1 transition-colors"
            >
              <span className="text-[11px] text-slate-500 block">Contas pagas</span>
              <span className="font-mono tabular-nums text-base sm:text-lg font-bold text-emerald-700">
                {d?.paidBillsCount ?? 0}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('payables')}
              className="px-3 sm:px-4 text-left hover:bg-slate-50 py-1 transition-colors"
            >
              <span className="text-[11px] text-slate-500 block">Contas pendentes</span>
              <span className="font-mono tabular-nums text-base sm:text-lg font-bold text-amber-700">
                {d?.pendingBillsCount ?? 0}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('cards')}
              className="px-3 sm:px-4 text-left hover:bg-slate-50 rounded-r-xl py-1 transition-colors"
            >
              <span className="text-[11px] text-slate-500 block flex items-center gap-1">
                <Receipt className="w-3.5 h-3.5 hidden sm:inline" />
                Faturas no período
              </span>
              <span className="font-mono tabular-nums text-base sm:text-lg font-bold text-[#0B3B2B]">
                {formatBRL(d?.cardInvoicesPeriodTotal ?? 0)}
              </span>
            </button>
          </div>

          {/* Charts: Receitas x Despesas, Evolução do saldo, Gastos por categoria, Evolução das economias, Metas */}
          {d ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <IncomeExpenseChart data={d.monthlyTrend} />
                <BalanceEvolutionChart data={d.balanceEvolution} />
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <ExpenseDistributionChart data={d.expenseDistribution} />
                <SavingsEvolutionChart data={d.savingsEvolution} />
              </div>
              <GoalsProgressChart data={d.goalsProgress} />
            </div>
          ) : null}
        </div>
      )}

      {/* Comparação entre Períodos */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B3B2B]">Comparação entre períodos</h2>
            <p className="text-xs text-slate-500">Diferenças em reais e percentuais entre datas</p>
          </div>

          {compMode === 'yoy_year' ? (
            <select
              aria-label="Ano de referência para comparação"
              value={compYear}
              onChange={(e) => setCompYear(Number(e.target.value))}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B]"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr} vs {yr - 1}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="month"
              aria-label="Mês de referência para comparação"
              value={compMonth}
              onChange={(e) => {
                if (e.target.value) setCompMonth(e.target.value);
              }}
              className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B]"
            />
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl min-h-[42px]">
          <button
            type="button"
            onClick={() => setCompMode('mom')}
            className={`rounded-lg px-2 text-xs font-semibold transition-colors ${
              compMode === 'mom' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
            }`}
          >
            Mês vs. anterior
          </button>
          <button
            type="button"
            onClick={() => setCompMode('yoy_month')}
            className={`rounded-lg px-2 text-xs font-semibold transition-colors ${
              compMode === 'yoy_month' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
            }`}
          >
            Mesmo mês (anos)
          </button>
          <button
            type="button"
            onClick={() => setCompMode('yoy_year')}
            className={`rounded-lg px-2 text-xs font-semibold transition-colors ${
              compMode === 'yoy_year' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
            }`}
          >
            Ano vs. anterior
          </button>
        </div>

        {comparison ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  label: 'Receitas',
                  valA: comparison.periodA.incomes,
                  valB: comparison.periodB.incomes,
                  diffAmount: comparison.diff.incomesAmount,
                  diffPercent: comparison.diff.incomesPercent,
                  higherIsGood: true,
                },
                {
                  label: 'Despesas',
                  valA: comparison.periodA.expenses,
                  valB: comparison.periodB.expenses,
                  diffAmount: comparison.diff.expensesAmount,
                  diffPercent: comparison.diff.expensesPercent,
                  higherIsGood: false,
                },
                {
                  label: 'Resultado',
                  valA: comparison.periodA.result,
                  valB: comparison.periodB.result,
                  diffAmount: comparison.diff.resultAmount,
                  diffPercent: comparison.diff.resultPercent,
                  higherIsGood: true,
                },
              ] as const
            ).map((row) => {
              const isZero = Math.abs(row.diffAmount) < 0.01;
              const positiveOutcome = row.higherIsGood ? row.diffAmount >= 0 : row.diffAmount <= 0;
              const diffColor = isZero
                ? 'text-slate-500'
                : positiveOutcome
                  ? 'text-emerald-700'
                  : 'text-red-600';

              return (
                <div key={row.label} className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0B3B2B]">{row.label}</span>
                    <span className={`font-mono tabular-nums font-bold ${diffColor}`}>
                      {row.diffAmount > 0 ? '+' : ''}
                      {formatBRL(row.diffAmount)}
                      {row.diffPercent !== null
                        ? ` (${row.diffPercent > 0 ? '+' : ''}${row.diffPercent.toFixed(1).replace('.', ',')}%)`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-600 font-mono tabular-nums">
                    <div>
                      <span className="text-[11px] text-slate-400 block font-sans">{comparison.labelB}</span>
                      <span>{formatBRL(row.valB)}</span>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <div className="text-right">
                      <span className="text-[11px] text-slate-400 block font-sans">{comparison.labelA}</span>
                      <span className="font-bold text-[#0B3B2B]">{formatBRL(row.valA)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Quick Actions Strip */}
      <div>
        <h2 className="font-display text-sm font-bold text-[#0B3B2B] mb-2.5">Acesso rápido</h2>
        <div className="grid grid-cols-3 sm:grid-cols-7 gap-2.5">
          <button
            type="button"
            onClick={() => onQuickAction('income')}
            className="min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <ArrowDownLeft className="w-5 h-5 text-[#16A34A]" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Receita</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('expense')}
            className="min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-red-300 flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <ArrowUpRight className="w-5 h-5 text-red-600" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Despesa</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <Landmark className="w-5 h-5 text-[#0B3B2B]" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Contas</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickAction('card_purchase')}
            className="min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-[#0B3B2B] flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <CreditCardIcon className="w-5 h-5 text-[#0B3B2B]" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Cartão</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <BarChart3 className="w-5 h-5 text-[#0B3B2B]" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Relatórios</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('planning')}
            className="min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <Target className="w-5 h-5 text-[#0B3B2B]" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Orçamentos</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="col-span-3 sm:col-span-1 min-h-[76px] p-3 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
          >
            <History className="w-5 h-5 text-[#0B3B2B]" />
            <span className="text-xs font-semibold text-[#0B3B2B]">Histórico</span>
          </button>
        </div>
      </div>

      {/* Próximas Contas a Vencer */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-[#0B3B2B]" />
            <h2 className="font-display text-base font-bold text-[#0B3B2B]">Próximas contas a vencer</h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('payables')}
            className="text-xs font-semibold text-[#0B3B2B] hover:underline whitespace-nowrap"
          >
            Ver todas
          </button>
        </div>

        {!d || d.upcomingBills.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500">
            Nenhuma conta ou fatura pendente no momento.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {d.upcomingBills.map((bill) => {
              const urgencyText =
                bill.urgency === 'overdue'
                  ? 'Vencida'
                  : bill.urgency === 'today'
                    ? 'Vence hoje'
                    : bill.urgency === 'soon'
                      ? 'Vence em breve'
                      : 'A vencer';
              const urgencyColor =
                bill.urgency === 'overdue'
                  ? 'text-red-600'
                  : bill.urgency === 'today'
                    ? 'text-amber-600'
                    : 'text-slate-500';

              return (
                <div key={`${bill.kind}-${bill.id}`} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B3B2B] truncate">{bill.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      <span>{bill.subtitle}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{formatDateBR(bill.dueDate)}</span>
                      <span aria-hidden="true"> · </span>
                      <span className={`font-semibold ${urgencyColor}`}>{urgencyText}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B]">
                      {formatBRL(bill.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPayBill(bill)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B3B2B] text-white text-xs font-semibold hover:bg-[#14532D] transition-colors whitespace-nowrap"
                    >
                      Pagar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
