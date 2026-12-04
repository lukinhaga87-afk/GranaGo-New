import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Pencil, Sparkles, Target } from 'lucide-react';
import type { MonthlyBudgetItem, SmartBudgetDistribution } from '../types/finance';
import type { AppRoute } from './DashboardPage';
import { formatBRL, formatFullMonthLabel, getCurrentYearMonth, parseCurrencyInput } from '../utils/format';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { CurrencyInput } from '../components/CurrencyInput';
import { SmartBudgetDistributionPanel } from '../components/SmartBudgetDistributionPanel';
import { TransportBudgetPanel } from '../components/TransportBudgetPanel';
import { MonthlyClosingPanel } from '../components/MonthlyClosingPanel';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

interface PlanningPageProps {
  onRefresh?: () => void;
  refreshKey?: number;
  onNavigate?: (route: AppRoute) => void;
}

export function PlanningPage({ onRefresh, refreshKey = 0, onNavigate }: PlanningPageProps = {}) {
  const { showToast } = useToast();
  const [sectionView, setSectionView] = useState<'budgets' | 'closing'>('budgets');
  const [month, setMonth] = useState(getCurrentYearMonth());
  const [items, setItems] = useState<MonthlyBudgetItem[]>([]);
  const [smartBudget, setSmartBudget] = useState<SmartBudgetDistribution | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<MonthlyBudgetItem | null>(null);
  const [limitValue, setLimitValue] = useState('');
  const [saving, setSaving] = useState(false);

  const loadPlanning = async (targetMonth: string) => {
    setLoading(true);
    try {
      const [data, smartData] = await Promise.all([
        apiRequest<MonthlyBudgetItem[]>(`/api/planning?month=${encodeURIComponent(targetMonth)}`),
        apiRequest<SmartBudgetDistribution>(
          `/api/budget/smart?month=${encodeURIComponent(targetMonth)}`,
        ),
      ]);
      setItems(data);
      setSmartBudget(smartData);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao carregar planejamento.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlanning(month);
  }, [month, refreshKey]);

  const handleSaveLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const limitAmount = parseCurrencyInput(limitValue);
    setSaving(true);
    try {
      await apiRequest('/api/planning', {
        method: 'PUT',
        body: JSON.stringify({
          categoryId: editing.categoryId,
          month,
          limitAmount,
        }),
      });
      await apiRequest('/api/gamification/evaluate', { method: 'POST' }).catch(() => undefined);
      showToast(limitAmount > 0 ? 'Limite mensal atualizado.' : 'Limite removido.');
      setEditing(null);
      loadPlanning(month);
      onRefresh?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar limite.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Avoid double-counting subcategories with their parent category in the top summary
  const topLevelItems = items.filter((i) => !i.parentCategoryId);
  const totalLimit = topLevelItems.reduce((s, i) => s + i.limitAmount, 0);
  const totalUsed = topLevelItems.reduce((s, i) => s + i.usedAmount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Orçamentos e Planejamento</h1>
          <p className="text-sm text-slate-500">
            Distribuição global da receita recebida, orçamento inteligente de transporte e alertas em 70%, 90% e 100%.
          </p>
        </div>
        {sectionView === 'budgets' ? (
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="min-h-[46px] px-3.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-[#0B3B2B]"
          />
        ) : null}
      </div>

      {/* Section Switcher: Orçamentos do Mês vs Fechamento e Histórico Mensal */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
        <button
          type="button"
          onClick={() => setSectionView('budgets')}
          className={`min-h-[42px] px-4 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
            sectionView === 'budgets'
              ? 'bg-white text-[#0B3B2B] shadow-sm'
              : 'text-slate-600 hover:text-[#0B3B2B]'
          }`}
        >
          <Target className="w-4 h-4 shrink-0" />
          <span>Orçamentos do mês</span>
        </button>
        <button
          type="button"
          onClick={() => setSectionView('closing')}
          className={`min-h-[42px] px-4 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
            sectionView === 'closing'
              ? 'bg-white text-[#0B3B2B] shadow-sm'
              : 'text-slate-600 hover:text-[#0B3B2B]'
          }`}
        >
          <ClipboardCheck className="w-4 h-4 shrink-0" />
          <span>Fechamento e Histórico Mensal</span>
        </button>
      </div>

      {sectionView === 'closing' ? (
        <MonthlyClosingPanel
          initialMonth={month}
          refreshKey={refreshKey}
          onNavigate={onNavigate}
          onAskAssistant={onNavigate ? () => onNavigate('assistant') : undefined}
        />
      ) : (
        <>
          {/* Unified Global Smart Budget Distribution (Single Source of Truth — Assisted Mode) */}
      {smartBudget ? (
        <SmartBudgetDistributionPanel
          data={smartBudget}
          onUpdated={(next) => {
            setSmartBudget(next);
            loadPlanning(month);
            onRefresh?.();
          }}
          onAskAssistant={onNavigate ? () => onNavigate('assistant') : undefined}
        />
      ) : null}

      {/* Configured Monthly Budgets Summary Strip */}
      <div className="bg-white rounded-2xl p-5 space-y-3 border border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[#0B3B2B]">
            Execução dos tetos ativos · {formatFullMonthLabel(month)}
          </h2>
          <span className="text-xs text-[#14532D] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
            <span>Dentro do teto rende +100 XP na Jornada</span>
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-1">
          <div>
            <span className="text-xs text-slate-500 block">Tetos aprovados (categorias principais)</span>
            <span className="font-mono tabular-nums text-xl font-bold text-[#0B3B2B] mt-0.5 block">
              {formatBRL(totalLimit)}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Já utilizado no mês</span>
            <span className="font-mono tabular-nums text-xl font-bold text-[#16A34A] mt-0.5 block">
              {formatBRL(totalUsed)}
            </span>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="text-xs text-slate-500 block">Disponível nos tetos</span>
            <span className="font-mono tabular-nums text-xl font-bold text-[#0B3B2B] mt-0.5 block">
              {formatBRL(Math.max(0, totalLimit - totalUsed))}
            </span>
          </div>
        </div>
      </div>

      {/* Intelligent Transport Budget & Separated Provisions (Synced with Global Smart Budget) */}
      {smartBudget?.transport ? (
        <TransportBudgetPanel
          data={smartBudget.transport}
          onUpdated={() => {
            loadPlanning(month);
            onRefresh?.();
          }}
        />
      ) : null}

      {/* Category Budget Cards */}
      {loading ? (
        <div className="space-y-3">
          <div className="h-24 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-24 rounded-2xl bg-slate-200 animate-pulse" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => {
            const barColor =
              item.alertStatus === 'exceeded'
                ? '#DC2626'
                : item.alertStatus === 'warning'
                  ? '#EA580C'
                  : item.alertStatus === 'caution'
                    ? '#D97706'
                    : '#16A34A';
            return (
              <div key={item.categoryId} className="bg-white rounded-2xl border border-slate-200 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: item.categoryColor }}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="font-display font-bold text-[#0B3B2B] truncate">{item.categoryName}</h2>
                        {item.parentCategoryId ? (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-[#14532D]">
                            Subcategoria
                          </span>
                        ) : null}
                      </div>
                      {item.alertStatus === 'exceeded' ? (
                        <p className="text-xs font-semibold text-red-600 inline-flex items-center gap-1 mt-0.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Limite ultrapassado ({item.percentUsed.toFixed(0)}%)
                        </p>
                      ) : item.alertStatus === 'warning' ? (
                        <p className="text-xs font-semibold text-orange-600 inline-flex items-center gap-1 mt-0.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Alerta crítico: {item.percentUsed.toFixed(0)}% usado (90%+)
                        </p>
                      ) : item.alertStatus === 'caution' ? (
                        <p className="text-xs font-semibold text-amber-600 inline-flex items-center gap-1 mt-0.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Atenção: {item.percentUsed.toFixed(0)}% usado (70%+)
                        </p>
                      ) : item.alertStatus === 'ok' ? (
                        <p className="text-xs font-medium text-emerald-700 inline-flex items-center gap-1 mt-0.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Dentro do limite ({item.percentUsed.toFixed(0)}%)
                        </p>
                      ) : (
                        <p className="text-xs text-slate-400 mt-0.5">Sem limite definido</p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(item);
                      setLimitValue(item.limitAmount > 0 ? item.limitAmount.toFixed(2).replace('.', ',') : '');
                    }}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {item.limitAmount > 0 ? 'Ajustar' : 'Definir'}
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <span className="text-slate-500 block">Utilizado</span>
                    <span className="font-mono tabular-nums font-bold text-sm text-[#0B3B2B]">
                      {formatBRL(item.usedAmount)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Limite</span>
                    <span className="font-mono tabular-nums font-semibold text-sm text-slate-700">
                      {item.limitAmount > 0 ? formatBRL(item.limitAmount) : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Restante</span>
                    <span
                      className={`font-mono tabular-nums font-semibold text-sm ${
                        item.remainingAmount < 0 ? 'text-red-600' : 'text-slate-700'
                      }`}
                    >
                      {item.limitAmount > 0 ? formatBRL(item.remainingAmount) : '—'}
                    </span>
                  </div>
                </div>

                {item.limitAmount > 0 ? (
                  <div className="mt-3">
                    <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, item.percentUsed)}%`,
                          backgroundColor: barColor,
                        }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

          <BottomSheetModal
            open={Boolean(editing)}
            onClose={() => setEditing(null)}
            title={`Limite · ${editing?.categoryName || ''}`}
            subtitle={`Orçamento mensal para ${formatFullMonthLabel(month)}. Deixe 0 para remover o limite.`}
          >
            <form onSubmit={handleSaveLimit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Limite mensal</label>
                <CurrencyInput value={limitValue} onChange={setLimitValue} autoFocus />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
              >
                {saving ? 'Salvando...' : 'Salvar limite'}
              </button>
            </form>
          </BottomSheetModal>
        </>
      )}
    </div>
  );
}
