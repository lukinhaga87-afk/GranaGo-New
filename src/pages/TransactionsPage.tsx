import React, { useMemo, useState } from 'react';
import { CalendarClock, Check, FileText, Pencil, Plus, Repeat, Search, Trash2, XCircle } from 'lucide-react';
import type { BankAccount, Category, Expense, Income, PaymentMethod, RecurringExpense } from '../types/finance';
import { formatBRL, formatDateBR, getCurrentYearMonth, parseCurrencyInput, paymentMethodLabel } from '../utils/format';
import { ConfirmModal } from '../components/ConfirmModal';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { CurrencyInput } from '../components/CurrencyInput';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

function nextMonthFromDate(isoDate?: string): string {
  const base = isoDate && /^\d{4}-\d{2}/.test(isoDate) ? isoDate.slice(0, 7) : getCurrentYearMonth();
  const [y, m] = base.split('-').map(Number);
  const dt = new Date(y, (m || 1), 1); // m is 1-indexed, so new Date(y, m, 1) is the NEXT month
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function formatYearMonthBR(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split('-');
  return `${m}/${y}`;
}

interface IncomesPageProps {
  incomes: Income[];
  onAdd: () => void;
  onEdit: (income: Income) => void;
  onViewReceipt?: (receiptId: string) => void;
  onRefresh: () => void;
}

export function IncomesPage({ incomes, onAdd, onEdit, onViewReceipt, onRefresh }: IncomesPageProps) {
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'recebido' | 'pendente'>('all');
  const [deleting, setDeleting] = useState<Income | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return incomes.filter((i) => {
      if (statusFilter !== 'all' && i.status !== statusFilter) return false;
      if (q && !`${i.description} ${i.categoryName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [incomes, search, statusFilter]);

  const totalReceived = useMemo(
    () => filtered.filter((i) => i.status === 'recebido').reduce((s, i) => s + i.amount, 0),
    [filtered],
  );
  const totalPending = useMemo(
    () => filtered.filter((i) => i.status === 'pendente').reduce((s, i) => s + i.amount, 0),
    [filtered],
  );

  const handleMarkReceived = async (inc: Income) => {
    setBusyId(inc.id);
    try {
      await apiRequest(`/api/incomes/${inc.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          description: inc.description,
          amount: inc.amount,
          categoryId: inc.categoryId,
          receiveDate: inc.receiveDate,
          accountId: inc.accountId,
          status: 'recebido',
          notes: inc.notes,
        }),
      });
      showToast('Receita marcada como recebida.');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar receita.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      await apiRequest(`/api/incomes/${deleting.id}`, { method: 'DELETE' });
      showToast('Receita excluída.');
      setDeleting(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir receita.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Receitas</h1>
          <p className="text-sm text-slate-500">
            Recebido: <strong className="font-mono tabular-nums text-emerald-700">{formatBRL(totalReceived)}</strong>
            <span aria-hidden="true"> · </span>
            Pendente: <strong className="font-mono tabular-nums text-amber-700">{formatBRL(totalPending)}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={onAdd}
          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm inline-flex items-center gap-2 hover:bg-[#14532D] whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Nova receita
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar receita ou categoria..."
            className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-sm"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl">
          {(['all', 'recebido', 'pendente'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === st ? 'bg-[#0B3B2B] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'Todas' : st === 'recebido' ? 'Recebidas' : 'Pendentes'}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {filtered.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">Nenhuma receita encontrada.</p>
            <button
              type="button"
              onClick={onAdd}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#16A34A] text-[#0B3B2B] font-semibold text-sm"
            >
              Cadastrar receita
            </button>
          </div>
        ) : (
          filtered.map((inc) => (
            <div key={inc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: inc.categoryColor || '#16A34A' }}
                  />
                  <p className="text-sm font-bold text-[#0B3B2B] truncate">{inc.description}</p>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  <span>{inc.categoryName}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{formatDateBR(inc.receiveDate)}</span>
                  <span aria-hidden="true"> · </span>
                  <span className={inc.status === 'recebido' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                    {inc.status === 'recebido' ? 'Recebido' : 'Pendente'}
                  </span>
                </p>
                {inc.notes ? <p className="text-xs text-slate-400 mt-0.5 truncate">{inc.notes}</p> : null}
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                <span className="font-mono tabular-nums text-base font-bold text-emerald-700 mr-1">
                  +{formatBRL(inc.amount)}
                </span>
                {inc.status === 'pendente' ? (
                  <button
                    type="button"
                    disabled={busyId === inc.id}
                    onClick={() => handleMarkReceived(inc)}
                    className="min-h-[40px] px-3 rounded-lg bg-[#16A34A] text-[#0B3B2B] text-xs font-bold inline-flex items-center gap-1 hover:bg-[#4ab98c]"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Receber
                  </button>
                ) : null}
                {inc.receiptId && onViewReceipt ? (
                  <button
                    type="button"
                    onClick={() => onViewReceipt(inc.receiptId!)}
                    aria-label="Ver comprovante anexado"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#2E8B6E] hover:bg-[#eefaf5]"
                  >
                    <FileText className="w-4 h-4" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => onEdit(inc)}
                  aria-label="Editar receita"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-[#0B3B2B]"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(inc)}
                  aria-label="Excluir receita"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="Excluir receita"
        message={`Deseja excluir "${deleting?.description}" (${formatBRL(deleting?.amount ?? 0)})? O saldo disponível será recalculado automaticamente.`}
        loading={Boolean(busyId)}
      />
    </div>
  );
}

interface ExpensesPageProps {
  expenses: Expense[];
  categories?: Category[];
  accounts?: BankAccount[];
  recurringExpenses?: RecurringExpense[];
  onAdd: () => void;
  onEdit: (expense: Expense) => void;
  onViewReceipt?: (receiptId: string) => void;
  onRefresh: () => void;
}

export function ExpensesPage({
  expenses,
  categories = [],
  accounts = [],
  recurringExpenses = [],
  onAdd,
  onEdit,
  onViewReceipt,
  onRefresh,
}: ExpensesPageProps) {
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paga' | 'pendente'>('all');
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Replicate expense modal state
  const [replicatingSource, setReplicatingSource] = useState<Expense | null>(null);
  const [repDescription, setRepDescription] = useState('');
  const [repAmountStr, setRepAmountStr] = useState('');
  const [repCategoryId, setRepCategoryId] = useState('');
  const [repAccountId, setRepAccountId] = useState('');
  const [repPaymentMethod, setRepPaymentMethod] = useState<PaymentMethod>('pix');
  const [repStartMonth, setRepStartMonth] = useState(getCurrentYearMonth());
  const [repDayOfMonth, setRepDayOfMonth] = useState(10);
  const [repSubmitting, setRepSubmitting] = useState(false);

  // Cancel recurrence modal state
  const [cancellingRec, setCancellingRec] = useState<RecurringExpense | null>(null);
  const [removeFuturePending, setRemoveFuturePending] = useState(false);
  const [cancellingBusy, setCancellingBusy] = useState(false);

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'expense'),
    [categories],
  );

  const activeRecurrences = useMemo(
    () => recurringExpenses.filter((r) => r.status === 'active'),
    [recurringExpenses],
  );
  const cancelledRecurrences = useMemo(
    () => recurringExpenses.filter((r) => r.status === 'cancelled'),
    [recurringExpenses],
  );

  const activeRecurrenceSourceIds = useMemo(
    () => new Set(activeRecurrences.map((r) => r.sourceExpenseId).filter(Boolean) as string[]),
    [activeRecurrences],
  );
  const activeRecurrenceIds = useMemo(
    () => new Set(activeRecurrences.map((r) => r.id)),
    [activeRecurrences],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (q && !`${e.description} ${e.categoryName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [expenses, search, statusFilter]);

  const totalPaid = useMemo(
    () => filtered.filter((e) => e.status === 'paga').reduce((s, e) => s + e.amount, 0),
    [filtered],
  );
  const totalPending = useMemo(
    () => filtered.filter((e) => e.status === 'pendente').reduce((s, e) => s + e.amount, 0),
    [filtered],
  );

  const openReplicateModal = (exp: Expense) => {
    setReplicatingSource(exp);
    setRepDescription(exp.description);
    setRepAmountStr(exp.amount.toFixed(2).replace('.', ','));
    setRepCategoryId(exp.categoryId || expenseCategories[0]?.id || '');
    setRepAccountId(exp.accountId || accounts[0]?.id || '');
    setRepPaymentMethod(exp.paymentMethod || 'pix');
    setRepStartMonth(nextMonthFromDate(exp.dueDate || exp.date));
    const parsedDay = Number((exp.dueDate || exp.date || '').slice(8, 10)) || 10;
    setRepDayOfMonth(Math.min(31, Math.max(1, parsedDay)));
  };

  const handleConfirmReplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replicatingSource) return;

    const amount = parseCurrencyInput(repAmountStr);
    if (!repDescription.trim()) {
      showToast('Informe a descrição da despesa recorrente.', 'error');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Informe um valor válido maior que zero.', 'error');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(repStartMonth)) {
      showToast('Selecione um mês inicial válido.', 'error');
      return;
    }

    setRepSubmitting(true);
    try {
      const res = await apiRequest<{ recurrence: RecurringExpense; generatedCount: number }>(
        '/api/recurring-expenses',
        {
          method: 'POST',
          body: JSON.stringify({
            sourceExpenseId: replicatingSource.id,
            description: repDescription.trim(),
            amount,
            categoryId: repCategoryId || replicatingSource.categoryId,
            accountId: repAccountId || replicatingSource.accountId,
            paymentMethod: repPaymentMethod,
            startMonth: repStartMonth,
            dayOfMonth: repDayOfMonth,
            notes: replicatingSource.notes,
          }),
        },
      );
      showToast(
        `Despesa replicada mensalmente a partir de ${formatYearMonthBR(repStartMonth)} (${res.generatedCount} lançamento(s) gerado(s) no horizonte inicial).`,
      );
      setReplicatingSource(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível replicar a despesa.', 'error');
    } finally {
      setRepSubmitting(false);
    }
  };

  const handleConfirmCancelRecurrence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancellingRec) return;
    setCancellingBusy(true);
    try {
      await apiRequest(`/api/recurring-expenses/${encodeURIComponent(cancellingRec.id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ removeFuturePending }),
      });
      showToast('Recorrência cancelada. Os lançamentos anteriores foram preservados.');
      setCancellingRec(null);
      setRemoveFuturePending(false);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao cancelar recorrência.', 'error');
    } finally {
      setCancellingBusy(false);
    }
  };

  const handleMarkPaid = async (exp: Expense) => {
    setBusyId(exp.id);
    try {
      await apiRequest(`/api/expenses/${exp.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          description: exp.description,
          amount: exp.amount,
          categoryId: exp.categoryId,
          date: exp.date,
          dueDate: exp.dueDate,
          accountId: exp.accountId,
          paymentMethod: exp.paymentMethod,
          status: 'paga',
          notes: exp.notes,
        }),
      });
      showToast('Despesa marcada como paga.');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar despesa.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      await apiRequest(`/api/expenses/${deleting.id}`, { method: 'DELETE' });
      showToast('Despesa excluída.');
      setDeleting(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir despesa.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Despesas</h1>
          <p className="text-sm text-slate-500">
            Pagas: <strong className="font-mono tabular-nums text-[#0B3B2B]">{formatBRL(totalPaid)}</strong>
            <span aria-hidden="true"> · </span>
            Pendentes: <strong className="font-mono tabular-nums text-amber-700">{formatBRL(totalPending)}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={onAdd}
          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm inline-flex items-center gap-2 hover:bg-[#14532D] whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Nova despesa
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar despesa ou categoria..."
            className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-sm"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl">
          {(['all', 'paga', 'pendente'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === st ? 'bg-[#0B3B2B] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'Todas' : st === 'paga' ? 'Pagas' : 'Pendentes'}
            </button>
          ))}
        </div>
      </div>

      {/* Active & Cancelled Monthly Replications */}
      {recurringExpenses.length > 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-[#0B3B2B] flex items-center gap-1.5">
                <Repeat className="w-4 h-4 text-[#16A34A]" />
                Replicações mensais ({activeRecurrences.length} ativa{activeRecurrences.length === 1 ? '' : 's'})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Lançamentos mensais gerados automaticamente conforme o calendário financeiro.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {activeRecurrences.map((rec) => (
              <div
                key={rec.id}
                className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: rec.categoryColor || '#16A34A' }}
                    />
                    <p className="text-sm font-bold text-[#0B3B2B] truncate">{rec.description}</p>
                    <span className="text-[11px] font-semibold text-emerald-700 shrink-0">· Mensal ativa</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    <span>{rec.categoryName}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Início {formatYearMonthBR(rec.startMonth)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Todo dia {String(rec.dayOfMonth).padStart(2, '0')}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Prazo indeterminado</span>
                  </p>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B]">
                    {formatBRL(rec.amount)}/mês
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRemoveFuturePending(false);
                      setCancellingRec(rec);
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancelar recorrência
                  </button>
                </div>
              </div>
            ))}

            {cancelledRecurrences.map((rec) => (
              <div
                key={rec.id}
                className="py-2.5 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 opacity-70"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-700 truncate">
                    {rec.description} · <span className="text-slate-500">Recorrência cancelada</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Iniciada em {formatYearMonthBR(rec.startMonth)} · Lançamentos anteriores preservados
                  </p>
                </div>
                <span className="font-mono tabular-nums text-xs font-semibold text-slate-600 shrink-0">
                  {formatBRL(rec.amount)}/mês
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* List */}
      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {filtered.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">Nenhuma despesa encontrada.</p>
            <button
              type="button"
              onClick={onAdd}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm"
            >
              Cadastrar despesa
            </button>
          </div>
        ) : (
          filtered.map((exp) => {
            const hasActiveRecurrence =
              activeRecurrenceSourceIds.has(exp.id) ||
              (exp.recurrenceId ? activeRecurrenceIds.has(exp.recurrenceId) : false);

            return (
              <div key={exp.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: exp.categoryColor || '#DC2626' }}
                    />
                    <p className="text-sm font-bold text-[#0B3B2B] truncate">{exp.description}</p>
                    {exp.recurrenceId ? (
                      <span className="text-[11px] font-semibold text-[#16A34A] inline-flex items-center gap-1 shrink-0">
                        <Repeat className="w-3 h-3" />
                        <span>
                          Recorrente{exp.recurrenceMonth ? ` · ${formatYearMonthBR(exp.recurrenceMonth)}` : ''}
                        </span>
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    <span>{exp.categoryName}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{paymentMethodLabel(exp.paymentMethod)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Venc. {formatDateBR(exp.dueDate)}</span>
                    <span aria-hidden="true"> · </span>
                    <span className={exp.status === 'paga' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                      {exp.status === 'paga' ? 'Paga' : 'Pendente'}
                    </span>
                  </p>
                  {exp.notes ? <p className="text-xs text-slate-400 mt-0.5 truncate">{exp.notes}</p> : null}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0 flex-wrap">
                  <span className="font-mono tabular-nums text-base font-bold text-[#0B3B2B] mr-1">
                    -{formatBRL(exp.amount)}
                  </span>
                  {exp.status === 'pendente' ? (
                    <button
                      type="button"
                      disabled={busyId === exp.id}
                      onClick={() => handleMarkPaid(exp)}
                      className="min-h-[40px] px-3 rounded-lg bg-[#0B3B2B] text-white text-xs font-bold inline-flex items-center gap-1 hover:bg-[#14532D]"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Pagar
                    </button>
                  ) : null}
                  {!hasActiveRecurrence ? (
                    <button
                      type="button"
                      onClick={() => openReplicateModal(exp)}
                      className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 text-[#0B3B2B] hover:bg-emerald-50 hover:border-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Repeat className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span>Replicar despesa</span>
                    </button>
                  ) : null}
                  {exp.receiptId && onViewReceipt ? (
                    <button
                      type="button"
                      onClick={() => onViewReceipt(exp.receiptId!)}
                      aria-label="Ver comprovante anexado"
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#2E8B6E] hover:bg-[#eefaf5]"
                    >
                      <FileText className="w-4 h-4" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onEdit(exp)}
                    aria-label="Editar despesa"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-[#0B3B2B]"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleting(exp)}
                    aria-label="Excluir despesa"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Replicate Expense Modal */}
      <BottomSheetModal
        open={Boolean(replicatingSource)}
        onClose={() => setReplicatingSource(null)}
        title="Replicar despesa"
        subtitle="Gere lançamentos mensais individuais automaticamente até você cancelar"
      >
        <form onSubmit={handleConfirmReplicate} className="space-y-4">
          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-[#0B3B2B] flex items-start gap-2.5">
            <CalendarClock className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">Frequência mensal · Duração indeterminada</p>
              <p className="text-slate-600">
                Cada mês recebe um lançamento individual editável e excluível. Os meses futuros são criados sob demanda
                no calendário financeiro, sem gerar duplicidades.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Descrição</label>
            <input
              type="text"
              required
              value={repDescription}
              onChange={(e) => setRepDescription(e.target.value)}
              placeholder="Ex: Aluguel, Internet, Academia..."
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Valor mensal</label>
              <CurrencyInput value={repAmountStr} onChange={setRepAmountStr} required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Categoria</label>
              <select
                value={repCategoryId}
                onChange={(e) => setRepCategoryId(e.target.value)}
                required
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mês inicial</label>
              <input
                type="month"
                required
                value={repStartMonth}
                onChange={(e) => setRepStartMonth(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Dia do vencimento</label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={repDayOfMonth}
                onChange={(e) => setRepDayOfMonth(Math.min(31, Math.max(1, Number(e.target.value) || 1)))}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className={`grid gap-3 ${accounts.length > 0 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {accounts.length > 0 ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Conta financeira</label>
                <select
                  value={repAccountId}
                  onChange={(e) => setRepAccountId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.institution})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Forma de pagamento</label>
              <select
                value={repPaymentMethod}
                onChange={(e) => setRepPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                <option value="pix">Pix</option>
                <option value="debito">Débito</option>
                <option value="boleto">Boleto</option>
                <option value="transferencia">Transferência</option>
                <option value="dinheiro">Dinheiro</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-500 block">Frequência</span>
              <span className="font-bold text-[#0B3B2B]">Mensal</span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-500 block">Duração</span>
              <span className="font-bold text-[#0B3B2B]">Indeterminada (até cancelar)</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setReplicatingSource(null)}
              disabled={repSubmitting}
              className="min-h-[48px] rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={repSubmitting}
              className="min-h-[48px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm disabled:opacity-60 inline-flex items-center justify-center gap-2"
            >
              <Repeat className="w-4 h-4 text-[#4ADE80]" />
              {repSubmitting ? 'Replicando...' : 'Ativar replicação'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      {/* Cancel Recurrence Modal */}
      <BottomSheetModal
        open={Boolean(cancellingRec)}
        onClose={() => setCancellingRec(null)}
        title="Cancelar recorrência"
        subtitle="Novos meses deixarão de ser gerados automaticamente"
      >
        {cancellingRec ? (
          <form onSubmit={handleConfirmCancelRecurrence} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-sm">
              <p className="font-bold text-[#0B3B2B]">{cancellingRec.description}</p>
              <p className="text-xs text-slate-600">
                {formatBRL(cancellingRec.amount)}/mês · Iniciada em {formatYearMonthBR(cancellingRec.startMonth)}
              </p>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Todos os lançamentos anteriores e pagos serão preservados no seu histórico financeiro.
            </p>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer text-xs text-slate-700">
              <input
                type="checkbox"
                checked={removeFuturePending}
                onChange={(e) => setRemoveFuturePending(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#0B3B2B] rounded"
              />
              <span>
                Remover também lançamentos futuros ainda pendentes (posteriores ao mês atual) gerados por esta
                recorrência
              </span>
            </label>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => setCancellingRec(null)}
                disabled={cancellingBusy}
                className="min-h-[46px] rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50"
              >
                Manter ativa
              </button>
              <button
                type="submit"
                disabled={cancellingBusy}
                className="min-h-[46px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm disabled:opacity-60"
              >
                {cancellingBusy ? 'Cancelando...' : 'Confirmar cancelamento'}
              </button>
            </div>
          </form>
        ) : null}
      </BottomSheetModal>

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="Excluir despesa"
        message={
          deleting?.recurrenceId
            ? `Deseja excluir apenas este lançamento "${deleting.description}" (${formatBRL(deleting.amount)})? Os demais meses da recorrência permanecerão intactos.`
            : `Deseja excluir "${deleting?.description}" (${formatBRL(deleting?.amount ?? 0)})? O saldo disponível será recalculado automaticamente.`
        }
        loading={Boolean(busyId)}
      />
    </div>
  );
}

