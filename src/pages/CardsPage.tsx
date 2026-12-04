import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Pencil,
  Plus,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import type {
  BankAccount,
  CardInstallment,
  CardInvoice,
  CardPurchase,
  CreditCard,
} from '../types/finance';
import { formatBRL, formatDateBR, formatFullMonthLabel, getTodayISO, parseCurrencyInput } from '../utils/format';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { CurrencyInput } from '../components/CurrencyInput';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

interface CardsPageProps {
  cards: CreditCard[];
  accounts?: BankAccount[];
  invoices: CardInvoice[];
  installments: CardInstallment[];
  purchases: CardPurchase[];
  onNewPurchase: (cardId?: string) => void;
  onRefresh: () => void;
}

const CARD_COLORS = ['#0B3B2B', '#14532D', '#0F766E', '#312E81', '#831843', '#1E293B'];

export function CardsPage({
  cards,
  accounts = [],
  invoices,
  installments,
  purchases,
  onNewPurchase,
  onRefresh,
}: CardsPageProps) {
  const { showToast } = useToast();
  const [selectedCardId, setSelectedCardId] = useState<string>('all');
  const [tab, setTab] = useState<'invoices' | 'future' | 'purchases'>('invoices');

  // Card create/edit modal
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<CreditCard | null>(null);
  const [cName, setCName] = useState('');
  const [cInst, setCInst] = useState('');
  const [cLimit, setCLimit] = useState('');
  const [cClosing, setCClosing] = useState('10');
  const [cDue, setCDue] = useState('17');
  const [cColor, setCColor] = useState('#0B3B2B');
  const [savingCard, setSavingCard] = useState(false);

  // Pay invoice modal
  const [payingInvoice, setPayingInvoice] = useState<CardInvoice | null>(null);
  const [payDate, setPayDate] = useState(getTodayISO());
  const [payAccountId, setPayAccountId] = useState('');
  const [payingBusy, setPayingBusy] = useState(false);

  // Delete card / purchase
  const [deletingCard, setDeletingCard] = useState<CreditCard | null>(null);
  const [deletingPurchase, setDeletingPurchase] = useState<CardPurchase | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const visibleInvoices = useMemo(
    () => invoices.filter((inv) => selectedCardId === 'all' || inv.cardId === selectedCardId),
    [invoices, selectedCardId],
  );

  const futureInstallments = useMemo(
    () =>
      installments.filter(
        (inst) => inst.status === 'pendente' && (selectedCardId === 'all' || inst.cardId === selectedCardId),
      ),
    [installments, selectedCardId],
  );

  const visiblePurchases = useMemo(
    () => purchases.filter((p) => selectedCardId === 'all' || p.cardId === selectedCardId),
    [purchases, selectedCardId],
  );

  const openCreateCard = () => {
    setEditingCard(null);
    setCName('');
    setCInst('');
    setCLimit('');
    setCClosing('10');
    setCDue('17');
    setCColor('#0B3B2B');
    setCardModalOpen(true);
  };

  const openEditCard = (card: CreditCard) => {
    setEditingCard(card);
    setCName(card.name);
    setCInst(card.institution);
    setCLimit(card.totalLimit.toFixed(2).replace('.', ','));
    setCClosing(String(card.closingDay));
    setCDue(String(card.dueDay));
    setCColor(card.color || '#0B3B2B');
    setCardModalOpen(true);
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalLimit = parseCurrencyInput(cLimit);
    if (totalLimit <= 0) {
      showToast('Informe um limite total maior que zero.', 'error');
      return;
    }
    setSavingCard(true);
    try {
      const payload = {
        name: cName,
        institution: cInst,
        totalLimit,
        closingDay: Number(cClosing) || 10,
        dueDay: Number(cDue) || 17,
        color: cColor,
      };
      if (editingCard) {
        await apiRequest(`/api/cards/${editingCard.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        showToast('Cartão atualizado.');
      } else {
        await apiRequest('/api/cards', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Cartão cadastrado.');
      }
      setCardModalOpen(false);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar cartão.', 'error');
    } finally {
      setSavingCard(false);
    }
  };

  const handlePayInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoice) return;
    setPayingBusy(true);
    try {
      await apiRequest(`/api/card-invoices/${payingInvoice.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          paymentDate: payDate,
          accountId: payAccountId || undefined,
        }),
      });
      showToast('Fatura paga e limite liberado.');
      setPayingInvoice(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao pagar fatura.', 'error');
    } finally {
      setPayingBusy(false);
    }
  };

  const handleDeleteCard = async () => {
    if (!deletingCard) return;
    setDeletingBusy(true);
    try {
      await apiRequest(`/api/cards/${deletingCard.id}`, { method: 'DELETE' });
      showToast('Cartão removido.');
      setDeletingCard(null);
      if (selectedCardId === deletingCard.id) setSelectedCardId('all');
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao remover cartão.', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleDeletePurchase = async () => {
    if (!deletingPurchase) return;
    setDeletingBusy(true);
    try {
      await apiRequest(`/api/card-purchases/${deletingPurchase.id}`, { method: 'DELETE' });
      showToast('Compra removida e limite restaurado.');
      setDeletingPurchase(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir compra.', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Cartões de Crédito</h1>
          <p className="text-sm text-slate-500">
            Compras ocupam limite e geram faturas mensais sem duplicar despesas.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {cards.length > 0 ? (
            <button
              type="button"
              onClick={() => onNewPurchase(selectedCardId === 'all' ? cards[0].id : selectedCardId)}
              className="min-h-[46px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#4ab98c] text-[#0B3B2B] font-bold text-sm inline-flex items-center gap-2 whitespace-nowrap"
            >
              <ShoppingBag className="w-4 h-4" />
              Registrar compra
            </button>
          ) : null}
          <button
            type="button"
            onClick={openCreateCard}
            className="min-h-[46px] px-4 py-2 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Novo cartão
          </button>
        </div>
      </div>

      {/* Cards Strip */}
      {cards.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
          <CreditCardIcon className="w-10 h-10 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600">Cadastre seu cartão para controlar faturas, limites e parcelas.</p>
          <button
            type="button"
            onClick={openCreateCard}
            className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm"
          >
            Cadastrar primeiro cartão
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((card) => {
            const pctUsed = card.totalLimit > 0 ? Math.min(100, (card.usedLimit / card.totalLimit) * 100) : 0;
            const isSelected = selectedCardId === card.id;
            return (
              <div
                key={card.id}
                className={`rounded-2xl p-5 text-white transition-all ${
                  isSelected ? 'ring-4 ring-[#16A34A]/50' : ''
                }`}
                style={{ backgroundColor: card.color || '#0B3B2B' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCardId(isSelected ? 'all' : card.id)}
                    className="text-left min-w-0 flex-1"
                  >
                    <p className="text-xs text-white/75">{card.institution}</p>
                    <h2 className="font-display text-lg font-bold truncate">{card.name}</h2>
                  </button>
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => openEditCard(card)}
                      aria-label="Editar cartão"
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg hover:bg-white/10"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingCard(card)}
                      aria-label="Excluir cartão"
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg hover:bg-white/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-white/70 block">Limite disponível</span>
                    <span className="font-mono tabular-nums text-base font-bold text-[#16A34A]">
                      {formatBRL(card.availableLimit)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-white/70 block">Utilizado</span>
                    <span className="font-mono tabular-nums text-base font-bold">
                      {formatBRL(card.usedLimit)}
                    </span>
                  </div>
                </div>

                <div className="mt-3 h-2 w-full bg-white/15 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#16A34A] rounded-full transition-all"
                    style={{ width: `${pctUsed}%` }}
                  />
                </div>

                <div className="mt-3 flex items-center justify-between text-[11px] text-white/75">
                  <span>Limite: {formatBRL(card.totalLimit)}</span>
                  <span>Fecha dia {card.closingDay} · Vence dia {card.dueDay}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tabs: Faturas / Parcelas Futuras / Histórico de Compras */}
      {cards.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setTab('invoices')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  tab === 'invoices' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                }`}
              >
                Faturas ({visibleInvoices.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('future')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  tab === 'future' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                }`}
              >
                Parcelas futuras ({futureInstallments.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('purchases')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  tab === 'purchases' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                }`}
              >
                Compras ({visiblePurchases.length})
              </button>
            </div>

            {selectedCardId !== 'all' ? (
              <button
                type="button"
                onClick={() => setSelectedCardId('all')}
                className="text-xs font-semibold text-[#0B3B2B] hover:underline"
              >
                Mostrar todos os cartões
              </button>
            ) : null}
          </div>

          {/* Tab 1: Invoices */}
          {tab === 'invoices' ? (
            <div className="space-y-4">
              {visibleInvoices.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                  Nenhuma fatura gerada ainda. Registre uma compra no cartão para visualizar as faturas.
                </div>
              ) : (
                visibleInvoices.map((inv) => {
                  const invItems = installments.filter((i) => i.invoiceId === inv.id);
                  const statusLabel =
                    inv.status === 'paga' ? 'Fatura paga' : inv.status === 'fechada' ? 'Fatura fechada' : 'Fatura aberta';
                  const statusColor =
                    inv.status === 'paga'
                      ? 'text-emerald-700'
                      : inv.status === 'fechada'
                        ? 'text-amber-700'
                        : 'text-[#0B3B2B]';

                  return (
                    <div key={inv.id} className="bg-white rounded-2xl border border-slate-200 p-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                        <div>
                          <p className="text-xs text-slate-500">
                            {inv.cardName} · Fecha {formatDateBR(inv.closingDate)} · Vence {formatDateBR(inv.dueDate)}
                          </p>
                          <h3 className="font-display text-lg font-bold text-[#0B3B2B] mt-0.5">
                            {formatFullMonthLabel(inv.competence)}
                          </h3>
                          <p className={`text-xs font-semibold mt-0.5 ${statusColor}`}>
                            {statusLabel}
                            {inv.paidAt ? ` em ${formatDateBR(inv.paidAt)}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3">
                          <span className="font-mono tabular-nums text-xl font-bold text-[#0B3B2B]">
                            {formatBRL(inv.totalAmount)}
                          </span>
                          {inv.status !== 'paga' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setPayDate(getTodayISO());
                                setPayAccountId(accounts[0]?.id || '');
                                setPayingInvoice(inv);
                              }}
                              className="min-h-[44px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white text-xs font-semibold whitespace-nowrap"
                            >
                              Pagar fatura
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="w-4 h-4" />
                              Quitada
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100 mt-2">
                        {invItems.map((item) => (
                          <div key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                            <div className="min-w-0">
                              <p className="font-medium text-slate-800 truncate">
                                {item.description}
                                {item.totalInstallments > 1 ? (
                                  <span className="text-xs text-slate-500 ml-1.5 font-mono tabular-nums">
                                    ({item.installmentNumber}/{item.totalInstallments})
                                  </span>
                                ) : null}
                              </p>
                              <p className="text-xs text-slate-500">
                                {item.categoryName} · Compra em {formatDateBR(item.purchaseDate)}
                              </p>
                            </div>
                            <span className="font-mono tabular-nums font-semibold text-[#0B3B2B] shrink-0">
                              {formatBRL(item.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : null}

          {/* Tab 2: Future Installments */}
          {tab === 'future' ? (
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
              {futureInstallments.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Nenhuma parcela pendente no momento.
                </div>
              ) : (
                futureInstallments.map((inst) => (
                  <div key={inst.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0B3B2B] truncate">
                        {inst.description}{' '}
                        <span className="text-xs font-mono text-slate-500">
                          ({inst.installmentNumber}/{inst.totalInstallments})
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {inst.cardName} · Fatura {formatFullMonthLabel(inst.competence)} · Vence {formatDateBR(inst.dueDate)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B] shrink-0">
                      {formatBRL(inst.amount)}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : null}

          {/* Tab 3: Purchases History */}
          {tab === 'purchases' ? (
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
              {visiblePurchases.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Nenhuma compra registrada no cartão ainda.
                </div>
              ) : (
                visiblePurchases.map((p) => (
                  <div key={p.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#0B3B2B] truncate">{p.description}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {p.cardName} · {p.categoryName} · {formatDateBR(p.purchaseDate)} ·{' '}
                        {p.installmentsCount === 1 ? 'À vista' : `${p.installmentsCount}x`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-sm font-bold text-[#0B3B2B]">
                        {formatBRL(p.totalAmount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDeletingPurchase(p)}
                        aria-label="Excluir compra"
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Card Create/Edit Modal */}
      <BottomSheetModal
        open={cardModalOpen}
        onClose={() => setCardModalOpen(false)}
        title={editingCard ? 'Editar cartão' : 'Novo cartão de crédito'}
      >
        <form onSubmit={handleSaveCard} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Nome do cartão</label>
              <input
                type="text"
                required
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="Ex: Ultravioleta, Platinum..."
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Instituição financeira</label>
              <input
                type="text"
                required
                value={cInst}
                onChange={(e) => setCInst(e.target.value)}
                placeholder="Ex: Nubank, Itaú..."
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Limite total</label>
            <CurrencyInput value={cLimit} onChange={setCLimit} required />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Dia de fechamento</label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={cClosing}
                onChange={(e) => setCClosing(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Dia de vencimento</label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={cDue}
                onChange={(e) => setCDue(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Cor do cartão</label>
            <div className="flex items-center gap-2.5 flex-wrap">
              {CARD_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCColor(c)}
                  className={`w-10 h-10 rounded-xl border-2 ${
                    cColor === c ? 'border-slate-900 scale-105' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={savingCard}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {savingCard ? 'Salvando...' : 'Salvar cartão'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Pay Invoice Modal */}
      <BottomSheetModal
        open={Boolean(payingInvoice)}
        onClose={() => setPayingInvoice(null)}
        title="Pagar fatura do cartão"
        subtitle="Quita a fatura selecionada e libera o limite sem duplicar despesas."
      >
        {payingInvoice ? (
          <form onSubmit={handlePayInvoice} className="space-y-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-500">{payingInvoice.cardName}</p>
                <p className="text-sm font-bold text-[#0B3B2B]">
                  Fatura {formatFullMonthLabel(payingInvoice.competence)}
                </p>
              </div>
              <span className="font-mono tabular-nums text-xl font-bold text-[#0B3B2B]">
                {formatBRL(payingInvoice.totalAmount)}
              </span>
            </div>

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

            {accounts.length > 0 ? (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Conta utilizada</label>
                <select
                  value={payAccountId}
                  onChange={(e) => setPayAccountId(e.target.value)}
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
              disabled={payingBusy}
              className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
            >
              {payingBusy ? 'Processando...' : 'Confirmar pagamento'}
            </button>
          </form>
        ) : null}
      </BottomSheetModal>

      <ConfirmModal
        open={Boolean(deletingCard)}
        onClose={() => setDeletingCard(null)}
        onConfirm={handleDeleteCard}
        title="Excluir cartão"
        message={`Deseja excluir o cartão "${deletingCard?.name}"?`}
        loading={deletingBusy}
      />

      <ConfirmModal
        open={Boolean(deletingPurchase)}
        onClose={() => setDeletingPurchase(null)}
        onConfirm={handleDeletePurchase}
        title="Excluir compra do cartão"
        message={`Deseja excluir "${deletingPurchase?.description}" (${formatBRL(deletingPurchase?.totalAmount ?? 0)})? Todas as parcelas serão removidas.`}
        loading={deletingBusy}
      />
    </div>
  );
}
