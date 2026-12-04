import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Pencil,
  Plus,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { AccountType, BankAccount, Movement } from '../types/finance';
import { formatBRL, formatDateBR, getTodayISO, movementTypeLabel, parseCurrencyInput } from '../utils/format';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { CurrencyInput } from '../components/CurrencyInput';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

interface AccountsPageProps {
  accounts: BankAccount[];
  movements: Movement[];
  onRefresh: () => void;
}

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  corrente: 'Conta corrente',
  poupanca: 'Poupança',
  carteira: 'Carteira',
  investimento: 'Investimento',
};

const ACCOUNT_COLORS = [
  '#0B3B2B',
  '#14532D',
  '#16A34A',
  '#0F766E',
  '#D4AF37',
  '#1E293B',
];

export function AccountsPage({ accounts, movements, onRefresh }: AccountsPageProps) {
  const { showToast } = useToast();

  // Create / Edit Account Modal
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<BankAccount | null>(null);
  const [institution, setInstitution] = useState('');
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState<AccountType>('corrente');
  const [initialBalanceStr, setInitialBalanceStr] = useState('');
  const [color, setColor] = useState('#0B3B2B');
  const [savingAccount, setSavingAccount] = useState(false);

  // Transfer Modal
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [transferAmountStr, setTransferAmountStr] = useState('');
  const [transferDate, setTransferDate] = useState(getTodayISO());
  const [transferDesc, setTransferDesc] = useState('');
  const [savingTransfer, setSavingTransfer] = useState(false);

  // Delete Account Modal
  const [deletingAccount, setDeletingAccount] = useState<BankAccount | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const totalBalance = useMemo(
    () => accounts.reduce((sum, acc) => sum + acc.currentBalance, 0),
    [accounts],
  );

  const accountMovements = useMemo(
    () =>
      movements
        .filter((m) => Boolean(m.accountId))
        .slice(0, 15),
    [movements],
  );

  const openCreateModal = () => {
    setEditingAccount(null);
    setInstitution('');
    setName('');
    setAccountType('corrente');
    setInitialBalanceStr('');
    setColor('#0B3B2B');
    setAccountModalOpen(true);
  };

  const openEditModal = (acc: BankAccount) => {
    setEditingAccount(acc);
    setInstitution(acc.institution);
    setName(acc.name);
    setAccountType(acc.accountType);
    setInitialBalanceStr(
      acc.initialBalance !== 0 ? acc.initialBalance.toFixed(2).replace('.', ',') : '',
    );
    setColor(acc.color || '#0B3B2B');
    setAccountModalOpen(true);
  };

  const openTransferModal = () => {
    if (accounts.length < 2) {
      showToast('Cadastre ao menos duas contas para realizar transferências.', 'error');
      return;
    }
    setFromAccountId(accounts[0].id);
    setToAccountId(accounts[1].id);
    setTransferAmountStr('');
    setTransferDate(getTodayISO());
    setTransferDesc('');
    setTransferModalOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!institution.trim() || !name.trim()) {
      showToast('Informe a instituição e o nome da conta.', 'error');
      return;
    }
    const initialBalance = initialBalanceStr.trim() ? parseCurrencyInput(initialBalanceStr) : 0;
    setSavingAccount(true);
    try {
      const payload = {
        institution: institution.trim(),
        name: name.trim(),
        accountType,
        initialBalance,
        color,
      };
      if (editingAccount) {
        await apiRequest(`/api/accounts/${editingAccount.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Conta atualizada com sucesso.');
      } else {
        await apiRequest('/api/accounts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Conta criada com sucesso.');
      }
      setAccountModalOpen(false);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar conta.', 'error');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fromAccountId === toAccountId) {
      showToast('Escolha contas diferentes para origem e destino.', 'error');
      return;
    }
    const amount = parseCurrencyInput(transferAmountStr);
    if (amount <= 0) {
      showToast('Informe um valor maior que zero para transferir.', 'error');
      return;
    }
    setSavingTransfer(true);
    try {
      await apiRequest('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromAccountId,
          toAccountId,
          amount,
          date: transferDate || getTodayISO(),
          description: transferDesc.trim() || undefined,
        }),
      });
      showToast('Transferência registrada entre contas.');
      setTransferModalOpen(false);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao registrar transferência.', 'error');
    } finally {
      setSavingTransfer(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deletingAccount) return;
    setDeletingBusy(true);
    try {
      await apiRequest(`/api/accounts/${deletingAccount.id}`, { method: 'DELETE' });
      showToast('Conta excluída.');
      setDeletingAccount(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir conta.', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Contas e Saldos</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Acompanhe seus saldos por conta e faça transferências sem inflar receitas ou despesas.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {accounts.length >= 2 ? (
            <button
              type="button"
              onClick={openTransferModal}
              className="min-h-[46px] px-4 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#16A34A] text-[#0B3B2B] font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap"
            >
              <ArrowLeftRight className="w-4 h-4 text-[#16A34A]" />
              Transferir
            </button>
          ) : null}
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[46px] px-4 py-2 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-[#22C55E]" />
            Nova conta
          </button>
        </div>
      </div>

      {/* Consolidated Balance Banner */}
      <section className="bg-gradient-to-br from-[#052e16] via-[#0B3B2B] to-[#14532D] text-white rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-[#D4AF37]/25">
        <div>
          <span className="text-xs font-medium text-emerald-200/90 block">
            Saldo total consolidado ({accounts.length} {accounts.length === 1 ? 'conta' : 'contas'})
          </span>
          <p
            className={`font-mono tabular-nums text-3xl sm:text-4xl font-bold mt-1.5 ${
              totalBalance >= 0 ? 'text-white' : 'text-red-300'
            }`}
          >
            {formatBRL(totalBalance)}
          </p>
        </div>
        <div className="flex items-center gap-3 bg-white/10 border border-white/15 rounded-2xl px-4 py-3">
          <Wallet className="w-6 h-6 text-[#D4AF37] shrink-0" />
          <div className="text-xs">
            <p className="font-bold text-white">Controle real</p>
            <p className="text-emerald-100/85">Atualizado a cada lançamento e transferência</p>
          </div>
        </div>
      </section>

      {/* Accounts Cards Grid */}
      {accounts.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
          <Building2 className="w-10 h-10 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600">
            Cadastre sua primeira conta financeira ou carteira para organizar seus saldos.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm"
          >
            Adicionar conta
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {accounts.map((acc) => (
            <div
              key={acc.id}
              className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between hover:border-emerald-300 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-11 h-11 rounded-xl text-white font-display font-bold text-xs flex items-center justify-center shrink-0"
                    style={{ backgroundColor: acc.color || '#0B3B2B' }}
                  >
                    {acc.iconText || acc.institution.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="font-display font-bold text-base text-[#0B3B2B] truncate">{acc.name}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {acc.institution} · {ACCOUNT_TYPE_LABELS[acc.accountType] || acc.accountType}
                    </p>
                  </div>
                </div>
                <div className="flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(acc)}
                    aria-label="Editar conta"
                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#0B3B2B] hover:bg-slate-100"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingAccount(acc)}
                    aria-label="Excluir conta"
                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex items-end justify-between gap-2">
                <div>
                  <span className="text-[11px] text-slate-500 block">Saldo atual</span>
                  <span
                    className={`font-mono tabular-nums text-xl font-bold ${
                      acc.currentBalance >= 0 ? 'text-[#0B3B2B]' : 'text-red-600'
                    }`}
                  >
                    {formatBRL(acc.currentBalance)}
                  </span>
                </div>
                <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                  Inicial: {formatBRL(acc.initialBalance)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Recent Account Movements */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="font-display text-base font-bold text-[#0B3B2B]">Movimentações recentes nas contas</h2>
          <span className="text-xs text-slate-500">{accountMovements.length} registros</span>
        </div>

        {accountMovements.length === 0 ? (
          <p className="text-sm text-slate-500 py-4">
            Nenhuma movimentação vinculada às contas até o momento.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {accountMovements.map((m) => {
              const isInflow = [
                'receita',
                'transferencia_entrada',
                'retirada_caixinha',
                'retirada_reserva',
              ].includes(m.type);
              return (
                <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B3B2B] truncate">{m.description}</p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      <span>{movementTypeLabel(m.type)}</span>
                      {m.accountName ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{m.accountName}</span>
                        </>
                      ) : null}
                      <span aria-hidden="true"> · </span>
                      <span>{formatDateBR(m.date)}</span>
                    </p>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-sm font-bold shrink-0 ${
                      isInflow ? 'text-emerald-700' : 'text-[#0B3B2B]'
                    }`}
                  >
                    {isInflow ? '+' : '-'}
                    {formatBRL(m.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Account Modal */}
      <BottomSheetModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title={editingAccount ? 'Editar conta financeira' : 'Nova conta financeira'}
      >
        <form onSubmit={handleSaveAccount} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Instituição</label>
              <input
                type="text"
                required
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="Ex: Nubank, Itaú, Inter, Dinheiro..."
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Nome da conta</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Conta Principal, Carteira..."
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Tipo de conta</label>
              <select
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as AccountType)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                <option value="corrente">Conta corrente</option>
                <option value="poupanca">Poupança</option>
                <option value="carteira">Carteira</option>
                <option value="investimento">Investimento</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Saldo inicial</label>
              <CurrencyInput value={initialBalanceStr} onChange={setInitialBalanceStr} />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Cor da conta</label>
            <div className="flex items-center gap-2.5 flex-wrap">
              {ACCOUNT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-10 h-10 rounded-xl border-2 ${
                    color === c ? 'border-slate-900 scale-105' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={savingAccount}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {savingAccount ? 'Salvando...' : 'Salvar conta'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Transfer Modal */}
      <BottomSheetModal
        open={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        title="Transferência entre contas"
        subtitle="Move saldo entre suas contas sem alterar receitas ou despesas do mês."
      >
        <form onSubmit={handleSaveTransfer} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Conta de origem</label>
              <select
                value={fromAccountId}
                onChange={(e) => setFromAccountId(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatBRL(acc.currentBalance)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Conta de destino</label>
              <select
                value={toAccountId}
                onChange={(e) => setToAccountId(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatBRL(acc.currentBalance)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor</label>
              <CurrencyInput value={transferAmountStr} onChange={setTransferAmountStr} required autoFocus />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Data</label>
              <input
                type="date"
                required
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição (opcional)</label>
            <input
              type="text"
              value={transferDesc}
              onChange={(e) => setTransferDesc(e.target.value)}
              placeholder="Ex: Pix para reserva ou organização mensal"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={savingTransfer}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {savingTransfer ? 'Transferindo...' : 'Confirmar transferência'}
          </button>
        </form>
      </BottomSheetModal>

      <ConfirmModal
        open={Boolean(deletingAccount)}
        onClose={() => setDeletingAccount(null)}
        onConfirm={handleDeleteAccount}
        title="Excluir conta financeira"
        message={`Deseja excluir "${deletingAccount?.name}"? Contas com movimentações vinculadas exigem remoção prévia dos lançamentos.`}
        loading={deletingBusy}
      />
    </div>
  );
}
