import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2, Trash2 } from 'lucide-react';
import { BottomSheetModal } from './BottomSheetModal';
import { ConfirmModal } from './ConfirmModal';
import { apiRequest, fetchAuthorizedBlob } from '../services/api';
import { useToast } from '../context/ToastContext';
import type { ReceiptRecord } from '../types/finance';
import { formatBRL, formatDateBR, formatFileSize, receiptOperationLabel } from '../utils/format';

interface ReceiptPreviewModalProps {
  receiptId: string | null;
  initialReceipt?: ReceiptRecord | null;
  onClose: () => void;
  onDeleted?: () => void;
}

export function ReceiptPreviewModal({
  receiptId,
  initialReceipt = null,
  onClose,
  onDeleted,
}: ReceiptPreviewModalProps) {
  const { showToast } = useToast();
  const [receipt, setReceipt] = useState<ReceiptRecord | null>(initialReceipt);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>(initialReceipt?.mimeType || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setReceipt(initialReceipt);
    setMimeType(initialReceipt?.mimeType || '');
  }, [initialReceipt, receiptId]);

  useEffect(() => {
    if (!receiptId) {
      setBlobUrl(null);
      setError(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    setLoading(true);
    setError(null);

    const loadMeta = initialReceipt && initialReceipt.id === receiptId
      ? Promise.resolve(initialReceipt)
      : apiRequest<ReceiptRecord[]>('/api/receipts').then(
          (list) => list.find((item) => item.id === receiptId) || null,
        );

    Promise.all([loadMeta, fetchAuthorizedBlob(`/api/receipts/${encodeURIComponent(receiptId)}/file`)])
      .then(([meta, blob]) => {
        if (cancelled) return;
        if (meta) {
          setReceipt(meta);
        }
        setMimeType(meta?.mimeType || blob.type || 'application/octet-stream');
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Não foi possível carregar o comprovante.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [receiptId, initialReceipt]);

  const handleDownload = async () => {
    if (!receiptId) return;
    try {
      const blob = await fetchAuthorizedBlob(`/api/receipts/${encodeURIComponent(receiptId)}/file?download=1`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = receipt?.fileName || 'comprovante';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao baixar o comprovante.', 'error');
    }
  };

  const handleDeleteAttachment = async () => {
    if (!receiptId) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}`, { method: 'DELETE' });
      showToast('Anexo do comprovante excluído. O lançamento financeiro foi mantido.');
      setConfirmDelete(false);
      onDeleted?.();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao excluir anexo.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const isPdf = mimeType.includes('pdf');

  return (
    <>
      <BottomSheetModal
        open={Boolean(receiptId)}
        onClose={onClose}
        title={receipt?.description || 'Comprovante anexado'}
        subtitle={
          receipt
            ? `${receiptOperationLabel(receipt.operationType)} · ${formatDateBR(receipt.receiptDate)}`
            : 'Visualização segura do documento'
        }
      >
        <div className="space-y-4">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin text-[#0B3B2B]" />
              <p className="text-sm font-medium">Carregando comprovante...</p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
          ) : blobUrl ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
              {isPdf ? (
                <div className="space-y-2">
                  <iframe
                    src={blobUrl}
                    title={receipt?.fileName || 'Comprovante PDF'}
                    className="w-full h-[360px] bg-white"
                  />
                  <div className="px-3 pb-3 flex items-center justify-between text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <FileText className="w-4 h-4 text-[#0B3B2B] shrink-0" />
                      <span className="truncate">{receipt?.fileName || 'documento.pdf'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="font-semibold text-[#0B3B2B] hover:underline shrink-0"
                    >
                      Abrir / Baixar PDF
                    </button>
                  </div>
                </div>
              ) : (
                <img
                  src={blobUrl}
                  alt={receipt?.description || 'Imagem do comprovante'}
                  className="w-full max-h-[380px] object-contain mx-auto bg-slate-900/5"
                />
              )}
            </div>
          ) : null}

          {receipt ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-slate-500 block">Valor</span>
                  <span className="font-mono tabular-nums font-bold text-sm text-[#0B3B2B]">
                    {receipt.amount !== null ? formatBRL(receipt.amount) : 'Não informado'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Data e horário</span>
                  <span className="font-semibold text-[#0B3B2B]">
                    {formatDateBR(receipt.receiptDate)}
                    {receipt.receiptTime ? ` às ${receipt.receiptTime}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Operação</span>
                  <span className="font-semibold text-[#0B3B2B]">
                    {receiptOperationLabel(receipt.operationType)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Instituição</span>
                  <span className="font-semibold text-[#0B3B2B]">
                    {receipt.institution || 'Não informada'}
                  </span>
                </div>
                {receipt.merchantName ? (
                  <div>
                    <span className="text-slate-500 block">Estabelecimento</span>
                    <span className="font-semibold text-[#0B3B2B]">{receipt.merchantName}</span>
                  </div>
                ) : null}
                {receipt.paymentMethodDetected ? (
                  <div>
                    <span className="text-slate-500 block">Forma de pagamento</span>
                    <span className="font-semibold text-[#0B3B2B]">{receipt.paymentMethodDetected}</span>
                  </div>
                ) : null}
                {receipt.payerName ? (
                  <div>
                    <span className="text-slate-500 block">Pagador</span>
                    <span className="font-semibold text-[#0B3B2B]">{receipt.payerName}</span>
                  </div>
                ) : null}
                {receipt.payeeName ? (
                  <div>
                    <span className="text-slate-500 block">Favorecido</span>
                    <span className="font-semibold text-[#0B3B2B]">{receipt.payeeName}</span>
                  </div>
                ) : null}
              </div>

              {receipt.items && receipt.items.length > 0 ? (
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <span className="text-slate-500 block font-semibold">Itens discriminados ({receipt.items.length})</span>
                  <ul className="space-y-1 max-h-40 overflow-y-auto pr-1">
                    {receipt.items.map((item, idx) => (
                      <li key={`${item.name}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 truncate">
                          {item.quantity && item.quantity !== 1 ? `${item.quantity}x ` : ''}
                          {item.name}
                        </span>
                        {typeof item.totalPrice === 'number' ? (
                          <span className="font-mono tabular-nums font-semibold text-[#0B3B2B] shrink-0">
                            {formatBRL(item.totalPrice)}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {receipt.transactionId ? (
                <div className="pt-2 border-t border-slate-200">
                  <span className="text-slate-500 block">Identificador da transação</span>
                  <span className="font-mono text-[11px] text-[#0B3B2B] break-all">
                    {receipt.transactionId}
                  </span>
                </div>
              ) : null}

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate">{receipt.fileName}</span>
                <span className="font-mono tabular-nums shrink-0">{formatFileSize(receipt.fileSize)}</span>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={handleDownload}
              disabled={!receiptId || loading}
              className="min-h-[48px] px-4 rounded-xl bg-[#0B3B2B] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 hover:bg-[#1c3b50] disabled:opacity-50 transition-colors"
            >
              <Download className="w-4 h-4 text-[#57C69A]" />
              <span>Baixar arquivo</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={!receiptId || loading}
              className="min-h-[48px] px-4 rounded-xl border border-red-200 text-red-700 font-semibold text-sm inline-flex items-center justify-center gap-2 hover:bg-red-50 disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>Excluir anexo</span>
            </button>
          </div>
        </div>
      </BottomSheetModal>

      <ConfirmModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDeleteAttachment}
        title="Excluir anexo do comprovante"
        message="O arquivo original será removido permanentemente, mas o lançamento financeiro vinculado permanecerá registrado no sistema."
        confirmLabel="Excluir anexo"
        loading={deleting}
      />
    </>
  );
}
