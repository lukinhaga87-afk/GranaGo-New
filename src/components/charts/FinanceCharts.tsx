import React, { useState } from 'react';
import type { AnnualSummaryData, DashboardData, ReportsData } from '../../types/finance';
import { formatBRL, formatCompactBRL } from '../../utils/format';

export function IncomeExpenseChart({ data }: { data: ReportsData['incomeVsExpense'] }) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const maxVal = Math.max(100, ...data.flatMap((d) => [d.incomes, d.expenses]));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B3B2B]">Receitas x Despesas</h3>
          <p className="text-xs text-slate-500">Comparação mensal entre entradas e saídas</p>
        </div>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A] inline-block" />
            Receitas
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#0B3B2B] inline-block" />
            Despesas
          </span>
        </div>
      </div>

      {activeIdx !== null && data[activeIdx] ? (
        <div className="mb-3 px-3 py-2 rounded-xl bg-slate-50 border border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#0B3B2B]">{data[activeIdx].label}</span>
          <div className="flex items-center gap-4 font-mono tabular-nums">
            <span className="text-[#16A34A] font-semibold">+{formatBRL(data[activeIdx].incomes)}</span>
            <span className="text-[#0B3B2B] font-semibold">-{formatBRL(data[activeIdx].expenses)}</span>
          </div>
        </div>
      ) : null}

      <div className="grid gap-2 items-end h-48 pt-4" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((item, idx) => {
          const incPct = Math.round((item.incomes / maxVal) * 100);
          const expPct = Math.round((item.expenses / maxVal) * 100);
          const isSelected = activeIdx === idx;
          return (
            <button
              key={item.month}
              type="button"
              onClick={() => setActiveIdx(isSelected ? null : idx)}
              className={`group flex flex-col items-center h-full justify-end rounded-lg p-1 transition-colors ${
                isSelected ? 'bg-emerald-50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="w-full flex items-end justify-center gap-1 flex-1 min-h-0">
                <div
                  className="w-3 sm:w-4 bg-[#16A34A] rounded-t-md transition-all duration-200"
                  style={{ height: `${Math.max(item.incomes > 0 ? 6 : 2, incPct)}%` }}
                  title={`Receitas: ${formatBRL(item.incomes)}`}
                />
                <div
                  className="w-3 sm:w-4 bg-[#0B3B2B] rounded-t-md transition-all duration-200"
                  style={{ height: `${Math.max(item.expenses > 0 ? 6 : 2, expPct)}%` }}
                  title={`Despesas: ${formatBRL(item.expenses)}`}
                />
              </div>
              <span className="mt-2 text-[11px] font-medium text-slate-600 truncate w-full text-center">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ExpenseDistributionChart({ data }: { data: ReportsData['expenseDistribution'] }) {
  const total = data.reduce((sum, d) => sum + d.amount, 0);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="mb-4">
        <h3 className="font-display text-base font-bold text-[#0B3B2B]">Gastos por categoria</h3>
        <p className="text-xs text-slate-500">Distribuição das despesas no período selecionado</p>
      </div>

      {data.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500">
          Nenhuma despesa registrada neste período.
        </div>
      ) : (
        <div className="space-y-3">
          {data.map((item) => (
            <div key={item.categoryId} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="font-medium text-slate-800 truncate">{item.categoryName}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-xs sm:text-sm">
                  <span className="font-semibold text-[#0B3B2B]">{formatBRL(item.amount)}</span>
                  <span className="text-slate-500 w-11 text-right">{item.percentage.toFixed(0)}%</span>
                </div>
              </div>
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.max(4, item.percentage)}%`,
                    backgroundColor: item.color,
                  }}
                />
              </div>
            </div>
          ))}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-sm font-semibold text-[#0B3B2B]">
            <span>Total do período</span>
            <span className="font-mono tabular-nums">{formatBRL(total)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function BalanceEvolutionChart({ data }: { data: ReportsData['balanceEvolution'] }) {
  const [selected, setSelected] = useState<number | null>(null);
  const values = data.map((d) => d.balance);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(100, ...values);
  const range = Math.max(1, maxVal - minVal);

  const width = 420;
  const height = 160;
  const padX = 16;
  const padY = 16;

  const points = data.map((d, idx) => {
    const x =
      data.length === 1
        ? width / 2
        : padX + (idx / (data.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (d.balance - minVal) / range) * (height - padY * 2);
    return { x, y, ...d };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height - padY} L ${points[0].x.toFixed(1)} ${height - padY} Z`
      : '';

  const latest = data[data.length - 1];
  const activePoint = selected !== null ? points[selected] : points[points.length - 1];

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B3B2B]">Evolução do saldo</h3>
          <p className="text-xs text-slate-500">Saldo consolidado ao final de cada mês</p>
        </div>
        {activePoint ? (
          <div className="text-right">
            <span className="text-xs text-slate-500 block">{activePoint.label}</span>
            <span className="font-mono tabular-nums text-base font-bold text-[#0B3B2B]">
              {formatBRL(activePoint.balance)}
            </span>
          </div>
        ) : latest ? (
          <span className="font-mono tabular-nums text-base font-bold text-[#0B3B2B]">
            {formatBRL(latest.balance)}
          </span>
        ) : null}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44 overflow-visible" role="img" aria-label="Evolução do saldo">
        <defs>
          <linearGradient id="ggBalanceArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#16A34A" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#16A34A" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#e2e8f0" strokeDasharray="3 3" />
        <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} stroke="#e2e8f0" strokeDasharray="3 3" />
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#cbd5e1" />

        {areaPath ? <path d={areaPath} fill="url(#ggBalanceArea)" /> : null}
        {linePath ? <path d={linePath} fill="none" stroke="#0B3B2B" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" /> : null}

        {points.map((p, idx) => (
          <g key={p.month} className="cursor-pointer" onClick={() => setSelected(idx)}>
            <circle cx={p.x} cy={p.y} r="14" fill="transparent" />
            <circle
              cx={p.x}
              cy={p.y}
              r={selected === idx ? 5.5 : 4}
              fill={selected === idx ? '#D4AF37' : '#16A34A'}
              stroke="#ffffff"
              strokeWidth="2"
            />
          </g>
        ))}
      </svg>

      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1 px-1">
        {data.map((d, idx) => (
          <button
            key={d.month}
            type="button"
            onClick={() => setSelected(idx)}
            className={`px-1 py-0.5 rounded ${selected === idx ? 'font-bold text-[#0B3B2B]' : ''}`}
          >
            {d.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SavingsEvolutionChart({ data }: { data: DashboardData['savingsEvolution'] }) {
  const maxVal = Math.max(100, ...data.map((d) => d.savedTotal));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B3B2B]">Evolução das economias</h3>
          <p className="text-xs text-slate-500">Valor acumulado em caixinhas e reserva de emergência</p>
        </div>
        {data.length > 0 ? (
          <span className="text-xs font-mono tabular-nums font-bold text-[#14532D]">
            Atual: {formatBRL(data[data.length - 1].savedTotal)}
          </span>
        ) : null}
      </div>

      <div className="grid gap-2 items-end h-40 pt-2" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((item) => {
          const pct = Math.round((item.savedTotal / maxVal) * 100);
          return (
            <div key={item.month} className="flex flex-col items-center h-full justify-end">
              <span className="text-[10px] font-mono tabular-nums text-slate-600 mb-1">
                {item.savedTotal > 0 ? formatCompactBRL(item.savedTotal) : ''}
              </span>
              <div className="w-full flex items-end justify-center flex-1 min-h-0">
                <div
                  className="w-6 sm:w-8 bg-gradient-to-t from-[#14532D] to-[#22C55E] rounded-t-lg transition-all duration-300"
                  style={{ height: `${Math.max(item.savedTotal > 0 ? 8 : 3, pct)}%` }}
                  title={`${item.label}: ${formatBRL(item.savedTotal)}`}
                />
              </div>
              <span className="mt-2 text-[11px] font-medium text-slate-600">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function XpEvolutionChart({ data }: { data: ReportsData['xpEvolution'] }) {
  const maxVal = Math.max(100, ...data.map((d) => d.cumulativeXp));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B3B2B]">Evolução de XP e níveis</h3>
          <p className="text-xs text-slate-500">Experiência acumulada na Jornada Grana GO mês a mês</p>
        </div>
        {data.length > 0 ? (
          <span className="text-xs font-mono tabular-nums font-bold text-[#D4AF37]">
            Nível {data[data.length - 1].level} · {data[data.length - 1].cumulativeXp} XP
          </span>
        ) : null}
      </div>

      <div className="grid gap-2 items-end h-40 pt-2" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((item) => {
          const pct = Math.round((item.cumulativeXp / maxVal) * 100);
          return (
            <div key={item.month} className="flex flex-col items-center h-full justify-end">
              <span className="text-[10px] font-mono tabular-nums text-slate-600 mb-1">
                {item.cumulativeXp > 0 ? `${item.cumulativeXp} XP` : ''}
              </span>
              <div className="w-full flex items-end justify-center flex-1 min-h-0">
                <div
                  className="w-6 sm:w-8 bg-gradient-to-t from-[#B45309] to-[#F59E0B] rounded-t-lg transition-all duration-300"
                  style={{ height: `${Math.max(item.cumulativeXp > 0 ? 10 : 3, pct)}%` }}
                  title={`${item.label}: ${item.cumulativeXp} XP (Nível ${item.level})`}
                />
              </div>
              <span className="mt-2 text-[11px] font-medium text-slate-600">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function GoalsProgressChart({ data }: { data: ReportsData['goalsProgress'] }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="mb-4">
        <h3 className="font-display text-base font-bold text-[#0B3B2B]">Metas financeiras</h3>
        <p className="text-xs text-slate-500">Progresso individual das caixinhas</p>
      </div>

      {data.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500">
          Você ainda não criou caixinhas individuais.
        </div>
      ) : (
        <div className="space-y-4">
          {data.map((goal) => (
            <div key={goal.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-[#0B3B2B] truncate">{goal.name}</span>
                <span className="font-mono tabular-nums text-xs text-slate-600 shrink-0">
                  {formatCompactBRL(goal.currentAmount)} / {formatCompactBRL(goal.targetAmount)} ·{' '}
                  <strong className="text-[#0B3B2B]">{goal.percentage.toFixed(0)}%</strong>
                </span>
              </div>
              <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(goal.currentAmount > 0 ? 4 : 0, goal.percentage))}%`,
                    backgroundColor: goal.color || '#16A34A',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReserveEvolutionChart({ data }: { data: ReportsData['reserveEvolution'] }) {
  const maxVal = Math.max(100, ...data.map((d) => Math.max(d.balance, d.target)));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B3B2B]">Reserva de emergência</h3>
          <p className="text-xs text-slate-500">Evolução do valor reservado mês a mês</p>
        </div>
        {data.length > 0 && data[0].target > 0 ? (
          <span className="text-xs font-mono tabular-nums text-slate-500">
            Meta: {formatBRL(data[0].target)}
          </span>
        ) : null}
      </div>

      <div className="grid gap-2 items-end h-40 pt-2" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((item) => {
          const pct = Math.round((item.balance / maxVal) * 100);
          return (
            <div key={item.month} className="flex flex-col items-center h-full justify-end">
              <span className="text-[10px] font-mono tabular-nums text-slate-600 mb-1">
                {item.balance > 0 ? formatCompactBRL(item.balance) : ''}
              </span>
              <div className="w-full flex items-end justify-center flex-1 min-h-0">
                <div
                  className="w-6 sm:w-8 bg-[#16A34A] rounded-t-lg transition-all duration-300"
                  style={{ height: `${Math.max(item.balance > 0 ? 8 : 3, pct)}%` }}
                  title={`${item.label}: ${formatBRL(item.balance)}`}
                />
              </div>
              <span className="mt-2 text-[11px] font-medium text-slate-600">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AnnualTwelveMonthsChart({
  year,
  months,
}: {
  year: number;
  months: AnnualSummaryData['months'];
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const maxVal = Math.max(100, ...months.flatMap((m) => [m.incomes, m.expenses]));
  const selected = activeIdx !== null ? months[activeIdx] : null;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#0B3B2B]">
            Evolução mensal de {year}
          </h3>
          <p className="text-xs text-slate-500">
            Toque em qualquer mês para ver receitas, despesas e resultado
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A] inline-block" />
            Receitas
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#0B3B2B] inline-block" />
            Despesas
          </span>
        </div>
      </div>

      {selected ? (
        <div className="mb-3 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[#0B3B2B]">
            {selected.label}/{year}
          </span>
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span className="text-[#16A34A] font-semibold">+{formatBRL(selected.incomes)}</span>
            <span className="text-[#0B3B2B] font-semibold">-{formatBRL(selected.expenses)}</span>
            <span className={selected.result >= 0 ? 'text-[#16A34A] font-bold' : 'text-red-600 font-bold'}>
              Saldo: {selected.result >= 0 ? '+' : ''}
              {formatBRL(selected.result)}
            </span>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-12 gap-1 sm:gap-2 items-end h-48 pt-3">
        {months.map((item, idx) => {
          const incPct = Math.round((item.incomes / maxVal) * 100);
          const expPct = Math.round((item.expenses / maxVal) * 100);
          const isSelected = activeIdx === idx;
          return (
            <button
              key={item.month}
              type="button"
              onClick={() => setActiveIdx(isSelected ? null : idx)}
              className={`flex flex-col items-center h-full justify-end rounded-lg py-1 px-0.5 transition-colors ${
                isSelected ? 'bg-emerald-50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="w-full flex items-end justify-center gap-0.5 flex-1 min-h-0">
                <div
                  className="w-1.5 sm:w-2.5 bg-[#16A34A] rounded-t-sm transition-all duration-200"
                  style={{ height: `${Math.max(item.incomes > 0 ? 6 : 2, incPct)}%` }}
                  title={`Receitas ${item.label}: ${formatBRL(item.incomes)}`}
                />
                <div
                  className="w-1.5 sm:w-2.5 bg-[#0B3B2B] rounded-t-sm transition-all duration-200"
                  style={{ height: `${Math.max(item.expenses > 0 ? 6 : 2, expPct)}%` }}
                  title={`Despesas ${item.label}: ${formatBRL(item.expenses)}`}
                />
              </div>
              <span className="mt-1.5 text-[10px] sm:text-[11px] font-medium text-slate-600 leading-none">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
