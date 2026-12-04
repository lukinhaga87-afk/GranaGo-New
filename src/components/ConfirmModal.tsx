import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { BottomSheetModal } from './BottomSheetModal';

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  message: string;
  confirmLabel?: string;
  loading?: boolean;
  danger?: boolean;
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Excluir',
  loading = false,
  danger = true,
}: ConfirmModalProps) {
  return (
    <BottomSheetModal open={open} onClose={onClose} title={title}>
      <div className="flex items-start gap-3.5">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            danger ? 'bg-red-50 text-red-600' : 'bg-[#0B3B2B]/10 text-[#0B3B2B]'
          }`}
        >
          <AlertTriangle className="w-5 h-5" />
        </div>
        <p className="text-sm text-slate-600 leading-relaxed pt-1">{message}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 mt-6">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-medium text-sm hover:bg-slate-50 transition-colors"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={loading}
          className={`min-h-[48px] px-4 py-2.5 rounded-xl font-semibold text-sm text-white transition-colors disabled:opacity-60 ${
            danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#0B3B2B] hover:bg-[#14532D]'
          }`}
        >
          {loading ? 'Processando...' : confirmLabel}
        </button>
      </div>
    </BottomSheetModal>
  );
}
