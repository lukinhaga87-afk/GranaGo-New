import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { checkpointDb, db, receiptsRootDir } from './db.ts';
import {
  ServiceError,
  createExpense,
  createIncome,
  getUserPreferences,
  listAccounts,
  listCategories,
} from './financeService.ts';
import { suggestCategoryFromDescription } from '../src/utils/categorySuggester.ts';
import type {
  Category,
  CategoryKind,
  Expense,
  Income,
  PaymentMethod,
  ReceiptAnalysisResult,
  ReceiptDraftRecord,
  ReceiptDuplicateMatch,
  ReceiptLineItem,
  ReceiptOperationType,
  ReceiptRecord,
} from '../src/types/finance.ts';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

interface ModelAttemptConfig {
  model: string;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  retryDelayMs?: number;
}

// Primary fast multimodal OCR model + retry + fallback model (valid models per @google/genai SDK)
const OCR_MODEL_CHAIN: ModelAttemptConfig[] = [
  { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 20000 },
  { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 24000, retryDelayMs: 600 },
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 28000, retryDelayMs: 500 },
];

export class ReceiptDuplicateError extends ServiceError {
  duplicateMatches: ReceiptDuplicateMatch[];
  constructor(matches: ReceiptDuplicateMatch[]) {
    super('Possível duplicidade detectada. Confirme se deseja registrar mesmo assim.', 409);
    this.duplicateMatches = matches;
  }
}

class OcrFailure extends Error {
  code: 'API_KEY_MISSING' | 'API_KEY_INVALID' | 'QUOTA_EXCEEDED' | 'TIMEOUT' | 'AI_UNAVAILABLE' | 'INVALID_RESPONSE';
  constructor(
    code: 'API_KEY_MISSING' | 'API_KEY_INVALID' | 'QUOTA_EXCEEDED' | 'TIMEOUT' | 'AI_UNAVAILABLE' | 'INVALID_RESPONSE',
    message: string,
  ) {
    super(message);
    this.code = code;
  }
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new OcrFailure(
      'API_KEY_MISSING',
      'Serviço de leitura por IA indisponível no momento (chave da API não configurada). O arquivo original foi preservado e você pode preencher manualmente.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeMimeType(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'image/jpg') return 'image/jpeg';
  return lower;
}

function extFromMime(mime: string): string {
  if (mime === 'application/pdf') return '.pdf';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  return '.jpg';
}

function stripDataUrlPrefix(input: string): string {
  const idx = input.indexOf('base64,');
  if (idx !== -1) {
    return input.slice(idx + 7).trim();
  }
  return input.trim();
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function addDaysISO(isoDate: string, offset: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d + offset);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function resolveConfinedPath(relativeStoragePath: string): string {
  const rootResolved = path.resolve(receiptsRootDir);
  const resolved = path.resolve(rootResolved, relativeStoragePath);
  if (!resolved.startsWith(rootResolved + path.sep)) {
    throw new ServiceError('Caminho de arquivo inválido.', 403);
  }
  return resolved;
}

function sanitizeFileName(raw: string, fallbackExt: string): string {
  return (raw || `comprovante${fallbackExt}`).replace(/[^\w.\- ()]/g, '_').slice(0, 120);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new OcrFailure('TIMEOUT', 'O processamento do comprovante excedeu o tempo limite.'));
    }, timeoutMs);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function parseJsonObjectSafely(rawText: string): Record<string, unknown> {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OcrFailure('INVALID_RESPONSE', 'A IA retornou uma resposta fora do formato esperado.');
  }
  return parsed as Record<string, unknown>;
}

function classifyError(err: unknown): OcrFailure {
  if (err instanceof OcrFailure) return err;
  const msg = err instanceof Error ? err.message : String(err || '');
  const upper = msg.toUpperCase();
  if (upper.includes('TIMEOUT') || upper.includes('ABORT') || upper.includes('ETIMEDOUT')) {
    return new OcrFailure(
      'TIMEOUT',
      'Tempo limite excedido ao comunicar com o serviço de leitura. O documento original foi preservado — tente novamente ou preencha manualmente.',
    );
  }
  if (upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID') || upper.includes('403')) {
    return new OcrFailure(
      'API_KEY_INVALID',
      'Falha de autenticação no serviço de IA. O arquivo foi preservado e você pode preencher os dados manualmente.',
    );
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return new OcrFailure(
      'QUOTA_EXCEEDED',
      'Limite temporário de leituras atingido. O arquivo foi preservado — aguarde alguns instantes para tentar novamente ou preencha manualmente.',
    );
  }
  if (upper.includes('SYNTAXERROR') || upper.includes('JSON')) {
    return new OcrFailure(
      'INVALID_RESPONSE',
      'A leitura automática retornou dados inconsistentes para este documento. Tente novamente ou preencha manualmente.',
    );
  }
  return new OcrFailure(
    'AI_UNAVAILABLE',
    'Serviço de leitura por IA temporariamente indisponível ou documento ilegível. O arquivo original foi preservado para nova tentativa ou preenchimento manual.',
  );
}

