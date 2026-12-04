import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import type { CardInvoice, Expense, Income } from '../types/finance';
import { addDaysISO, formatBRL, formatDateBR, formatFullMonthLabel, getTodayISO } from '../utils/format';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

interface PayablesPageProps {
  expenses: Expense[];
  invoices: CardInvoice[];
  onRefresh: () => void;
}

export function PayablesPage({ expenses, invoices, onRefresh }: PayablesPageProps) {
  const { showToast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<CardInvoice | null>(null);
  const [payDate, setPayDate] = useState(getTodayISO());

  const today = getTodayISO();
  const soonLimit = addDaysISO(today, 7);

  const pendingItems = useMemo(() => {
    const expItems = expenses
      .filter((e) => e.status === 'pendente')
      .map((e) => ({
        id: e.id,
        kind: 'expense' as const,
        title: e.description,
        subtitle: e.categoryName,
        dueDate: e.dueDate,
        amount: e.amount,
        rawExpense: e,
        rawInvoice: null as CardInvoice | null,
      }));

    const invItems = invoices
      .filter((inv) => inv.status !== 'paga' && inv.totalAmount > 0)
      .map((inv) => ({
        id: inv.id,
        kind: 'invoice' as const,
        title: `Fatura ${inv.cardName}`,
        subtitle: formatFullMonthLabel(inv.competence),
        dueDate: inv.dueDate,
        amount: inv.totalAmount,
        rawExpense: null as Expense | null,
        rawInvoice: inv,
      }));

    return [...expItems, ...invItems].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [expenses, invoices]);

  const paidExpenses = useMemo(
    () => expenses.filter((e) => e.status === 'paga').slice(0, 10),
    [expenses],
  );

  const groups = useMemo(() => {
    return {
      overdue: pendingItems.filter((i) => i.dueDate < today),
      today: pendingItems.filter((i) => i.dueDate === today),
      soon: pendingItems.filter((i) => i.dueDate > today && i.dueDate <= soonLimit),
      future: pendingItems.filter((i) => i.dueDate > soonLimit),
    };
  }, [pendingItems, today, soonLimit]);

  const totalPending = useMemo(
    () => pendingItems.reduce((s, i) => s + i.amount, 0),
    [pendingItems],
  );

  const settleExpense = async (exp: Expense) => {
    setBusyId(exp.id);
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
      showToast('Conta marcada como paga.');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao pagar conta.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const settleInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoice) return;
    setBusyId(payingInvoice.id);
    try {
      await apiRequest(`/api/card-invoices/${payingInvoice.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ paymentDate: payDate }),
      });
      showToast('Fatura paga com sucesso.');
      setPayingInvoice(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao pagar fatura.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const renderGroup = (title: string, items: typeof pendingItems, accentClass: string) => {
    if (items.length === 0) return null;
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className={`font-display text-base font-bold ${accentClass}`}>{title}</h2>
          <span className="font-mono tabular-nums text-xs font-semibold text-slate-500">
            {formatBRL(items.reduce((s, i) => s + i.amount, 0))}
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {items.map((item) => (
            <div key={`${item.kind}-${item.id}`} className="py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0B3B2B] truncate">{item.title}</p>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  {item.subtitle} · Venc. {formatDateBR(item.dueDate)}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B]">
                  {formatBRL(item.amount)}
                </span>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => {
                    if (item.kind === 'expense' && item.rawExpense) {
                      settleExpense(item.rawExpense);
                    } else if (item.rawInvoice) {
                      setPayDate(getTodayISO());
                      setPayingInvoice(item.rawInvoice);
                    }
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  Pagar
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Contas a Pagar</h1>
          <p className="text-sm text-slate-500">Despesas pendentes e faturas em aberto</p>
        </div>
        <div className="text-right">
          <span className="text-xs text-slate-500 block">Total pendente</span>
          <span className="font-mono tabular-nums text-2xl font-bold text-[#0B3B2B]">
            {formatBRL(totalPending)}
          </span>
        </div>
      </div>

      {pendingItems.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          Nenhuma conta pendente a pagar. Tudo em dia!
        </div>
      ) : (
        <div className="space-y-4">
          {renderGroup('Contas vencidas', groups.overdue, 'text-red-600')}
          {renderGroup('Vencem hoje', groups.today, 'text-amber-700')}
          {renderGroup('Próximas do vencimento (7 dias)', groups.soon, 'text-[#0B3B2B]')}
          {renderGroup('Contas futuras', groups.future, 'text-slate-700')}
        </div>
      )}

      {paidExpenses.length > 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <h2 className="font-display text-base font-bold text-slate-700 mb-3">Pagas recentemente</h2>
          <div className="divide-y divide-slate-100">
            {paidExpenses.map((e) => (
              <div key={e.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-700 truncate">{e.description}</p>
                  <p className="text-xs text-slate-400">{formatDateBR(e.date)} · {e.categoryName}</p>
                </div>
                <span className="font-mono tabular-nums font-semibold text-emerald-700 shrink-0">
                  {formatBRL(e.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <BottomSheetModal
        open={Boolean(payingInvoice)}
        onClose={() => setPayingInvoice(null)}
        title="Pagar fatura"
      >
        {payingInvoice ? (
          <form onSubmit={settleInvoice} className="space-y-4">
            <p className="text-sm text-slate-600">
              Fatura <strong>{payingInvoice.cardName}</strong> ({formatBRL(payingInvoice.totalAmount)})
            </p>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Data do pagamento</label>
              <input
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={Boolean(busyId)}
              className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] text-white font-semibold text-base"
            >
              Confirmar pagamento
            </button>
          </form>
        ) : null}
      </BottomSheetModal>
    </div>
  );
}

interface ReceivablesPageProps {
  incomes: Income[];
  onRefresh: () => void;
}

export function ReceivablesPage({ incomes, onRefresh }: ReceivablesPageProps) {
  const { showToast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = getTodayISO();
  const soonLimit = addDaysISO(today, 7);

  const pending = useMemo(
    () => incomes.filter((i) => i.status === 'pendente').sort((a, b) => a.receiveDate.localeCompare(b.receiveDate)),
    [incomes],
  );
  const received = useMemo(() => incomes.filter((i) => i.status === 'recebido'), [incomes]);

  const totalPending = useMemo(() => pending.reduce((s, i) => s + i.amount, 0), [pending]);
  const totalReceived = useMemo(() => received.reduce((s, i) => s + i.amount, 0), [received]);

  const groups = useMemo(
    () => ({
      overdue: pending.filter((i) => i.receiveDate < today),
      today: pending.filter((i) => i.receiveDate === today),
      soon: pending.filter((i) => i.receiveDate > today && i.receiveDate <= soonLimit),
      future: pending.filter((i) => i.receiveDate > soonLimit),
    }),
    [pending, today, soonLimit],
  );

  const markReceived = async (inc: Income) => {
    setBusyId(inc.id);
    try {
      await apiRequest(`/api/incomes/${inc.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          description: inc.description,
          amount: inc.amount,
          categoryId: inc.categoryId,
          receiveDate: getTodayISO(),
          accountId: inc.accountId,
          status: 'recebido',
          notes: inc.notes,
        }),
      });
      showToast('Recebimento confirmado e creditado na conta!');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao confirmar recebimento.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const renderGroup = (title: string, items: Income[], accentClass: string) => {
    if (items.length === 0) return null;
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className={`font-display text-base font-bold ${accentClass}`}>{title}</h2>
          <span className="font-mono tabular-nums text-xs font-semibold text-slate-500">
            {formatBRL(items.reduce((s, i) => s + i.amount, 0))}
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {items.map((inc) => (
            <div key={inc.id} className="py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0B3B2B] truncate">{inc.description}</p>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {inc.categoryName} · {inc.accountName} · Prev. {formatDateBR(inc.receiveDate)}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="font-mono tabular-nums text-sm font-bold text-emerald-700">
                  {formatBRL(inc.amount)}
                </span>
                <button
                  type="button"
                  disabled={busyId === inc.id}
                  onClick={() => markReceived(inc)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#4ab98c] text-[#0B3B2B] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  Receber
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Contas a Receber</h1>
          <p className="text-sm text-slate-500">Recebimentos pendentes e confirmados</p>
        </div>
        <div className="sm:text-right">
          <span className="text-xs text-slate-500 block">Valores pendentes</span>
          <span className="font-mono tabular-nums text-xl font-bold text-amber-700">
            {formatBRL(totalPending)}
          </span>
        </div>
        <div className="sm:text-right">
          <span className="text-xs text-slate-500 block">Valores recebidos</span>
          <span className="font-mono tabular-nums text-xl font-bold text-emerald-700">
            {formatBRL(totalReceived)}
          </span>
        </div>
      </div>

      {pending.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          Nenhum recebimento pendente no momento.
        </div>
      ) : (
        <div className="space-y-4">
          {renderGroup('Em atraso', groups.overdue, 'text-red-600')}
          {renderGroup('Previstas para hoje', groups.today, 'text-amber-700')}
          {renderGroup('Próximos 7 dias', groups.soon, 'text-[#0B3B2B]')}
          {renderGroup('Recebimentos futuros', groups.future, 'text-slate-700')}
        </div>
      )}

      {received.length > 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <h2 className="font-display text-base font-bold text-slate-700 mb-3">Recebidos recentemente</h2>
          <div className="divide-y divide-slate-100">
            {received.slice(0, 10).map((inc) => (
              <div key={inc.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-700 truncate">{inc.description}</p>
                  <p className="text-xs text-slate-400">{formatDateBR(inc.receiveDate)} · {inc.accountName}</p>
                </div>
                <span className="font-mono tabular-nums font-semibold text-emerald-700 shrink-0">
                  +{formatBRL(inc.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
