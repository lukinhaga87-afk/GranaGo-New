import React from 'react';

interface CurrencyInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
}

export function CurrencyInput({
  id,
  value,
  onChange,
  placeholder = '0,00',
  required = false,
  autoFocus = false,
}: CurrencyInputProps) {
  return (
    <div className="relative flex items-center">
      <span className="absolute left-4 text-sm font-semibold text-slate-500 select-none pointer-events-none">
        R$
      </span>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        autoFocus={autoFocus}
        required={required}
        value={value}
        onChange={(e) => {
          const filtered = e.target.value.replace(/[^\d.,]/g, '');
          onChange(filtered);
        }}
        placeholder={placeholder}
        className="w-full min-h-[48px] pl-11 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 font-mono tabular-nums text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B] transition-colors"
      />
    </div>
  );
}
