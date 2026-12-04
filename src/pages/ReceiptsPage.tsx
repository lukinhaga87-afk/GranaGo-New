import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Download,
  Eye,
  FileImage,
  FilePenLine,
  FileText,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { apiRequest, fetchAuthorizedBlob } from '../services/api';
import { useToast } from '../context/ToastContext';
import type { ReceiptDraftRecord, ReceiptRecord } from '../types/finance';
import { formatBRL, formatDateBR, formatFileSize, receiptOperationLabel } from '../utils/format';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal';
import { ConfirmModal } from '../components/ConfirmModal';

interface ReceiptsPageProps {
  onOpenReader: () => void;
  onResumeDraft?: (draft: ReceiptDraftRecord) => void;
  refreshKey: number;
}

const MONTH_OPTIONS = [
  { value: 'all', label: 'Todos os meses' },
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Março' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

export function ReceiptsPage({ onOpenReader, onResumeDraft, refreshKey }: ReceiptsPageProps) {
  const { showToast } = useToast();
  const currentYear = new Date().getFullYear();

  const [items, setItems] = useState<ReceiptRecord[]>([]);
  const [drafts, setDrafts] = useState<ReceiptDraftRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryingDraftId, setRetryingDraftId] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [year, setYear] = useState('all');
  const [month, setMonth] = useState('all');
  const [operationType, setOperationType] = useState('all');

  const [previewReceipt, setPreviewReceipt] = useState<ReceiptRecord | null>(null);
  const [deleting, setDeleting] = useState<ReceiptRecord | null>(null);
  const [deletingDraft, setDeletingDraft] = useState<ReceiptDraftRecord | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const yearOptions = useMemo(() => {
    const arr: number[] = [];
    for (let y = currentYear + 1; y >= currentYear - 4; y--) {
      arr.push(y);
    }
    return arr;
  }, [currentYear]);

  const loadReceipts = useCallback(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (year !== 'all') params.set('year', year);
    if (month !== 'all') params.set('month', month);
    if (operationType !== 'all') params.set('operationType', operationType);

    setLoading(true);
    Promise.all([
      apiRequest<ReceiptRecord[]>(`/api/receipts?${params.toString()}`),
      apiRequest<ReceiptDraftRecord[]>('/api/receipts/drafts').catch(() => [] as ReceiptDraftRecord[]),
    ])
      .then(([receiptRes, draftRes]) => {
        setItems(receiptRes);
        setDrafts(draftRes);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : 'Erro ao carregar comprovantes.', 'error');
      })
      .finally(() => setLoading(false));
  }, [query, year, month, operationType, showToast]);

  useEffect(() => {
    loadReceipts();
  }, [loadReceipts, refreshKey]);

  const handleDownload = async (rec: ReceiptRecord) => {
    try {
      const blob = await fetchAuthorizedBlob(`/api/receipts/${encodeURIComponent(rec.id)}/file?download=1`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = rec.fileName || 'comprovante';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao baixar comprovante.', 'error');
    }
  };

  const handleReanalyzeDraft = async (draft: ReceiptDraftRecord) => {
    setRetryingDraftId(draft.id);
    try {
      const result = await apiRequest(`/api/receipts/drafts/${encodeURIComponent(draft.id)}/reanalyze`, {
        method: 'POST',
        timeoutMs: 65_000,
      });
      const updatedDrafts = await apiRequest<ReceiptDraftRecord[]>('/api/receipts/drafts');
      setDrafts(updatedDrafts);
      const updated = updatedDrafts.find((d) => d.id === draft.id) || {
        ...draft,
        analysis: result as ReceiptDraftRecord['analysis'],
      };
      if (onResumeDraft) {
        onResumeDraft(updated);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao reprocessar comprovante.', 'error');
    } finally {
      setRetryingDraftId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleting) return;
    setBusyDelete(true);
    try {
      await apiRequest(`/api/receipts/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' });
      showToast('Anexo excluído. O lançamento financeiro foi preservado.');
      setDeleting(null);
      loadReceipts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir anexo.', 'error');
    } finally {
      setBusyDelete(false);
    }
  };

  const handleConfirmDeleteDraft = async () => {
    if (!deletingDraft) return;
    setBusyDelete(true);
    try {
      await apiRequest(`/api/receipts/drafts/${encodeURIComponent(deletingDraft.id)}`, { method: 'DELETE' });
      showToast('Documento pendente removido.');
      setDeletingDraft(null);
      loadReceipts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir documento pendente.', 'error');
    } finally {
      setBusyDelete(false);
    }
  };

  const handleResetFilters = () => {
    setQuery('');
    setYear('all');
    setMonth('all');
    setOperationType('all');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B3B2B]">Comprovantes</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Consulte, baixe ou gerencie comprovantes vinculados aos seus lançamentos.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenReader}
          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm inline-flex items-center gap-2 hover:bg-[#14532D] whitespace-nowrap"
        >
          <Camera className="w-4 h-4 text-[#16A34A]" />
          <span>Ler comprovante</span>
        </button>
      </div>

      {/* Preserved pending drafts (never lost even on OCR failure) */}
      {drafts.length > 0 ? (
        <div className="bg-amber-50/70 rounded-2xl border border-amber-200 p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-sm font-bold text-amber-950">
                Documentos preservados aguardando confirmação ({drafts.length})
              </h2>
              <p className="text-xs text-amber-900/80 mt-0.5">
                Estes arquivos foram salvos com segurança. Você pode tentar novamente a leitura por IA ou preencher os
                dados manualmente.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {drafts.map((draft) => {
              const isFailed = draft.status === 'ocr_failed';
              const busy = retryingDraftId === draft.id;
              return (
                <div
                  key={draft.id}
                  className="p-3 rounded-xl bg-white border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-xs font-bold text-[#0B3B2B] truncate">{draft.fileName}</p>
                      <span
                        className={`text-[11px] font-semibold ${
                          isFailed ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {isFailed ? '· Aguardando nova leitura ou revisão manual' : '· Pronto para confirmação'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      <span className="font-mono tabular-nums">{formatFileSize(draft.fileSize)}</span>
                      <span aria-hidden="true"> · </span>
                      <span>Enviado em {formatDateBR(draft.createdAt.slice(0, 10))}</span>
                    </p>
                    {draft.lastError ? (
                      <p className="text-[11px] text-amber-800 mt-1">{draft.lastError}</p>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReanalyzeDraft(draft)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-[#0B3B2B] hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      {busy ? 'Lendo...' : 'Tentar IA'}
                    </button>
                    {onResumeDraft ? (
                      <button
                        type="button"
                        onClick={() => onResumeDraft(draft)}
                        className="min-h-[38px] px-3 rounded-lg bg-[#0B3B2B] text-white text-xs font-semibold hover:bg-[#14532D] inline-flex items-center gap-1.5"
                      >
                        <FilePenLine className="w-3.5 h-3.5 text-[#4ADE80]" />
                        Revisar / Confirmar
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setDeletingDraft(draft)}
                      aria-label="Descartar documento pendente"
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar estabelecimento, descrição, banco..."
              className="w-full min-h-[44px] pl-10 pr-3 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <select
            aria-label="Filtrar comprovantes por ano"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="all">Todos os anos</option>
            {yearOptions.map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar comprovantes por mês"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por tipo de operação"
            value={operationType}
            onChange={(e) => setOperationType(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="all">Todas as operações</option>
            <option value="pix_enviado">Pix enviado</option>
            <option value="pix_recebido">Pix recebido</option>
            <option value="transferencia">Transferência</option>
            <option value="boleto">Boleto</option>
            <option value="pagamento">Pagamento</option>
            <option value="nao_identificado">Não identificado</option>
          </select>
        </div>

        {(query || year !== 'all' || month !== 'all' || operationType !== 'all') ? (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-[36px] px-3 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Limpar filtros
            </button>
          </div>
        ) : null}
      </div>

      {/* Receipts List */}
      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {loading && items.length === 0 ? (
          <div className="p-5 space-y-3">
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-14 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">Nenhum comprovante armazenado para os filtros atuais.</p>
            <button
              type="button"
              onClick={onOpenReader}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#16A34A] text-[#0B3B2B] font-semibold text-sm inline-flex items-center gap-2"
            >
              <Camera className="w-4 h-4" />
              <span>Ler primeiro comprovante</span>
            </button>
          </div>
        ) : (
          items.map((rec) => {
            const isPdf = rec.mimeType.includes('pdf');
            const isIncome = rec.linkedType === 'income';
            return (
              <div
                key={rec.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 text-[#0B3B2B] flex items-center justify-center shrink-0 mt-0.5">
                    {isPdf ? <FileText className="w-5 h-5" /> : <FileImage className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0B3B2B] truncate">
                      {rec.merchantName && rec.description && rec.merchantName !== rec.description
                        ? `${rec.merchantName} — ${rec.description}`
                        : rec.description || rec.merchantName || rec.linkedTitle || rec.fileName}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      <span>{receiptOperationLabel(rec.operationType)}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{formatDateBR(rec.receiptDate)}</span>
                      {rec.receiptTime ? (
                        <>
                          <span aria-hidden="true"> às </span>
                          <span className="font-mono tabular-nums">{rec.receiptTime}</span>
                        </>
                      ) : null}
                      {rec.paymentMethodDetected ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{rec.paymentMethodDetected}</span>
                        </>
                      ) : null}
                      {rec.institution ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{rec.institution}</span>
                        </>
                      ) : null}
                      {rec.accountName ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{rec.accountName}</span>
                        </>
                      ) : null}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                      <span>{rec.fileName}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums">{formatFileSize(rec.fileSize)}</span>
                      {rec.items && rec.items.length > 0 ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{rec.items.length} item(ns)</span>
                        </>
                      ) : null}
                      {rec.transactionId ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono">ID {rec.transactionId}</span>
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                  {rec.amount !== null ? (
                    <span
                      className={`font-mono tabular-nums text-sm font-bold mr-2 ${
                        isIncome ? 'text-emerald-700' : 'text-[#0B3B2B]'
                      }`}
                    >
                      {isIncome ? '+' : '-'}
                      {formatBRL(rec.amount)}
                    </span>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setPreviewReceipt(rec)}
                    aria-label="Visualizar comprovante"
                    className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B3B2B] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Eye className="w-4 h-4" />
                    <span className="sm:hidden">Ver</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(rec)}
                    aria-label="Baixar comprovante"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-[#0B3B2B]"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleting(rec)}
                    aria-label="Excluir anexo"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <ReceiptPreviewModal
        receiptId={previewReceipt?.id || null}
        initialReceipt={previewReceipt}
        onClose={() => setPreviewReceipt(null)}
        onDeleted={loadReceipts}
      />

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleConfirmDelete}
        title="Excluir anexo do comprovante"
        message={`Deseja excluir o arquivo "${deleting?.fileName}"? O lançamento financeiro vinculado continuará registrado normalmente.`}
        confirmLabel="Excluir anexo"
        loading={busyDelete}
      />

      <ConfirmModal
        open={Boolean(deletingDraft)}
        onClose={() => setDeletingDraft(null)}
        onConfirm={handleConfirmDeleteDraft}
        title="Descartar documento pendente"
        message={`Deseja remover o documento preservado "${deletingDraft?.fileName}"?`}
        confirmLabel="Remover"
        loading={busyDelete}
      />
    </div>
  );
}
