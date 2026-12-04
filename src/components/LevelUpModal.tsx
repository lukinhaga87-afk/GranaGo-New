import React from 'react';
import { Sparkles, ArrowRight } from 'lucide-react';
import { BottomSheetModal } from './BottomSheetModal';
import { MascotTurtle } from './MascotTurtle';
import type { LevelDefinition } from '../types/finance';

interface LevelUpModalProps {
  open: boolean;
  level: LevelDefinition | null;
  totalXp: number;
  onClose: () => void;
  onGoJourney?: () => void;
}

export function LevelUpModal({ open, level, totalXp, onClose, onGoJourney }: LevelUpModalProps) {
  if (!level) return null;

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title="Evolução desbloqueada!"
      subtitle="GRANA GO · Sua grana. Sua evolução."
    >
      <div className="text-center space-y-4 py-2 animate-grana-pop">
        <div className="flex justify-center">
          <MascotTurtle level={level.level} size="lg" />
        </div>

        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[#D4AF37] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Nível {level.level} alcançado</span>
          </p>
          <h3 className="text-2xl font-extrabold text-[#0B3B2B]">{level.name}</h3>
          <p className="text-sm text-slate-600 max-w-sm mx-auto">{level.description}</p>
        </div>

        <div className="rounded-2xl bg-[#ECFDF5] border border-emerald-200 p-3.5 flex items-center justify-around">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-500 block">Experiência total</span>
            <span className="text-lg font-extrabold text-[#0B3B2B] font-mono tabular-nums">{totalXp} XP</span>
          </div>
          <div className="h-8 w-px bg-emerald-200" />
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-500 block">Título</span>
            <span className="text-sm font-bold text-[#14532D]">{level.badgeTitle}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          {onGoJourney ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoJourney();
              }}
              className="min-h-[48px] px-4 rounded-xl border border-[#14532D]/25 text-[#0B3B2B] font-semibold text-sm inline-flex items-center justify-center gap-2 hover:bg-[#ECFDF5] transition-colors"
            >
              <span>Ver Jornada</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] px-4 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm hover:bg-[#14532D] transition-colors sm:col-span-1"
          >
            Continuar evolução
          </button>
        </div>
      </div>
    </BottomSheetModal>
  );
}
