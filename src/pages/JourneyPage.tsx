import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Flame,
  Lock,
  Plus,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import type { ChallengeType, GamificationSummary } from '../types/finance';
import { formatDateBR } from '../utils/format';
import { MascotTurtle } from '../components/MascotTurtle';
import { BottomSheetModal } from '../components/BottomSheetModal';

interface JourneyPageProps {
  refreshKey: number;
  onGamificationChanged?: () => void;
}

const CHALLENGE_TYPE_LABELS: Record<ChallengeType, string> = {
  savings: 'Economia acumulada (R$)',
  reserve: 'Reserva de emergência (R$)',
  streak: 'Dias ativos de registro',
  spending_cap: 'Limite mensal sob controle',
  no_debt: 'Contas e faturas em dia',
  custom_manual: 'Objetivo pessoal manual',
};

export function JourneyPage({ refreshKey, onGamificationChanged }: JourneyPageProps) {
  const { showToast } = useToast();
  const [summary, setSummary] = useState<GamificationSummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Create personal challenge modal
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [challengeType, setChallengeType] = useState<ChallengeType>('custom_manual');
  const [targetValue, setTargetValue] = useState('1');
  const [rewardXp, setRewardXp] = useState('60');
  const [deadline, setDeadline] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadJourney = useCallback(async () => {
    try {
      const data = await apiRequest<GamificationSummary>('/api/gamification');
      setSummary(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao carregar Jornada Grana GO.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadJourney();
  }, [loadJourney, refreshKey]);

  const handleCreateChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      showToast('Informe um título com pelo menos 3 caracteres.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/gamification/challenges', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          challengeType,
          targetValue: Math.max(1, Number(targetValue) || 1),
          rewardXp: Math.min(200, Math.max(20, Number(rewardXp) || 60)),
          deadline: deadline || null,
        }),
      });
      showToast('Desafio pessoal criado!');
      setModalOpen(false);
      setTitle('');
      setDescription('');
      setChallengeType('custom_manual');
      setTargetValue('1');
      setRewardXp('60');
      setDeadline('');
      await loadJourney();
      onGamificationChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao criar desafio.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteManual = async (id: string) => {
    setBusyId(id);
    try {
      const updated = await apiRequest<GamificationSummary>(`/api/gamification/challenges/${id}/complete`, {
        method: 'POST',
      });
      setSummary(updated);
      showToast('Desafio concluído! XP creditado na sua jornada.');
      onGamificationChanged?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao concluir desafio.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteChallenge = async (id: string) => {
    setBusyId(id);
    try {
      await apiRequest(`/api/gamification/challenges/${id}`, { method: 'DELETE' });
      showToast('Desafio removido.');
      await loadJourney();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao remover desafio.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !summary) {
    return (
      <div className="space-y-4">
        <div className="h-52 rounded-2xl bg-slate-200 animate-pulse" />
        <div className="h-40 rounded-2xl bg-slate-200 animate-pulse" />
      </div>
    );
  }

  if (!summary) return null;

  const xpToNext = summary.nextLevel
    ? Math.max(0, summary.nextLevel.minXp - summary.totalXp)
    : 0;

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">
            Jornada Grana GO
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Sua evolução financeira com o mascote Casco, XP por hábitos saudáveis, desafios e medalhas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="min-h-[46px] px-4 py-2 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4 text-[#D4AF37]" />
          Novo desafio pessoal
        </button>
      </div>

      {/* Hero Card with 3D Turtle Mascot */}
      <section className="bg-gradient-to-br from-[#052e16] via-[#0B3B2B] to-[#14532D] text-white rounded-3xl p-5 sm:p-7 border border-[#D4AF37]/30 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 text-center sm:text-left">
            <MascotTurtle level={summary.currentLevel.level} size="lg" />
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#D4AF37]/20 border border-[#D4AF37]/40 text-[#FDE68A] text-xs font-bold">
                <Trophy className="w-3.5 h-3.5" />
                <span>Nível {summary.currentLevel.level} · {summary.currentLevel.name}</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                {summary.currentLevel.badgeTitle}
              </h2>
              <p className="text-sm text-emerald-100/90 max-w-lg">
                {summary.currentLevel.description}
              </p>

              <div className="pt-2 flex flex-wrap items-center justify-center sm:justify-start gap-4 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-bold text-[#FDE68A]">
                  <Zap className="w-4 h-4 text-[#D4AF37]" />
                  {summary.totalXp} XP acumulados
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-semibold text-emerald-200">
                  <Flame className="w-4 h-4 text-amber-400" />
                  {summary.streakDays} {summary.streakDays === 1 ? 'dia ativo' : 'dias ativos'}
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-semibold text-emerald-200">
                  <Award className="w-4 h-4 text-[#22C55E]" />
                  {summary.badgesUnlockedCount}/{summary.totalBadgesCount} medalhas
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* XP Bar */}
        <div className="mt-6 pt-5 border-t border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
            <span className="font-semibold text-emerald-100">
              {summary.nextLevel
                ? `Próximo nível: ${summary.nextLevel.name} (${summary.nextLevel.minXp} XP)`
                : 'Nível máximo alcançado — Mestre Financeiro!'}
            </span>
            <span className="font-mono tabular-nums font-bold text-[#FDE68A]">
              {summary.nextLevel
                ? `Faltam ${xpToNext} XP · ${summary.progressPercent}%`
                : '100% completo'}
            </span>
          </div>
          <div className="h-3.5 w-full bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#22C55E] via-[#D4AF37] to-[#F59E0B] rounded-full transition-all duration-500"
              style={{ width: `${Math.max(4, summary.progressPercent)}%` }}
            />
          </div>
        </div>

        {/* Mascot Contextual Message */}
        <div className="mt-5 rounded-2xl bg-white/10 border border-white/15 p-4 flex items-start gap-3">
          <Sparkles className="w-5 h-5 text-[#D4AF37] shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm">
            <p className="font-bold text-white">{summary.mascotMessage.title}</p>
            <p className="text-emerald-100/90 mt-0.5">{summary.mascotMessage.message}</p>
          </div>
        </div>
      </section>

      {/* 5-Level Evolution Roadmap */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B3B2B]">Trilha de Evolução (5 Níveis)</h2>
          <p className="text-xs text-slate-500">
            Cada lançamento consistente, conta quitada, meta alcançada e leitura de comprovante aproxima o Casco do próximo estágio.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {summary.levels.map((lvl) => {
            const isCurrent = summary.currentLevel.level === lvl.level;
            const isUnlocked = summary.totalXp >= lvl.minXp;
            return (
              <div
                key={lvl.level}
                className={`rounded-2xl border p-4 flex flex-col justify-between transition-all ${
                  isCurrent
                    ? 'bg-emerald-50 border-[#16A34A] ring-2 ring-[#16A34A]/20'
                    : isUnlocked
                    ? 'bg-white border-emerald-200'
                    : 'bg-slate-50 border-slate-200 opacity-75'
                }`}
              >
                <div className="flex items-center gap-3">
                  <MascotTurtle level={lvl.level} size="xs" animated={isCurrent} />
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold text-[#14532D] block">
                      Nível {lvl.level} {isCurrent ? '· Atual' : isUnlocked ? '· Liberado' : ''}
                    </span>
                    <p className="font-display font-bold text-sm text-[#0B3B2B] truncate">{lvl.name}</p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 mt-3 leading-relaxed">{lvl.description}</p>
                <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="font-bold text-[#0B3B2B]">{lvl.minXp} XP</span>
                  {isUnlocked ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Challenges Section */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#0B3B2B]">Desafios da Jornada</h2>
            <p className="text-xs text-slate-500">
              Desafios automáticos são validados pelas suas movimentações reais; desafios pessoais podem ser concluídos quando você cumprir a meta.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Criar desafio
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {summary.challenges.map((ch) => {
            const isCompleted = ch.status === 'completed';
            return (
              <div
                key={ch.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                  isCompleted ? 'bg-emerald-50/70 border-emerald-200' : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Target className={`w-4 h-4 shrink-0 ${isCompleted ? 'text-[#16A34A]' : 'text-[#0B3B2B]'}`} />
                      <h3 className="font-display font-bold text-sm text-[#0B3B2B] truncate">{ch.title}</h3>
                    </div>
                    {ch.description ? (
                      <p className="text-xs text-slate-600 mt-1">{ch.description}</p>
                    ) : null}
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      <span>{CHALLENGE_TYPE_LABELS[ch.challengeType] || 'Desafio'}</span>
                      {ch.deadline ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>Até {formatDateBR(ch.deadline)}</span>
                        </>
                      ) : null}
                    </p>
                  </div>

                  <span className="px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] font-mono tabular-nums text-xs font-bold shrink-0">
                    +{ch.rewardXp} XP
                  </span>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-500">
                      {isCompleted ? 'Concluído' : 'Em progresso'}
                    </span>
                    <span className="font-mono tabular-nums font-bold text-[#0B3B2B]">
                      {ch.progressPercent}%
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isCompleted ? 'bg-[#16A34A]' : 'bg-[#0B3B2B]'
                      }`}
                      style={{ width: `${Math.min(100, ch.progressPercent)}%` }}
                    />
                  </div>
                </div>

                {ch.isCustom ? (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    {!isCompleted && ch.challengeType === 'custom_manual' ? (
                      <button
                        type="button"
                        disabled={busyId === ch.id}
                        onClick={() => handleCompleteManual(ch.id)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Concluir
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busyId === ch.id}
                      onClick={() => handleDeleteChallenge(ch.id)}
                      aria-label="Excluir desafio"
                      className="min-h-[38px] px-3 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Excluir
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Badges / Medalhas */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#0B3B2B]">Medalhas e Conquistas</h2>
            <p className="text-xs text-slate-500">
              {summary.badgesUnlockedCount} de {summary.totalBadgesCount} medalhas conquistadas
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {summary.badges.map((badge) => (
            <div
              key={badge.code}
              className={`rounded-2xl border p-4 flex items-start gap-3 transition-colors ${
                badge.unlocked
                  ? 'bg-gradient-to-br from-emerald-50 to-amber-50/40 border-[#D4AF37]/40'
                  : 'bg-slate-50 border-slate-200 opacity-75'
              }`}
            >
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  badge.unlocked
                    ? 'bg-[#0B3B2B] text-[#D4AF37]'
                    : 'bg-slate-200 text-slate-400'
                }`}
              >
                {badge.unlocked ? <Award className="w-5 h-5" /> : <Lock className="w-4 h-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display font-bold text-sm text-[#0B3B2B] truncate">{badge.name}</p>
                  <span className="font-mono tabular-nums text-[11px] font-bold text-[#92400E] shrink-0">
                    +{badge.xpReward} XP
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{badge.description}</p>
                {badge.unlocked && badge.unlockedAt ? (
                  <p className="text-[11px] font-semibold text-[#16A34A] mt-1.5">
                    Conquistada em {formatDateBR(badge.unlockedAt.slice(0, 10))}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400 mt-1.5">Bloqueada</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* XP Ledger History */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B3B2B]">Histórico recente de XP</h2>
          <p className="text-xs text-slate-500">
            Registro auditável com limite diário anti-duplicidade para recompensar consistência real.
          </p>
        </div>

        {summary.recentXpEvents.length === 0 ? (
          <p className="text-sm text-slate-500 py-4">
            Registre seu primeiro lançamento ou comprovante para começar a somar XP!
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {summary.recentXpEvents.map((ev) => (
              <div key={ev.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0B3B2B] truncate">{ev.description}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {formatDateBR(ev.createdAt.slice(0, 10))}
                  </p>
                </div>
                <span className="font-mono tabular-nums text-sm font-bold text-[#16A34A] shrink-0">
                  +{ev.xpAmount} XP
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Create Personal Challenge Modal */}
      <BottomSheetModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Novo desafio pessoal"
        subtitle="Defina um compromisso financeiro para ganhar XP ao concluir."
      >
        <form onSubmit={handleCreateChallenge} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Título do desafio</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex: Passar a semana sem pedir delivery"
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Tipo de acompanhamento</label>
            <select
              value={challengeType}
              onChange={(e) => setChallengeType(e.target.value as ChallengeType)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
            >
              <option value="custom_manual">Objetivo pessoal manual (marcar ao concluir)</option>
              <option value="savings">Economia acumulada em caixinhas (automático)</option>
              <option value="reserve">Reserva de emergência (automático)</option>
              <option value="streak">Dias ativos de registro (automático)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {challengeType === 'savings' || challengeType === 'reserve'
                  ? 'Meta em R$'
                  : challengeType === 'streak'
                  ? 'Quantidade de dias'
                  : 'Meta numérica'}
              </label>
              <input
                type="number"
                min={1}
                required
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Recompensa (XP)</label>
              <input
                type="number"
                min={20}
                max={200}
                required
                value={rewardXp}
                onChange={(e) => setRewardXp(e.target.value)}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Prazo (opcional)</label>
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição (opcional)</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detalhes ou regra do seu desafio"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[50px] rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-base disabled:opacity-60"
          >
            {submitting ? 'Criando...' : 'Criar desafio'}
          </button>
        </form>
      </BottomSheetModal>
    </div>
  );
}