function mapDetectedPaymentMethod(
  rawMethod: string | null,
  operationType: ReceiptOperationType,
  fallback: PaymentMethod,
): PaymentMethod {
  const norm = normalizeText(rawMethod || '');
  if (norm.includes('pix')) return 'pix';
  if (norm.includes('boleto') || norm.includes('codigo de barras') || norm.includes('ficha de compensacao')) {
    return 'boleto';
  }
  if (norm.includes('dinheiro') || norm.includes('especie') || norm.includes('cash')) return 'dinheiro';
  if (norm.includes('ted') || norm.includes('doc') || norm.includes('transferencia')) return 'transferencia';
  if (norm.includes('debito') || norm.includes('cartao') || norm.includes('credito') || norm.includes('visa') || norm.includes('master')) {
    return 'debito';
  }
  if (operationType === 'pix_enviado' || operationType === 'pix_recebido') return 'pix';
  if (operationType === 'transferencia') return 'transferencia';
  if (operationType === 'boleto') return 'boleto';
  if (operationType === 'pagamento') return 'debito';
  return fallback;
}

function matchCategoryByAiOrHeuristic(
  aiCategoryName: string | null,
  basis: string,
  kind: CategoryKind,
  categories: Category[],
): Category | null {
  const kindCats = categories.filter((c) => c.kind === kind);
  if (aiCategoryName) {
    const normAi = normalizeText(aiCategoryName);
    const exact = kindCats.find((c) => normalizeText(c.name) === normAi);
    if (exact) return exact;
    const partial = kindCats.find(
      (c) => normalizeText(c.name).includes(normAi) || normAi.includes(normalizeText(c.name)),
    );
    if (partial) return partial;
  }
  return suggestCategoryFromDescription(basis, kind, categories) || null;
}

export function findReceiptDuplicates(
  userId: string,
  input: {
    amount?: number | null;
    date?: string | null;
    kind: CategoryKind;
    transactionId?: string | null;
    fileHash?: string | null;
  },
): ReceiptDuplicateMatch[] {
  const matches: ReceiptDuplicateMatch[] = [];
  const seenKeys = new Set<string>();

  if (input.fileHash) {
    const fileMatch = db
      .prepare(
        `SELECT id, description, amount, receipt_date
         FROM receipts
         WHERE user_id = ? AND file_hash = ?
         LIMIT 3`,
      )
      .all(userId, input.fileHash) as Array<Record<string, unknown>>;

    for (const r of fileMatch) {
      const key = `rec-file-${String(r.id)}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        matches.push({
          id: String(r.id),
          source: 'receipt',
          description: String(r.description || 'Comprovante enviado anteriormente'),
          amount: Number(r.amount || 0),
          date: String(r.receipt_date || ''),
          reason: 'Este mesmo arquivo já foi processado e registrado anteriormente',
        });
      }
    }
  }

  const txId = input.transactionId?.trim();
  if (txId && txId.length >= 4) {
    const txMatch = db
      .prepare(
        `SELECT id, description, amount, receipt_date
         FROM receipts
         WHERE user_id = ? AND LOWER(transaction_id) = LOWER(?)
         LIMIT 3`,
      )
      .all(userId, txId) as Array<Record<string, unknown>>;

    for (const r of txMatch) {
      const key = `rec-tx-${String(r.id)}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        matches.push({
          id: String(r.id),
          source: 'receipt',
          description: String(r.description || 'Transação já registrada'),
          amount: Number(r.amount || 0),
          date: String(r.receipt_date || ''),
          reason: `Mesmo identificador de transação (${txId})`,
        });
      }
    }
  }

  const amount = Number(input.amount);
  const date = input.date?.trim();
  if (Number.isFinite(amount) && amount > 0 && date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const minDate = addDaysISO(date, -1);
    const maxDate = addDaysISO(date, 1);

    if (input.kind === 'income') {
      const incRows = db
        .prepare(
          `SELECT id, description, amount, receive_date
           FROM incomes
           WHERE user_id = ? AND ABS(amount - ?) < 0.01 AND receive_date >= ? AND receive_date <= ?
           LIMIT 5`,
        )
        .all(userId, amount, minDate, maxDate) as Array<Record<string, unknown>>;

      for (const r of incRows) {
        const key = `inc-${String(r.id)}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          matches.push({
            id: String(r.id),
            source: 'income',
            description: String(r.description),
            amount: Number(r.amount),
            date: String(r.receive_date),
            reason:
              String(r.receive_date) === date
                ? 'Receita com mesmo valor e mesma data'
                : 'Receita com mesmo valor e data próxima',
          });
        }
      }
    } else {
      const expRows = db
        .prepare(
          `SELECT id, description, amount, date
           FROM expenses
           WHERE user_id = ? AND ABS(amount - ?) < 0.01 AND date >= ? AND date <= ?
           LIMIT 5`,
        )
        .all(userId, amount, minDate, maxDate) as Array<Record<string, unknown>>;

      for (const r of expRows) {
        const key = `exp-${String(r.id)}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          matches.push({
            id: String(r.id),
            source: 'expense',
            description: String(r.description),
            amount: Number(r.amount),
            date: String(r.date),
            reason:
              String(r.date) === date
                ? 'Despesa com mesmo valor e mesma data'
                : 'Despesa com mesmo valor e data próxima',
          });
        }
      }
    }
  }

  return matches;
}

interface RawGeminiReceipt {
  isReadableReceipt?: boolean;
  operationType?: string;
  merchantName?: string | null;
  amount?: number | null;
  date?: string | null;
  time?: string | null;
  description?: string | null;
  items?: Array<{
    name?: string | null;
    quantity?: number | null;
    unitPrice?: number | null;
    totalPrice?: number | null;
  }>;
  paymentMethodDetected?: string | null;
  suggestedCategoryName?: string | null;
  payerName?: string | null;
  payeeName?: string | null;
  institution?: string | null;
  transactionId?: string | null;
  unrecognizedFields?: string[];
  confidenceNotes?: string | null;
}

