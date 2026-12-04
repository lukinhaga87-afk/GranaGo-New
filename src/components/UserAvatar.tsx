import React, { useState } from 'react';
import { Check } from 'lucide-react';
import type { AvatarGender, AvatarId } from '../types/finance';
import cascoImg from '../assets/images/avatar_casco_turtle_1796390065123.jpg';
import leiaImg from '../assets/images/avatar_leia_whale_1796390066362.jpg';

export interface AvatarOptionMeta {
  gender: AvatarGender;
  id: AvatarId;
  genderLabel: string;
  name: string;
  species: string;
  image: string;
  alt: string;
  accentRing: string;
  accentBg: string;
  accentText: string;
  cardBorderSelected: string;
  cardBgSelected: string;
  checkBg: string;
  tagClass: string;
}

export const AVATAR_OPTIONS: AvatarOptionMeta[] = [
  {
    gender: 'male',
    id: 'casco',
    genderLabel: 'Masculino',
    name: 'Casco',
    species: 'Tartaruga',
    image: cascoImg,
    alt: 'Casco — avatar masculino de tartaruga 3D do Grana GO',
    accentRing: 'ring-emerald-300/80 border-emerald-400',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-700',
    cardBorderSelected: 'border-emerald-500 ring-2 ring-emerald-500/25 shadow-md shadow-emerald-500/10',
    cardBgSelected: 'bg-gradient-to-b from-emerald-50/90 to-white',
    checkBg: 'bg-emerald-600 text-white',
    tagClass: 'bg-emerald-100/90 text-emerald-800',
  },
  {
    gender: 'female',
    id: 'leia',
    genderLabel: 'Feminino',
    name: 'Leia',
    species: 'Baleia',
    image: leiaImg,
    alt: 'Leia — avatar feminino de baleia 3D do Grana GO',
    accentRing: 'ring-pink-300/80 border-sky-300',
    accentBg: 'bg-gradient-to-br from-sky-50 to-pink-50',
    accentText: 'text-pink-700',
    cardBorderSelected: 'border-pink-400 ring-2 ring-pink-400/25 shadow-md shadow-pink-400/15',
    cardBgSelected: 'bg-gradient-to-b from-sky-50/80 via-pink-50/50 to-white',
    checkBg: 'bg-gradient-to-r from-sky-500 to-pink-500 text-white',
    tagClass: 'bg-pink-100/90 text-pink-800',
  },
];

export const AVATAR_BY_ID: Record<AvatarId, AvatarOptionMeta> = {
  casco: AVATAR_OPTIONS[0],
  leia: AVATAR_OPTIONS[1],
};

export function resolveAvatarMeta(
  avatarId?: AvatarId | null,
  avatarGender?: AvatarGender | null
): AvatarOptionMeta {
  if (avatarId === 'leia' || avatarGender === 'female') {
    return AVATAR_BY_ID.leia;
  }
  return AVATAR_BY_ID.casco;
}

export function avatarGenderToId(gender: AvatarGender): AvatarId {
  return gender === 'female' ? 'leia' : 'casco';
}

interface UserAvatarProps {
  avatarId?: AvatarId | null;
  avatarGender?: AvatarGender | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showRing?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-8 h-8 rounded-xl',
  sm: 'w-10 h-10 rounded-xl',
  md: 'w-12 h-12 rounded-2xl',
  lg: 'w-16 h-16 rounded-2xl',
  xl: 'w-24 h-24 rounded-3xl',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  avatarId,
  avatarGender,
  size = 'md',
  showRing = true,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const meta = resolveAvatarMeta(avatarId, avatarGender);

  return (
    <div
      className={`relative shrink-0 overflow-hidden ${SIZE_CLASSES[size]} ${meta.accentBg} ${
        showRing ? `border-2 ${meta.accentRing} shadow-sm` : 'border border-slate-200/80'
      } ${className}`}
      title={`${meta.name} — ${meta.species}`}
    >
      {!imgError ? (
        <img
          src={meta.image}
          alt={meta.alt}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover select-none"
        />
      ) : (
        <div
          className={`w-full h-full flex items-center justify-center font-bold text-sm ${meta.accentText}`}
        >
          {meta.name.charAt(0)}
        </div>
      )}
    </div>
  );
};

interface AvatarSelectorCardsProps {
  selected: AvatarGender | null;
  onSelect: (gender: AvatarGender) => void;
  disabled?: boolean;
  compact?: boolean;
}

export const AvatarSelectorCards: React.FC<AvatarSelectorCardsProps> = ({
  selected,
  onSelect,
  disabled = false,
  compact = false,
}) => {
  return (
    <div
      role="radiogroup"
      aria-label="Escolha seu avatar"
      className={`grid grid-cols-1 sm:grid-cols-2 ${compact ? 'gap-3' : 'gap-4'}`}
    >
      {AVATAR_OPTIONS.map((option) => {
        const isSelected = selected === option.gender;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            disabled={disabled}
            onClick={() => onSelect(option.gender)}
            className={`group relative flex flex-col items-center text-center rounded-2xl border-2 transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
              compact ? 'p-3.5' : 'p-4'
            } ${
              isSelected
                ? `${option.cardBorderSelected} ${option.cardBgSelected}`
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
            }`}
          >
            {/* Selection indicator */}
            <div
              className={`absolute top-3 right-3 w-6 h-6 rounded-full flex items-center justify-center transition-all duration-200 ${
                isSelected
                  ? `${option.checkBg} scale-100 shadow-sm`
                  : 'border-2 border-slate-200 bg-white text-transparent scale-95 group-hover:border-slate-300'
              }`}
              aria-hidden="true"
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </div>

            {/* Avatar 3D Portrait */}
            <div
              className={`w-full max-w-[144px] aspect-square rounded-2xl overflow-hidden border-2 transition-transform duration-200 ${
                isSelected ? 'scale-[1.02]' : 'group-hover:scale-[1.01]'
              } ${
                option.id === 'casco'
                  ? 'border-emerald-200/80 bg-emerald-50/70'
                  : 'border-pink-200/80 bg-gradient-to-br from-sky-50 to-pink-50'
              }`}
            >
              <img
                src={option.image}
                alt={option.alt}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover select-none"
              />
            </div>

            {/* Card labels */}
            <div className="mt-3.5 w-full space-y-1">
              <div className="flex items-center justify-center">
                <span
                  className={`inline-block text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-md ${option.tagClass}`}
                >
                  {option.genderLabel}
                </span>
              </div>
              <p className="text-lg font-extrabold text-slate-900 tracking-tight leading-snug">
                {option.name}
              </p>
              <p className="text-xs font-medium text-slate-500">{option.species}</p>
            </div>
          </button>
        );
      })}
    </div>
  );
};
