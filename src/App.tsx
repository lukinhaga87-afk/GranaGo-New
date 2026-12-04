/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bot,
  CalendarCheck,
  CalendarClock,
  Copy,
  CreditCard as CreditCardIcon,
  FileText,
  History,
  Home,
  Landmark,
  LayoutGrid,
  PiggyBank,
  Plus,
  PlusCircle,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Trophy,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider, useToast } from './context/ToastContext';
import { AuthScreen } from './components/AuthScreen';
import { FinanceModals, type ActiveModal } from './components/FinanceModals';
import { QuickLaunchModal } from './components/QuickLaunchModal';
import { ReceiptReaderModal } from './components/ReceiptReaderModal';
import { ReceiptPreviewModal } from './components/ReceiptPreviewModal';
import { BottomSheetModal } from './components/BottomSheetModal';
import { LevelUpModal } from './components/LevelUpModal';
import { MascotTurtle } from './components/MascotTurtle';
import { UserAvatar, resolveAvatarMeta } from './components/UserAvatar';
import { apiRequest } from './services/api';
import type {
  AnnualSummaryData,
  BankAccount,
  CardInstallment,
  CardInvoice,
  CardPurchase,
  Category,
  CategoryKind,
  CreditCard,
  DashboardData,
  EmergencyReserveConfig,
  Expense,
  Goal,
  Income,
  LevelDefinition,
  Movement,
  ReceiptDraftRecord,
  RecurringExpense,
  UserPreferences,
} from './types/finance';
import { formatBRL, getCurrentYearMonth, getPeriodRange, getTodayISO } from './utils/format';
import { formatCpf } from './utils/cpf';
import { DashboardPage, type AppRoute, type DashboardViewMode } from './pages/DashboardPage';
import { LaunchPage } from './pages/LaunchPage';
import { AccountsPage } from './pages/AccountsPage';
import { JourneyPage } from './pages/JourneyPage';
import { ExpensesPage, IncomesPage } from './pages/TransactionsPage';
import { GoalsPage } from './pages/GoalsPage';
import { CardsPage } from './pages/CardsPage';
import { PayablesPage, ReceivablesPage } from './pages/PayablesReceivablesPage';
import { PlanningPage } from './pages/PlanningPage';
import { ReportsPage } from './pages/ReportsPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { MorePage } from './pages/MorePage';
import { ReceiptsPage } from './pages/ReceiptsPage';
import { AssistantPage } from './pages/AssistantPage';

const SUB_ROUTE_TITLES: Partial<Record<AppRoute, string>> = {
  assistant: 'Assistente Financeiro',
  journey: 'Jornada Grana GO',
  receipts: 'Comprovantes',
  history: 'Histórico financeiro',
  cards: 'Cartões de crédito',
  payables: 'Contas a pagar',
  receivables: 'Contas a receber',
  planning: 'Orçamentos',
  reports: 'Relatórios',
  incomes: 'Receitas',
  expenses: 'Despesas',
  settings: 'Configurações',
};

function getMonthRangeISO(ym: string): { start: string; end: string } {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = String(new Date(y || new Date().getFullYear(), m || 1, 0).getDate()).padStart(2, '0');
  return {
    start: `${ym}-01`,
    end: `${ym}-${lastDay}`,
  };
}

