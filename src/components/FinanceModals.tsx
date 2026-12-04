import React, { useEffect, useState } from 'react';
import type {
  BankAccount,
  Category,
  CreditCard,
  Expense,
  Goal,
  Income,
  PaymentMethod,
} from '../types/finance';
import { BottomSheetModal } from './BottomSheetModal';
import { CurrencyInput } from './CurrencyInput';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import { addDaysISO, formatBRL, getTodayISO, parseCurrencyInput } from '../utils/format';

export type ActiveModal =
  | { type: 'none' }
  | { type: 'income'; editing?: Income }
  | { type: 'expense'; editing?: Expense }
  | { type: 'card_purchase'; defaultCardId?: string }
  | { type: 'goal_move'; goal: Goal; action: 'aporte' | 'retirada' }
  | { type: 'reserve_move'; action: 'aporte' | 'retirada' };

interface FinanceModalsProps {
  modal: ActiveModal;
  onClose: () => void;
  onSuccess: () => void;
  onNavigateToCards?: () => void;
  categories: Category[];
  accounts?: BankAccount[];
  cards: CreditCard[];
}

export function FinanceModals({
  modal,
  onClose,
  onSuccess,
  onNavigateToCards,
  categories,
  accounts = [],
  cards,
}: FinanceModalsProps) {
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);

  // Income state
  const [incDesc, setIncDesc] = useState('');
  const [incAmount, setIncAmount] = useState('');
  const [incCategoryId, setIncCategoryId] = useState('');
  const [incAccountId, setIncAccountId] = useState('');
  const [incDate, setIncDate] = useState(getTodayISO());
  const [incStatus, setIncStatus] = useState<'recebido' | 'pendente'>('recebido');
  const [incNotes, setIncNotes] = useState('');

  // Expense state
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCategoryId, setExpCategoryId] = useState('');
  const [expAccountId, setExpAccountId] = useState('');
  const [expDate, setExpDate] = useState(getTodayISO());
  const [expDueDate, setExpDueDate] = useState(getTodayISO());
  const [expMethod, setExpMethod] = useState<PaymentMethod>('pix');
  const [expStatus, setExpStatus] = useState<'paga' | 'pendente'>('paga');
  const [expNotes, setExpNotes] = useState('');

  // Card purchase state
  const [cpCardId, setCpCardId] = useState('');
  const [cpDesc, setCpDesc] = useState('');
  const [cpAmount, setCpAmount] = useState('');
  const [cpInstallments, setCpInstallments] = useState('1');
  const [cpDate, setCpDate] = useState(getTodayISO());
  const [cpCategoryId, setCpCategoryId] = useState('');
  const [cpNotes, setCpNotes] = useState('');

  // Goal / Reserve move state
  const [mvAmount, setMvAmount] = useState('');
  const [mvAccountId, setMvAccountId] = useState('');
  const [mvDate, setMvDate] = useState(getTodayISO());
  const [mvNotes, setMvNotes] = useState('');

  const incomeCategories = categories.filter((c) => c.kind === 'income');
  const expenseCategories = categories.filter((c) => c.kind === 'expense');

  useEffect(() => {
    const today = getTodayISO();
    const firstIncCat = incomeCategories[0]?.id || '';
    const firstExpCat = expenseCategories[0]?.id || '';
    const firstAcc = accounts[0]?.id || '';

    if (modal.type === 'income') {
      const e = modal.editing;
      setIncDesc(e?.description || '');
      setIncAmount(e ? e.amount.toFixed(2).replace('.', ',') : '');
      setIncCategoryId(e?.categoryId || firstIncCat);
      setIncAccountId(e?.accountId || firstAcc);
      setIncDate(e?.receiveDate || today);
      setIncStatus(e?.status || 'recebido');
      setIncNotes(e?.notes || '');
    } else if (modal.type === 'expense') {
      const e = modal.editing;
      setExpDesc(e?.description || '');
      setExpAmount(e ? e.amount.toFixed(2).replace('.', ',') : '');
      setExpCategoryId(e?.categoryId || firstExpCat);
      setExpAccountId(e?.accountId || firstAcc);
      setExpDate(e?.date || today);
      setExpDueDate(e?.dueDate || today);
      setExpMethod(e?.paymentMethod || 'pix');
      setExpStatus(e?.status || 'paga');
      setExpNotes(e?.notes || '');
    } else if (modal.type === 'card_purchase') {
      setCpCardId(modal.defaultCardId || cards[0]?.id || '');
      setCpDesc('');
      setCpAmount('');
      setCpInstallments('1');
      setCpDate(today);
      setCpCategoryId(firstExpCat);
      setCpNotes('');
    } else if (modal.type === 'goal_move' || modal.type === 'reserve_move') {
      setMvAmount('');
      setMvAccountId(firstAcc);
      setMvDate(today);
      setMvNotes('');
    }
  }, [modal, categories, cards, accounts]);

  const handleSaveIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseCurrencyInput(incAmount);
    if (amount <= 0) {
      showToast('Informe um valor maior que zero.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (modal.type === 'income' && modal.editing) {
        await apiRequest(`/api/incomes/${modal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            description: incDesc,
            amount,
            categoryId: incCategoryId,
            accountId: incAccountId || modal.editing.accountId,
            receiveDate: incDate,
            status: incStatus,
            notes: incNotes,
          }),
        });
        showToast('Receita atualizada.');
      } else {
        await apiRequest('/api/incomes', {
          method: 'POST',
          body: JSON.stringify({
            description: incDesc,
            amount,
            categoryId: incCategoryId,
            accountId: incAccountId || undefined,
            receiveDate: incDate,
            status: incStatus,
            notes: incNotes,
          }),
        });
        showToast(incStatus === 'recebido' ? 'Receita registrada.' : 'Receita pendente cadastrada.');
      }
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar receita.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseCurrencyInput(expAmount);
    if (amount <= 0) {
      showToast('Informe um valor maior que zero.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (modal.type === 'expense' && modal.editing) {
        await apiRequest(`/api/expenses/${modal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            description: expDesc,
            amount,
            categoryId: expCategoryId,
            accountId: expAccountId || modal.editing.accountId,
            date: expDate,
            dueDate: expDueDate,
            paymentMethod: expMethod,
            status: expStatus,
            notes: expNotes,
          }),
        });
        showToast('Despesa atualizada.');
      } else {
        await apiRequest('/api/expenses', {
          method: 'POST',
          body: JSON.stringify({
            description: expDesc,
            amount,
            categoryId: expCategoryId,
            accountId: expAccountId || undefined,
            date: expDate,
            dueDate: expDueDate,
            paymentMethod: expMethod,
            status: expStatus,
            notes: expNotes,
          }),
        });
        showToast(expStatus === 'paga' ? 'Despesa paga registrada.' : 'Despesa pendente cadastrada.');
      }
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar despesa.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCardPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalAmount = parseCurrencyInput(cpAmount);
    if (totalAmount <= 0) {
      showToast('Informe um valor maior que zero.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/card-purchases', {
        method: 'POST',
        body: JSON.stringify({
          cardId: cpCardId,
          description: cpDesc,
          totalAmount,
          installmentsCount: Number(cpInstallments) || 1,
          purchaseDate: cpDate,
          categoryId: cpCategoryId,
          notes: cpNotes,
        }),
      });
      showToast('Compra registrada na fatura do cartão.');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao registrar compra.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveFunds = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseCurrencyInput(mvAmount);
    if (amount <= 0) {
      showToast('Informe um valor maior que zero.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (modal.type === 'goal_move') {
        await apiRequest(`/api/goals/${modal.goal.id}/move`, {
          method: 'POST',
          body: JSON.stringify({
            action: modal.action,
            accountId: mvAccountId || undefined,
            amount,
            date: mvDate,
            notes: mvNotes,
          }),
        });
        showToast(
          modal.action === 'aporte'
            ? `Aporte adicionado à caixinha "${modal.goal.name}".`
            : `Retirada realizada da caixinha "${modal.goal.name}".`,
        );
      } else if (modal.type === 'reserve_move') {
        await apiRequest('/api/emergency-reserve/move', {
          method: 'POST',
          body: JSON.stringify({
            action: modal.action,
            accountId: mvAccountId || undefined,
            amount,
            date: mvDate,
            notes: mvNotes,
          }),
        });
        showToast(
          modal.action === 'aporte'
            ? 'Aporte adicionado à Reserva de Emergência.'
            : 'Retirada realizada da Reserva de Emergência.',
        );
      }
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro na movimentação.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const parsedCpAmount = parseCurrencyInput(cpAmount);
  const parsedCpCount = Math.max(1, Number(cpInstallments) || 1);

  return (
    <>
      {/* Income Modal */}
      <BottomSheetModal
        open={modal.type === 'income'}
        onClose={onClose}
        title={modal.type === 'income' && modal.editing ? 'Editar receita' : 'Nova receita'}
        subtitle="Receitas pendentes não alteram o saldo disponível."
      >
        <form onSubmit={handleSaveIncome} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor</label>
            <CurrencyInput value={incAmount} onChange={setIncAmount} required autoFocus />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição</label>
            <input
              type="text"
              required
              value={incDesc}
              onChange={(e) => setIncDesc(e.target.value)}
              placeholder="Ex: Salário, Projeto freelance..."
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
            />
          </div>

          <div className={`grid gap-3 ${accounts.length > 0 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Categoria</label>
              <select
                value={incCategoryId}
                onChange={(e) => setIncCategoryId(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              >
                {incomeCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {accounts.length > 0 ? (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Conta de destino</label>
                <select
                  value={incAccountId}
                  onChange={(e) => setIncAccountId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.institution})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-medium text-slate-700">Data de recebimento</label>
                <button
                  type="button"
                  onClick={() => setIncDate(getTodayISO())}
                  className="text-xs font-semibold text-[#0B3B2B] hover:underline"
                >
                  Hoje
                </button>
              </div>
              <input
                type="date"
                required
                value={incDate}
                onChange={(e) => setIncDate(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Status</label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl min-h-[48px]">
                <button
                  type="button"
                  onClick={() => setIncStatus('recebido')}
                  className={`rounded-lg text-sm font-semibold transition-colors ${
                    incStatus === 'recebido' ? 'bg-[#16A34A] text-white' : 'text-slate-600'
                  }`}
                >
                  Recebido
                </button>
                <button
                  type="button"
                  onClick={() => setIncStatus('pendente')}
                  className={`rounded-lg text-sm font-semibold transition-colors ${
                    incStatus === 'pendente' ? 'bg-amber-500 text-white' : 'text-slate-600'
                  }`}
                >
                  Pendente
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Observações (opcional)</label>
            <input
              type="text"
              value={incNotes}
              onChange={(e) => setIncNotes(e.target.value)}
              placeholder="Detalhes adicionais"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base transition-colors disabled:opacity-60"
          >
            {saving ? 'Salvando...' : 'Salvar receita'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Expense Modal */}
      <BottomSheetModal
        open={modal.type === 'expense'}
        onClose={onClose}
        title={modal.type === 'expense' && modal.editing ? 'Editar despesa' : 'Nova despesa'}
        subtitle="Despesas pendentes não reduzem o saldo disponível."
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor</label>
            <CurrencyInput value={expAmount} onChange={setExpAmount} required autoFocus />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição</label>
            <input
              type="text"
              required
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="Ex: Mercado, Aluguel, Conta de luz..."
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
            />
          </div>

          <div className={`grid gap-3 ${accounts.length > 0 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Categoria</label>
              <select
                value={expCategoryId}
                onChange={(e) => setExpCategoryId(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              >
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {accounts.length > 0 ? (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Conta utilizada</label>
                <select
                  value={expAccountId}
                  onChange={(e) => setExpAccountId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.institution})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-medium text-slate-700">Data</label>
                <button
                  type="button"
                  onClick={() => setExpDate(getTodayISO())}
                  className="text-xs font-semibold text-[#0B3B2B]"
                >
                  Hoje
                </button>
              </div>
              <input
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-medium text-slate-700">Vencimento</label>
                <button
                  type="button"
                  onClick={() => setExpDueDate(addDaysISO(getTodayISO(), 1))}
                  className="text-xs font-semibold text-[#0B3B2B]"
                >
                  Amanhã
                </button>
              </div>
              <input
                type="date"
                required
                value={expDueDate}
                onChange={(e) => setExpDueDate(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Forma de pagamento</label>
              <select
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              >
                <option value="pix">Pix</option>
                <option value="debito">Cartão de Débito</option>
                <option value="boleto">Boleto</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="transferencia">Transferência</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Status</label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl min-h-[48px]">
                <button
                  type="button"
                  onClick={() => setExpStatus('paga')}
                  className={`rounded-lg text-sm font-semibold transition-colors ${
                    expStatus === 'paga' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                  }`}
                >
                  Paga
                </button>
                <button
                  type="button"
                  onClick={() => setExpStatus('pendente')}
                  className={`rounded-lg text-sm font-semibold transition-colors ${
                    expStatus === 'pendente' ? 'bg-amber-500 text-white' : 'text-slate-600'
                  }`}
                >
                  Pendente
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Observações (opcional)</label>
            <input
              type="text"
              value={expNotes}
              onChange={(e) => setExpNotes(e.target.value)}
              placeholder="Detalhes adicionais"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base transition-colors disabled:opacity-60"
          >
            {saving ? 'Salvando...' : 'Salvar despesa'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Card Purchase Modal */}
      <BottomSheetModal
        open={modal.type === 'card_purchase'}
        onClose={onClose}
        title="Registrar compra no cartão"
        subtitle="Gera parcelas futuras e ocupa o limite disponível automaticamente."
      >
        {cards.length === 0 ? (
          <div className="text-center py-6 space-y-4">
            <p className="text-sm text-slate-600">
              Você ainda não cadastrou nenhum cartão de crédito.
            </p>
            {onNavigateToCards ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateToCards();
                }}
                className="w-full min-h-[48px] rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm hover:bg-[#14532D] transition-colors"
              >
                Ir para Cartões de Crédito
              </button>
            ) : null}
          </div>
        ) : (
          <form onSubmit={handleSaveCardPurchase} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor total da compra</label>
              <CurrencyInput value={cpAmount} onChange={setCpAmount} required autoFocus />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição</label>
              <input
                type="text"
                required
                value={cpDesc}
                onChange={(e) => setCpDesc(e.target.value)}
                placeholder="Ex: Supermercado, Notebook, Farmácia..."
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Cartão</label>
                <select
                  value={cpCardId}
                  onChange={(e) => setCpCardId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
                >
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (disp. {formatBRL(c.availableLimit)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Categoria</label>
                <select
                  value={cpCategoryId}
                  onChange={(e) => setCpCategoryId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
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
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Parcelas</label>
                <select
                  value={cpInstallments}
                  onChange={(e) => setCpInstallments(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
                >
                  {Array.from({ length: 24 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={String(n)}>
                      {n === 1 ? 'À vista (1x)' : `${n}x`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Data da compra</label>
                <input
                  type="date"
                  required
                  value={cpDate}
                  onChange={(e) => setCpDate(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
                />
              </div>
            </div>

            {parsedCpAmount > 0 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-center justify-between">
                <span>Resumo do parcelamento</span>
                <span className="font-mono tabular-nums font-semibold text-[#0B3B2B]">
                  {parsedCpCount}× de {formatBRL(parsedCpAmount / parsedCpCount)}
                </span>
              </div>
            ) : null}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Observações (opcional)</label>
              <input
                type="text"
                value={cpNotes}
                onChange={(e) => setCpNotes(e.target.value)}
                placeholder="Detalhes adicionais"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base transition-colors disabled:opacity-60"
            >
              {saving ? 'Registrando...' : 'Registrar compra'}
            </button>
          </form>
        )}
      </BottomSheetModal>

      {/* Goal / Reserve Move Modal */}
      <BottomSheetModal
        open={modal.type === 'goal_move' || modal.type === 'reserve_move'}
        onClose={onClose}
        title={
          modal.type === 'goal_move'
            ? `${modal.action === 'aporte' ? 'Adicionar dinheiro' : 'Retirar dinheiro'} · ${modal.goal.name}`
            : modal.type === 'reserve_move'
              ? modal.action === 'aporte'
                ? 'Adicionar à Reserva de Emergência'
                : 'Retirar da Reserva de Emergência'
              : ''
        }
        subtitle="Alocação interna: não gera despesa nem receita duplicada."
      >
        <form onSubmit={handleMoveFunds} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor</label>
            <CurrencyInput value={mvAmount} onChange={setMvAmount} required autoFocus />
          </div>

          {accounts.length > 0 ? (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {modal.type !== 'none' && 'action' in modal && modal.action === 'aporte'
                  ? 'Conta de origem'
                  : 'Conta de destino'}
              </label>
              <select
                value={mvAccountId}
                onChange={(e) => setMvAccountId(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatBRL(a.currentBalance)})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Data</label>
            <input
              type="date"
              required
              value={mvDate}
              onChange={(e) => setMvDate(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Observação (opcional)</label>
            <input
              type="text"
              value={mvNotes}
              onChange={(e) => setMvNotes(e.target.value)}
              placeholder="Motivo da movimentação"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {saving ? 'Confirmando...' : 'Confirmar movimentação'}
          </button>
        </form>
      </BottomSheetModal>
    </>
  );
}
