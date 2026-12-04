import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles, Wand2 } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';
import type {
  BankAccount,
  Category,
  CategoryKind,
  PaymentMethod,
  UserPreferences,
} from '../types/finance';
import { suggestCategoryFromDescription } from '../utils/categorySuggester';
import { parseSmartLaunchText } from '../utils/quickParser';
import { formatBRL, getTodayISO, parseCurrencyInput } from '../utils/format';
import { CurrencyInput } from './CurrencyInput';

interface QuickLaunchFormProps {
  categories: Category[];
  accounts?: BankAccount[];
  preferences: UserPreferences | null;
  initialKind?: CategoryKind;
  onSaved: () => void;
  autoFocusDescription?: boolean;
  onCancel?: () => void;
}

export function QuickLaunchForm({
  categories,
  accounts = [],
  preferences,
  initialKind = 'expense',
  onSaved,
  autoFocusDescription = false,
  onCancel,
}: QuickLaunchFormProps) {
  const { showToast } = useToast();

  const [entryMode, setEntryMode] = useState<'smart' | 'manual'>('smart');
  const [smartText, setSmartText] = useState('');

  const [kind, setKind] = useState<CategoryKind>(initialKind);
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [manualCategory, setManualCategory] = useState(false);

  const [showOptions, setShowOptions] = useState(false);
  const [date, setDate] = useState(getTodayISO());
  const [accountId, setAccountId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [isSettled, setIsSettled] = useState(true);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setKind(initialKind);
    setManualCategory(false);
  }, [initialKind]);

  useEffect(() => {
    if (preferences?.defaultPaymentMethod) {
      setPaymentMethod(preferences.defaultPaymentMethod);
    }
  }, [preferences?.defaultPaymentMethod]);

  useEffect(() => {
    if (accounts.length > 0 && !accountId) {
      const def =
        (preferences?.defaultAccountId && accounts.find((a) => a.id === preferences.defaultAccountId)?.id) ||
        accounts[0].id;
      setAccountId(def);
    }
  }, [accounts, preferences?.defaultAccountId, accountId]);

  // Apply smart text parsing in real time so user gets an editable confirmation preview
  const parsedPreview = useMemo(() => {
    if (entryMode !== 'smart' || !smartText.trim()) return null;
    return parseSmartLaunchText(smartText, categories, preferences?.defaultPaymentMethod || 'pix');
  }, [entryMode, smartText, categories, preferences?.defaultPaymentMethod]);

  useEffect(() => {
    if (entryMode !== 'smart' || !parsedPreview) return;
    setKind(parsedPreview.kind);
    setDescription(parsedPreview.description);
    setAmountStr(
      parsedPreview.amount !== null && parsedPreview.amount > 0
        ? parsedPreview.amount.toFixed(2).replace('.', ',')
        : '',
    );
    if (parsedPreview.categoryId) {
      setCategoryId(parsedPreview.categoryId);
      setManualCategory(false);
    }
    setPaymentMethod(parsedPreview.paymentMethod);
    setDate(parsedPreview.date);
  }, [entryMode, parsedPreview]);

  const kindCategories = useMemo(
    () => categories.filter((c) => c.kind === kind),
    [categories, kind],
  );

  const suggestedCategory = useMemo(
    () => suggestCategoryFromDescription(description, kind, categories),
    [description, kind, categories],
  );

  useEffect(() => {
    if (!manualCategory && suggestedCategory) {
      setCategoryId(suggestedCategory.id);
    }
  }, [suggestedCategory, manualCategory]);

  const selectedCategory =
    kindCategories.find((c) => c.id === categoryId) || suggestedCategory || kindCategories[0];

  const handleKindChange = (nextKind: CategoryKind) => {
    setKind(nextKind);
    setManualCategory(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedDesc = description.trim();
    const amount = parseCurrencyInput(amountStr);

    if (!trimmedDesc) {
      showToast('Informe a descrição do lançamento.', 'error');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Informe um valor maior que zero.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const effectiveCategoryId = selectedCategory?.id || undefined;
      const effectiveDate = date || getTodayISO();
      const effectiveAccountId = accountId || undefined;

      if (kind === 'income') {
        await apiRequest('/api/incomes', {
          method: 'POST',
          body: JSON.stringify({
            description: trimmedDesc,
            amount,
            categoryId: effectiveCategoryId,
            accountId: effectiveAccountId,
            receiveDate: effectiveDate,
            competenceDate: effectiveDate,
            status: isSettled ? 'recebido' : 'pendente',
            notes: notes.trim() || undefined,
          }),
        });
        showToast(
          `Receita "${trimmedDesc}" (${formatBRL(amount)}) salva${selectedCategory ? ` em ${selectedCategory.name}` : ''}. +5 XP`,
        );
      } else {
        await apiRequest('/api/expenses', {
          method: 'POST',
          body: JSON.stringify({
            description: trimmedDesc,
            amount,
            categoryId: effectiveCategoryId,
            accountId: effectiveAccountId,
            date: effectiveDate,
            dueDate: effectiveDate,
            paymentMethod,
            status: isSettled ? 'paga' : 'pendente',
            notes: notes.trim() || undefined,
          }),
        });
        showToast(
          `Despesa "${trimmedDesc}" (${formatBRL(amount)}) salva${selectedCategory ? ` em ${selectedCategory.name}` : ''}. +5 XP`,
        );
      }

      setSmartText('');
      setDescription('');
      setAmountStr('');
      setManualCategory(false);
      setDate(getTodayISO());
      setIsSettled(true);
      setNotes('');
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao registrar lançamento.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const quickExamples = [
    'R$ 20,00 Padaria',
    'R$ 1.300,00 Aluguel',
    'R$ 150,00 Combustível',
    'R$ 4.500,00 Salário',
  ];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Mode Switch: Texto Inteligente vs Manual */}
      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
        <button
          type="button"
          onClick={() => setEntryMode('smart')}
          className={`min-h-[42px] px-3 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            entryMode === 'smart'
              ? 'bg-[#0B3B2B] text-white shadow-sm'
              : 'text-slate-600 hover:text-[#0B3B2B]'
          }`}
        >
          <Wand2 className="w-4 h-4 text-[#F59E0B]" />
          <span>Texto rápido</span>
        </button>
        <button
          type="button"
          onClick={() => setEntryMode('manual')}
          className={`min-h-[42px] px-3 rounded-lg text-xs sm:text-sm font-bold transition-colors whitespace-nowrap ${
            entryMode === 'manual'
              ? 'bg-white text-[#0B3B2B] shadow-sm'
              : 'text-slate-600 hover:text-[#0B3B2B]'
          }`}
        >
          Lançamento manual
        </button>
      </div>

      {entryMode === 'smart' ? (
        <div className="space-y-3">
          <div>
            <label htmlFor="ql-smart-input" className="block text-sm font-semibold text-[#0B3B2B] mb-1.5">
              Digite valor e descrição em uma frase
            </label>
            <input
              id="ql-smart-input"
              type="text"
              autoFocus={autoFocusDescription}
              value={smartText}
              onChange={(e) => setSmartText(e.target.value)}
              placeholder="Ex: R$ 20,00 Padaria ou R$ 4.500,00 Salário"
              className="w-full min-h-[52px] px-4 rounded-xl border-2 border-emerald-200 bg-[#ECFDF5]/40 text-slate-900 text-base font-medium focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
            />
            <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-slate-500">
              <span>Testar:</span>
              {quickExamples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setSmartText(ex)}
                  className="font-semibold text-[#14532D] hover:underline"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          {/* Editable Confirmation Preview */}
          {smartText.trim() ? (
            <div className="rounded-2xl border border-emerald-200 bg-white p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#16A34A] inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Conferência editável
                </span>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleKindChange('expense')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                      kind === 'expense' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                    }`}
                  >
                    Despesa
                  </button>
                  <button
                    type="button"
                    onClick={() => handleKindChange('income')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                      kind === 'income' ? 'bg-[#16A34A] text-white' : 'text-slate-600'
                    }`}
                  >
                    Receita
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-7">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Descrição</label>
                  <input
                    type="text"
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm font-medium"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Valor</label>
                  <CurrencyInput value={amountStr} onChange={setAmountStr} required />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Categoria sugerida</label>
                  <select
                    value={selectedCategory?.id || ''}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setManualCategory(true);
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B]"
                  >
                    {kindCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Data</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          {/* Segmented Type Selector */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl min-h-[50px]">
            <button
              type="button"
              onClick={() => handleKindChange('expense')}
              className={`min-h-[42px] rounded-lg text-sm font-bold transition-colors ${
                kind === 'expense'
                  ? 'bg-[#0B3B2B] text-white'
                  : 'text-slate-600 hover:text-[#0B3B2B]'
              }`}
            >
              Despesa
            </button>
            <button
              type="button"
              onClick={() => handleKindChange('income')}
              className={`min-h-[42px] rounded-lg text-sm font-bold transition-colors ${
                kind === 'income'
                  ? 'bg-[#16A34A] text-white'
                  : 'text-slate-600 hover:text-[#0B3B2B]'
              }`}
            >
              Receita
            </button>
          </div>

          {/* Description + Value */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-7">
              <label htmlFor="ql-description" className="block text-sm font-medium text-slate-700 mb-1.5">
                Descrição
              </label>
              <input
                id="ql-description"
                type="text"
                required
                autoFocus={autoFocusDescription}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  kind === 'expense'
                    ? 'Ex: Padaria, Mercado, Aluguel, Combustível...'
                    : 'Ex: Salário, Freelance, Reembolso...'
                }
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-base focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#0B3B2B]"
              />
            </div>

            <div className="sm:col-span-5">
              <label htmlFor="ql-amount" className="block text-sm font-medium text-slate-700 mb-1.5">
                Valor
              </label>
              <CurrencyInput id="ql-amount" required value={amountStr} onChange={setAmountStr} />
            </div>
          </div>

          {/* Smart Category Suggestion + Manual Override */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-[#16A34A] shrink-0" />
              <span className="text-xs text-slate-600">
                {manualCategory ? 'Categoria selecionada:' : 'Sugestão automática:'}
              </span>
            </div>
            <select
              aria-label="Categoria"
              value={selectedCategory?.id || ''}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setManualCategory(true);
              }}
              className="min-h-[38px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0B3B2B]"
            >
              {kindCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {/* Optional Details Toggle */}
      <div>
        <button
          type="button"
          onClick={() => setShowOptions((prev) => !prev)}
          className="min-h-[40px] px-1 text-xs font-semibold text-slate-600 hover:text-[#0B3B2B] inline-flex items-center gap-1.5"
        >
          {showOptions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          <span>
            {showOptions
              ? 'Ocultar opções adicionais'
              : `Conta, pagamento e observações · ${isSettled ? (kind === 'income' ? 'Recebido' : 'Paga') : 'Pendente'}`}
          </span>
        </button>

        {showOptions ? (
          <div className="mt-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {accounts.length > 0 ? (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Conta utilizada</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.institution})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Data</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              />
            </div>

            {kind === 'expense' ? (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Forma de pagamento</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  <option value="pix">Pix</option>
                  <option value="debito">Débito</option>
                  <option value="boleto">Boleto</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="transferencia">Transferência</option>
                </select>
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Situação</label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-white border border-slate-200 rounded-xl min-h-[44px]">
                <button
                  type="button"
                  onClick={() => setIsSettled(true)}
                  className={`rounded-lg text-xs font-semibold transition-colors ${
                    isSettled ? 'bg-[#16A34A] text-white' : 'text-slate-600'
                  }`}
                >
                  {kind === 'income' ? 'Recebido' : 'Paga'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsSettled(false)}
                  className={`rounded-lg text-xs font-semibold transition-colors ${
                    !isSettled ? 'bg-[#0B3B2B] text-white' : 'text-slate-600'
                  }`}
                >
                  Pendente
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Observações (opcional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detalhes adicionais..."
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Submit */}
      <div className="flex items-center gap-2.5 pt-1">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[50px] px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50"
          >
            Cancelar
          </button>
        ) : null}
        <button
          type="submit"
          disabled={submitting}
          className={`flex-1 min-h-[50px] rounded-xl font-bold text-base transition-colors disabled:opacity-60 ${
            kind === 'income'
              ? 'bg-[#16A34A] text-white hover:bg-[#15803D]'
              : 'bg-[#0B3B2B] text-white hover:bg-[#14532D]'
          }`}
        >
          {submitting ? 'Salvando...' : kind === 'income' ? 'Confirmar e salvar receita' : 'Confirmar e salvar despesa'}
        </button>
      </div>
    </form>
  );
}