function AppShell() {
  const { user, pendingRecoveryCode, clearPendingRecoveryCode } = useAuth();
  const { showToast } = useToast();

  const [route, setRoute] = useState<AppRoute>('dashboard');
  const [viewMode, setViewMode] = useState<DashboardViewMode>('monthly');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentYearMonth());
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [annualData, setAnnualData] = useState<AnnualSummaryData | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [incomes, setIncomes] = useState<Income[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [invoices, setInvoices] = useState<CardInvoice[]>([]);
  const [installments, setInstallments] = useState<CardInstallment[]>([]);
  const [purchases, setPurchases] = useState<CardPurchase[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [reserve, setReserve] = useState<EmergencyReserveConfig | null>(null);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const [modal, setModal] = useState<ActiveModal>({ type: 'none' });
  const [quickLaunchModal, setQuickLaunchModal] = useState<{ open: boolean; kind: CategoryKind }>({
    open: false,
    kind: 'expense',
  });
  const [receiptReaderOpen, setReceiptReaderOpen] = useState(false);
  const [activeReceiptDraft, setActiveReceiptDraft] = useState<ReceiptDraftRecord | null>(null);
  const [previewReceiptId, setPreviewReceiptId] = useState<string | null>(null);

  // Level-up celebration modal state
  const [levelUpState, setLevelUpState] = useState<{
    open: boolean;
    level: LevelDefinition | null;
    totalXp: number;
  }>({ open: false, level: null, totalXp: 0 });

  // Quick pay invoice modal from Dashboard
  const [quickPayInvoice, setQuickPayInvoice] = useState<DashboardData['upcomingBills'][number] | null>(null);
  const [quickPayDate, setQuickPayDate] = useState(getTodayISO());
  const [quickPayAccountId, setQuickPayAccountId] = useState('');
  const [quickPaying, setQuickPaying] = useState(false);

  const loadAll = useCallback(async () => {
    const range =
      viewMode === 'monthly'
        ? getMonthRangeISO(selectedMonth)
        : viewMode === 'annual'
          ? { start: `${selectedYear}-01-01`, end: `${selectedYear}-12-31` }
          : getPeriodRange('custom', customStart, customEnd);

    try {
      const [
        dashRes,
        annualRes,
        prefsRes,
        catRes,
        accRes,
        incRes,
        expRes,
        recExpRes,
        cardRes,
        goalRes,
        resRes,
        movRes,
      ] = await Promise.all([
        apiRequest<DashboardData>(
          `/api/dashboard?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`,
        ),
        apiRequest<AnnualSummaryData>(`/api/summary/annual?year=${selectedYear}`),
        apiRequest<UserPreferences>('/api/preferences'),
        apiRequest<Category[]>('/api/categories'),
        apiRequest<BankAccount[]>('/api/accounts'),
        apiRequest<Income[]>('/api/incomes'),
        apiRequest<Expense[]>('/api/expenses'),
        apiRequest<RecurringExpense[]>('/api/recurring-expenses'),
        apiRequest<{
          cards: CreditCard[];
          invoices: CardInvoice[];
          installments: CardInstallment[];
          purchases: CardPurchase[];
        }>('/api/cards'),
        apiRequest<Goal[]>('/api/goals'),
        apiRequest<EmergencyReserveConfig>('/api/emergency-reserve'),
        apiRequest<Movement[]>('/api/movements'),
      ]);

      setDashboard(dashRes);
      setAnnualData(annualRes);
      setPreferences(prefsRes);
      setCategories(catRes);
      setAccounts(accRes);
      setIncomes(incRes);
      setExpenses(expRes);
      setRecurringExpenses(recExpRes);
      setCards(cardRes.cards);
      setInvoices(cardRes.invoices);
      setInstallments(cardRes.installments);
      setPurchases(cardRes.purchases);
      setGoals(goalRes);
      setReserve(resRes);
      setMovements(movRes);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao carregar dados financeiros.', 'error');
    } finally {
      setLoading(false);
    }
  }, [viewMode, selectedMonth, selectedYear, customStart, customEnd, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Detect level-up across refreshes
  useEffect(() => {
    if (!user?.id || !dashboard?.gamification) return;
    const currentLevel = dashboard.gamification.currentLevel;
    const storageKey = `granago_seen_level_${user.id}`;
    try {
      const storedRaw = localStorage.getItem(storageKey);
      if (storedRaw === null) {
        localStorage.setItem(storageKey, String(currentLevel.level));
        return;
      }
      const prevLevel = Number(storedRaw);
      if (Number.isFinite(prevLevel) && currentLevel.level > prevLevel) {
        localStorage.setItem(storageKey, String(currentLevel.level));
        setLevelUpState({
          open: true,
          level: currentLevel,
          totalXp: dashboard.gamification.totalXp,
        });
      }
    } catch {
      // Ignore storage restrictions
    }
  }, [user?.id, dashboard?.gamification]);

  const handleDashboardPayBill = async (bill: DashboardData['upcomingBills'][number]) => {
    if (bill.kind === 'expense') {
      const exp = expenses.find((e) => e.id === bill.id);
      if (!exp) return;
      try {
        await apiRequest(`/api/expenses/${exp.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            description: exp.description,
            amount: exp.amount,
            categoryId: exp.categoryId,
            date: getTodayISO(),
            dueDate: exp.dueDate,
            accountId: exp.accountId,
            paymentMethod: exp.paymentMethod,
            status: 'paga',
            notes: exp.notes,
          }),
        });
        showToast(`"${exp.description}" marcada como paga.`);
        loadAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao pagar conta.', 'error');
      }
    } else {
      setQuickPayDate(getTodayISO());
      setQuickPayAccountId(accounts[0]?.id || '');
      setQuickPayInvoice(bill);
    }
  };

  const handleConfirmQuickPayInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPayInvoice) return;
    setQuickPaying(true);
    try {
      await apiRequest(`/api/card-invoices/${quickPayInvoice.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          paymentDate: quickPayDate,
          accountId: quickPayAccountId || undefined,
        }),
      });
      showToast('Fatura paga com sucesso.');
      setQuickPayInvoice(null);
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao pagar fatura.', 'error');
    } finally {
      setQuickPaying(false);
    }
  };

  const handleQuickAction = (
    action: 'income' | 'expense' | 'card_purchase' | 'reserve_aporte',
  ) => {
    if (action === 'income') setModal({ type: 'income' });
    else if (action === 'expense') setModal({ type: 'expense' });
    else if (action === 'card_purchase') setModal({ type: 'card_purchase' });
    else if (action === 'reserve_aporte') setModal({ type: 'reserve_move', action: 'aporte' });
  };

  const handleCopyPendingRecovery = async () => {
    if (!pendingRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(pendingRecoveryCode);
      showToast('Código copiado!');
    } catch {
      showToast('Anote o código exibido na tela.', 'info');
    }
  };

  const subTitle = SUB_ROUTE_TITLES[route];

  const desktopPrimaryNav: Array<{ route: AppRoute; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { route: 'dashboard', label: 'Início', icon: Home },
    { route: 'assistant', label: 'Assistente', icon: Bot },
    { route: 'launch', label: 'Lançar', icon: PlusCircle },
    { route: 'accounts', label: 'Contas', icon: Landmark },
    { route: 'goals', label: 'Metas e Reserva', icon: PiggyBank },
    { route: 'journey', label: 'Jornada Grana GO', icon: Trophy },
  ];

  const desktopSecondaryNav: Array<{ route: AppRoute; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { route: 'receipts', label: 'Comprovantes', icon: FileText },
    { route: 'history', label: 'Histórico financeiro', icon: History },
    { route: 'cards', label: 'Cartões', icon: CreditCardIcon },
    { route: 'payables', label: 'Contas a pagar', icon: CalendarClock },
    { route: 'receivables', label: 'Contas a receber', icon: CalendarCheck },
    { route: 'incomes', label: 'Receitas', icon: ArrowDownLeft },
    { route: 'expenses', label: 'Despesas', icon: ArrowUpRight },
    { route: 'planning', label: 'Orçamentos', icon: Target },
    { route: 'reports', label: 'Relatórios', icon: BarChart3 },
    { route: 'settings', label: 'Configurações', icon: SlidersHorizontal },
  ];

  const mobileBottomActive = (tab: 'dashboard' | 'launch' | 'accounts' | 'goals' | 'more') => {
    if (tab === 'more') {
      return route === 'more' || Boolean(SUB_ROUTE_TITLES[route]);
    }
    return route === tab;
  };

  const userIdentifierLabel = user?.username
    ? `@${user.username}`
    : user?.cpf
      ? `CPF: ${formatCpf(user.cpf)}`
      : 'Conta pessoal';

  return (
    <div className="min-h-screen bg-[#f4f7f5] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:left-0 bg-white border-r border-slate-200 z-30">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3">
          <UserAvatar avatarId={user?.avatarId} avatarGender={user?.avatarGender} size="sm" />
          <div className="min-w-0">
            <span className="font-display text-base font-extrabold text-[#0B3B2B] block leading-tight tracking-tight">
              GRANA GO
            </span>
            <span className="text-[11px] font-medium text-[#16A34A] block truncate">
              Sua grana. Sua evolução.
            </span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          <div className="space-y-1">
            {desktopPrimaryNav.map((item) => {
              const Icon = item.icon;
              const active = route === item.route;
              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => setRoute(item.route)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-[#0B3B2B] text-white'
                      : 'text-slate-600 hover:bg-emerald-50/70 hover:text-[#0B3B2B]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active
                        ? item.route === 'journey' || item.route === 'assistant'
                          ? 'text-[#D4AF37]'
                          : 'text-[#22C55E]'
                        : ''
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-1">
            <p className="px-3.5 pb-1 text-[11px] font-semibold text-slate-400">Módulos</p>
            {desktopSecondaryNav.map((item) => {
              const Icon = item.icon;
              const active = route === item.route;
              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => setRoute(item.route)}
                  className={`w-full min-h-[42px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-[#0B3B2B] text-white font-semibold'
                      : 'text-slate-600 hover:bg-emerald-50/70 hover:text-[#0B3B2B]'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#22C55E]' : ''}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-2">
          {dashboard?.gamification ? (
            <button
              type="button"
              onClick={() => setRoute('journey')}
              className="w-full px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200/80 text-left flex items-center justify-between gap-2 hover:bg-emerald-100/70 transition-colors"
            >
              <span className="text-[11px] font-bold text-[#0B3B2B] truncate">
                Nv.{dashboard.gamification.currentLevel.level} · {dashboard.gamification.currentLevel.name}
              </span>
              <span className="text-[11px] font-mono tabular-nums font-bold text-[#14532D] shrink-0">
                {dashboard.gamification.totalXp} XP
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setRoute('settings')}
            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-slate-50 transition-colors flex items-center gap-2.5"
          >
            <UserAvatar avatarId={user?.avatarId} avatarGender={user?.avatarGender} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#0B3B2B] truncate">{user?.name}</p>
              <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
                {userIdentifierLabel}
              </p>
              <p className="text-[10px] font-semibold text-slate-400 truncate">
                Avatar: {resolveAvatarMeta(user?.avatarId, user?.avatarGender).name}
              </p>
            </div>
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="lg:hidden sticky top-0 z-30 h-[56px] bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between gap-3">
        {subTitle ? (
          <button
            type="button"
            onClick={() => setRoute('more')}
            aria-label="Voltar"
            className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl text-[#0B3B2B]"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setRoute('settings')}
            aria-label="Perfil e avatar do usuário"
            className="shrink-0"
          >
            <UserAvatar avatarId={user?.avatarId} avatarGender={user?.avatarGender} size="sm" />
          </button>
        )}

        <div className="min-w-0 text-center">
          <span className="font-display text-base font-extrabold text-[#0B3B2B] truncate block leading-tight">
            {subTitle || 'GRANA GO'}
          </span>
          {!subTitle && dashboard?.gamification ? (
            <span className="text-[10px] font-semibold text-[#16A34A] block leading-none mt-0.5 font-mono tabular-nums">
              Nível {dashboard.gamification.currentLevel.level} · {dashboard.gamification.totalXp} XP
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setRoute('launch')}
          aria-label="Lançamento rápido"
          className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#0B3B2B] hover:bg-emerald-50"
        >
          <Plus className="w-5 h-5" />
        </button>
      </header>

      {/* Main Content */}
      <main className="lg:pl-64">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24 lg:pb-12">
          {route === 'dashboard' ? (
            <DashboardPage
              data={dashboard}
              annualData={annualData}
              loading={loading}
              viewMode={viewMode}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              customStart={customStart}
              customEnd={customEnd}
              onChangeViewMode={setViewMode}
              onChangeSelectedMonth={setSelectedMonth}
              onChangeSelectedYear={setSelectedYear}
              onChangeCustomDates={(s, e) => {
                setCustomStart(s);
                setCustomEnd(e);
              }}
              onQuickLaunch={(kind) => setQuickLaunchModal({ open: true, kind })}
              onOpenReceiptReader={() => setReceiptReaderOpen(true)}
              onQuickAction={handleQuickAction}
              onNavigate={setRoute}
              onPayBill={handleDashboardPayBill}
              refreshKey={refreshKey}
            />
          ) : route === 'launch' ? (
            <LaunchPage
              categories={categories}
              accounts={accounts}
              preferences={preferences}
              movements={movements}
              onSaved={loadAll}
              onOpenReceiptReader={() => setReceiptReaderOpen(true)}
              onQuickAction={handleQuickAction}
              onNavigate={setRoute}
            />
          ) : route === 'accounts' ? (
            <AccountsPage
              accounts={accounts}
              movements={movements}
              onRefresh={loadAll}
            />
          ) : route === 'goals' ? (
            <GoalsPage
              goals={goals}
              reserve={reserve}
              movements={movements}
              onMoveGoal={(goal, action) => setModal({ type: 'goal_move', goal, action })}
              onMoveReserve={(action) => setModal({ type: 'reserve_move', action })}
              onRefresh={loadAll}
            />
          ) : route === 'assistant' ? (
            <AssistantPage
              onNavigate={setRoute}
              onDataUpdated={loadAll}
              refreshKey={refreshKey}
            />
          ) : route === 'journey' ? (
            <JourneyPage
              refreshKey={refreshKey}
              onGamificationChanged={loadAll}
            />
          ) : route === 'more' ? (
            <MorePage onNavigate={setRoute} />
          ) : route === 'receipts' ? (
            <ReceiptsPage
              onOpenReader={() => {
                setActiveReceiptDraft(null);
                setReceiptReaderOpen(true);
              }}
              onResumeDraft={(draft) => {
                setActiveReceiptDraft(draft);
                setReceiptReaderOpen(true);
              }}
              refreshKey={refreshKey}
            />
          ) : route === 'history' ? (
            <HistoryPage
              categories={categories}
              onViewReceipt={(id) => setPreviewReceiptId(id)}
            />
          ) : route === 'cards' ? (
            <CardsPage
              cards={cards}
              accounts={accounts}
              invoices={invoices}
              installments={installments}
              purchases={purchases}
              onNewPurchase={(cardId) => setModal({ type: 'card_purchase', defaultCardId: cardId })}
              onRefresh={loadAll}
            />
          ) : route === 'payables' ? (
            <PayablesPage
              expenses={expenses}
              invoices={invoices}
              onRefresh={loadAll}
            />
          ) : route === 'receivables' ? (
            <ReceivablesPage incomes={incomes} onRefresh={loadAll} />
          ) : route === 'planning' ? (
            <PlanningPage onRefresh={loadAll} refreshKey={refreshKey} onNavigate={setRoute} />
          ) : route === 'reports' ? (
            <ReportsPage onNavigate={setRoute} />
          ) : route === 'incomes' ? (
            <IncomesPage
              incomes={incomes}
              onAdd={() => setModal({ type: 'income' })}
              onEdit={(inc) => setModal({ type: 'income', editing: inc })}
              onViewReceipt={(id) => setPreviewReceiptId(id)}
              onRefresh={loadAll}
            />
          ) : route === 'expenses' ? (
            <ExpensesPage
              expenses={expenses}
              categories={categories}
              accounts={accounts}
              recurringExpenses={recurringExpenses}
              onAdd={() => setModal({ type: 'expense' })}
              onEdit={(exp) => setModal({ type: 'expense', editing: exp })}
              onViewReceipt={(id) => setPreviewReceiptId(id)}
              onRefresh={loadAll}
            />
          ) : route === 'settings' ? (
            <SettingsPage
              categories={categories}
              accounts={accounts}
              preferences={preferences}
              onRefresh={loadAll}
            />
          ) : null}
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation (5 options: Início, Lançar, Contas, Metas, Mais) */}
      <nav
        aria-label="Navegação principal"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {(
            [
              { id: 'dashboard', label: 'Início', icon: Home },
              { id: 'launch', label: 'Lançar', icon: PlusCircle },
              { id: 'accounts', label: 'Contas', icon: Landmark },
              { id: 'goals', label: 'Metas', icon: PiggyBank },
              { id: 'more', label: 'Mais', icon: LayoutGrid },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = mobileBottomActive(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoute(tab.id)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-[#0B3B2B]' : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'text-[#16A34A] stroke-[2.5]' : ''}`} />
                <span className={`text-[10px] tracking-tight ${active ? 'font-bold text-[#0B3B2B]' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Quick Launch Modal from Dashboard */}
      <QuickLaunchModal
        open={quickLaunchModal.open}
        initialKind={quickLaunchModal.kind}
        categories={categories}
        accounts={accounts}
        preferences={preferences}
        onClose={() => setQuickLaunchModal((prev) => ({ ...prev, open: false }))}
        onSaved={loadAll}
      />

      {/* Smart Receipt Reader Modal */}
      <ReceiptReaderModal
        open={receiptReaderOpen}
        initialDraft={activeReceiptDraft}
        onClose={() => {
          setReceiptReaderOpen(false);
          setActiveReceiptDraft(null);
        }}
        onSaved={loadAll}
        categories={categories}
        accounts={accounts}
        preferences={preferences}
      />

      {/* Inline Receipt Attachment Preview Modal */}
      <ReceiptPreviewModal
        receiptId={previewReceiptId}
        onClose={() => setPreviewReceiptId(null)}
        onDeleted={loadAll}
      />

      {/* Reusable Financial Action Modals */}
      <FinanceModals
        modal={modal}
        onClose={() => setModal({ type: 'none' })}
        onSuccess={loadAll}
        onNavigateToCards={() => setRoute('cards')}
        categories={categories}
        accounts={accounts}
        cards={cards}
      />

      {/* Level-Up Celebration Modal */}
      <LevelUpModal
        open={levelUpState.open}
        level={levelUpState.level}
        totalXp={levelUpState.totalXp}
        onClose={() => setLevelUpState((prev) => ({ ...prev, open: false }))}
        onGoJourney={() => setRoute('journey')}
      />

      {/* One-time Recovery Code Welcome Modal after Registration */}
      <BottomSheetModal
        open={Boolean(pendingRecoveryCode)}
        onClose={clearPendingRecoveryCode}
        title="Guarde seu código de recuperação"
        subtitle="O GRANA GO não exige e-mail. Use este código caso precise redefinir sua senha."
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-center space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#14532D]">
              <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
              <span>Código único de acesso</span>
            </div>
            <p className="font-mono text-2xl font-extrabold tracking-wider text-[#0B3B2B] select-all">
              {pendingRecoveryCode}
            </p>
          </div>
          <p className="text-xs text-slate-600">
            Anote este código em um local seguro. Por proteção da sua conta, ele não fica visível depois que você fechar esta tela (você poderá gerar um novo em Configurações).
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleCopyPendingRecovery}
              className="min-h-[48px] rounded-xl border border-slate-200 text-[#0B3B2B] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-50"
            >
              <Copy className="w-4 h-4" />
              Copiar código
            </button>
            <button
              type="button"
              onClick={clearPendingRecoveryCode}
              className="min-h-[48px] rounded-xl bg-[#0B3B2B] text-white text-sm font-semibold hover:bg-[#14532D]"
            >
              Já anotei
            </button>
          </div>
        </div>
      </BottomSheetModal>

      {/* Quick Pay Invoice from Dashboard */}
      <BottomSheetModal
        open={Boolean(quickPayInvoice)}
        onClose={() => setQuickPayInvoice(null)}
        title="Pagar fatura do cartão"
      >
        {quickPayInvoice ? (
          <form onSubmit={handleConfirmQuickPayInvoice} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-[#0B3B2B]">{quickPayInvoice.title}</p>
                <p className="text-xs text-slate-500">{quickPayInvoice.subtitle}</p>
              </div>
              <span className="font-mono tabular-nums text-lg font-bold text-[#0B3B2B]">
                {formatBRL(quickPayInvoice.amount)}
              </span>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Data do pagamento</label>
              <input
                type="date"
                required
                value={quickPayDate}
                onChange={(e) => setQuickPayDate(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            {accounts.length > 0 ? (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Conta utilizada</label>
                <select
                  value={quickPayAccountId}
                  onChange={(e) => setQuickPayAccountId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatBRL(acc.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <button
              type="submit"
              disabled={quickPaying}
              className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
            >
              {quickPaying ? 'Pagando...' : 'Confirmar pagamento'}
            </button>
          </form>
        ) : null}
      </BottomSheetModal>
    </div>
  );
}

function RootGate() {
  const { user, loading, serviceError, retrySessionCheck } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex flex-col items-center justify-center gap-3 p-6">
        <MascotTurtle level={1} size="sm" />
        <p className="text-sm font-semibold text-[#0B3B2B]">Carregando GRANA GO...</p>
      </div>
    );
  }
  if (!user && serviceError) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 p-6 text-center space-y-4 shadow-sm">
          <MascotTurtle level={1} size="sm" animated={false} />
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-extrabold text-[#0B3B2B]">
              Serviço temporariamente indisponível
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">{serviceError}</p>
          </div>
          <button
            type="button"
            onClick={() => retrySessionCheck()}
            className="w-full min-h-[48px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm transition-colors"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }
  return user ? <AppShell /> : <AuthScreen />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <RootGate />
      </AuthProvider>
    </ToastProvider>
  );
}
