import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Calculator,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Info,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { CurrencyInput } from '../components/CurrencyInput';
import { ConfirmModal } from '../components/ConfirmModal';
import { SmartBudgetDistributionPanel } from '../components/SmartBudgetDistributionPanel';
import { TransportBudgetPanel } from '../components/TransportBudgetPanel';
import { MonthlyClosingPanel } from '../components/MonthlyClosingPanel';
import { UserAvatar, resolveAvatarMeta } from '../components/UserAvatar';
import { formatBRL, formatDateBR, getCurrentYearMonth, parseCurrencyInput } from '../utils/format';
import type { AppRoute } from './DashboardPage';
import type {
  AssistantAlert,
  AssistantConversation,
  AssistantMessage,
  AssistantMetricChip,
  AssistantMonthlyDiagnostic,
  AssistantReserveAnalysis,
  AssistantScenarioType,
  AssistantSimulationInput,
  AssistantSimulationResult,
} from '../types/finance';

interface AssistantPageProps {
  onNavigate: (route: AppRoute) => void;
  onDataUpdated: () => void;
  refreshKey: number;
}

type AssistantTab = 'chat' | 'diagnostic' | 'closing' | 'simulator';

const SCENARIO_OPTIONS: Array<{
  type: AssistantScenarioType;
  label: string;
  hint: string;
  defaultDesc: string;
}> = [
  {
    type: 'purchase_cash',
    label: 'Compra à vista',
    hint: 'Impacto imediato no saldo',
    defaultDesc: 'Compra à vista',
  },
  {
    type: 'installment_purchase',
    label: 'Compra parcelada',
    hint: 'Compara com à vista e faturas',
    defaultDesc: 'Compra parcelada',
  },
  {
    type: 'expense_reduction',
    label: 'Reduzir despesas',
    hint: 'Economia mensal recorrente',
    defaultDesc: 'Redução de gastos mensais',
  },
  {
    type: 'extra_income',
    label: 'Receita extra',
    hint: 'Entrada adicional no mês',
    defaultDesc: 'Receita extraordinária',
  },
  {
    type: 'reserve_boost',
    label: 'Aumentar reserva',
    hint: 'Aporte extra mensal na reserva',
    defaultDesc: 'Reforço na reserva financeira',
  },
  {
    type: 'advance_payment',
    label: 'Antecipar conta',
    hint: 'Pagar hoje para aliviar próximo mês',
    defaultDesc: 'Antecipação de compromisso',
  },
];

function metricToneClasses(tone: AssistantMetricChip['tone']): string {
  if (tone === 'positive') return 'bg-emerald-50 border-emerald-200/90 text-[#14532D]';
  if (tone === 'warning') return 'bg-amber-50 border-amber-200/90 text-amber-900';
  if (tone === 'danger') return 'bg-rose-50 border-rose-200/90 text-rose-900';
  return 'bg-slate-50 border-slate-200 text-[#0B3B2B]';
}

function alertToneClasses(severity: AssistantAlert['severity']): {
  box: string;
  icon: string;
  badge: string;
} {
  if (severity === 'critical') {
    return {
      box: 'bg-rose-50/80 border-rose-200',
      icon: 'text-rose-600',
      badge: 'bg-rose-100 text-rose-800',
    };
  }
  if (severity === 'warning') {
    return {
      box: 'bg-amber-50/80 border-amber-200',
      icon: 'text-amber-600',
      badge: 'bg-amber-100 text-amber-800',
    };
  }
  if (severity === 'positive') {
    return {
      box: 'bg-emerald-50/80 border-emerald-200',
      icon: 'text-[#16A34A]',
      badge: 'bg-emerald-100 text-[#14532D]',
    };
  }
  return {
    box: 'bg-slate-50 border-slate-200',
    icon: 'text-[#0B3B2B]',
    badge: 'bg-slate-200/80 text-slate-700',
  };
}

function verdictStyle(verdict: AssistantSimulationResult['verdict']): {
  bg: string;
  badge: string;
  label: string;
} {
  if (verdict === 'recomendado') {
    return {
      bg: 'bg-emerald-50 border-emerald-200 text-[#14532D]',
      badge: 'bg-[#16A34A] text-white',
      label: 'Recomendado',
    };
  }
  if (verdict === 'cautela') {
    return {
      bg: 'bg-amber-50 border-amber-200 text-amber-950',
      badge: 'bg-amber-500 text-white',
      label: 'Exige cautela',
    };
  }
  return {
    bg: 'bg-rose-50 border-rose-200 text-rose-950',
    badge: 'bg-rose-600 text-white',
    label: 'Desaconselhado',
  };
}

function renderMessageParagraphs(text: string): React.ReactNode {
  const blocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return (
    <div className="space-y-2.5 text-sm leading-relaxed">
      {blocks.map((block, idx) => {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        return (
          <p key={idx} className="whitespace-pre-line">
            {lines.join('\n')}
          </p>
        );
      })}
    </div>
  );
}

