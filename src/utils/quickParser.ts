import type { Category, CategoryKind, PaymentMethod } from '../types/finance';
import { suggestCategoryFromDescription } from './categorySuggester';
import { getTodayISO } from './format';

export interface SmartParsedEntry {
  rawText: string;
  amount: number | null;
  description: string;
  kind: CategoryKind;
  categoryId: string;
  categoryName: string;
  paymentMethod: PaymentMethod;
  date: string;
  confidence: 'high' | 'medium' | 'low';
}

const INCOME_HINTS = [
  'salario',
  'salário',
  'freela',
  'freelance',
  'recebi',
  'recebimento',
  'rendimento',
  'dividendo',
  'reembolso',
  'venda',
  'vendi',
  'bonus',
  'bônus',
  'comissao',
  'comissão',
  'prolabore',
  'pró-labore',
  'holerite',
  '13o',
  'decimo',
  'décimo',
  'deposito',
  'depósito',
  'entrada',
  'cashback',
];

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function parseBrazilianNumberToken(token: string): number | null {
  const cleaned = token.replace(/[^\d.,]/g, '');
  if (!cleaned) return null;

  // e.g. "1.300,50" or "20,00"
  if (cleaned.includes(',')) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const val = Number(normalized);
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
  }

  // e.g. "1.300" (thousands separator in PT-BR when 3 digits follow dot)
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    const val = Number(cleaned.replace(/\./g, ''));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
  }

  // Standard "150.50" or "150"
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
}

export function parseSmartLaunchText(
  rawText: string,
  categories: Category[],
  defaultPaymentMethod: PaymentMethod = 'pix',
): SmartParsedEntry {
  const text = rawText.trim();
  const today = getTodayISO();

  // Extract date if explicitly mentioned ("ontem", "hoje", or DD/MM(/YYYY))
  let detectedDate = today;
  let working = text;

  const brDateMatch = working.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (brDateMatch) {
    const day = Number(brDateMatch[1]);
    const month = Number(brDateMatch[2]);
    let year = brDateMatch[3] ? Number(brDateMatch[3]) : new Date().getFullYear();
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      detectedDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      working = working.replace(brDateMatch[0], ' ').trim();
    }
  } else if (/\bontem\b/i.test(working)) {
    const dt = new Date();
    dt.setDate(dt.getDate() - 1);
    detectedDate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    working = working.replace(/\bontem\b/i, ' ').trim();
  } else if (/\bhoje\b/i.test(working)) {
    working = working.replace(/\bhoje\b/i, ' ').trim();
  }

  // Extract payment method hints
  let paymentMethod: PaymentMethod = defaultPaymentMethod;
  const normAll = normalize(working);
  if (/\bpix\b/.test(normAll)) paymentMethod = 'pix';
  else if (/\bdebito\b/.test(normAll)) paymentMethod = 'debito';
  else if (/\bboleto\b/.test(normAll)) paymentMethod = 'boleto';
  else if (/\bdinheiro\b|\bespecie\b/.test(normAll)) paymentMethod = 'dinheiro';
  else if (/\bted\b|\bdoc\b|\btransferencia\b/.test(normAll)) paymentMethod = 'transferencia';

  // Extract money value: matches "R$ 1.300,00", "R$20,00", "4.500,00", "80,00", "150"
  const moneyRegex = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|\d+(?:[.,]\d{1,2})?)/i;
  const moneyMatch = working.match(moneyRegex);
  let amount: number | null = null;
  let description = working;

  if (moneyMatch) {
    amount = parseBrazilianNumberToken(moneyMatch[1]);
    description = working.replace(moneyMatch[0], ' ').replace(/\s+/g, ' ').trim();
  }

  // Clean filler prepositions at start/end ("R$ 20,00 na Padaria" -> "Padaria", "Recebi 500 de Freela" -> "Freela")
  description = description
    .replace(/^(?:de|da|do|na|no|em|para|com|pelo|pela|-)\s+/i, '')
    .replace(/\s+(?:de|da|do|na|no|em|-)$/i, '')
    .trim();

  if (!description && text) {
    description = text;
  }

  const normDesc = normalize(`${description} ${working}`);
  const isIncome = INCOME_HINTS.some((kw) => normDesc.includes(normalize(kw)));
  const kind: CategoryKind = isIncome ? 'income' : 'expense';

  const suggestedCat = suggestCategoryFromDescription(description, kind, categories);
  const fallbackCat = categories.find((c) => c.kind === kind);
  const finalCat = suggestedCat || fallbackCat;

  let confidence: SmartParsedEntry['confidence'] = 'low';
  if (amount !== null && amount > 0 && description.length >= 2) {
    confidence = 'high';
  } else if (amount !== null || description.length >= 2) {
    confidence = 'medium';
  }

  return {
    rawText,
    amount,
    description: description ? description.charAt(0).toUpperCase() + description.slice(1) : '',
    kind,
    categoryId: finalCat?.id || '',
    categoryName: finalCat?.name || (kind === 'income' ? 'Outras Receitas' : 'Outros Gastos'),
    paymentMethod,
    date: detectedDate,
    confidence,
  };
}