async function runOcrExtraction(
  userId: string,
  mimeType: string,
  cleanBase64: string,
  fileHash: string,
  draftId: string,
): Promise<ReceiptAnalysisResult> {
  const categories = listCategories(userId);
  const accounts = listAccounts(userId);
  const prefs = getUserPreferences(userId);
  const defaultAccountId = prefs.defaultAccountId || accounts[0]?.id || null;
  const defaultPaymentMethod = prefs.defaultPaymentMethod || 'pix';

  const expenseCategoryNames = categories
    .filter((c) => c.kind === 'expense')
    .map((c) => c.name)
    .join(', ');
  const incomeCategoryNames = categories
    .filter((c) => c.kind === 'income')
    .map((c) => c.name)
    .join(', ');

  let ai: GoogleGenAI;
  try {
    ai = getGenAIClient();
  } catch (err) {
    const failure = classifyError(err);
    const duplicateMatches = findReceiptDuplicates(userId, { kind: 'expense', fileHash });
    return {
      draftId,
      ocrFailed: true,
      errorCode: failure.code,
      errorMessage: failure.message,
      modelUsed: null,
      operationType: 'nao_identificado',
      merchantName: null,
      amount: null,
      date: null,
      time: null,
      description: null,
      items: [],
      paymentMethodDetected: null,
      payerName: null,
      payeeName: null,
      institution: null,
      transactionId: null,
      unrecognizedFields: ['Valor', 'Data', 'Estabelecimento'],
      confidenceNotes: failure.message,
      suggestedKind: 'expense',
      suggestedCategoryId: categories.find((c) => c.kind === 'expense')?.id || null,
      suggestedAccountId: defaultAccountId,
      suggestedPaymentMethod: defaultPaymentMethod,
      fileHash,
      duplicateMatches,
    };
  }

  const systemInstruction = `Você é um extrator rigoroso de OCR e análise de comprovantes financeiros e notas/cupons fiscais brasileiros (Pix enviado, Pix recebido, TED/DOC, boleto bancário, pagamento em débito/crédito/dinheiro, cupom fiscal NFC-e/SAT, nota fiscal NF-e, recibo de compra).
Regras obrigatórias de fidelidade:
1. Primeiro verifique se o documento contém texto legível de um comprovante, recibo ou nota fiscal. Se a imagem estiver em branco, preta, totalmente borrada ou sem dados financeiros legíveis, retorne isReadableReceipt: false, operationType: "nao_identificado", TODOS os demais campos como null (items: []) e liste os campos ausentes em unrecognizedFields.
2. NUNCA invente, chute ou complete dados que não estejam explicitamente visíveis no documento.
3. Se um campo não constar ou estiver ilegível no documento, retorne null (ou [] para items) e adicione o nome amigável em português em unrecognizedFields.
4. Formatos obrigatórios:
   - amount: valor total pago/recebido como número decimal em reais (ex: 150.75). Retorne null se ilegível.
   - date: data da transação em YYYY-MM-DD (ex: 2026-12-04). Retorne null se ilegível.
   - time: horário em HH:MM (ex: 14:35) ou null.
   - merchantName: nome do estabelecimento/loja/fornecedor quando visível no cupom, nota ou comprovante.
   - operationType: exatamente um de "pix_enviado", "pix_recebido", "transferencia", "boleto", "pagamento", "nao_identificado".
   - paymentMethodDetected: forma de pagamento escrita no documento (ex: "Pix", "Cartão de Débito", "Cartão de Crédito", "Dinheiro", "Boleto", "Transferência") ou null se ausente.
   - items: lista de itens discriminados com nome, quantidade, preço unitário e preço total quando houver itens no cupom/nota; caso contrário [].
   - description: resumo curto e fiel da compra ou operação (ex: "Compra em Supermercado Alfa", "Pix para Padaria Central", "Boleto Energia").
   - suggestedCategoryName: escolha a categoria mais provável dentre as disponíveis (Despesas: [${expenseCategoryNames}]; Receitas: [${incomeCategoryNames}]) com base apenas no conteúdo lido, ou null se não houver pista suficiente.
5. Responda apenas JSON válido conforme o schema.`;

  const userPrompt =
    'Verifique se há texto legível de comprovante/nota fiscal e extraia apenas os dados realmente visíveis, sem inventar informações.';

  let parsed: RawGeminiReceipt | null = null;
  let modelUsed: string | null = null;
  let lastFailure: OcrFailure | null = null;

  for (const attemptCfg of OCR_MODEL_CHAIN) {
    if (attemptCfg.retryDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, attemptCfg.retryDelayMs));
    }
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: attemptCfg.model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: cleanBase64,
                },
              },
              { text: userPrompt },
            ],
          },
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: attemptCfg.thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                isReadableReceipt: {
                  type: Type.BOOLEAN,
                  description: 'true somente se houver texto legível de comprovante/nota fiscal; false se em branco, borrado ou ilegível.',
                },
                operationType: {
                  type: Type.STRING,
                  enum: [
                    'pix_enviado',
                    'pix_recebido',
                    'transferencia',
                    'boleto',
                    'pagamento',
                    'nao_identificado',
                  ],
                  description: 'Tipo da operação identificada no comprovante.',
                },
                merchantName: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Nome do estabelecimento, loja ou emissor visível no comprovante.',
                },
                amount: {
                  type: Type.NUMBER,
                  nullable: true,
                  description: 'Valor total exato em reais ou null se ilegível.',
                },
                date: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Data no formato YYYY-MM-DD ou null se ilegível.',
                },
                time: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Horário HH:MM ou null se não informado.',
                },
                description: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Descrição curta da compra ou transação.',
                },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING, description: 'Nome do item discriminado.' },
                      quantity: { type: Type.NUMBER, nullable: true },
                      unitPrice: { type: Type.NUMBER, nullable: true },
                      totalPrice: { type: Type.NUMBER, nullable: true },
                    },
                    required: ['name'],
                  },
                  description: 'Itens discriminados presentes em nota/cupom fiscal ou lista vazia.',
                },
                paymentMethodDetected: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Forma de pagamento identificada no documento ou null.',
                },
                suggestedCategoryName: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Nome da categoria mais provável entre as categorias do usuário.',
                },
                payerName: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Nome do pagador/remetente ou null se ausente.',
                },
                payeeName: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Nome do favorecido/recebedor ou null se ausente.',
                },
                institution: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Instituição financeira/banco visível ou null se ausente.',
                },
                transactionId: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'ID da transação / EndToEndId / Autenticação ou null se ausente.',
                },
                unrecognizedFields: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Lista dos campos ausentes ou ilegíveis.',
                },
                confidenceNotes: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Observações sobre legibilidade ou conferência.',
                },
              },
              required: ['isReadableReceipt', 'operationType', 'unrecognizedFields'],
            },
          },
        }),
        attemptCfg.timeoutMs,
      );

      const rawText = (response.text || '').trim();
      if (!rawText) {
        throw new OcrFailure('INVALID_RESPONSE', 'A IA retornou uma resposta vazia.');
      }
      parsed = parseJsonObjectSafely(rawText) as RawGeminiReceipt;
      modelUsed = attemptCfg.model;
      break;
    } catch (err) {
      lastFailure = classifyError(err);
      console.warn(`Receipt OCR attempt failed (${attemptCfg.model}):`, err instanceof Error ? err.message : err);
      // Do not retry other models if API key is missing or invalid
      if (lastFailure.code === 'API_KEY_MISSING' || lastFailure.code === 'API_KEY_INVALID') {
        break;
      }
    }
  }

  if (!parsed) {
    const failure =
      lastFailure ||
      new OcrFailure(
        'AI_UNAVAILABLE',
        'Não foi possível concluir a leitura automática do comprovante. O arquivo original foi preservado para nova tentativa ou preenchimento manual.',
      );
    const duplicateMatches = findReceiptDuplicates(userId, { kind: 'expense', fileHash });
    return {
      draftId,
      ocrFailed: true,
      errorCode: failure.code,
      errorMessage: failure.message,
      modelUsed: null,
      operationType: 'nao_identificado',
      merchantName: null,
      amount: null,
      date: null,
      time: null,
      description: null,
      items: [],
      paymentMethodDetected: null,
      payerName: null,
      payeeName: null,
      institution: null,
      transactionId: null,
      unrecognizedFields: ['Valor', 'Data', 'Estabelecimento'],
      confidenceNotes: failure.message,
      suggestedKind: 'expense',
      suggestedCategoryId: categories.find((c) => c.kind === 'expense')?.id || null,
      suggestedAccountId: defaultAccountId,
      suggestedPaymentMethod: defaultPaymentMethod,
      fileHash,
      duplicateMatches,
    };
  }

  const isReadable = parsed.isReadableReceipt !== false;

  const validOps: ReceiptOperationType[] = [
    'pix_enviado',
    'pix_recebido',
    'transferencia',
    'boleto',
    'pagamento',
    'nao_identificado',
  ];
  const operationType: ReceiptOperationType =
    isReadable && validOps.includes(parsed.operationType as ReceiptOperationType)
      ? (parsed.operationType as ReceiptOperationType)
      : 'nao_identificado';

  const amount =
    isReadable && typeof parsed.amount === 'number' && Number.isFinite(parsed.amount) && parsed.amount > 0
      ? Math.round(parsed.amount * 100) / 100
      : null;

  const date =
    isReadable && typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date.trim())
      ? parsed.date.trim()
      : null;

  const time =
    isReadable && typeof parsed.time === 'string' && /^\d{2}:\d{2}/.test(parsed.time.trim())
      ? parsed.time.trim().slice(0, 5)
      : null;

  const merchantName = isReadable ? parsed.merchantName?.trim() || null : null;
  const description = isReadable ? parsed.description?.trim() || null : null;
  const payerName = isReadable ? parsed.payerName?.trim() || null : null;
  const payeeName = isReadable ? parsed.payeeName?.trim() || merchantName || null : null;
  const institution = isReadable ? parsed.institution?.trim() || null : null;
  const transactionId = isReadable ? parsed.transactionId?.trim() || null : null;
  const paymentMethodDetected = isReadable ? parsed.paymentMethodDetected?.trim() || null : null;

  const items: ReceiptLineItem[] =
    isReadable && Array.isArray(parsed.items)
      ? parsed.items
        .filter((it) => it && typeof it.name === 'string' && it.name.trim().length > 0)
        .slice(0, 50)
        .map((it) => ({
          name: String(it.name).trim(),
          quantity: typeof it.quantity === 'number' && Number.isFinite(it.quantity) ? it.quantity : null,
          unitPrice:
            typeof it.unitPrice === 'number' && Number.isFinite(it.unitPrice)
              ? Math.round(it.unitPrice * 100) / 100
              : null,
          totalPrice:
            typeof it.totalPrice === 'number' && Number.isFinite(it.totalPrice)
              ? Math.round(it.totalPrice * 100) / 100
              : null,
        }))
    : [];

  const missingSet = new Set<string>(Array.isArray(parsed.unrecognizedFields) ? parsed.unrecognizedFields : []);
  if (operationType === 'nao_identificado') missingSet.add('Tipo de operação');
  if (amount === null) missingSet.add('Valor total');
  if (!date) missingSet.add('Data da transação');
  if (!merchantName && !payeeName) missingSet.add('Estabelecimento / Favorecido');
  if (!paymentMethodDetected && operationType === 'nao_identificado') missingSet.add('Forma de pagamento');

  const suggestedKind: CategoryKind = operationType === 'pix_recebido' ? 'income' : 'expense';
  const suggestionBasis = [
    description,
    merchantName,
    payeeName,
    payerName,
    items.map((i) => i.name).join(' '),
  ]
    .filter(Boolean)
    .join(' ');
  const suggestedCat = matchCategoryByAiOrHeuristic(
    parsed.suggestedCategoryName?.trim() || null,
    suggestionBasis,
    suggestedKind,
    categories,
  );

  let suggestedAccountId: string | null = defaultAccountId;
  if (institution && accounts.length > 0) {
    const normInst = normalizeText(institution);
    const matchedAcc = accounts.find(
      (a) =>
        normInst.includes(normalizeText(a.institution)) ||
        normalizeText(a.institution).includes(normInst) ||
        normInst.includes(normalizeText(a.name)) ||
        normalizeText(a.name).includes(normInst),
    );
    if (matchedAcc) {
      suggestedAccountId = matchedAcc.id;
    }
  }

  const suggestedPaymentMethod = mapDetectedPaymentMethod(
    paymentMethodDetected,
    operationType,
    defaultPaymentMethod,
  );

  const duplicateMatches = findReceiptDuplicates(userId, {
    amount,
    date,
    kind: suggestedKind,
    transactionId,
    fileHash,
  });

  return {
    draftId,
    ocrFailed: false,
    errorCode: null,
    errorMessage: null,
    modelUsed,
    operationType,
    merchantName,
    amount,
    date,
    time,
    description,
    items,
    paymentMethodDetected,
    payerName,
    payeeName,
    institution,
    transactionId,
    unrecognizedFields: Array.from(missingSet),
    confidenceNotes: parsed.confidenceNotes?.trim() || null,
    suggestedKind,
    suggestedCategoryId: suggestedCat?.id || null,
    suggestedAccountId,
    suggestedPaymentMethod,
    fileHash,
    duplicateMatches,
  };
}

