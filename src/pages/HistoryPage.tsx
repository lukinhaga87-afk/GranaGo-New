import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Filter, History, RotateCcw, Search } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import type { Category, HistoryResponse } from '../types/finance';
import { formatBRL, formatDateBR } from '../utils/format';

interface HistoryPageProps {
  categories: Category[];
  onViewReceipt?: (receiptId: string) => void;
}

const MONTH_OPTIONS = [
  { value: 'all', label: 'Todos os meses' },
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Março' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

const TYPE_OPTIONS = [
  { value: 'all', label: 'Todos os tipos' },
  { value: 'receita', label: 'Receitas' },
  { value: 'despesa', label: 'Despesas diretas' },
  { value: 'compra_cartao', label: 'Compras no cartão' },
  { value: 'caixinhas', label: 'Caixinhas e Reserva' },
  { value: 'pagamento_fatura', label: 'Pagamentos de fatura' },
];

export function HistoryPage({ categories, onViewReceipt }: HistoryPageProps) {
  const { showToast } = useToast();
  const currentYear = new Date().getFullYear();

  const [year, setYear] = useState<string>(String(currentYear));
  const [month, setMonth] = useState<string>('all');
  const [categoryId, setCategoryId] = useState<string>('all');
  const [type, setType] = useState<string>('all');
  const [query, setQuery] = useState<string>('');

  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const yearOptions = useMemo(() => {
    const arr: number[] = [];
    for (let y = currentYear + 1; y >= currentYear - 5; y--) {
      arr.push(y);
    }
    return arr;
  }, [currentYear]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (year) params.set('year', year);
    if (month) params.set('month', month);
    if (categoryId) params.set('categoryId', categoryId);
    if (type) params.set('type', type);
    if (query.trim()) params.set('q', query.trim());

    let active = true;
    setLoading(true);
    apiRequest<HistoryResponse>(`/api/history?${params.toString()}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : 'Erro ao consultar histórico.', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [year, month, categoryId, type, query, showToast]);

  const handleReset = () => {
    setYear(String(currentYear));
    setMonth('all');
    setCategoryId('all');
    setType('all');
    setQuery('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Histórico financeiro</h1>
          <p className="text-sm text-slate-500 mt-1">
            Consulte todas as movimentações por mês, ano, categoria ou descrição sem alterar os dados originais.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Limpar filtros
        </button>
      </div>

      {/* Filters Panel */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-[#0B3B2B]">
          <Filter className="w-4 h-4 text-[#16A34A]" />
          <span>Filtros de consulta</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar descrição..."
              className="w-full min-h-[44px] pl-10 pr-3 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <select
            aria-label="Filtrar por ano"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="all">Todos os anos</option>
            {yearOptions.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por mês"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por tipo"
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            {TYPE_OPTIONS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por categoria"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="all">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.kind === 'income' ? 'Receita' : 'Despesa'})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Filtered Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Receitas efetivadas</p>
          <p className="font-mono tabular-nums text-lg sm:text-xl font-bold text-emerald-700 mt-1">
            {formatBRL(data?.totals.incomes ?? 0)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Despesas + Cartão</p>
          <p className="font-mono tabular-nums text-lg sm:text-xl font-bold text-[#0B3B2B] mt-1">
            {formatBRL(data?.totals.expenses ?? 0)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Saldo do recorte</p>
          <p
            className={`font-mono tabular-nums text-lg sm:text-xl font-bold mt-1 ${
              (data?.totals.net ?? 0) >= 0 ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {(data?.totals.net ?? 0) >= 0 ? '+' : ''}
            {formatBRL(data?.totals.net ?? 0)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Registros</p>
          <p className="font-mono tabular-nums text-lg sm:text-xl font-bold text-[#0B3B2B] mt-1">
            {data?.totals.count ?? 0}
          </p>
        </div>
      </div>

      {/* Category Breakdown inside filtered results */}
      {data && data.byCategory.length > 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#0B3B2B]">Despesas por categoria no filtro</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.byCategory.slice(0, 8).map((cat) => (
              <div key={cat.categoryId} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: cat.color }} />
                    <span className="font-semibold text-[#0B3B2B] truncate">{cat.categoryName}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-600 shrink-0">
                    {formatBRL(cat.amount)} · {cat.percentage.toFixed(0)}%
                  </span>
                </div>
                <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(4, cat.percentage)}%`, backgroundColor: cat.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Chronological Records List */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center gap-2 mb-3">
          <History className="w-5 h-5 text-[#0B3B2B]" />
          <h2 className="font-display text-base font-bold text-[#0B3B2B]">Movimentações encontradas</h2>
        </div>

        {loading && !data ? (
          <div className="space-y-2 py-4">
            <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Nenhuma movimentação encontrada para os filtros selecionados.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.items.map((item) => {
              const valueClass =
                item.sign === 'in'
                  ? 'text-emerald-700'
                  : item.sign === 'out'
                    ? 'text-[#0B3B2B]'
                    : 'text-slate-600';
              const prefix = item.sign === 'in' ? '+' : item.sign === 'out' ? '-' : '';
              const statusText =
                item.status === 'recebido'
                  ? 'Recebido'
                  : item.status === 'paga'
                    ? 'Paga'
                    : item.status === 'pendente'
                      ? 'Pendente'
                      : 'Efetivada';

              return (
                <div key={item.id} className="py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: item.categoryColor }}
                      />
                      <p className="text-sm font-semibold text-[#0B3B2B] truncate">{item.description}</p>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      <span>{item.kindLabel}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.categoryName}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{formatDateBR(item.date)}</span>
                      {item.effectiveDate && item.effectiveDate !== item.date ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>Efet. {formatDateBR(item.effectiveDate)}</span>
                        </>
                      ) : null}
                      <span aria-hidden="true"> · </span>
                      <span className={item.status === 'pendente' ? 'text-amber-700 font-semibold' : ''}>
                        {statusText}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.receiptId && onViewReceipt ? (
                      <button
                        type="button"
                        onClick={() => onViewReceipt(item.receiptId!)}
                        aria-label="Ver comprovante"
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#2E8B6E] hover:bg-[#eefaf5]"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                    ) : null}
                    <span className={`font-mono tabular-nums text-sm font-bold ${valueClass}`}>
                      {prefix}
                      {formatBRL(item.amount)}
                    </span>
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
