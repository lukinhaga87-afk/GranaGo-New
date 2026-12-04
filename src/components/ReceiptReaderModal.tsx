import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FilePenLine,
  FileUp,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { BottomSheetModal } from './BottomSheetModal';
import { CurrencyInput } from './CurrencyInput';
import { ApiError, apiRequest, fetchAuthorizedBlob } from '../services/api';
import { useToast } from '../context/ToastContext';
import type {
  BankAccount,
  Category,
  CategoryKind,
  PaymentMethod,
  ReceiptAnalysisResult,
  ReceiptDraftRecord,
  ReceiptDuplicateMatch,
  ReceiptLineItem,
  ReceiptOperationType,
  UserPreferences,
} from '../types/finance';
import { formatBRL, formatDateBR, getTodayISO, parseCurrencyInput, receiptOperationLabel } from '../utils/format';
import { suggestCategoryFromDescription } from '../utils/categorySuggester';

interface ReceiptReaderModalProps {
  open: boolean;
  initialDraft?: ReceiptDraftRecord | null;
  onClose: () => void;
  onSaved: () => void;
  categories: Category[];
  accounts?: BankAccount[];
  preferences: UserPreferences | null;
}

type ReaderStep = 'upload' | 'analyzing' | 'ocr_error' | 'review';

interface PreparedFile {
  fileName: string;
  mimeType: string;
  dataBase64?: string;
  previewUrl: string | null;
  isObjectUrl?: boolean;
}

const MAX_BYTES = 10 * 1024 * 1024;
const ANALYZE_TIMEOUT_MS = 65_000;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

async function prepareReceiptFile(file: File): Promise<PreparedFile> {
  const rawMime = (file.type || '').toLowerCase();
  const isPdf = rawMime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isImage =
    rawMime.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name);

  if (!isPdf && !isImage) {
    throw new Error('Formato não suportado. Envie foto, JPG, PNG, WebP ou PDF.');
  }

  if (file.size > MAX_BYTES && isPdf) {
    throw new Error('O arquivo PDF excede o limite de 10 MB.');
  }

  const dataUrl = await readFileAsDataUrl(file);

  if (isPdf) {
    return {
      fileName: file.name || 'comprovante.pdf',
      mimeType: 'application/pdf',
      dataBase64: dataUrl,
      previewUrl: null,
    };
  }

  if (file.size > 2.4 * 1024 * 1024) {
    const compressedUrl = await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1800;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.onerror = () => reject(new Error('Não foi possível processar a imagem.'));
      img.src = dataUrl;
    });

    return {
      fileName: file.name || 'comprovante.jpg',
      mimeType: 'image/jpeg',
      dataBase64: compressedUrl,
      previewUrl: compressedUrl,
    };
  }

  const normalizedMime =
    rawMime === 'image/png'
      ? 'image/png'
      : rawMime === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

  return {
    fileName: file.name || 'comprovante.jpg',
    mimeType: normalizedMime,
    dataBase64: dataUrl,
    previewUrl: dataUrl,
  };
}