export async function analyzeReceiptDocument(
  userId: string,
  input: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  },
): Promise<ReceiptAnalysisResult> {
  const mimeType = normalizeMimeType(input.mimeType || '');
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new ServiceError('Formato não suportado. Envie JPG, PNG, WebP ou PDF.');
  }

  const cleanBase64 = stripDataUrlPrefix(input.dataBase64 || '');
  if (!cleanBase64) {
    throw new ServiceError('Arquivo do comprovante vazio ou inválido.');
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) {
    throw new ServiceError('Não foi possível ler o arquivo enviado.');
  }
  if (buffer.length > MAX_FILE_BYTES) {
    throw new ServiceError('O arquivo excede o limite máximo de 10 MB.');
  }

  // Persist the original document immediately BEFORE invoking AI so it is NEVER lost on error/timeout
  const draftId = crypto.randomUUID();
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const safeExt = extFromMime(mimeType);
  const safeFileName = sanitizeFileName(input.fileName, safeExt);
  const userDir = path.join(receiptsRootDir, userId);
  if (!fs.existsSync(userDir)) {
    fs.mkdirSync(userDir, { recursive: true });
  }
  const relativeStoragePath = path.join(userId, `draft_${draftId}${safeExt}`);
  const fullStoragePath = resolveConfinedPath(relativeStoragePath);
  fs.writeFileSync(fullStoragePath, buffer);

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO receipt_drafts (
      id, user_id, file_name, mime_type, file_size, file_hash, storage_path, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'analyzing', ?, ?)`,
  ).run(draftId, userId, safeFileName, mimeType, buffer.length, fileHash, relativeStoragePath, now, now);
  checkpointDb('PASSIVE');

  const result = await runOcrExtraction(userId, mimeType, cleanBase64, fileHash, draftId);

  db.prepare(
    `UPDATE receipt_drafts
     SET status = ?, last_error = ?, analysis_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    result.ocrFailed ? 'ocr_failed' : 'analyzed',
    result.errorMessage || null,
    JSON.stringify(result),
    new Date().toISOString(),
    draftId,
    userId,
  );
  checkpointDb('PASSIVE');

  return result;
}

