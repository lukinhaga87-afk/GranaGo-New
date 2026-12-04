import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, History } from 'lucide-react';
import type { PeriodPreset, ReportsData } from '../types/finance';
import { getPeriodRange } from '../utils/format';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import type { AppRoute } from './DashboardPage';
import {
  BalanceEvolutionChart,
  ExpenseDistributionChart,
  GoalsProgressChart,
  IncomeExpenseChart,
  ReserveEvolutionChart,
  XpEvolutionChart,
} from '../components/charts/FinanceCharts';

const PERIOD_OPTIONS: Array<{ value: PeriodPreset; label: string }> = [
  { value: 'current_month', label: 'Mês atual' },
  { value: 'previous_month', label: 'Mês anterior' },
  { value: 'last_3_months', label: '3 meses' },
  { value: 'last_6_months', label: '6 meses' },
  { value: 'current_year', label: 'Ano atual' },
  { value: 'custom', label: 'Personalizado' },
];

export function ReportsPage({ onNavigate }: { onNavigate?: (route: AppRoute) => void }) {
  const { showToast } = useToast();
  const [preset, setPreset] = useState<PeriodPreset>('last_6_months');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [data, setData] = useState<ReportsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const range = getPeriodRange(preset, customStart, customEnd);
    let active = true;
    setLoading(true);
    apiRequest<ReportsData>(
      `/api/reports?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`,
    )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : 'Erro ao carregar relatórios.', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preset, customStart, customEnd, showToast]);

  const handleExportCsv = () => {
    if (!data) return;
    const lines: string[] = [
      'Seção;Mês/Categoria;Receitas/Valor;Despesas;Saldo/XP;Nível',
    ];
    for (const row of data.incomeVsExpense) {
      const bal = data.balanceEvolution.find((b) => b.month === row.month);
      const xp = data.xpEvolution.find((x) => x.month === row.month);
      lines.push(
        `Mensal;${row.label};${row.incomes.toFixed(2)};${row.expenses.toFixed(2)};${(bal?.balance ?? 0).toFixed(2)};${xp ? `Nv.${xp.level} (${xp.cumulativeXp} XP)` : ''}`,
      );
    }
    for (const cat of data.expenseDistribution) {
      lines.push(
        `Categoria;${cat.categoryName.replace(/;/g, ',')};${cat.amount.toFixed(2)};;${cat.percentage.toFixed(1)}%;`,
      );
    }
    const csvContent = `\uFEFF${lines.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grana-go-relatorio-${data.periodStart}-${data.periodEnd}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Relatório exportado em CSV.');
  };

  const handleExportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grana-go-relatorio-${data.periodStart}-${data.periodEnd}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Relatório exportado em JSON.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Gráficos e Relatórios</h1>
          <p className="text-sm text-slate-500 mt-1">
            Visualização clara das entradas, despesas, saldo, metas, reserva e evolução de XP.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data ? (
            <>
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[42px] px-3.5 rounded-xl bg-white border border-slate-200 text-[#0B3B2B] text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#16A34A]" />
                Exportar CSV
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="min-h-[42px] px-3.5 rounded-xl bg-white border border-slate-200 text-[#0B3B2B] text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4 text-[#D4AF37]" />
                Exportar JSON
              </button>
            </>
          ) : null}
          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="min-h-[42px] px-4 rounded-xl bg-[#0B3B2B] text-white text-xs font-semibold hover:bg-[#14532D] inline-flex items-center gap-2"
            >
              <History className="w-4 h-4 text-[#22C55E]" />
              Histórico detalhado
            </button>
          ) : null}
        </div>
      </div>

      {/* Period Filter */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setPreset(opt.value)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                preset === opt.value
                  ? 'bg-[#0B3B2B] text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {preset === 'custom' ? (
          <div className="grid grid-cols-2 gap-3 bg-white p-3 rounded-2xl border border-slate-200">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Data inicial</label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Data final</label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="w-full min-h-[42px] px-2.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
          </div>
        ) : null}
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <IncomeExpenseChart data={data.incomeVsExpense} />
          <ExpenseDistributionChart data={data.expenseDistribution} />
          <BalanceEvolutionChart data={data.balanceEvolution} />
          <GoalsProgressChart data={data.goalsProgress} />
          <ReserveEvolutionChart data={data.reserveEvolution} />
          <XpEvolutionChart data={data.xpEvolution} />
        </div>
      ) : null}
    </div>
  );
}
