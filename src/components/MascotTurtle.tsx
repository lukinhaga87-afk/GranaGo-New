import React, { useState } from 'react';
import { Sparkles, AlertTriangle, CheckCircle2, Trophy } from 'lucide-react';
import type { AvatarId, MascotMessage } from '../types/finance';
import { useAuth } from '../context/AuthContext';
import { AVATAR_BY_ID } from './UserAvatar';
import lvl2Img from '../assets/images/mascot_turtle_lvl2_1794914220731.jpg';
import lvl3Img from '../assets/images/mascot_turtle_lvl3_1794914222510.jpg';
import lvl4Img from '../assets/images/mascot_turtle_lvl4_1794914222463.jpg';
import lvl5Img from '../assets/images/mascot_turtle_lvl5_1794914222137.jpg';

const CASCO_LEVEL_IMAGES: Record<number, string> = {
  1: AVATAR_BY_ID.casco.image,
  2: lvl2Img,
  3: lvl3Img,
  4: lvl4Img,
  5: lvl5Img,
};

const LEVEL_NAMES: Record<number, string> = {
  1: 'Iniciante Financeiro',
  2: 'Organizado',
  3: 'Estrategista',
  4: 'Investidor',
  5: 'Mestre Financeiro',
};

interface MascotTurtleProps {
  level: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  speech?: MascotMessage | null;
  animated?: boolean;
  avatarId?: AvatarId | null;
  className?: string;
}

export function MascotTurtle({
  level,
  size = 'md',
  speech = null,
  animated = true,
  avatarId,
  className = '',
}: MascotTurtleProps) {
  const { user } = useAuth();
  const [imgError, setImgError] = useState(false);
  const safeLevel = Math.min(5, Math.max(1, Math.round(level || 1)));
  const effectiveAvatarId: AvatarId =
    avatarId ?? (user?.avatarId === 'leia' || user?.avatarGender === 'female' ? 'leia' : 'casco');
  const isLeia = effectiveAvatarId === 'leia';
  const src = isLeia ? AVATAR_BY_ID.leia.image : CASCO_LEVEL_IMAGES[safeLevel] || AVATAR_BY_ID.casco.image;
  const levelName = LEVEL_NAMES[safeLevel] || 'Iniciante Financeiro';
  const characterName = isLeia ? 'Leia' : 'Casco';

  const sizeClass =
    size === 'xs'
      ? 'w-11 h-11 rounded-xl'
      : size === 'sm'
      ? 'w-16 h-16 rounded-2xl'
      : size === 'lg'
      ? 'w-32 h-32 sm:w-36 sm:h-36 rounded-3xl'
      : 'w-20 h-20 sm:w-24 sm:h-24 rounded-2xl';

  const toneStyles =
    speech?.tone === 'warning'
      ? 'bg-amber-50 border-amber-200 text-amber-950'
      : speech?.tone === 'milestone'
      ? 'bg-[#FEF3C7]/70 border-[#D4AF37]/40 text-[#0B3B2B]'
      : speech?.tone === 'positive'
      ? 'bg-emerald-50 border-emerald-200 text-[#0B3B2B]'
      : 'bg-slate-50 border-slate-200 text-slate-800';

  const ToneIcon =
    speech?.tone === 'warning'
      ? AlertTriangle
      : speech?.tone === 'milestone'
      ? Trophy
      : speech?.tone === 'positive'
      ? CheckCircle2
      : Sparkles;

  const avatar = (
    <div
      className={`relative shrink-0 overflow-hidden border-2 shadow-md ${
        isLeia
          ? 'border-pink-300/80 bg-gradient-to-br from-sky-50 to-pink-50'
          : 'border-[#D4AF37]/50 bg-[#0B3B2B]'
      } ${sizeClass} ${animated ? 'animate-grana-float' : ''}`}
    >
      {!imgError ? (
        <img
          src={src}
          alt={`Avatar ${characterName} Grana GO — Nível ${safeLevel} (${levelName})`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div
          className={`w-full h-full flex items-center justify-center font-bold text-base ${
            isLeia ? 'text-pink-700' : 'text-emerald-200'
          }`}
        >
          {characterName.charAt(0)}
        </div>
      )}
      {size !== 'xs' ? (
        <span
          className={`absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold tracking-tight border tabular-nums ${
            isLeia
              ? 'bg-slate-900/80 text-pink-200 border-pink-300/50'
              : 'bg-[#0B3B2B]/90 text-[#F59E0B] border-[#D4AF37]/40'
          }`}
        >
          Nv.{safeLevel}
        </span>
      ) : null}
    </div>
  );

  if (!speech) {
    return <div className={`inline-flex items-center justify-center ${className}`}>{avatar}</div>;
  }

  return (
    <div className={`flex items-start gap-3 ${className}`}>
      {avatar}
      <div className={`flex-1 rounded-2xl border p-3 text-xs leading-relaxed ${toneStyles}`}>
        <div className="flex items-center gap-1.5 font-bold mb-0.5">
          <ToneIcon className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
          <span>{speech.title}</span>
        </div>
        <p className="opacity-90">{speech.message}</p>
      </div>
    </div>
  );
}