export async function reanalyzeReceiptDraft(
  userId: string,
  draftId: string,
): Promise<ReceiptAnalysisResult> {
  const row = db
    .prepare(
      `SELECT id, file_name, mime_type, file_hash, storage_path, status
       FROM receipt_drafts
       WHERE id = ? AND user_id = ?`,
    )
    .get(draftId, userId) as
    | {
        id: string;
        file_name: string;
        mime_type: string;
        file_hash: string;
        storage_path: string;
        status: string;
      }
    | undefined;

  if (!row) {
    throw new ServiceError('Documento preservado não encontrado.', 404);
  }
  if (row.status === 'confirmed') {
    throw new ServiceError('Este comprovante já foi confirmado em um lançamento.', 400);
  }

  const fullPath = resolveConfinedPath(row.storage_path);
  if (!fs.existsSync(fullPath)) {
    throw new ServiceError('Arquivo original do comprovante não encontrado no armazenamento.', 404);
  }

  db.prepare("UPDATE receipt_drafts SET status = 'analyzing', updated_at = ? WHERE id = ? AND user_id = ?").run(
    new Date().toISOString(),
    draftId,
    userId,
  );

  const buffer = fs.readFileSync(fullPath);
  const cleanBase64 = buffer.toString('base64');
  const result = await runOcrExtraction(userId, row.mime_type, cleanBase64, row.file_hash, draftId);

  db.prepare(
    `UPDATE receipt_drafts
     SET status = ?, last_error = ?, analysis_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    result.ocrFailed ? 'ocr_failed' : 'analyzed',
    result.errorMessage || null,
    JSON.stringify(result),
    new Date().toISOString(),
    draftId,
    userId,
  );
  checkpointDb('PASSIVE');

  return result;
}

export function listReceiptDrafts(userId: string): ReceiptDraftRecord[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, file_name, mime_type, file_size, file_hash, status, last_error, analysis_json, created_at, updated_at
       FROM receipt_drafts
       WHERE user_id = ? AND status != 'confirmed'
       ORDER BY updated_at DESC
       LIMIT 30`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let parsedAnalysis: ReceiptAnalysisResult | null = null;
    if (r.analysis_json) {
      try {
        parsedAnalysis = JSON.parse(String(r.analysis_json)) as ReceiptAnalysisResult;
      } catch {
        parsedAnalysis = null;
      }
    }
    return {
      id: String(r.id),
      userId: String(r.user_id),
      fileName: String(r.file_name),
      mimeType: String(r.mime_type),
      fileSize: Number(r.file_size),
      fileHash: String(r.file_hash),
      status: String(r.status) as ReceiptDraftRecord['status'],
      lastError: r.last_error ? String(r.last_error) : null,
      analysis: parsedAnalysis,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });
}

