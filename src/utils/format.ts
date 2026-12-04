import type { PeriodPreset } from '../types/finance';

export function formatBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatCompactBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (Math.abs(safe) >= 1_000_000) {
    return `R$ ${(safe / 1_000_000).toFixed(1).replace('.', ',')}M`;
  }
  if (Math.abs(safe) >= 1_000) {
    return `R$ ${(safe / 1_000).toFixed(1).replace('.', ',')}k`;
  }
  return formatBRL(safe);
}

export function formatDateBR(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  return `${names[m - 1] ?? m}/${String(y).slice(2)}`;
}

export function formatFullMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  const names = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ];
  return `${names[m - 1] ?? m} de ${y}`;
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentYearMonth(): string {
  return getTodayISO().slice(0, 7);
}

export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function getPeriodRange(
  preset: PeriodPreset,
  customStart?: string,
  customEnd?: string,
): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-indexed

  const toISO = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  switch (preset) {
    case 'previous_month': {
      const start = new Date(y, m - 1, 1);
      const end = new Date(y, m, 0);
      return { start: toISO(start), end: toISO(end) };
    }
    case 'last_3_months': {
      const start = new Date(y, m - 2, 1);
      const end = new Date(y, m + 1, 0);
      return { start: toISO(start), end: toISO(end) };
    }
    case 'last_6_months': {
      const start = new Date(y, m - 5, 1);
      const end = new Date(y, m + 1, 0);
      return { start: toISO(start), end: toISO(end) };
    }
    case 'current_year': {
      return { start: `${y}-01-01`, end: `${y}-12-31` };
    }
    case 'custom': {
      const fallbackStart = toISO(new Date(y, m, 1));
      const fallbackEnd = toISO(new Date(y, m + 1, 0));
      return {
        start: customStart || fallbackStart,
        end: customEnd || fallbackEnd,
      };
    }
    case 'current_month':
    default: {
      const start = new Date(y, m, 1);
      const end = new Date(y, m + 1, 0);
      return { start: toISO(start), end: toISO(end) };
    }
  }
}

export function parseCurrencyInput(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^\d,.-]/g, '').trim();
  if (!cleaned) return 0;
  // Support Brazilian "1.234,56" and standard "1234.56"
  if (cleaned.includes(',')) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function paymentMethodLabel(method: string): string {
  const map: Record<string, string> = {
    pix: 'Pix',
    debito: 'Débito',
    boleto: 'Boleto',
    dinheiro: 'Dinheiro',
    transferencia: 'Transferência',
  };
  return map[method] || method;
}

export function accountTypeLabel(type: string): string {
  const map: Record<string, string> = {
    corrente: 'Conta Corrente',
    poupanca: 'Poupança',
    carteira: 'Carteira',
    investimento: 'Investimento',
  };
  return map[type] || type;
}

export function movementTypeLabel(type: string): string {
  const map: Record<string, string> = {
    receita: 'Receita recebida',
    despesa: 'Despesa paga',
    transferencia_saida: 'Transferência enviada',
    transferencia_entrada: 'Transferência recebida',
    pagamento_fatura: 'Pagamento de fatura',
    aporte_caixinha: 'Aporte em caixinha',
    retirada_caixinha: 'Retirada de caixinha',
    aporte_reserva: 'Aporte na reserva',
    retirada_reserva: 'Retirada da reserva',
  };
  return map[type] || type;
}

export function receiptOperationLabel(op: string): string {
  const map: Record<string, string> = {
    pix_enviado: 'Pix enviado',
    pix_recebido: 'Pix recebido',
    transferencia: 'Transferência',
    boleto: 'Boleto',
    pagamento: 'Pagamento',
    nao_identificado: 'Não identificado',
  };
  return map[op] || op;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
