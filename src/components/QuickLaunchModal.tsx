import React from 'react';
import type { BankAccount, Category, CategoryKind, UserPreferences } from '../types/finance';
import { BottomSheetModal } from './BottomSheetModal';
import { QuickLaunchForm } from './QuickLaunchForm';

interface QuickLaunchModalProps {
  open: boolean;
  initialKind: CategoryKind;
  categories: Category[];
  accounts?: BankAccount[];
  preferences: UserPreferences | null;
  onClose: () => void;
  onSaved: () => void;
}

export function QuickLaunchModal({
  open,
  initialKind,
  categories,
  accounts = [],
  preferences,
  onClose,
  onSaved,
}: QuickLaunchModalProps) {
  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title={initialKind === 'income' ? 'Nova receita rápida' : 'Nova despesa rápida'}
      subtitle="Digite direto em uma linha (ex: R$ 20,00 Padaria) ou use o formulário manual."
    >
      <QuickLaunchForm
        categories={categories}
        accounts={accounts}
        preferences={preferences}
        initialKind={initialKind}
        autoFocusDescription
        onCancel={onClose}
        onSaved={() => {
          onSaved();
          onClose();
        }}
      />
    </BottomSheetModal>
  );
}
