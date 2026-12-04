import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  History,
  Pencil,
  PiggyBank,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { EmergencyReserveConfig, Goal, Movement } from '../types/finance';
import { formatBRL, formatDateBR, parseCurrencyInput } from '../utils/format';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { CurrencyInput } from '../components/CurrencyInput';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

interface GoalsPageProps {
  goals: Goal[];
  reserve: EmergencyReserveConfig | null;
  movements: Movement[];
  onMoveGoal: (goal: Goal, action: 'aporte' | 'retirada') => void;
  onMoveReserve: (action: 'aporte' | 'retirada') => void;
  onRefresh: () => void;
}

const GOAL_COLORS = ['#16A34A', '#0B3B2B', '#2563EB', '#7C3AED', '#D97706', '#0F766E'];

export function GoalsPage({
  goals,
  reserve,
  movements,
  onMoveGoal,
  onMoveReserve,
  onRefresh,
}: GoalsPageProps) {
  const { showToast } = useToast();

  // Create / Edit Goal modal
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [gName, setGName] = useState('');
  const [gDesc, setGDesc] = useState('');
  const [gTarget, setGTarget] = useState('');
  const [gDate, setGDate] = useState('');
  const [gColor, setGColor] = useState('#16A34A');
  const [savingGoal, setSavingGoal] = useState(false);

  // Reserve config modal
  const [reserveModalOpen, setReserveModalOpen] = useState(false);
  const [rMonths, setRMonths] = useState<3 | 6 | 12>(6);
  const [rMonthlyEssential, setRMonthlyEssential] = useState('');
  const [savingReserve, setSavingReserve] = useState(false);

  // History modal
  const [historyTitle, setHistoryTitle] = useState('');
  const [historyGoalId, setHistoryGoalId] = useState<string | 'reserve' | null>(null);

  // Delete goal modal
  const [deletingGoal, setDeletingGoal] = useState<Goal | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const totalGoals = useMemo(() => goals.reduce((s, g) => s + g.currentAmount, 0), [goals]);

  const reserveMovements = useMemo(
    () => movements.filter((m) => m.type === 'aporte_reserva' || m.type === 'retirada_reserva'),
    [movements],
  );

  const reserveStats = useMemo(() => {
    const aportes = reserveMovements
      .filter((m) => m.type === 'aporte_reserva')
      .reduce((s, m) => s + m.amount, 0);
    const retiradas = reserveMovements
      .filter((m) => m.type === 'retirada_reserva')
      .reduce((s, m) => s + m.amount, 0);
    return { aportes, retiradas };
  }, [reserveMovements]);

  const historyList = useMemo(() => {
    if (!historyGoalId) return [];
    if (historyGoalId === 'reserve') return reserveMovements;
    return movements.filter((m) => m.goalId === historyGoalId);
  }, [historyGoalId, movements, reserveMovements]);

  const openCreateGoal = () => {
    setEditingGoal(null);
    setGName('');
    setGDesc('');
    setGTarget('');
    setGDate('');
    setGColor('#16A34A');
    setGoalModalOpen(true);
  };

  const openEditGoal = (g: Goal) => {
    setEditingGoal(g);
    setGName(g.name);
    setGDesc(g.description);
    setGTarget(g.targetAmount.toFixed(2).replace('.', ','));
    setGDate(g.targetDate || '');
    setGColor(g.color || '#16A34A');
    setGoalModalOpen(true);
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAmount = parseCurrencyInput(gTarget);
    if (targetAmount <= 0) {
      showToast('Informe um valor desejado maior que zero.', 'error');
      return;
    }
    setSavingGoal(true);
    try {
      if (editingGoal) {
        await apiRequest(`/api/goals/${editingGoal.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: gName,
            description: gDesc,
            targetAmount,
            targetDate: gDate || null,
            color: gColor,
          }),
        });
        showToast('Caixinha atualizada.');
      } else {
        await apiRequest('/api/goals', {
          method: 'POST',
          body: JSON.stringify({
            name: gName,
            description: gDesc,
            targetAmount,
            targetDate: gDate || null,
            color: gColor,
          }),
        });
        showToast('Caixinha criada com sucesso.');
      }
      setGoalModalOpen(false);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar caixinha.', 'error');
    } finally {
      setSavingGoal(false);
    }
  };

  const openReserveConfig = () => {
    if (!reserve) return;
    setRMonths(reserve.targetMonths);
    const val = reserve.monthlyEssentialExpense || reserve.suggestedMonthlyEssentialExpense || 0;
    setRMonthlyEssential(val > 0 ? val.toFixed(2).replace('.', ',') : '');
    setReserveModalOpen(true);
  };

  const handleSaveReserveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const monthlyEssentialExpense = parseCurrencyInput(rMonthlyEssential);
    setSavingReserve(true);
    try {
      await apiRequest('/api/emergency-reserve', {
        method: 'PUT',
        body: JSON.stringify({
          targetMonths: rMonths,
          monthlyEssentialExpense,
        }),
      });
      showToast('Meta da reserva de emergência atualizada.');
      setReserveModalOpen(false);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao atualizar reserva.', 'error');
    } finally {
      setSavingReserve(false);
    }
  };

  const handleDeleteGoal = async () => {
    if (!deletingGoal) return;
    setDeletingBusy(true);
    try {
      await apiRequest(`/api/goals/${deletingGoal.id}`, { method: 'DELETE' });
      showToast('Caixinha removida.');
      setDeletingGoal(null);
      onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir caixinha.', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Exclusive Emergency Reserve Card */}
      <section className="bg-[#0B3B2B] text-white rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-[#16A34A] text-[#0B3B2B] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">Reserva de Emergência</h1>
              <p className="text-xs text-slate-300 mt-0.5">
                Meta de {reserve?.targetMonths ?? 6} meses de despesas essenciais
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setHistoryTitle('Histórico · Reserva de Emergência');
                setHistoryGoalId('reserve');
              }}
              className="min-h-[42px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <History className="w-4 h-4" />
              Histórico
            </button>
            <button
              type="button"
              onClick={openReserveConfig}
              className="min-h-[42px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <Settings2 className="w-4 h-4" />
              Definir meta
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <span className="text-xs text-slate-300 block">Valor acumulado</span>
            <span className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-white mt-0.5 block">
              {formatBRL(reserve?.currentAmount ?? 0)}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-300 block">Meta financeira ({reserve?.targetMonths ?? 6} meses)</span>
            <span className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-100 mt-0.5 block">
              {(reserve?.targetAmount ?? 0) > 0 ? formatBRL(reserve!.targetAmount) : 'Não definida'}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-300 block">Cobertura atual</span>
            <span className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-[#16A34A] mt-0.5 block">
              {(reserve?.monthsCovered ?? 0).toFixed(1).replace('.', ',')} meses
            </span>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-5">
          <div className="flex items-center justify-between text-xs text-slate-300 mb-1.5">
            <span>Progresso da reserva</span>
            <span className="font-mono tabular-nums font-bold text-[#16A34A]">
              {(reserve?.percentCompleted ?? 0).toFixed(1).replace('.', ',')}%
            </span>
          </div>
          <div className="h-3 w-full bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#16A34A] rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, reserve?.percentCompleted ?? 0)}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-mono tabular-nums">
            <span>Aportes: {formatBRL(reserveStats.aportes)}</span>
            <span>Retiradas: {formatBRL(reserveStats.retiradas)}</span>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onMoveReserve('aporte')}
            className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#16A34A] hover:bg-[#4ab98c] text-[#0B3B2B] font-bold text-sm inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Adicionar à reserva
          </button>
          <button
            type="button"
            onClick={() => onMoveReserve('retirada')}
            className="min-h-[46px] px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm inline-flex items-center gap-2"
          >
            <ArrowUpRight className="w-4 h-4" />
            Retirar
          </button>
        </div>
      </section>

      {/* Individual Caixinhas Section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0B3B2B]">Metas e Caixinhas Individuais</h2>
            <p className="text-sm text-slate-500">
              Total acumulado nas caixinhas:{' '}
              <strong className="font-mono tabular-nums text-[#0B3B2B]">{formatBRL(totalGoals)}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateGoal}
            className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Nova caixinha
          </button>
        </div>

        {goals.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
            <PiggyBank className="w-10 h-10 text-slate-400 mx-auto" />
            <p className="text-sm text-slate-600">
              Crie caixinhas para organizar seus objetivos: viagem, carro, reforma, estudos ou projetos pessoais.
            </p>
            <button
              type="button"
              onClick={openCreateGoal}
              className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#16A34A] text-[#0B3B2B] font-bold text-sm"
            >
              Criar primeira caixinha
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {goals.map((g) => {
              const remaining = Math.max(0, g.targetAmount - g.currentAmount);
              const pct = g.targetAmount > 0 ? Math.min(100, (g.currentAmount / g.targetAmount) * 100) : 0;

              return (
                <div key={g.id} className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-3 h-3 rounded-sm shrink-0"
                            style={{ backgroundColor: g.color || '#16A34A' }}
                          />
                          <h3 className="font-display text-base font-bold text-[#0B3B2B] truncate">{g.name}</h3>
                        </div>
                        {g.description ? (
                          <p className="text-xs text-slate-500 mt-1">{g.description}</p>
                        ) : null}
                      </div>

                      <div className="flex items-center shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryTitle(`Histórico · ${g.name}`);
                            setHistoryGoalId(g.id);
                          }}
                          aria-label="Ver histórico da caixinha"
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#0B3B2B] hover:bg-slate-100"
                        >
                          <History className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditGoal(g)}
                          aria-label="Editar caixinha"
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#0B3B2B] hover:bg-slate-100"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingGoal(g)}
                          aria-label="Excluir caixinha"
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500 block">Acumulado</span>
                        <span className="font-mono tabular-nums font-bold text-sm text-[#0B3B2B]">
                          {formatBRL(g.currentAmount)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Meta</span>
                        <span className="font-mono tabular-nums font-semibold text-sm text-slate-700">
                          {formatBRL(g.targetAmount)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Restante</span>
                        <span className="font-mono tabular-nums font-semibold text-sm text-slate-700">
                          {formatBRL(remaining)}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-slate-500">
                          {g.targetDate ? `Meta para ${formatDateBR(g.targetDate)}` : 'Sem prazo definido'}
                        </span>
                        <span className="font-mono tabular-nums font-bold text-[#0B3B2B]">
                          {pct.toFixed(0)}%
                        </span>
                      </div>
                      <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, pct)}%`,
                            backgroundColor: g.color || '#16A34A',
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onMoveGoal(g, 'aporte')}
                      className="min-h-[44px] px-3 rounded-xl bg-[#eefaf5] hover:bg-[#dff5eb] text-[#0B3B2B] font-semibold text-xs inline-flex items-center justify-center gap-1.5"
                    >
                      <ArrowDownLeft className="w-4 h-4 text-[#2E8B6E]" />
                      Adicionar
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveGoal(g, 'retirada')}
                      className="min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B3B2B] font-semibold text-xs inline-flex items-center justify-center gap-1.5"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      Retirar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Create / Edit Goal Modal */}
      <BottomSheetModal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title={editingGoal ? 'Editar caixinha' : 'Nova caixinha'}
      >
        <form onSubmit={handleSaveGoal} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Nome da meta</label>
            <input
              type="text"
              required
              value={gName}
              onChange={(e) => setGName(e.target.value)}
              placeholder="Ex: Viagem, Carro, Reforma, Estudos..."
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor desejado</label>
            <CurrencyInput value={gTarget} onChange={setGTarget} required />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Data prevista (opcional)</label>
            <input
              type="date"
              value={gDate}
              onChange={(e) => setGDate(e.target.value)}
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição (opcional)</label>
            <input
              type="text"
              value={gDesc}
              onChange={(e) => setGDesc(e.target.value)}
              placeholder="Detalhes do objetivo"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Cor</label>
            <div className="flex items-center gap-2.5 flex-wrap">
              {GOAL_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setGColor(c)}
                  className={`w-10 h-10 rounded-xl border-2 ${
                    gColor === c ? 'border-slate-900 scale-105' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>
          <button
            type="submit"
            disabled={savingGoal}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {savingGoal ? 'Salvando...' : 'Salvar caixinha'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Emergency Reserve Config Modal */}
      <BottomSheetModal
        open={reserveModalOpen}
        onClose={() => setReserveModalOpen(false)}
        title="Configurar Reserva de Emergência"
        subtitle="Defina quantos meses de despesas essenciais deseja cobrir."
      >
        <form onSubmit={handleSaveReserveConfig} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Meses de cobertura</label>
            <div className="grid grid-cols-3 gap-2">
              {([3, 6, 12] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setRMonths(m)}
                  className={`min-h-[48px] rounded-xl font-bold text-sm border transition-colors ${
                    rMonths === m
                      ? 'bg-[#0B3B2B] text-white border-[#0B3B2B]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {m} meses
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Despesa mensal essencial base
            </label>
            <CurrencyInput value={rMonthlyEssential} onChange={setRMonthlyEssential} />
            {reserve && reserve.suggestedMonthlyEssentialExpense > 0 ? (
              <p className="text-xs text-slate-500 mt-1.5">
                Sugestão calculada com base nos seus gastos essenciais:{' '}
                <button
                  type="button"
                  onClick={() =>
                    setRMonthlyEssential(reserve.suggestedMonthlyEssentialExpense.toFixed(2).replace('.', ','))
                  }
                  className="font-semibold text-[#0B3B2B] underline"
                >
                  {formatBRL(reserve.suggestedMonthlyEssentialExpense)}
                </button>
              </p>
            ) : (
              <p className="text-xs text-slate-500 mt-1.5">
                Informe quanto você gasta por mês com itens essenciais (moradia, alimentação, saúde, contas).
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={savingReserve}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {savingReserve ? 'Salvando...' : 'Salvar meta da reserva'}
          </button>
        </form>
      </BottomSheetModal>

      {/* Movement History Modal */}
      <BottomSheetModal
        open={Boolean(historyGoalId)}
        onClose={() => setHistoryGoalId(null)}
        title={historyTitle}
      >
        {historyList.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            Nenhum aporte ou retirada registrado ainda.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {historyList.map((m) => {
              const isAporte = m.type === 'aporte_caixinha' || m.type === 'aporte_reserva';
              return (
                <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B3B2B]">
                      {isAporte ? 'Aporte realizado' : 'Retirada realizada'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatDateBR(m.date)}
                    </p>
                    {m.notes ? <p className="text-xs text-slate-400 mt-0.5">{m.notes}</p> : null}
                  </div>
                  <span
                    className={`font-mono tabular-nums text-sm font-bold shrink-0 ${
                      isAporte ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {isAporte ? '+' : '-'}
                    {formatBRL(m.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </BottomSheetModal>

      {/* Delete Goal Confirmation */}
      <BottomSheetModal
        open={Boolean(deletingGoal)}
        onClose={() => setDeletingGoal(null)}
        title="Excluir caixinha"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Deseja excluir a caixinha <strong>{deletingGoal?.name}</strong>?
          </p>
          {deletingGoal && deletingGoal.currentAmount > 0 ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
              <p className="text-xs font-medium text-amber-800">
                Esta caixinha possui {formatBRL(deletingGoal.currentAmount)} acumulados. Ao excluir, esse valor retornará automaticamente para o saldo disponível.
              </p>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setDeletingGoal(null)}
              className="min-h-[48px] rounded-xl border border-slate-200 text-sm font-medium text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={deletingBusy}
              onClick={handleDeleteGoal}
              className="min-h-[48px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-60"
            >
              {deletingBusy ? 'Excluindo...' : 'Confirmar exclusão'}
            </button>
          </div>
        </div>
      </BottomSheetModal>
    </div>
  );
}