export function ReceiptReaderModal({
  open,
  initialDraft = null,
  onClose,
  onSaved,
  categories,
  accounts = [],
  preferences,
}: ReceiptReaderModalProps) {
  const { showToast } = useToast();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [step, setStep] = useState<ReaderStep>('upload');
  const [prepared, setPrepared] = useState<PreparedFile | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<ReceiptAnalysisResult | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [manualFallbackMode, setManualFallbackMode] = useState(false);

  // Editable confirmation state
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [operationType, setOperationType] = useState<ReceiptOperationType>('nao_identificado');
  const [merchantName, setMerchantName] = useState('');
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [date, setDate] = useState(getTodayISO());
  const [time, setTime] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [paymentMethodDetected, setPaymentMethodDetected] = useState('');
  const [items, setItems] = useState<ReceiptLineItem[]>([]);
  const [settled, setSettled] = useState(true);
  const [payerName, setPayerName] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [institution, setInstitution] = useState('');
  const [transactionId, setTransactionId] = useState('');

  const [duplicateMatches, setDuplicateMatches] = useState<ReceiptDuplicateMatch[]>([]);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [saving, setSaving] = useState(false);

  const filteredCategories = useMemo(
    () => categories.filter((c) => c.kind === kind),
    [categories, kind],
  );

  const defaultAccountId = useMemo(() => {
    if (preferences?.defaultAccountId && accounts.some((a) => a.id === preferences.defaultAccountId)) {
      return preferences.defaultAccountId;
    }
    return accounts[0]?.id || '';
  }, [accounts, preferences?.defaultAccountId]);

  const cleanupObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const resetAll = useCallback(() => {
    cleanupObjectUrl();
    setStep('upload');
    setPrepared(null);
    setDraftId(null);
    setAnalysis(null);
    setAnalyzeError(null);
    setManualFallbackMode(false);
    setKind('expense');
    setOperationType('nao_identificado');
    setMerchantName('');
    setDescription('');
    setAmountStr('');
    setDate(getTodayISO());
    setTime('');
    setCategoryId(categories.find((c) => c.kind === 'expense')?.id || '');
    setAccountId(defaultAccountId);
    setPaymentMethod(preferences?.defaultPaymentMethod || 'pix');
    setPaymentMethodDetected('');
    setItems([]);
    setSettled(true);
    setPayerName('');
    setPayeeName('');
    setInstitution('');
    setTransactionId('');
    setDuplicateMatches([]);
    setConfirmDuplicate(false);
    setSaving(false);
  }, [cleanupObjectUrl, categories, defaultAccountId, preferences?.defaultPaymentMethod]);

  const applyAnalysisToForm = useCallback(
    (res: ReceiptAnalysisResult) => {
      setAnalysis(res);
      if (res.draftId) {
        setDraftId(res.draftId);
      }
      setKind(res.suggestedKind);
      setOperationType(res.operationType);
      setMerchantName(res.merchantName || '');
      setDescription(
        res.description ||
          (res.merchantName
            ? res.merchantName
            : res.payeeName && res.suggestedKind === 'expense'
              ? `Pagamento ${res.payeeName}`
              : res.payerName && res.suggestedKind === 'income'
                ? `Recebimento ${res.payerName}`
                : ''),
      );
      setAmountStr(res.amount !== null && Number.isFinite(res.amount) ? res.amount.toFixed(2).replace('.', ',') : '');
      setDate(res.date || getTodayISO());
      setTime(res.time || '');

      const kindCats = categories.filter((c) => c.kind === res.suggestedKind);
      setCategoryId(res.suggestedCategoryId || kindCats[0]?.id || '');
      setAccountId(res.suggestedAccountId || defaultAccountId);
      setPaymentMethod(res.suggestedPaymentMethod || preferences?.defaultPaymentMethod || 'pix');
      setPaymentMethodDetected(res.paymentMethodDetected || '');
      setItems(Array.isArray(res.items) ? res.items : []);
      setSettled(true);
      setPayerName(res.payerName || '');
      setPayeeName(res.payeeName || '');
      setInstitution(res.institution || '');
      setTransactionId(res.transactionId || '');
      setDuplicateMatches(res.duplicateMatches || []);
      setConfirmDuplicate(false);
    },
    [categories, defaultAccountId, preferences?.defaultPaymentMethod],
  );

  // Initialize when opening or resuming an existing preserved draft
  useEffect(() => {
    if (!open) {
      resetAll();
      return;
    }

    if (initialDraft) {
      let cancelled = false;
      setDraftId(initialDraft.id);
      setPrepared({
        fileName: initialDraft.fileName,
        mimeType: initialDraft.mimeType,
        previewUrl: null,
      });

      if (initialDraft.mimeType.startsWith('image/')) {
        fetchAuthorizedBlob(`/api/receipts/drafts/${encodeURIComponent(initialDraft.id)}/file`)
          .then((blob) => {
            if (cancelled) return;
            cleanupObjectUrl();
            const url = URL.createObjectURL(blob);
            objectUrlRef.current = url;
            setPrepared({
              fileName: initialDraft.fileName,
              mimeType: initialDraft.mimeType,
              previewUrl: url,
              isObjectUrl: true,
            });
          })
          .catch(() => {
            // Keep filename card even if preview cannot be fetched
          });
      }

      if (initialDraft.analysis && !initialDraft.analysis.ocrFailed && initialDraft.status === 'analyzed') {
        applyAnalysisToForm({ ...initialDraft.analysis, draftId: initialDraft.id });
        setManualFallbackMode(false);
        setAnalyzeError(null);
        setStep('review');
      } else {
        if (initialDraft.analysis) {
          applyAnalysisToForm({ ...initialDraft.analysis, draftId: initialDraft.id });
        } else {
          setCategoryId(categories.find((c) => c.kind === 'expense')?.id || '');
          setAccountId(defaultAccountId);
          setPaymentMethod(preferences?.defaultPaymentMethod || 'pix');
        }
        setAnalyzeError(
          initialDraft.lastError ||
            initialDraft.analysis?.errorMessage ||
            'A leitura automática anterior não foi concluída. Você pode tentar novamente ou preencher manualmente.',
        );
        setStep('ocr_error');
      }

      return () => {
        cancelled = true;
      };
    }

    if (!accountId && defaultAccountId) {
      setAccountId(defaultAccountId);
    }
    if (!categoryId) {
      const firstExp = categories.find((c) => c.kind === 'expense')?.id || '';
      if (firstExp) setCategoryId(firstExp);
    }
  }, [open, initialDraft]);

  useEffect(() => {
    return () => cleanupObjectUrl();
  }, [cleanupObjectUrl]);

  useEffect(() => {
    if (step !== 'review' || !analysis?.fileHash) return;
    const parsedAmount = parseCurrencyInput(amountStr);
    const timer = window.setTimeout(() => {
      apiRequest<{ duplicateMatches: ReceiptDuplicateMatch[] }>('/api/receipts/check-duplicate', {
        method: 'POST',
        body: JSON.stringify({
          amount: parsedAmount > 0 ? parsedAmount : null,
          date,
          kind,
          transactionId: transactionId.trim() || null,
          fileHash: analysis.fileHash,
        }),
      })
        .then((res) => {
          setDuplicateMatches(res.duplicateMatches || []);
        })
        .catch(() => {
          // Keep previous matches if check fails temporarily
        });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [step, analysis?.fileHash, amountStr, date, kind, transactionId]);

  const runAnalyzeUpload = async (fileData: PreparedFile) => {
    setAnalyzeError(null);
    setManualFallbackMode(false);
    setStep('analyzing');

    try {
      const res = await apiRequest<ReceiptAnalysisResult>('/api/receipts/analyze', {
        method: 'POST',
        timeoutMs: ANALYZE_TIMEOUT_MS,
        body: JSON.stringify({
          fileName: fileData.fileName,
          mimeType: fileData.mimeType,
          dataBase64: fileData.dataBase64,
        }),
      });

      applyAnalysisToForm(res);

      if (res.ocrFailed) {
        const msg =
          res.errorMessage ||
          'Não foi possível ler automaticamente este documento. O arquivo foi preservado para nova tentativa ou preenchimento manual.';
        setAnalyzeError(msg);
        setStep('ocr_error');
        showToast('Leitura automática indisponível. O arquivo foi preservado.', 'info');
        return;
      }

      setStep('review');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Falha na comunicação ao analisar o comprovante. Você pode tentar novamente ou preencher manualmente.';
      setAnalyzeError(msg);
      setStep('ocr_error');
      showToast(msg, 'error');
    }
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAnalyzeError(null);
    setStep('analyzing');

    try {
      const fileData = await prepareReceiptFile(file);
      cleanupObjectUrl();
      setDraftId(null);
      setPrepared(fileData);
      await runAnalyzeUpload(fileData);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível carregar o arquivo selecionado.';
      setAnalyzeError(msg);
      setStep('upload');
      showToast(msg, 'error');
    }
  };

  const handleRetryAnalysis = async () => {
    setAnalyzeError(null);
    setManualFallbackMode(false);

    if (draftId) {
      setStep('analyzing');
      try {
        const res = await apiRequest<ReceiptAnalysisResult>(
          `/api/receipts/drafts/${encodeURIComponent(draftId)}/reanalyze`,
          {
            method: 'POST',
            timeoutMs: ANALYZE_TIMEOUT_MS,
          },
        );
        applyAnalysisToForm(res);
        if (res.ocrFailed) {
          const msg =
            res.errorMessage ||
            'A leitura automática falhou novamente. O documento continua preservado para preenchimento manual.';
          setAnalyzeError(msg);
          setStep('ocr_error');
          showToast('Nova tentativa de OCR falhou. Você pode preencher manualmente.', 'info');
          return;
        }
        setStep('review');
        showToast('Comprovante analisado com sucesso!');
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Erro ao tentar ler o comprovante novamente. Preencha manualmente se preferir.';
        setAnalyzeError(msg);
        setStep('ocr_error');
        showToast(msg, 'error');
      }
      return;
    }

    if (prepared?.dataBase64) {
      await runAnalyzeUpload(prepared);
    } else {
      setStep('upload');
    }
  };

  const handleSwitchToManualEntry = () => {
    setManualFallbackMode(true);
    if (!categoryId) {
      const firstCat = categories.find((c) => c.kind === kind)?.id || '';
      setCategoryId(firstCat);
    }
    if (!accountId && defaultAccountId) {
      setAccountId(defaultAccountId);
    }
    setStep('review');
  };

  const handleKindChange = (nextKind: CategoryKind) => {
    setKind(nextKind);
    const basis = [merchantName, description, payeeName, payerName].filter(Boolean).join(' ');
    const suggested = suggestCategoryFromDescription(basis, nextKind, categories);
    const fallback = categories.find((c) => c.kind === nextKind)?.id || '';
    setCategoryId(suggested?.id || fallback);
  };

  const handleRemoveLineItem = (index: number) => {
    setItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleUpdateLineItem = (index: number, field: 'name' | 'totalPrice', raw: string) => {
    setItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        if (field === 'name') {
          return { ...item, name: raw };
        }
        const parsed = parseCurrencyInput(raw);
        return { ...item, totalPrice: parsed > 0 ? parsed : null };
      }),
    );
  };

  const handleAddLineItem = () => {
    setItems((prev) => [...prev, { name: '', quantity: 1, unitPrice: null, totalPrice: null }]);
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prepared && !draftId) return;

    const amount = parseCurrencyInput(amountStr);
    const finalDescription = description.trim() || merchantName.trim();
    if (!finalDescription) {
      showToast('Informe uma descrição ou nome do estabelecimento para o lançamento.', 'error');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Informe um valor válido maior que zero.', 'error');
      return;
    }
    if (!date) {
      showToast('Informe a data da transação.', 'error');
      return;
    }
    if (duplicateMatches.length > 0 && !confirmDuplicate) {
      showToast('Confirme a ciência sobre a possível duplicidade antes de salvar.', 'error');
      return;
    }

    const cleanedItems = items
      .map((item) => ({
        name: item.name.trim(),
        quantity: item.quantity ?? null,
        unitPrice: item.unitPrice ?? null,
        totalPrice: item.totalPrice ?? null,
      }))
      .filter((item) => item.name.length > 0);

    setSaving(true);
    try {
      await apiRequest('/api/receipts/confirm', {
        method: 'POST',
        body: JSON.stringify({
          draftId: draftId || undefined,
          fileName: prepared?.fileName,
          mimeType: prepared?.mimeType,
          dataBase64: draftId ? undefined : prepared?.dataBase64,
          kind,
          operationType,
          merchantName: merchantName.trim() || undefined,
          description: finalDescription,
          amount,
          date,
          time: time.trim() || null,
          categoryId: categoryId || undefined,
          accountId: accountId || undefined,
          paymentMethod,
          paymentMethodDetected: paymentMethodDetected.trim() || undefined,
          items: cleanedItems,
          settled,
          payerName: payerName.trim() || undefined,
          payeeName: payeeName.trim() || undefined,
          institution: institution.trim() || undefined,
          transactionId: transactionId.trim() || undefined,
          confirmDuplicate,
        }),
      });
      showToast(
        kind === 'income'
          ? 'Comprovante salvo e receita registrada! +10 XP'
          : 'Comprovante salvo e despesa registrada! +10 XP',
      );
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data && typeof err.data === 'object') {
        const payload = err.data as { duplicateMatches?: ReceiptDuplicateMatch[] };
        if (Array.isArray(payload.duplicateMatches)) {
          setDuplicateMatches(payload.duplicateMatches);
          setConfirmDuplicate(false);
        }
      }
      showToast(err instanceof Error ? err.message : 'Erro ao confirmar comprovante.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title="Ler comprovante"
      subtitle={
        step === 'upload'
          ? 'Fotografe, anexe da galeria ou envie um PDF do comprovante ou nota fiscal'
          : step === 'analyzing'
            ? 'Analisando os dados do documento com IA...'
            : step === 'ocr_error'
              ? 'Documento preservado — escolha tentar novamente ou preencher manualmente'
              : 'Confira e ajuste os dados extraídos antes de salvar'
      }
    >
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChosen}
        className="hidden"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        onChange={handleFileChosen}
        className="hidden"
      />

      {step === 'upload' ? (
        <div className="space-y-4">
          {analyzeError ? (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Não foi possível carregar o arquivo</p>
                <p className="mt-0.5">{analyzeError}</p>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[112px] p-4 rounded-2xl bg-[#0B3B2B] hover:bg-[#14532D] text-white flex flex-col items-center justify-center gap-2 text-center transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-white/10 text-[#4ADE80] flex items-center justify-center">
                <Camera className="w-6 h-6" />
              </div>
              <span className="font-display font-bold text-sm">Fotografar comprovante</span>
              <span className="text-[11px] text-emerald-100/80">Usar câmera do celular</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[112px] p-4 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] text-white flex flex-col items-center justify-center gap-2 text-center transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-white/15 text-white flex items-center justify-center">
                <FileUp className="w-6 h-6" />
              </div>
              <span className="font-display font-bold text-sm">Galeria ou arquivo PDF</span>
              <span className="text-[11px] text-emerald-50">Foto, print, nota fiscal ou PDF</span>
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs text-slate-600">
            <p className="font-bold text-[#0B3B2B] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#16A34A]" />
              Leitura inteligente de comprovantes e notas
            </p>
            <p>
              Identificamos estabelecimento, data, valor total, descrição, itens discriminados, forma de pagamento e
              categoria provável sem inventar dados ausentes.
            </p>
            <p className="text-[11px] text-slate-500">
              Seu arquivo original é preservado automaticamente mesmo se a leitura automática falhar. Limite de 10 MB.
            </p>
          </div>
        </div>
      ) : step === 'analyzing' ? (
        <div className="py-10 flex flex-col items-center justify-center text-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-[#0B3B2B] text-[#4ADE80] flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin" />
          </div>
          <div>
            <p className="font-display font-bold text-base text-[#0B3B2B]">
              Lendo comprovante com OCR e inteligência artificial...
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Extraindo estabelecimento, valor, data, itens e verificando duplicidades.
            </p>
          </div>
        </div>
      ) : step === 'ocr_error' ? (
        <div className="space-y-4">
          {prepared ? (
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center gap-3 min-w-0">
                {prepared.previewUrl ? (
                  <img
                    src={prepared.previewUrl}
                    alt="Prévia do comprovante preservado"
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-[#0B3B2B] text-[#4ADE80] flex items-center justify-center text-xs font-bold shrink-0">
                    {prepared.mimeType.includes('pdf') ? 'PDF' : 'IMG'}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0B3B2B] truncate">{prepared.fileName}</p>
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Arquivo preservado com segurança
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetAll}
                className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Trocar
              </button>
            </div>
          ) : null}

          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-950">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm text-amber-900">A leitura automática não pôde ser concluída</p>
                <p className="mt-1 leading-relaxed text-amber-900/90">
                  {analyzeError ||
                    'Ocorreu uma falha de leitura ou comunicação com a inteligência artificial.'}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-amber-800 pl-7">
              O documento original não foi perdido e continuará anexado ao lançamento se você optar por preencher
              manualmente ou tentar novamente.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleRetryAnalysis}
              className="min-h-[48px] px-4 rounded-xl bg-[#0B3B2B] hover:bg-[#14532D] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <RefreshCw className="w-4 h-4 text-[#4ADE80]" />
              Tentar novamente
            </button>
            <button
              type="button"
              onClick={handleSwitchToManualEntry}
              className="min-h-[48px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <FilePenLine className="w-4 h-4" />
              Preencher manualmente
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleConfirm} className="space-y-4">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-xs text-slate-600">
            <ShieldAlert className="w-4 h-4 text-[#0B3B2B] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-[#0B3B2B]">
                {manualFallbackMode ? 'Preenchimento manual com comprovante anexado' : 'Conferência obrigatória'}
              </p>
              <p className="mt-0.5">
                {manualFallbackMode
                  ? 'Informe os dados do comprovante abaixo. O documento original será salvo e vinculado ao lançamento.'
                  : 'Confira os dados extraídos, corrija qualquer campo se necessário e confirme para registrar na sua conta.'}
              </p>
            </div>
          </div>

          {prepared ? (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {prepared.previewUrl ? (
                  <img
                    src={prepared.previewUrl}
                    alt="Prévia do comprovante"
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-[#0B3B2B] text-[#4ADE80] flex items-center justify-center text-xs font-bold shrink-0">
                    {prepared.mimeType.includes('pdf') ? 'PDF' : 'IMG'}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0B3B2B] truncate">{prepared.fileName}</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {receiptOperationLabel(operationType)}
                    {paymentMethodDetected ? ` · ${paymentMethodDetected}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {draftId ? (
                  <button
                    type="button"
                    onClick={handleRetryAnalysis}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reprocessar
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={resetAll}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Trocar
                </button>
              </div>
            </div>
          ) : null}

          {!manualFallbackMode && analysis && analysis.unrecognizedFields.length > 0 ? (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <p className="font-bold">Campos não identificados no documento:</p>
              <p>{analysis.unrecognizedFields.join(', ')}. Preencha ou ajuste manualmente antes de confirmar.</p>
            </div>
          ) : null}

          {duplicateMatches.length > 0 ? (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-2.5 text-xs text-red-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-red-800">Possível duplicidade detectada</p>
                  <p className="mt-0.5 text-red-700">
                    Encontramos registro(s) semelhante(s) já salvo(s) na sua conta:
                  </p>
                </div>
              </div>
              <ul className="space-y-1.5 pl-1">
                {duplicateMatches.slice(0, 3).map((m) => (
                  <li key={`${m.source}-${m.id}`} className="p-2 rounded-lg bg-white/80 border border-red-100">
                    <div className="flex items-center justify-between gap-2 font-semibold text-[#0B3B2B]">
                      <span className="truncate">{m.description}</span>
                      <span className="font-mono tabular-nums shrink-0">{formatBRL(m.amount)}</span>
                    </div>
                    <p className="text-[11px] text-red-700 mt-0.5">
                      {m.reason}
                      {m.date ? ` · ${formatDateBR(m.date)}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
              <label className="flex items-center gap-2.5 pt-1 font-semibold text-red-900 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={confirmDuplicate}
                  onChange={(e) => setConfirmDuplicate(e.target.checked)}
                  className="w-4 h-4 accent-red-600 rounded"
                />
                <span>Estou ciente e desejo confirmar este lançamento mesmo assim</span>
              </label>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => handleKindChange('expense')}
              className={`min-h-[44px] rounded-lg text-sm font-bold transition-colors ${
                kind === 'expense' ? 'bg-[#0B3B2B] text-white' : 'text-slate-600 hover:text-[#0B3B2B]'
              }`}
            >
              Despesa (Saída)
            </button>
            <button
              type="button"
              onClick={() => handleKindChange('income')}
              className={`min-h-[44px] rounded-lg text-sm font-bold transition-colors ${
                kind === 'income' ? 'bg-[#16A34A] text-white' : 'text-slate-600 hover:text-[#0B3B2B]'
              }`}
            >
              Receita (Entrada)
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nome do estabelecimento / loja
              </label>
              <div className="relative">
                <Store className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                  placeholder="Ex: Supermercado Central, Farmácia São Paulo..."
                  className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Descrição da compra</label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex: Compras da semana, Pagamento energia..."
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Valor total</label>
                <CurrencyInput value={amountStr} onChange={setAmountStr} required />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de operação</label>
                <select
                  value={operationType}
                  onChange={(e) => setOperationType(e.target.value as ReceiptOperationType)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  <option value="pix_enviado">Pix enviado</option>
                  <option value="pix_recebido">Pix recebido</option>
                  <option value="transferencia">Transferência</option>
                  <option value="boleto">Boleto</option>
                  <option value="pagamento">Pagamento</option>
                  <option value="nao_identificado">Não identificado</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Data</label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Horário (opcional)</label>
                <input
                  type="text"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  placeholder="HH:MM"
                  maxLength={5}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className={`grid gap-3 ${accounts.length > 0 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Categoria provável</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  {filteredCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              {accounts.length > 0 ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Conta financeira</label>
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.institution})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3">
              {kind === 'expense' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Forma de pagamento</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value="pix">Pix</option>
                    <option value="debito">Débito</option>
                    <option value="boleto">Boleto</option>
                    <option value="transferencia">Transferência</option>
                    <option value="dinheiro">Dinheiro</option>
                  </select>
                  {paymentMethodDetected ? (
                    <p className="text-[11px] text-slate-500 mt-1 truncate">
                      Detectado no comprovante: {paymentMethodDetected}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className={kind === 'income' ? 'col-span-2' : ''}>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Situação</label>
                <select
                  value={settled ? 'settled' : 'pending'}
                  onChange={(e) => setSettled(e.target.value === 'settled')}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  <option value="settled">{kind === 'income' ? 'Recebido' : 'Pago'}</option>
                  <option value="pending">Pendente</option>
                </select>
              </div>
            </div>

            {/* Itemized line items */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0B3B2B]">
                  Itens discriminados {items.length > 0 ? `(${items.length})` : '(opcional)'}
                </span>
                <button
                  type="button"
                  onClick={handleAddLineItem}
                  className="min-h-[30px] px-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-[#0B3B2B] hover:bg-slate-100 inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  Adicionar item
                </button>
              </div>
              {items.length > 0 ? (
                <div className="space-y-2 max-h-44 overflow-y-auto pr-0.5">
                  {items.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => handleUpdateLineItem(idx, 'name', e.target.value)}
                        placeholder="Nome do item"
                        className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        value={
                          typeof item.totalPrice === 'number'
                            ? item.totalPrice.toFixed(2).replace('.', ',')
                            : ''
                        }
                        onChange={(e) => handleUpdateLineItem(idx, 'totalPrice', e.target.value)}
                        placeholder="0,00"
                        className="w-24 min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono tabular-nums text-right"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveLineItem(idx)}
                        aria-label="Remover item"
                        className="min-w-[34px] min-h-[36px] rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Quando a nota fiscal listar produtos ou serviços, eles aparecerão aqui para conferência.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Pagador</label>
                <input
                  type="text"
                  value={payerName}
                  onChange={(e) => setPayerName(e.target.value)}
                  placeholder="Não identificado"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Favorecido</label>
                <input
                  type="text"
                  value={payeeName}
                  onChange={(e) => setPayeeName(e.target.value)}
                  placeholder="Não identificado"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Instituição financeira</label>
                <input
                  type="text"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="Não identificada"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">ID da transação</label>
                <input
                  type="text"
                  value={transactionId}
                  onChange={(e) => setTransactionId(e.target.value)}
                  placeholder="Opcional"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[48px] px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || (duplicateMatches.length > 0 && !confirmDuplicate)}
              className="min-h-[48px] px-4 rounded-xl bg-[#0B3B2B] text-white font-bold text-sm hover:bg-[#14532D] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
                  <span>Confirmar lançamento</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </BottomSheetModal>
  );
}