export function AssistantPage({ onNavigate, onDataUpdated, refreshKey }: AssistantPageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const avatarMeta = resolveAvatarMeta(user?.avatarId, user?.avatarGender);

  const [activeTab, setActiveTab] = useState<AssistantTab>('chat');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentYearMonth());

  // Diagnostic state
  const [diagnostic, setDiagnostic] = useState<AssistantMonthlyDiagnostic | null>(null);
  const [loadingDiagnostic, setLoadingDiagnostic] = useState(true);

  // Conversations & chat state
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<{
    message: string;
    simulation?: AssistantSimulationInput;
  } | null>(null);
  const [deleteTargetConv, setDeleteTargetConv] = useState<AssistantConversation | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  // Reserve settings form state
  const [editingReserve, setEditingReserve] = useState(false);
  const [reservePercentInput, setReservePercentInput] = useState<string>('10');
  const [reserveMonthsInput, setReserveMonthsInput] = useState<3 | 6 | 12>(6);
  const [reserveEssentialInput, setReserveEssentialInput] = useState<string>('');
  const [savingReserve, setSavingReserve] = useState(false);

  // Scenario simulator state
  const [scenarioType, setScenarioType] = useState<AssistantScenarioType>('installment_purchase');
  const [simDescription, setSimDescription] = useState('Nova compra');
  const [simAmount, setSimAmount] = useState<string>('');
  const [simInstallments, setSimInstallments] = useState<number>(6);
  const [simMonthsDuration, setSimMonthsDuration] = useState<number>(3);
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState<AssistantSimulationResult | null>(null);

  const parsedSimAmount = parseCurrencyInput(simAmount);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadDiagnostic = useCallback(async () => {
    setLoadingDiagnostic(true);
    try {
      const data = await apiRequest<AssistantMonthlyDiagnostic>(
        `/api/assistant/overview?month=${encodeURIComponent(selectedMonth)}`,
      );
      setDiagnostic(data);
      setReservePercentInput(String(data.reserve.percentTarget));
      setReserveMonthsInput(data.reserve.targetMonths);
      setReserveEssentialInput(
        data.reserve.monthlyEssentialExpense > 0
          ? data.reserve.monthlyEssentialExpense.toFixed(2).replace('.', ',')
          : '',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao carregar diagnóstico financeiro.', 'error');
    } finally {
      setLoadingDiagnostic(false);
    }
  }, [selectedMonth, showToast]);

  const loadConversations = useCallback(async () => {
    try {
      const list = await apiRequest<AssistantConversation[]>('/api/assistant/conversations');
      setConversations(list);
      setActiveConversationId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao carregar histórico de conversas.', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadDiagnostic();
  }, [loadDiagnostic, refreshKey]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return;
    }
    let active = true;
    setLoadingMessages(true);
    apiRequest<AssistantMessage[]>(`/api/assistant/conversations/${activeConversationId}/messages`)
      .then((res) => {
        if (active) setMessages(res);
      })
      .catch((err) => {
        if (active) {
          showToast(err instanceof Error ? err.message : 'Erro ao abrir conversa.', 'error');
        }
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });
    return () => {
      active = false;
    };
  }, [activeConversationId, showToast]);

  useEffect(() => {
    if (activeTab === 'chat' && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, activeTab, sending]);

  const handleNewConversation = async () => {
    try {
      const created = await apiRequest<AssistantConversation>('/api/assistant/conversations', {
        method: 'POST',
        body: JSON.stringify({ title: 'Nova conversa' }),
      });
      setConversations((prev) => [created, ...prev]);
      setActiveConversationId(created.id);
      setMessages([]);
      setChatError(null);
      setLastFailedPrompt(null);
      setMobileHistoryOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível criar nova conversa.', 'error');
    }
  };

  const handleConfirmDeleteConversation = async () => {
    if (!deleteTargetConv) return;
    setDeletingConv(true);
    try {
      await apiRequest(`/api/assistant/conversations/${deleteTargetConv.id}`, {
        method: 'DELETE',
      });
      const remaining = conversations.filter((c) => c.id !== deleteTargetConv.id);
      setConversations(remaining);
      if (activeConversationId === deleteTargetConv.id) {
        setActiveConversationId(remaining[0]?.id || null);
        setMessages([]);
      }
      setDeleteTargetConv(null);
      showToast('Conversa removida.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir conversa.', 'error');
    } finally {
      setDeletingConv(false);
    }
  };

  const sendMessageToAssistant = async (
    rawMessage: string,
    attachedSimulation?: AssistantSimulationInput,
  ) => {
    const trimmed = rawMessage.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setChatError(null);
    setLastFailedPrompt(null);

    try {
      let targetConvId = activeConversationId;
      if (!targetConvId) {
        const created = await apiRequest<AssistantConversation>('/api/assistant/conversations', {
          method: 'POST',
          body: JSON.stringify({ title: 'Nova conversa' }),
        });
        targetConvId = created.id;
        setConversations((prev) => [created, ...prev]);
        setActiveConversationId(created.id);
      }

      const res = await apiRequest<{
        conversation: AssistantConversation;
        userMessage: AssistantMessage;
        assistantMessage: AssistantMessage;
      }>(`/api/assistant/conversations/${targetConvId}/messages`, {
        method: 'POST',
        timeoutMs: 45000,
        body: JSON.stringify({
          message: trimmed,
          month: selectedMonth,
          ...(attachedSimulation ? { simulation: attachedSimulation } : {}),
        }),
      });

      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      setConversations((prev) => {
        const filtered = prev.filter((c) => c.id !== res.conversation.id);
        return [res.conversation, ...filtered];
      });
      setInputText('');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erro ao consultar o Assistente Financeiro.';
      setChatError(msg);
      setLastFailedPrompt({ message: trimmed, simulation: attachedSimulation });
    } finally {
      setSending(false);
    }
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessageToAssistant(inputText);
  };

  const handleSaveReserveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const pct = Number(reservePercentInput);
    if (!Number.isFinite(pct) || pct < 1 || pct > 60) {
      showToast('Informe um percentual entre 1% e 60%.', 'error');
      return;
    }
    setSavingReserve(true);
    try {
      const updated = await apiRequest<AssistantReserveAnalysis>('/api/assistant/settings', {
        method: 'PUT',
        body: JSON.stringify({
          reserveTargetPercent: pct,
          targetMonths: reserveMonthsInput,
          monthlyEssentialExpense: parseCurrencyInput(reserveEssentialInput),
        }),
      });
      setDiagnostic((prev) => (prev ? { ...prev, reserve: updated } : prev));
      setEditingReserve(false);
      showToast('Parâmetros da reserva atualizados com sucesso.');
      loadDiagnostic();
      onDataUpdated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar parâmetros da reserva.', 'error');
    } finally {
      setSavingReserve(false);
    }
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedSimAmount <= 0) {
      showToast('Informe um valor maior que zero para simular.', 'error');
      return;
    }
    setSimulating(true);
    try {
      const payload: AssistantSimulationInput & { month: string } = {
        scenarioType,
        description: simDescription.trim() || 'Cenário simulado',
        amount: parsedSimAmount,
        installments: scenarioType === 'installment_purchase' ? simInstallments : undefined,
        monthsDuration:
          scenarioType === 'expense_reduction' || scenarioType === 'reserve_boost'
            ? simMonthsDuration
            : undefined,
        month: selectedMonth,
      };
      const result = await apiRequest<AssistantSimulationResult>('/api/assistant/simulate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSimResult(result);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao executar simulação.', 'error');
    } finally {
      setSimulating(false);
    }
  };

  const handleDiscussSimulation = () => {
    if (!simResult) return;
    const prompt = `Analise a simulação "${simResult.input.description}" no valor de ${formatBRL(
      simResult.input.amount,
    )}${
      simResult.input.scenarioType === 'installment_purchase'
        ? ` em ${simResult.input.installments}x`
        : ''
    }. Vale a pena tomar essa decisão agora ou existe uma alternativa mais segura para o meu orçamento?`;
    setActiveTab('chat');
    sendMessageToAssistant(prompt, simResult.input);
  };

  const handleAskAboutAlert = (alert: AssistantAlert) => {
    setActiveTab('chat');
    sendMessageToAssistant(
      `Sobre o alerta "${alert.title}": qual é o impacto real no meu orçamento e o que você recomenda fazer neste mês?`,
    );
  };

  const healthBadgeClass =
    !diagnostic
      ? 'bg-slate-100 text-slate-600'
      : diagnostic.summary.healthScore >= 80
        ? 'bg-emerald-500/20 text-emerald-100 border border-emerald-400/40'
        : diagnostic.summary.healthScore >= 60
          ? 'bg-[#D4AF37]/20 text-[#FDE68A] border border-[#D4AF37]/40'
          : 'bg-rose-500/25 text-rose-100 border border-rose-400/40';

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0B3B2B] via-[#0f4a36] to-[#14532D] text-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <UserAvatar
              avatarId={user?.avatarId}
              avatarGender={user?.avatarGender}
              size="md"
              className="shadow-md"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight">
                  Assistente Financeiro
                </h1>
                {diagnostic ? (
                  <span
                    className={`px-2.5 py-0.5 rounded-lg text-xs font-bold font-mono tabular-nums ${healthBadgeClass}`}
                  >
                    Saúde {diagnostic.summary.healthScore}/100 · {diagnostic.summary.healthLabel}
                  </span>
                ) : null}
              </div>
              <p className="text-xs sm:text-sm text-emerald-100/90 mt-1">
                Análises baseadas nos seus dados reais de receitas, despesas, cartões, recorrências, metas e reserva.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              type="month"
              aria-label="Mês de referência do assistente"
              value={selectedMonth}
              onChange={(e) => {
                if (e.target.value) setSelectedMonth(e.target.value);
              }}
              className="min-h-[42px] px-3 rounded-xl bg-white/10 border border-white/20 text-white text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
            <button
              type="button"
              onClick={loadDiagnostic}
              aria-label="Atualizar diagnóstico"
              className="min-h-[42px] min-w-[42px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loadingDiagnostic ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-black/20 rounded-xl">
          {(
            [
              { id: 'chat', label: 'Conversa', icon: MessageSquare },
              { id: 'diagnostic', label: 'Diagnóstico', icon: Compass },
              { id: 'closing', label: 'Fechamento', icon: ClipboardCheck },
              { id: 'simulator', label: 'Simulador', icon: Calculator },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[42px] px-3 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white text-[#0B3B2B] shadow-sm'
                    : 'text-emerald-100 hover:bg-white/10'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Compact Real-Time KPI Bar */}
      {diagnostic ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Livre para gastar ({diagnostic.monthLabel.split(' ')[0]})</p>
            <p className="font-mono tabular-nums text-lg font-extrabold text-[#0B3B2B] mt-1">
              {formatBRL(diagnostic.summary.safeToSpendThisMonth)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">Após contas e reserva</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Aporte sugerido na reserva</p>
            <p className="font-mono tabular-nums text-lg font-extrabold text-[#16A34A] mt-1">
              {formatBRL(diagnostic.reserve.recommendedMonthlyContribution)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Ref. {diagnostic.reserve.percentTarget}%: {formatBRL(diagnostic.reserve.referenceMonthlyContribution)}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Comprometimento da renda</p>
            <p
              className={`font-mono tabular-nums text-lg font-extrabold mt-1 ${
                diagnostic.summary.incomeCommitmentPercent >= 85
                  ? 'text-rose-600'
                  : diagnostic.summary.incomeCommitmentPercent >= 70
                    ? 'text-amber-600'
                    : 'text-[#0B3B2B]'
              }`}
            >
              {diagnostic.summary.incomeCommitmentPercent.toFixed(0)}%
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Despesas: {formatBRL(diagnostic.summary.totalMonthExpenses)}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Fechamento projetado</p>
            <p
              className={`font-mono tabular-nums text-lg font-extrabold mt-1 ${
                diagnostic.summary.projectedMonthEndBalance < 0 ? 'text-rose-600' : 'text-[#0B3B2B]'
              }`}
            >
              {formatBRL(diagnostic.summary.projectedMonthEndBalance)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Reserva atual: {formatBRL(diagnostic.reserve.accumulatedReserve)}
            </p>
          </div>
        </div>
      ) : null}

      {/* ===================== TAB 1: CONVERSA ===================== */}
      {activeTab === 'chat' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Conversation History Panel (Desktop Sidebar / Mobile Collapsible) */}
          <aside className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setMobileHistoryOpen((v) => !v)}
                className="flex items-center gap-2 text-left lg:cursor-default"
              >
                <h2 className="font-display text-sm font-bold text-[#0B3B2B]">
                  Histórico de conversas
                </h2>
                <span className="text-xs font-mono text-slate-400">({conversations.length})</span>
              </button>
              <button
                type="button"
                onClick={handleNewConversation}
                className="min-h-[36px] px-3 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova</span>
              </button>
            </div>

            <div className={`${mobileHistoryOpen ? 'block' : 'hidden'} lg:block space-y-1.5 max-h-[420px] overflow-y-auto`}>
              {conversations.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  Nenhuma conversa salva ainda. Envie sua primeira pergunta ao lado para começar.
                </p>
              ) : (
                conversations.map((conv) => {
                  const isActive = conv.id === activeConversationId;
                  return (
                    <div
                      key={conv.id}
                      className={`group rounded-xl border transition-colors flex items-center justify-between gap-2 px-3 py-2.5 ${
                        isActive
                          ? 'bg-emerald-50 border-emerald-200 text-[#0B3B2B]'
                          : 'bg-white border-slate-100 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveConversationId(conv.id);
                          setChatError(null);
                          setMobileHistoryOpen(false);
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <p className="text-xs font-bold truncate">{conv.title}</p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {conv.lastMessagePreview || `${conv.messageCount} mensagem(ns)`}
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir conversa ${conv.title}`}
                        onClick={() => setDeleteTargetConv(conv)}
                        className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Priority Proactive Alert Preview on Desktop Sidebar */}
            {diagnostic && diagnostic.alerts.length > 0 ? (
              <div className="pt-3 border-t border-slate-100 space-y-2 hidden lg:block">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Alerta prioritário
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('diagnostic')}
                    className="text-[11px] font-bold text-[#16A34A] hover:underline"
                  >
                    Ver todos ({diagnostic.alerts.length})
                  </button>
                </div>
                {(() => {
                  const topAlert = diagnostic.alerts[0];
                  const style = alertToneClasses(topAlert.severity);
                  return (
                    <div className={`rounded-xl border p-3 space-y-1.5 ${style.box}`}>
                      <p className="text-xs font-bold text-[#0B3B2B]">{topAlert.title}</p>
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        {topAlert.description}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleAskAboutAlert(topAlert)}
                        className="text-[11px] font-bold text-[#0B3B2B] hover:text-[#16A34A] inline-flex items-center gap-1 pt-0.5"
                      >
                        <span>Perguntar o que fazer</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })()}
              </div>
            ) : null}
          </aside>

          {/* Main Chat Workspace */}
          <section className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 flex flex-col min-h-[540px] max-h-[76vh]">
            {/* Chat Messages Stream */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {loadingMessages ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin text-[#16A34A]" />
                  <p className="text-xs font-medium">Carregando histórico da conversa...</p>
                </div>
              ) : messages.length === 0 ? (
                <div className="space-y-5 py-2">
                  <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200/80 p-4 flex items-start gap-3.5">
                    <UserAvatar
                      avatarId={user?.avatarId}
                      avatarGender={user?.avatarGender}
                      size="md"
                    />
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 text-[#0B3B2B]">
                        <h3 className="font-display text-sm font-bold">
                          Olá! {avatarMeta.name} está pronto{avatarMeta.gender === 'female' ? 'a' : ''} para ajudar nas suas decisões de {diagnostic?.monthLabel || 'hoje'}.
                        </h3>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Consulto seus números reais no GRANA GO para responder quanto você pode gastar, quanto guardar na reserva (com base nos últimos 3 meses), onde reduzir custos e se vale a pena comprar à vista ou parcelado — sem alterar nenhum lançamento automaticamente.
                      </p>
                    </div>
                  </div>

                  {diagnostic && diagnostic.dataCompleteness.warnings.length > 0 ? (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-start gap-2.5">
                      <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="text-xs text-amber-900 space-y-1">
                        {diagnostic.dataCompleteness.warnings.map((w, idx) => (
                          <p key={idx}>{w}</p>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="space-y-2">
                    <p className="text-xs font-bold text-slate-500">Perguntas sugeridas</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(diagnostic?.suggestedQuestions || []).map((q) => (
                        <button
                          key={q}
                          type="button"
                          disabled={sending}
                          onClick={() => sendMessageToAssistant(q)}
                          className="text-left p-3 rounded-xl border border-slate-200 hover:border-[#16A34A] hover:bg-emerald-50/50 transition-colors text-xs font-semibold text-[#0B3B2B] flex items-center justify-between gap-2 disabled:opacity-50"
                        >
                          <span>{q}</span>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {msg.role === 'user' ? (
                        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#0B3B2B] text-white px-4 py-3 text-sm leading-relaxed shadow-sm">
                          <p className="whitespace-pre-line">{msg.content}</p>
                        </div>
                      ) : (
                        <div className="w-full max-w-[95%] rounded-2xl rounded-bl-sm bg-slate-50 border border-slate-200 p-4 space-y-3.5 text-slate-800">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <UserAvatar
                                avatarId={user?.avatarId}
                                avatarGender={user?.avatarGender}
                                size="xs"
                                showRing={false}
                              />
                              <span className="text-xs font-bold text-[#0B3B2B]">
                                {avatarMeta.name} · Assistente GRANA GO
                              </span>
                            </div>
                            {msg.simulationSummary ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-[#14532D]">
                                Simulação somente leitura
                              </span>
                            ) : null}
                          </div>

                          {renderMessageParagraphs(msg.content)}

                          {/* Deterministic Financial Indicators Inside Response */}
                          {msg.metrics && msg.metrics.length > 0 ? (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                              {msg.metrics.map((chip, cIdx) => (
                                <div
                                  key={`${msg.id}_m_${cIdx}`}
                                  className={`rounded-xl border p-2.5 ${metricToneClasses(chip.tone)}`}
                                >
                                  <p className="text-[10px] font-semibold opacity-80 truncate">
                                    {chip.label}
                                  </p>
                                  <p className="font-mono tabular-nums text-xs sm:text-sm font-extrabold mt-0.5">
                                    {chip.value}
                                  </p>
                                  {chip.hint ? (
                                    <p className="text-[10px] opacity-75 truncate mt-0.5">
                                      {chip.hint}
                                    </p>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          ) : null}

                          {/* Personalized Actionable Recommendations */}
                          {msg.recommendations && msg.recommendations.length > 0 ? (
                            <div className="rounded-xl bg-white border border-slate-200/90 p-3 space-y-1.5">
                              <p className="text-[11px] font-bold text-[#0B3B2B]">
                                Recomendações práticas
                              </p>
                              <ul className="space-y-1.5">
                                {msg.recommendations.map((rec, rIdx) => (
                                  <li
                                    key={`${msg.id}_r_${rIdx}`}
                                    className="text-xs text-slate-700 flex items-start gap-2"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5" />
                                    <span>{rec}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      )}
                    </div>
                  ))}

                  {sending ? (
                    <div className="flex justify-start">
                      <div className="rounded-2xl rounded-bl-sm bg-slate-50 border border-slate-200 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-slate-600">
                        <Loader2 className="w-4 h-4 animate-spin text-[#16A34A]" />
                        <span>Analisando seus dados financeiros calculados...</span>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Transparent Error Banner with Retry */}
            {chatError ? (
              <div className="mx-4 mb-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{chatError}</span>
                </div>
                {lastFailedPrompt ? (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() =>
                      sendMessageToAssistant(lastFailedPrompt.message, lastFailedPrompt.simulation)
                    }
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0"
                  >
                    Tentar novamente
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Quick Follow-Up Chips + Message Composer */}
            <div className="border-t border-slate-100 p-3 sm:p-4 space-y-2.5 bg-white rounded-b-2xl">
              {messages.length > 0 && diagnostic ? (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {diagnostic.suggestedQuestions.slice(0, 4).map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={sending}
                      onClick={() => sendMessageToAssistant(q)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-[#0B3B2B] text-slate-600 text-[11px] font-semibold whitespace-nowrap transition-colors disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              ) : null}

              <form onSubmit={handleChatSubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  disabled={sending}
                  maxLength={2000}
                  placeholder="Pergunte algo: Ex. Posso comprar um notebook de R$ 3.000 em 6x?"
                  className="flex-1 min-h-[48px] px-4 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-transparent disabled:bg-slate-50"
                />
                <button
                  type="submit"
                  disabled={sending || !inputText.trim()}
                  aria-label="Enviar pergunta"
                  className="min-h-[48px] px-4 sm:px-5 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-display font-bold text-sm inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span className="hidden sm:inline">Enviar</span>
                </button>
              </form>
            </div>
          </section>
        </div>
      ) : null}

      {/* ===================== TAB 2: DIAGNÓSTICO MENSAL ===================== */}
      {activeTab === 'diagnostic' ? (
        <div className="space-y-5">
          {loadingDiagnostic && !diagnostic ? (
            <div className="h-48 rounded-2xl bg-slate-200 animate-pulse" />
          ) : diagnostic ? (
            <>
              {/* Incomplete Data Notice */}
              {diagnostic.dataCompleteness.warnings.length > 0 ? (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
                  <Info className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs sm:text-sm text-amber-950">
                    <p className="font-bold">Base de dados em construção</p>
                    {diagnostic.dataCompleteness.warnings.map((w, idx) => (
                      <p key={idx}>{w}</p>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Global Smart Budget Distribution (Single Source of Truth — Assisted Mode) */}
              {diagnostic.smartBudget ? (
                <SmartBudgetDistributionPanel
                  data={diagnostic.smartBudget}
                  compact
                  onUpdated={(nextSmart) => {
                    setDiagnostic((prev) =>
                      prev
                        ? {
                            ...prev,
                            smartBudget: nextSmart,
                            transport: nextSmart.transport,
                            provisions: nextSmart.provisions,
                          }
                        : prev,
                    );
                    loadDiagnostic();
                    onDataUpdated();
                  }}
                  onAskAssistant={(q) => {
                    setActiveTab('chat');
                    sendMessageToAssistant(q);
                  }}
                  onOpenPlanning={() => onNavigate('planning')}
                />
              ) : null}

              {/* Reserve Intelligence Card (Section 4) */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-[#16A34A] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold text-[#0B3B2B]">
                        Reserva Financeira — Acumulada, Recomendada e Projetada
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Referência de {diagnostic.reserve.percentTarget}% sobre a média das receitas efetivamente recebidas nos últimos 3 meses ({diagnostic.reserve.lastThreeMonthsLabels.join(', ')}).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingReserve((v) => !v)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 hover:border-[#16A34A] text-xs font-bold text-[#0B3B2B] inline-flex items-center gap-1.5 self-start sm:self-auto"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#16A34A]" />
                    <span>{editingReserve ? 'Fechar ajustes' : 'Personalizar % e meta'}</span>
                  </button>
                </div>

                {/* Transparent Formula Box */}
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 text-xs text-slate-700 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">
                      1. Total recebido (últimos 3 meses)
                    </p>
                    <p className="font-mono tabular-nums font-bold text-[#0B3B2B] mt-0.5">
                      {formatBRL(diagnostic.reserve.lastThreeMonthsIncomeTotal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">
                      2. Receita média mensal (Total ÷ 3)
                    </p>
                    <p className="font-mono tabular-nums font-bold text-[#0B3B2B] mt-0.5">
                      {formatBRL(diagnostic.reserve.averageMonthlyIncome3m)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">
                      3. Reserva de referência ({diagnostic.reserve.percentTarget}%)
                    </p>
                    <p className="font-mono tabular-nums font-bold text-[#16A34A] mt-0.5">
                      {formatBRL(diagnostic.reserve.referenceMonthlyContribution)} / mês
                    </p>
                  </div>
                </div>

                {/* 3 Distinct Pillars: Acumulada | Recomendada | Projetada */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-1.5">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      Reserva acumulada
                    </p>
                    <p className="font-mono tabular-nums text-2xl font-extrabold text-[#0B3B2B]">
                      {formatBRL(diagnostic.reserve.accumulatedReserve)}
                    </p>
                    <p className="text-xs text-slate-500">
                      Meta ({diagnostic.reserve.targetMonths} meses de essenciais):{' '}
                      <strong className="text-[#0B3B2B] font-mono">
                        {formatBRL(diagnostic.reserve.emergencyTargetAmount)}
                      </strong>
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-1.5">
                    <p className="text-xs font-bold text-[#14532D] uppercase tracking-wider">
                      Reserva recomendada no mês
                    </p>
                    <p className="font-mono tabular-nums text-2xl font-extrabold text-[#16A34A]">
                      {formatBRL(diagnostic.reserve.recommendedMonthlyContribution)}
                    </p>
                    <p className="text-xs text-slate-600">
                      Disponibilidade após compromissos:{' '}
                      <strong className="text-[#0B3B2B] font-mono">
                        {formatBRL(diagnostic.reserve.availableAfterObligations)}
                      </strong>
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4 space-y-1.5">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      Reserva projetada
                    </p>
                    <p className="font-mono tabular-nums text-2xl font-extrabold text-[#0B3B2B]">
                      {formatBRL(diagnostic.reserve.projectedReserve3Months)}
                      <span className="text-xs font-sans font-semibold text-slate-500 ml-1">em 3m</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      Em 12 meses:{' '}
                      <strong className="text-[#0B3B2B] font-mono">
                        {formatBRL(diagnostic.reserve.projectedReserve12Months)}
                      </strong>
                      {diagnostic.reserve.monthsToReachTarget !== null
                        ? ` · Meta em ~${diagnostic.reserve.monthsToReachTarget} mês(es)`
                        : ''}
                    </p>
                  </div>
                </div>

                {/* Inline Customization Form with Explicit User Confirmation */}
                {editingReserve ? (
                  <form
                    onSubmit={handleSaveReserveSettings}
                    className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-4"
                  >
                    <p className="text-xs font-bold text-[#0B3B2B]">
                      Personalizar regra de reserva (requer sua confirmação)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Percentual mensal (% da média 3m)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          step={0.5}
                          value={reservePercentInput}
                          onChange={(e) => setReservePercentInput(e.target.value)}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Meta de cobertura
                        </label>
                        <select
                          value={reserveMonthsInput}
                          onChange={(e) => setReserveMonthsInput(Number(e.target.value) as 3 | 6 | 12)}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
                        >
                          <option value={3}>3 meses de essenciais</option>
                          <option value={6}>6 meses de essenciais</option>
                          <option value={12}>12 meses de essenciais</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Custo essencial mensal
                        </label>
                        <CurrencyInput
                          value={reserveEssentialInput}
                          onChange={setReserveEssentialInput}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingReserve(false)}
                        className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={savingReserve}
                        className="min-h-[40px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {savingReserve ? 'Salvando...' : 'Confirmar alterações'}
                      </button>
                    </div>
                  </form>
                ) : null}
              </section>

              {/* Transport & Vehicle Intelligence + Separated Provisions */}
              {diagnostic.transport ? (
                <TransportBudgetPanel
                  data={diagnostic.transport}
                  onUpdated={(nextTransport) => {
                    setDiagnostic((prev) =>
                      prev
                        ? { ...prev, transport: nextTransport, provisions: nextTransport.provisions }
                        : prev,
                    );
                    loadDiagnostic();
                    onDataUpdated();
                  }}
                  onAskAssistant={(q) => {
                    setActiveTab('chat');
                    sendMessageToAssistant(q);
                  }}
                />
              ) : null}

              {/* Proactive Alerts (Section 8) */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0B3B2B]">
                    Alertas financeiros inteligentes
                  </h2>
                  <span className="text-xs text-slate-500">
                    {diagnostic.alerts.length} alerta(s) relevante(s)
                  </span>
                </div>

                {diagnostic.alerts.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Nenhum alerta crítico ou de risco detectado para este mês.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {diagnostic.alerts.map((alert) => {
                      const style = alertToneClasses(alert.severity);
                      return (
                        <div
                          key={alert.id}
                          className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${style.box}`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-bold text-[#0B3B2B]">{alert.title}</p>
                              {alert.metricValue ? (
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold ${style.badge}`}
                                >
                                  {alert.metricValue}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              {alert.description}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleAskAboutAlert(alert)}
                              className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-200 hover:border-[#16A34A] text-xs font-bold text-[#0B3B2B]"
                            >
                              Analisar
                            </button>
                            {alert.actionRoute ? (
                              <button
                                type="button"
                                onClick={() => onNavigate(alert.actionRoute as AppRoute)}
                                className="min-h-[36px] px-3 rounded-lg bg-[#0B3B2B] text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <span>Abrir</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Category Breakdown vs Historical 3m Avg */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <h2 className="font-display text-base font-bold text-[#0B3B2B]">
                  Gastos por categoria vs. média histórica (3 meses)
                </h2>
                {diagnostic.categories.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Ainda não há gastos registrados neste mês para comparar por categoria.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {diagnostic.categories.map((cat) => (
                      <div
                        key={cat.categoryId}
                        className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: cat.color }}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#0B3B2B] truncate">
                              {cat.categoryName}
                              {cat.isEssential ? (
                                <span className="ml-2 text-[10px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                  Essencial
                                </span>
                              ) : null}
                            </p>
                            <p className="text-xs text-slate-500">
                              Média 3m: {formatBRL(cat.historicalAvg3m)} · {cat.sharePercent.toFixed(0)}% do mês
                              {cat.budgetLimit !== null ? ` · Orçamento: ${formatBRL(cat.budgetLimit)}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          {cat.deltaPercent !== null ? (
                            <span
                              className={`text-xs font-mono font-bold inline-flex items-center gap-0.5 ${
                                cat.deltaPercent >= 20
                                  ? 'text-rose-600'
                                  : cat.deltaPercent <= -10
                                    ? 'text-[#16A34A]'
                                    : 'text-slate-500'
                              }`}
                            >
                              {cat.deltaPercent > 0 ? (
                                <TrendingUp className="w-3.5 h-3.5" />
                              ) : (
                                <TrendingDown className="w-3.5 h-3.5" />
                              )}
                              {cat.deltaPercent > 0 ? '+' : ''}
                              {cat.deltaPercent.toFixed(0)}%
                            </span>
                          ) : null}
                          <span className="font-mono tabular-nums text-sm font-extrabold text-[#0B3B2B]">
                            {formatBRL(cat.currentAmount)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 3-Month Forward Projection */}
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[#0B3B2B]">
                    Projeção dos próximos 3 meses
                  </h2>
                  <span className="text-xs text-slate-500">
                    Inclui recorrências, parcelas e estimativa variável
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {diagnostic.projectionNext3Months.map((proj) => (
                    <div
                      key={proj.month}
                      className={`rounded-xl border p-4 space-y-2 ${
                        proj.riskOfNegativeBalance
                          ? 'bg-rose-50/70 border-rose-200'
                          : 'bg-slate-50/70 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display font-bold text-sm text-[#0B3B2B]">
                          {proj.label}
                        </span>
                        {proj.riskOfNegativeBalance ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-600 text-white">
                            Risco negativo
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-[#14532D]">
                            Positivo
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 text-xs text-slate-600">
                        <div className="flex justify-between">
                          <span>Receita prevista</span>
                          <span className="font-mono font-semibold text-[#16A34A]">
                            {formatBRL(proj.expectedIncome)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Fixas e recorrentes</span>
                          <span className="font-mono font-semibold text-slate-700">
                            {formatBRL(proj.fixedAndRecurringExpenses)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Faturas / parcelas</span>
                          <span className="font-mono font-semibold text-slate-700">
                            {formatBRL(proj.cardInvoicesAndInstallments)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Variáveis estimadas</span>
                          <span className="font-mono font-semibold text-slate-700">
                            {formatBRL(proj.variableEstimatedExpenses)}
                          </span>
                        </div>
                      </div>
                      <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-600">Saldo final proj.</span>
                        <span
                          className={`font-mono tabular-nums text-sm font-extrabold ${
                            proj.projectedEndingBalance < 0 ? 'text-rose-600' : 'text-[#0B3B2B]'
                          }`}
                        >
                          {formatBRL(proj.projectedEndingBalance)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Upcoming Commitments Snapshot */}
              {diagnostic.upcomingCommitments.length > 0 ? (
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-bold text-[#0B3B2B]">
                      Próximos compromissos mapeados
                    </h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('payables')}
                      className="text-xs font-bold text-[#16A34A] hover:underline"
                    >
                      Ver contas a pagar
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {diagnostic.upcomingCommitments.map((item, idx) => (
                      <div
                        key={`${item.title}_${idx}`}
                        className="rounded-xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0B3B2B] truncate">{item.title}</p>
                          <p className="text-[11px] text-slate-500">
                            Vence em {formatDateBR(item.dueDate)} ·{' '}
                            {item.kind === 'invoice' ? 'Fatura' : 'Despesa'}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums text-xs font-extrabold text-[#0B3B2B] shrink-0">
                          {formatBRL(item.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {/* ===================== TAB 3: SIMULADOR DE DECISÕES ===================== */}
      {activeTab === 'simulator' ? (
        <div className="space-y-5">
          {/* Read-Only Guarantee Banner */}
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-[#14532D]">
              <p className="font-bold">Simulação 100% somente leitura</p>
              <p className="mt-0.5 text-emerald-900/90">
                Teste o impacto de compras, parcelamentos, cortes de despesas, receitas extras ou aportes na reserva nos seus próximos 3 meses sem modificar nenhum registro real da sua conta.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Simulator Form */}
            <form
              onSubmit={handleRunSimulation}
              className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
            >
              <h2 className="font-display text-base font-bold text-[#0B3B2B]">
                Configurar cenário
              </h2>

              <div className="grid grid-cols-2 gap-2">
                {SCENARIO_OPTIONS.map((opt) => {
                  const active = scenarioType === opt.type;
                  return (
                    <button
                      key={opt.type}
                      type="button"
                      onClick={() => {
                        setScenarioType(opt.type);
                        setSimDescription(opt.defaultDesc);
                      }}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        active
                          ? 'bg-[#0B3B2B] border-[#0B3B2B] text-white'
                          : 'bg-white border-slate-200 hover:border-[#16A34A] text-[#0B3B2B]'
                      }`}
                    >
                      <p className="text-xs font-bold">{opt.label}</p>
                      <p
                        className={`text-[10px] mt-0.5 ${
                          active ? 'text-emerald-100' : 'text-slate-500'
                        }`}
                      >
                        {opt.hint}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Descrição do cenário
                </label>
                <input
                  type="text"
                  required
                  value={simDescription}
                  onChange={(e) => setSimDescription(e.target.value)}
                  placeholder="Ex.: Notebook novo, corte de delivery..."
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {scenarioType === 'expense_reduction' || scenarioType === 'reserve_boost'
                    ? 'Valor mensal (R$)'
                    : 'Valor total (R$)'}
                </label>
                <CurrencyInput value={simAmount} onChange={setSimAmount} />
              </div>

              {scenarioType === 'installment_purchase' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Número de parcelas
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={48}
                    value={simInstallments}
                    onChange={(e) => setSimInstallments(Math.max(2, Number(e.target.value) || 2))}
                    className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm font-mono font-bold"
                  />
                  {parsedSimAmount > 0 ? (
                    <p className="text-xs text-slate-500 mt-1 font-mono">
                      Parcela estimada: {simInstallments}x de {formatBRL(parsedSimAmount / simInstallments)}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {scenarioType === 'expense_reduction' || scenarioType === 'reserve_boost' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Duração da simulação (meses)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={simMonthsDuration}
                    onChange={(e) => setSimMonthsDuration(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm font-mono font-bold"
                  />
                </div>
              ) : null}

              <button
                type="submit"
                disabled={simulating || parsedSimAmount <= 0}
                className="w-full min-h-[48px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {simulating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Calculator className="w-4 h-4 text-[#22C55E]" />
                )}
                <span>{simulating ? 'Calculando...' : 'Simular impacto'}</span>
              </button>
            </form>

            {/* Simulation Results Panel */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              {!simResult ? (
                <div className="py-12 text-center space-y-2">
                  <Calculator className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="font-display font-bold text-sm text-[#0B3B2B]">
                    Simule antes de decidir
                  </p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                    Escolha um cenário ao lado, informe o valor e veja imediatamente o efeito no fechamento do mês, no comprometimento da renda e nos próximos 3 meses.
                  </p>
                </div>
              ) : (
                <>
                  {(() => {
                    const vStyle = verdictStyle(simResult.verdict);
                    return (
                      <div className={`rounded-xl border p-4 space-y-2 ${vStyle.bg}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-display font-bold text-sm">
                            {simResult.verdictTitle}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${vStyle.badge}`}>
                            {vStyle.label}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed">{simResult.summaryText}</p>
                      </div>
                    );
                  })()}

                  {/* Deterministic KPI Comparison */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {simResult.metrics.map((chip, idx) => (
                      <div
                        key={idx}
                        className={`rounded-xl border p-3 ${metricToneClasses(chip.tone)}`}
                      >
                        <p className="text-[10px] font-semibold opacity-80">{chip.label}</p>
                        <p className="font-mono tabular-nums text-sm font-extrabold mt-0.5">
                          {chip.value}
                        </p>
                        {chip.hint ? (
                          <p className="text-[10px] opacity-75 mt-0.5">{chip.hint}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {/* Cash vs Installment Comparison Note */}
                  {simResult.comparison.cashVsInstallmentNote ? (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700">
                      <p className="font-bold text-[#0B3B2B] mb-1">
                        Comparativo à vista vs. parcelado
                      </p>
                      <p className="leading-relaxed">{simResult.comparison.cashVsInstallmentNote}</p>
                    </div>
                  ) : null}

                  {/* 4-Month Balance Impact */}
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#0B3B2B]">
                      Impacto mês a mês no saldo projetado
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {simResult.monthlyImpact.map((pt) => (
                        <div
                          key={pt.month}
                          className={`rounded-xl border p-3 space-y-1 ${
                            pt.riskOfNegative
                              ? 'bg-rose-50 border-rose-200'
                              : 'bg-slate-50/70 border-slate-200'
                          }`}
                        >
                          <p className="text-xs font-bold text-[#0B3B2B]">{pt.label}</p>
                          <p className="text-[10px] text-slate-500 font-mono">
                            Atual: {formatBRL(pt.baselineBalance)}
                          </p>
                          <p
                            className={`text-xs font-mono font-extrabold ${
                              pt.riskOfNegative ? 'text-rose-600' : 'text-[#0B3B2B]'
                            }`}
                          >
                            Sim.: {formatBRL(pt.simulatedBalance)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Consequences */}
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[#0B3B2B]">Consequências calculadas</p>
                    <ul className="space-y-1.5">
                      {simResult.consequences.map((c, idx) => (
                        <li key={idx} className="text-xs text-slate-700 flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={handleDiscussSimulation}
                    className="w-full min-h-[46px] rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Discutir esta simulação com o Assistente</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 3: FECHAMENTO FINANCEIRO MENSAL & HISTÓRICO */}
      {activeTab === 'closing' ? (
        <MonthlyClosingPanel
          initialMonth={selectedMonth}
          refreshKey={refreshKey}
          onNavigate={onNavigate}
          onAskAssistant={(question) => {
            setActiveTab('chat');
            sendMessageToAssistant(question);
          }}
        />
      ) : null}

      {/* Confirm Delete Conversation Modal */}
      <ConfirmModal
        open={Boolean(deleteTargetConv)}
        title="Excluir conversa"
        message={`Deseja remover a conversa "${deleteTargetConv?.title || ''}" do seu histórico? Seus dados financeiros não serão alterados.`}
        confirmLabel="Excluir"
        danger
        loading={deletingConv}
        onConfirm={handleConfirmDeleteConversation}
        onClose={() => setDeleteTargetConv(null)}
      />
    </div>
  );
}
