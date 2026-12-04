import React from 'react';
import {
  Camera,
  CreditCard as CreditCardIcon,
  FileText,
  History,
  Landmark,
  PiggyBank,
  ShieldCheck,
  Target,
  Zap,
} from 'lucide-react';
import type { BankAccount, Category, Movement, UserPreferences } from '../types/finance';
import { formatBRL, formatDateBR, movementTypeLabel } from '../utils/format';
import { QuickLaunchForm } from '../components/QuickLaunchForm';
import type { AppRoute } from './DashboardPage';

interface LaunchPageProps {
  categories: Category[];
  accounts?: BankAccount[];
  preferences: UserPreferences | null;
  movements: Movement[];
  onSaved: () => void;
  onOpenReceiptReader: () => void;
  onQuickAction: (
    action: 'income' | 'expense' | 'card_purchase' | 'reserve_aporte',
  ) => void;
  onNavigate: (route: AppRoute) => void;
}

export function LaunchPage({
  categories,
  accounts = [],
  preferences,
  movements,
  onSaved,
  onOpenReceiptReader,
  onQuickAction,
  onNavigate,
}: LaunchPageProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Lançamento rápido</h1>
          <p className="text-sm text-slate-500 mt-1">
            Digite em uma linha (ex: R$ 20,00 Padaria), preencha manualmente ou leia um comprovante.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenReceiptReader}
          className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#0B3B2B] text-white font-bold text-sm inline-flex items-center gap-2 hover:bg-[#14532D] whitespace-nowrap"
        >
          <Camera className="w-4 h-4 text-[#22C55E]" />
          <span>Ler comprovante</span>
        </button>
      </div>

      {/* Primary Quick Launch Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
        <div className="flex items-center gap-2 mb-3">
          <Zap className="w-4 h-4 text-[#16A34A]" />
          <h2 className="font-display text-base font-bold text-[#0B3B2B]">Nova receita ou despesa</h2>
        </div>
        <QuickLaunchForm
          categories={categories}
          accounts={accounts}
          preferences={preferences}
          onSaved={onSaved}
        />
      </div>

      {/* Outras movimentações */}
      <div>
        <h2 className="font-display text-sm font-bold text-[#0B3B2B] mb-2.5">Outras movimentações</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onQuickAction('card_purchase')}
            className="min-h-[76px] p-4 rounded-2xl bg-white border border-slate-200 hover:border-[#0B3B2B] text-left flex items-center gap-3.5 transition-colors"
          >
            <div className="w-11 h-11 rounded-xl bg-slate-100 text-[#0B3B2B] flex items-center justify-center shrink-0">
              <CreditCardIcon className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-[#0B3B2B]">Compra no cartão</p>
              <p className="text-xs text-slate-500 mt-0.5">À vista ou parcelada</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="min-h-[76px] p-4 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] text-left flex items-center gap-3.5 transition-colors"
          >
            <div className="w-11 h-11 rounded-xl bg-slate-100 text-[#0B3B2B] flex items-center justify-center shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-[#0B3B2B]">Transferência</p>
              <p className="text-xs text-slate-500 mt-0.5">Entre suas contas</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('goals')}
            className="min-h-[76px] p-4 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] text-left flex items-center gap-3.5 transition-colors"
          >
            <div className="w-11 h-11 rounded-xl bg-emerald-50 text-[#16A34A] flex items-center justify-center shrink-0">
              <PiggyBank className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-[#0B3B2B]">Caixinhas</p>
              <p className="text-xs text-slate-500 mt-0.5">Guardar para metas</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onQuickAction('reserve_aporte')}
            className="min-h-[76px] p-4 rounded-2xl bg-white border border-slate-200 hover:border-[#16A34A] text-left flex items-center gap-3.5 transition-colors"
          >
            <div className="w-11 h-11 rounded-xl bg-[#0B3B2B] text-[#D4AF37] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-[#0B3B2B]">Reserva</p>
              <p className="text-xs text-slate-500 mt-0.5">Reforçar segurança</p>
            </div>
          </button>
        </div>
      </div>

      {/* Shortcuts to full lists */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onNavigate('history')}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0B3B2B] text-white text-sm font-semibold hover:bg-[#14532D] inline-flex items-center gap-2"
        >
          <History className="w-4 h-4 text-[#22C55E]" />
          Histórico financeiro
        </button>
        <button
          type="button"
          onClick={() => onNavigate('planning')}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-2"
        >
          <Target className="w-4 h-4 text-[#16A34A]" />
          Orçamentos
        </button>
        <button
          type="button"
          onClick={() => onNavigate('incomes')}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50"
        >
          Consultar receitas
        </button>
        <button
          type="button"
          onClick={() => onNavigate('expenses')}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50"
        >
          Consultar despesas
        </button>
        <button
          type="button"
          onClick={() => onNavigate('receipts')}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-2"
        >
          <FileText className="w-4 h-4" />
          Comprovantes
        </button>
      </div>

      {/* Recent movements */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="font-display text-base font-bold text-[#0B3B2B]">Movimentações recentes</h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-semibold text-[#0B3B2B] hover:underline"
          >
            Ver histórico completo
          </button>
        </div>
        {movements.length === 0 ? (
          <p className="text-sm text-slate-500 py-4">Nenhuma movimentação efetivada registrada ainda.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {movements.slice(0, 12).map((m) => {
              const isInflow = ['receita', 'transferencia_entrada', 'retirada_caixinha', 'retirada_reserva'].includes(
                m.type,
              );
              return (
                <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B3B2B] truncate">{m.description}</p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      <span>{movementTypeLabel(m.type)}</span>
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
    </div>
  );
}