export function getReceiptDraftFileForUser(
  userId: string,
  draftId: string,
): { fullPath: string; mimeType: string; fileName: string } {
  const row = db
    .prepare('SELECT id, storage_path, mime_type, file_name FROM receipt_drafts WHERE id = ? AND user_id = ?')
    .get(draftId, userId) as
    | { id: string; storage_path: string; mime_type: string; file_name: string }
    | undefined;

  if (!row) {
    throw new ServiceError('Comprovante preservado não encontrado ou acesso negado.', 404);
  }
  const fullPath = resolveConfinedPath(row.storage_path);
  if (!fs.existsSync(fullPath)) {
    throw new ServiceError('Arquivo do comprovante não encontrado no armazenamento.', 404);
  }
  return {
    fullPath,
    mimeType: row.mime_type,
    fileName: row.file_name,
  };
}

export function deleteReceiptDraft(userId: string, draftId: string): void {
  const row = db
    .prepare('SELECT id, storage_path, status FROM receipt_drafts WHERE id = ? AND user_id = ?')
    .get(draftId, userId) as { id: string; storage_path: string; status: string } | undefined;

  if (!row) {
    throw new ServiceError('Documento não encontrado.', 404);
  }
  if (row.status !== 'confirmed') {
    const fullPath = resolveConfinedPath(row.storage_path);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
  db.prepare('DELETE FROM receipt_drafts WHERE id = ? AND user_id = ?').run(draftId, userId);
  checkpointDb('PASSIVE');
}

export function confirmReceiptAndCreateEntry(
  userId: string,
  input: {
    draftId?: string | null;
    fileName?: string;
    mimeType?: string;
    dataBase64?: string;
    kind: CategoryKind;
    operationType: ReceiptOperationType;
    merchantName?: string;
    paymentMethodDetected?: string;
    items?: ReceiptLineItem[];
    description: string;
    amount: number;
    date: string;
    time?: string | null;
    categoryId?: string;
    accountId?: string;
    paymentMethod?: PaymentMethod;
    settled?: boolean;
    payerName?: string;
    payeeName?: string;
    institution?: string;
    transactionId?: string;
    notes?: string;
    confirmDuplicate?: boolean;
  },
): { receipt: ReceiptRecord; entry: Income | Expense } {
  let mimeType = '';
  let fileName = '';
  let fileSize = 0;
  let fileHash = '';
  let sourceDraft: { id: string; storage_path: string } | null = null;
  let uploadBuffer: Buffer | null = null;

  if (input.draftId) {
    const draft = db
      .prepare(
        'SELECT id, file_name, mime_type, file_size, file_hash, storage_path, status FROM receipt_drafts WHERE id = ? AND user_id = ?',
      )
      .get(input.draftId, userId) as
      | {
          id: string;
          file_name: string;
          mime_type: string;
          file_size: number;
          file_hash: string;
          storage_path: string;
          status: string;
        }
      | undefined;

    if (!draft) {
      throw new ServiceError('Documento preservado não encontrado. Envie o arquivo novamente.', 404);
    }
    const draftFullPath = resolveConfinedPath(draft.storage_path);
    if (!fs.existsSync(draftFullPath)) {
      throw new ServiceError('Arquivo do comprovante não encontrado no armazenamento.', 404);
    }
    mimeType = normalizeMimeType(draft.mime_type);
    fileName = draft.file_name;
    fileSize = draft.file_size;
    fileHash = draft.file_hash;
    sourceDraft = { id: draft.id, storage_path: draft.storage_path };
  } else {
    mimeType = normalizeMimeType(input.mimeType || '');
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new ServiceError('Formato de comprovante inválido. Use JPG, PNG, WebP ou PDF.');
    }
    const cleanBase64 = stripDataUrlPrefix(input.dataBase64 || '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
      throw new ServiceError('Arquivo do comprovante inválido ou maior que 10 MB.');
    }
    uploadBuffer = buffer;
    fileSize = buffer.length;
    fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
    fileName = sanitizeFileName(input.fileName || '', extFromMime(mimeType));
  }

  const duplicateMatches = findReceiptDuplicates(userId, {
    amount: input.amount,
    date: input.date,
    kind: input.kind,
    transactionId: input.transactionId,
    fileHash,
  });

  if (duplicateMatches.length > 0 && !input.confirmDuplicate) {
    throw new ReceiptDuplicateError(duplicateMatches);
  }

  const receiptId = crypto.randomUUID();
  const userDir = path.join(receiptsRootDir, userId);
  if (!fs.existsSync(userDir)) {
    fs.mkdirSync(userDir, { recursive: true });
  }
  const safeExt = extFromMime(mimeType);
  const relativeStoragePath = path.join(userId, `${receiptId}${safeExt}`);
  const fullStoragePath = resolveConfinedPath(relativeStoragePath);

  if (sourceDraft) {
    const draftFullPath = resolveConfinedPath(sourceDraft.storage_path);
    fs.copyFileSync(draftFullPath, fullStoragePath);
  } else if (uploadBuffer) {
    fs.writeFileSync(fullStoragePath, uploadBuffer);
  }

  const cleanItems: ReceiptLineItem[] = Array.isArray(input.items)
    ? input.items
        .filter((it) => it && typeof it.name === 'string' && it.name.trim().length > 0)
        .slice(0, 50)
        .map((it) => ({
          name: it.name.trim(),
          quantity: typeof it.quantity === 'number' && Number.isFinite(it.quantity) ? it.quantity : null,
          unitPrice: typeof it.unitPrice === 'number' && Number.isFinite(it.unitPrice) ? it.unitPrice : null,
          totalPrice: typeof it.totalPrice === 'number' && Number.isFinite(it.totalPrice) ? it.totalPrice : null,
        }))
    : [];

  const summaryParts: string[] = [];
  if (input.notes?.trim()) summaryParts.push(input.notes.trim());
  if (input.merchantName?.trim()) summaryParts.push(`Estabelecimento: ${input.merchantName.trim()}`);
  if (input.institution?.trim()) summaryParts.push(`Instituição: ${input.institution.trim()}`);
  if (input.payeeName?.trim() && input.kind === 'expense' && input.payeeName.trim() !== input.merchantName?.trim()) {
    summaryParts.push(`Favorecido: ${input.payeeName.trim()}`);
  }
  if (input.payerName?.trim() && input.kind === 'income') summaryParts.push(`Pagador: ${input.payerName.trim()}`);
  if (input.transactionId?.trim()) summaryParts.push(`ID: ${input.transactionId.trim()}`);
  const combinedNotes = summaryParts.join(' · ');

  let createdEntry: Income | Expense;
  try {
    if (input.kind === 'income') {
      createdEntry = createIncome(userId, {
        description: input.description,
        amount: input.amount,
        categoryId: input.categoryId,
        receiveDate: input.date,
        competenceDate: input.date,
        accountId: input.accountId,
        status: input.settled === false ? 'pendente' : 'recebido',
        notes: combinedNotes,
      });
    } else {
      createdEntry = createExpense(userId, {
        description: input.description,
        amount: input.amount,
        categoryId: input.categoryId,
        date: input.date,
        dueDate: input.date,
        accountId: input.accountId,
        paymentMethod: input.paymentMethod || 'pix',
        status: input.settled === false ? 'pendente' : 'paga',
        notes: combinedNotes,
      });
    }

    const createdAt = new Date().toISOString();
    const safeFileName = sanitizeFileName(fileName, safeExt);

    db.prepare(
      `INSERT INTO receipts (
        id, user_id, linked_type, linked_id, file_name, mime_type, file_size, file_hash,
        storage_path, operation_type, merchant_name, payment_method_detected, items_json,
        amount, receipt_date, receipt_time, description,
        payer_name, payee_name, institution, transaction_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      receiptId,
      userId,
      input.kind,
      createdEntry.id,
      safeFileName,
      mimeType,
      fileSize,
      fileHash,
      relativeStoragePath,
      input.operationType || 'nao_identificado',
      input.merchantName?.trim() || '',
      input.paymentMethodDetected?.trim() || '',
      JSON.stringify(cleanItems),
      createdEntry.amount,
      input.date,
      input.time || null,
      input.description.trim(),
      input.payerName?.trim() || '',
      input.payeeName?.trim() || input.merchantName?.trim() || '',
      input.institution?.trim() || '',
      input.transactionId?.trim() || '',
      createdAt,
    );

    if (sourceDraft) {
      db.prepare(
        `UPDATE receipt_drafts
         SET status = 'confirmed', linked_receipt_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).run(receiptId, createdAt, sourceDraft.id, userId);
      const draftFullPath = resolveConfinedPath(sourceDraft.storage_path);
      if (fs.existsSync(draftFullPath)) {
        try {
          fs.unlinkSync(draftFullPath);
        } catch {
          // Non-fatal cleanup since final copy is already persisted
        }
      }
    }
    checkpointDb('PASSIVE');
  } catch (err) {
    // Only clean up the new receipt copy; NEVER delete the preserved sourceDraft!
    if (fs.existsSync(fullStoragePath)) {
      try {
        fs.unlinkSync(fullStoragePath);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw err;
  }

  const receipt = listReceipts(userId).find((r) => r.id === receiptId)!;
  return { receipt, entry: createdEntry };
}

export function listReceipts(
  userId: string,
  filters?: { q?: string; year?: string; month?: string; operationType?: string },
): ReceiptRecord[] {
  const rows = db
    .prepare(
      `SELECT r.*,
              CASE WHEN r.linked_type = 'income' THEN i.description ELSE e.description END AS linked_title,
              CASE WHEN r.linked_type = 'income' THEN i.status ELSE e.status END AS linked_status,
              CASE WHEN r.linked_type = 'income' THEN ia.name ELSE ea.name END AS account_name,
              CASE WHEN r.linked_type = 'income' THEN ic.name ELSE ec.name END AS category_name
       FROM receipts r
       LEFT JOIN incomes i ON r.linked_type = 'income' AND i.id = r.linked_id AND i.user_id = r.user_id
       LEFT JOIN expenses e ON r.linked_type = 'expense' AND e.id = r.linked_id AND e.user_id = r.user_id
       LEFT JOIN bank_accounts ia ON ia.id = i.account_id
       LEFT JOIN bank_accounts ea ON ea.id = e.account_id
       LEFT JOIN categories ic ON ic.id = i.category_id
       LEFT JOIN categories ec ON ec.id = e.category_id
       WHERE r.user_id = ?
       ORDER BY COALESCE(r.receipt_date, substr(r.created_at, 1, 10)) DESC, r.created_at DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const q = filters?.q?.trim().toLowerCase() || '';

  return rows
    .map((r) => {
      let items: ReceiptLineItem[] = [];
      if (r.items_json) {
        try {
          const parsed = JSON.parse(String(r.items_json));
          if (Array.isArray(parsed)) items = parsed;
        } catch {
          items = [];
        }
      }
      return {
        id: String(r.id),
        userId: String(r.user_id),
        linkedType: (r.linked_type === 'income' ? 'income' : 'expense') as 'income' | 'expense',
        linkedId: String(r.linked_id),
        fileName: String(r.file_name),
        mimeType: String(r.mime_type),
        fileSize: Number(r.file_size),
        operationType: String(r.operation_type) as ReceiptOperationType,
        merchantName: String(r.merchant_name || ''),
        paymentMethodDetected: String(r.payment_method_detected || ''),
        items,
        amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : null,
        receiptDate: r.receipt_date ? String(r.receipt_date) : null,
        receiptTime: r.receipt_time ? String(r.receipt_time) : null,
        description: String(r.description || ''),
        payerName: String(r.payer_name || ''),
        payeeName: String(r.payee_name || ''),
        institution: String(r.institution || ''),
        transactionId: String(r.transaction_id || ''),
        createdAt: String(r.created_at),
        linkedTitle: r.linked_title ? String(r.linked_title) : undefined,
        linkedStatus: r.linked_status ? String(r.linked_status) : undefined,
        accountName: r.account_name ? String(r.account_name) : undefined,
        categoryName: r.category_name ? String(r.category_name) : undefined,
      };
    })
    .filter((rec) => {
      const dateStr = rec.receiptDate || rec.createdAt.slice(0, 10);
      if (filters?.year && filters.year !== 'all' && !dateStr.startsWith(`${filters.year}-`)) return false;
      if (filters?.month && filters.month !== 'all') {
        const mm = filters.month.padStart(2, '0');
        if (dateStr.slice(5, 7) !== mm) return false;
      }
      if (filters?.operationType && filters.operationType !== 'all' && rec.operationType !== filters.operationType) {
        return false;
      }
      if (q) {
        const hay = `${rec.description} ${rec.merchantName || ''} ${rec.payerName} ${rec.payeeName} ${rec.institution} ${rec.transactionId} ${rec.fileName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
}

export function getReceiptFileForUser(
  userId: string,
  receiptId: string,
): { fullPath: string; mimeType: string; fileName: string } {
  const row = db
    .prepare('SELECT id, user_id, storage_path, mime_type, file_name FROM receipts WHERE id = ? AND user_id = ?')
    .get(receiptId, userId) as
    | { id: string; user_id: string; storage_path: string; mime_type: string; file_name: string }
    | undefined;

  if (!row) {
    throw new ServiceError('Comprovante não encontrado ou acesso negado.', 404);
  }

  const resolved = resolveConfinedPath(row.storage_path);
  if (!fs.existsSync(resolved)) {
    throw new ServiceError('Arquivo do comprovante não encontrado no armazenamento.', 404);
  }

  return {
    fullPath: resolved,
    mimeType: row.mime_type,
    fileName: row.file_name,
  };
}

export function deleteReceiptAttachment(userId: string, receiptId: string): void {
  const row = db
    .prepare('SELECT id, storage_path FROM receipts WHERE id = ? AND user_id = ?')
    .get(receiptId, userId) as { id: string; storage_path: string } | undefined;

  if (!row) {
    throw new ServiceError('Comprovante não encontrado.', 404);
  }

  const resolved = resolveConfinedPath(row.storage_path);
  if (fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }

  db.prepare('DELETE FROM receipts WHERE id = ? AND user_id = ?').run(receiptId, userId);
  checkpointDb('PASSIVE');
}
