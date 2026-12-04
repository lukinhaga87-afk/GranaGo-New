import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkpointDb, db, receiptsRootDir, withTransaction } from './db.ts';
import { getGamificationOverview, getXpEvolutionByMonth } from './gamificationService.ts';
import type {
  AccountType,
  AnnualSummaryData,
  BankAccount,
  CardInstallment,
  CardInvoice,
  CardPurchase,
  Category,
  CategoryKind,
  CreditCard,
  DashboardData,
  EmergencyReserveConfig,
  Expense,
  Goal,
  HistoryRecord,
  HistoryResponse,
  Income,
  MonthlyBudgetItem,
  Movement,
  PaymentMethod,
  PeriodComparisonData,
  RecurringExpense,
  ReportsData,
  UpcomingBill,
  UserPreferences,
} from '../src/types/finance.ts';

function uid(): string {
  return crypto.randomUUID();
}

function roundMoney(v: number): number {
  return Math.round((Number(v) + Number.EPSILON) * 100) / 100;
}

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function addMonths(yearMonth: string, offset: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const dt = new Date(y, m - 1 + offset, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function clampDayInMonth(yearMonth: string, day: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const maxDay = new Date(y, m, 0).getDate();
  const safeDay = Math.min(Math.max(1, day), maxDay);
  return `${y}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function formatShortMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  return `${names[(m || 1) - 1]}/${String(y).slice(2)}`;
}

function listMonthsBetween(startDate: string, endDate: string): string[] {
  const startYM = startDate.slice(0, 7);
  const endYM = endDate.slice(0, 7);
  const result: string[] = [];
  let current = startYM;
  let guard = 0;
  while (current <= endYM && guard < 60) {
    result.push(current);
    current = addMonths(current, 1);
    guard += 1;
  }
  if (result.length === 0) {
    result.push(todayISO().slice(0, 7));
  }
  return result;
}

export class ServiceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function seedUserDefaults(userId: string): void {
  const existingCats = db.prepare('SELECT COUNT(*) as cnt FROM categories WHERE user_id = ?').get(userId) as {
    cnt: number;
  };
  if (existingCats.cnt === 0) {
    const defaults: Array<{ name: string; kind: CategoryKind; color: string; isEssential: number }> = [
      { name: 'Salário', kind: 'income', color: '#16A34A', isEssential: 0 },
      { name: 'Freelance', kind: 'income', color: '#15803D', isEssential: 0 },
      { name: 'Rendimentos', kind: 'income', color: '#0B3B2B', isEssential: 0 },
      { name: 'Reembolso', kind: 'income', color: '#0EA5E9', isEssential: 0 },
      { name: 'Vendas', kind: 'income', color: '#22C55E', isEssential: 0 },
      { name: 'Outras Receitas', kind: 'income', color: '#64748B', isEssential: 0 },
      { name: 'Moradia', kind: 'expense', color: '#0B3B2B', isEssential: 1 },
      { name: 'Alimentação', kind: 'expense', color: '#14532D', isEssential: 1 },
      { name: 'Transporte', kind: 'expense', color: '#0F766E', isEssential: 1 },
      { name: 'Saúde', kind: 'expense', color: '#DC2626', isEssential: 1 },
      { name: 'Contas Básicas', kind: 'expense', color: '#D97706', isEssential: 1 },
      { name: 'Educação', kind: 'expense', color: '#4338CA', isEssential: 1 },
      { name: 'Lazer', kind: 'expense', color: '#D4AF37', isEssential: 0 },
      { name: 'Assinaturas', kind: 'expense', color: '#7C3AED', isEssential: 0 },
      { name: 'Compras', kind: 'expense', color: '#DB2777', isEssential: 0 },
      { name: 'Outros Gastos', kind: 'expense', color: '#64748B', isEssential: 0 },
    ];
    const insert = db.prepare(
      'INSERT INTO categories (id, user_id, name, kind, color, is_essential) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const c of defaults) {
      insert.run(uid(), userId, c.name, c.kind, c.color, c.isEssential);
    }
  }

  ensureTransportSubcategories(userId);

  const existingReserve = db
    .prepare('SELECT id FROM emergency_reserves WHERE user_id = ?')
    .get(userId) as { id: string } | undefined;
  if (!existingReserve) {
    db.prepare(
      'INSERT INTO emergency_reserves (id, user_id, current_amount, target_months, monthly_essential_expense, updated_at) VALUES (?, ?, 0, 6, 0, ?)',
    ).run(uid(), userId, new Date().toISOString());
  }

  const existingAccount = db
    .prepare('SELECT id FROM bank_accounts WHERE user_id = ? LIMIT 1')
    .get(userId) as { id: string } | undefined;
  if (!existingAccount) {
    createAccount(userId, {
      institution: 'Carteira',
      name: 'Carteira Principal',
      accountType: 'carteira',
      initialBalance: 0,
      color: '#14532D',
      iconText: 'GG',
    });
  }
}

export function ensureTransportSubcategories(userId: string): {
  parentId: string;
  financingId: string;
  fuelId: string;
  maintenanceId: string;
} {
  const rows = db
    .prepare(
      "SELECT id, name, parent_category_id, system_code FROM categories WHERE user_id = ? AND kind = 'expense'",
    )
    .all(userId) as Array<{
    id: string;
    name: string;
    parent_category_id: string | null;
    system_code: string | null;
  }>;

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();

  let parent = rows.find((r) => r.system_code === 'transport_root' || normalize(r.name) === 'transporte');
  if (!parent) {
    const parentId = uid();
    db.prepare(
      "INSERT INTO categories (id, user_id, name, kind, color, is_essential, parent_category_id, system_code) VALUES (?, ?, 'Transporte', 'expense', '#0F766E', 1, NULL, 'transport_root')",
    ).run(parentId, userId);
    parent = { id: parentId, name: 'Transporte', parent_category_id: null, system_code: 'transport_root' };
  } else if (parent.system_code !== 'transport_root') {
    db.prepare("UPDATE categories SET system_code = 'transport_root' WHERE id = ? AND user_id = ?").run(
      parent.id,
      userId,
    );
  }

  const ensureChild = (
    systemCode: 'transport_financing' | 'transport_fuel' | 'transport_maintenance',
    defaultName: string,
    matchNames: string[],
    color: string,
  ): string => {
    const existing = rows.find(
      (r) => r.system_code === systemCode || matchNames.includes(normalize(r.name)),
    );
    if (existing) {
      if (existing.system_code !== systemCode || existing.parent_category_id !== parent!.id) {
        db.prepare(
          'UPDATE categories SET parent_category_id = ?, system_code = ? WHERE id = ? AND user_id = ?',
        ).run(parent!.id, systemCode, existing.id, userId);
      }
      return existing.id;
    }
    const id = uid();
    db.prepare(
      'INSERT INTO categories (id, user_id, name, kind, color, is_essential, parent_category_id, system_code) VALUES (?, ?, ?, \'expense\', ?, 1, ?, ?)',
    ).run(id, userId, defaultName, color, parent!.id, systemCode);
    return id;
  };

  const financingId = ensureChild(
    'transport_financing',
    'Financiamento (Transporte)',
    ['financiamento (transporte)', 'financiamento', 'financiamento veiculo', 'financiamento de veiculo'],
    '#0B3B2B',
  );
  const fuelId = ensureChild(
    'transport_fuel',
    'Combustível',
    ['combustivel', 'combustivel (transporte)'],
    '#0F766E',
  );
  const maintenanceId = ensureChild(
    'transport_maintenance',
    'Manutenção (Veículo)',
    ['manutencao (veiculo)', 'manutencao veiculo', 'manutencao (transporte)', 'manutencao automotiva'],
    '#D97706',
  );

  return { parentId: parent.id, financingId, fuelId, maintenanceId };
}

export function getUserPreferences(userId: string): UserPreferences {
  const row = db
    .prepare('SELECT default_account_id, default_payment_method FROM users WHERE id = ?')
    .get(userId) as { default_account_id: string | null; default_payment_method: PaymentMethod } | undefined;
  return {
    defaultAccountId: row?.default_account_id || null,
    defaultPaymentMethod: row?.default_payment_method || 'pix',
  };
}

export function updateUserPreferences(
  userId: string,
  input: { defaultAccountId?: string | null; defaultPaymentMethod?: PaymentMethod },
): UserPreferences {
  if (input.defaultAccountId) {
    const acc = db
      .prepare('SELECT id FROM bank_accounts WHERE id = ? AND user_id = ?')
      .get(input.defaultAccountId, userId);
    if (!acc) throw new ServiceError('Conta padrão inválida.', 404);
  }
  const method: PaymentMethod = input.defaultPaymentMethod || 'pix';
  db.prepare('UPDATE users SET default_account_id = ?, default_payment_method = ? WHERE id = ?').run(
    input.defaultAccountId || null,
    method,
    userId,
  );
  return getUserPreferences(userId);
}

function resolveAccountId(userId: string, requestedAccountId?: string): string {
  if (requestedAccountId) {
    const acc = db
      .prepare('SELECT id FROM bank_accounts WHERE id = ? AND user_id = ?')
      .get(requestedAccountId, userId) as { id: string } | undefined;
    if (!acc) throw new ServiceError('Conta bancária inválida.');
    return acc.id;
  }

  const prefs = getUserPreferences(userId);
  if (prefs.defaultAccountId) {
    const prefAcc = db
      .prepare('SELECT id FROM bank_accounts WHERE id = ? AND user_id = ?')
      .get(prefs.defaultAccountId, userId) as { id: string } | undefined;
    if (prefAcc) return prefAcc.id;
  }

  const first = db
    .prepare('SELECT id FROM bank_accounts WHERE user_id = ? ORDER BY created_at ASC LIMIT 1')
    .get(userId) as { id: string } | undefined;
  if (first) return first.id;

  // Auto-create a default wallet if the user hasn't created any bank account yet
  const created = createAccount(userId, {
    institution: 'Carteira',
    name: 'Carteira Principal',
    accountType: 'carteira',
    initialBalance: 0,
    color: '#14532D',
    iconText: 'GG',
  });
  return created.id;
}

export function recomputeAccountBalance(userId: string, accountId: string): number {
  const account = db
    .prepare('SELECT id, initial_balance FROM bank_accounts WHERE id = ? AND user_id = ?')
    .get(accountId, userId) as { id: string; initial_balance: number } | undefined;
  if (!account) return 0;

  const sums = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN type IN ('receita', 'transferencia_entrada', 'retirada_caixinha', 'retirada_reserva') THEN amount ELSE 0 END), 0) AS inflows,
        COALESCE(SUM(CASE WHEN type IN ('despesa', 'transferencia_saida', 'pagamento_fatura', 'aporte_caixinha', 'aporte_reserva') THEN amount ELSE 0 END), 0) AS outflows
       FROM movements
       WHERE user_id = ? AND account_id = ?`,
    )
    .get(userId, accountId) as { inflows: number; outflows: number };

  const newBalance = roundMoney(account.initial_balance + sums.inflows - sums.outflows);
  db.prepare('UPDATE bank_accounts SET current_balance = ? WHERE id = ? AND user_id = ?').run(
    newBalance,
    accountId,
    userId,
  );
  return newBalance;
}

export function recomputeCardState(userId: string, cardId: string): void {
  const card = db
    .prepare('SELECT id, total_limit FROM credit_cards WHERE id = ? AND user_id = ?')
    .get(cardId, userId) as { id: string; total_limit: number } | undefined;
  if (!card) return;

  const invoices = db
    .prepare('SELECT id, closing_date, status FROM card_invoices WHERE card_id = ? AND user_id = ?')
    .all(cardId, userId) as Array<{ id: string; closing_date: string; status: string }>;

  const today = todayISO();
  const sumInvStmt = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE invoice_id = ? AND user_id = ?',
  );
  const updateInvStmt = db.prepare(
    'UPDATE card_invoices SET total_amount = ?, status = ? WHERE id = ? AND user_id = ?',
  );

  for (const inv of invoices) {
    const row = sumInvStmt.get(inv.id, userId) as { total: number };
    const totalAmount = roundMoney(row.total);
    let nextStatus = inv.status;
    if (inv.status !== 'paga') {
      nextStatus = today > inv.closing_date ? 'fechada' : 'aberta';
    }
    updateInvStmt.run(totalAmount, nextStatus, inv.id, userId);
  }

  const usedRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS used
       FROM card_installments
       WHERE card_id = ? AND user_id = ? AND status = 'pendente'`,
    )
    .get(cardId, userId) as { used: number };

  const usedLimit = roundMoney(usedRow.used);
  const availableLimit = roundMoney(card.total_limit - usedLimit);
  db.prepare('UPDATE credit_cards SET used_limit = ?, available_limit = ? WHERE id = ? AND user_id = ?').run(
    usedLimit,
    availableLimit,
    cardId,
    userId,
  );
}

// ---------- Categories ----------
export function listCategories(userId: string): Category[] {
  const rows = db
    .prepare(
      'SELECT id, user_id, name, kind, color, is_essential, parent_category_id, system_code FROM categories WHERE user_id = ? ORDER BY kind ASC, name ASC',
    )
    .all(userId) as Array<{
    id: string;
    user_id: string;
    name: string;
    kind: CategoryKind;
    color: string;
    is_essential: number;
    parent_category_id: string | null;
    system_code: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    name: r.name,
    kind: r.kind,
    color: r.color,
    isEssential: r.is_essential === 1,
    parentCategoryId: r.parent_category_id || null,
    systemCode: r.system_code || null,
  }));
}

export function createCategory(
  userId: string,
  input: { name: string; kind: CategoryKind; color: string; isEssential?: boolean },
): Category {
  const name = input.name?.trim();
  if (!name) throw new ServiceError('Nome da categoria é obrigatório.');
  const id = uid();
  const isEss = input.kind === 'expense' && input.isEssential ? 1 : 0;
  db.prepare(
    'INSERT INTO categories (id, user_id, name, kind, color, is_essential) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, userId, name, input.kind, input.color || '#142B3B', isEss);
  return {
    id,
    userId,
    name,
    kind: input.kind,
    color: input.color || '#142B3B',
    isEssential: isEss === 1,
  };
}

export function updateCategory(
  userId: string,
  categoryId: string,
  input: { name: string; color: string; isEssential?: boolean },
): Category {
  const existing = db
    .prepare('SELECT id, user_id, kind FROM categories WHERE id = ? AND user_id = ?')
    .get(categoryId, userId) as { id: string; user_id: string; kind: CategoryKind } | undefined;
  if (!existing) throw new ServiceError('Categoria não encontrada.', 404);
  const name = input.name?.trim();
  if (!name) throw new ServiceError('Nome da categoria é obrigatório.');
  const isEss = existing.kind === 'expense' && input.isEssential ? 1 : 0;
  db.prepare('UPDATE categories SET name = ?, color = ?, is_essential = ? WHERE id = ? AND user_id = ?').run(
    name,
    input.color || '#142B3B',
    isEss,
    categoryId,
    userId,
  );
  return {
    id: existing.id,
    userId,
    name,
    kind: existing.kind,
    color: input.color || '#142B3B',
    isEssential: isEss === 1,
  };
}

export function deleteCategory(userId: string, categoryId: string): void {
  const usedIncomes = db
    .prepare('SELECT COUNT(*) as c FROM incomes WHERE user_id = ? AND category_id = ?')
    .get(userId, categoryId) as { c: number };
  const usedExpenses = db
    .prepare('SELECT COUNT(*) as c FROM expenses WHERE user_id = ? AND category_id = ?')
    .get(userId, categoryId) as { c: number };
  const usedCards = db
    .prepare('SELECT COUNT(*) as c FROM card_purchases WHERE user_id = ? AND category_id = ?')
    .get(userId, categoryId) as { c: number };
  const usedRecurrences = db
    .prepare("SELECT COUNT(*) as c FROM recurring_expenses WHERE user_id = ? AND category_id = ? AND status = 'active'")
    .get(userId, categoryId) as { c: number };
  if (usedIncomes.c > 0 || usedExpenses.c > 0 || usedCards.c > 0 || usedRecurrences.c > 0) {
    throw new ServiceError('Não é possível excluir uma categoria que já possui lançamentos ou recorrências vinculadas.');
  }
  const info = db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').run(categoryId, userId);
  if (info.changes === 0) throw new ServiceError('Categoria não encontrada.', 404);
}

// ---------- Bank Accounts ----------
export function listAccounts(userId: string): BankAccount[] {
  const rows = db
    .prepare(
      'SELECT id, user_id, institution, name, account_type, initial_balance, current_balance, color, icon_text, created_at FROM bank_accounts WHERE user_id = ? ORDER BY created_at ASC',
    )
    .all(userId) as Array<{
    id: string;
    user_id: string;
    institution: string;
    name: string;
    account_type: AccountType;
    initial_balance: number;
    current_balance: number;
    color: string;
    icon_text: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    institution: r.institution,
    name: r.name,
    accountType: r.account_type,
    initialBalance: roundMoney(r.initial_balance),
    currentBalance: roundMoney(r.current_balance),
    color: r.color,
    iconText: r.icon_text,
    createdAt: r.created_at,
  }));
}

export function createAccount(
  userId: string,
  input: {
    institution: string;
    name: string;
    accountType: AccountType;
    initialBalance: number;
    color?: string;
    iconText?: string;
  },
): BankAccount {
  const institution = input.institution?.trim();
  const name = input.name?.trim();
  if (!institution || !name) throw new ServiceError('Instituição e nome da conta são obrigatórios.');
  const initial = roundMoney(input.initialBalance || 0);
  const id = uid();
  const createdAt = new Date().toISOString();
  const iconText = (input.iconText?.trim() || institution.slice(0, 2)).toUpperCase().slice(0, 3);
  const color = input.color || '#142B3B';

  db.prepare(
    `INSERT INTO bank_accounts (id, user_id, institution, name, account_type, initial_balance, current_balance, color, icon_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, institution, name, input.accountType, initial, initial, color, iconText, createdAt);

  return {
    id,
    userId,
    institution,
    name,
    accountType: input.accountType,
    initialBalance: initial,
    currentBalance: initial,
    color,
    iconText,
    createdAt,
  };
}

export function updateAccount(
  userId: string,
  accountId: string,
  input: {
    institution: string;
    name: string;
    accountType: AccountType;
    initialBalance: number;
    color?: string;
    iconText?: string;
  },
): BankAccount {
  return withTransaction(() => {
    const existing = db
      .prepare('SELECT id, created_at FROM bank_accounts WHERE id = ? AND user_id = ?')
      .get(accountId, userId) as { id: string; created_at: string } | undefined;
    if (!existing) throw new ServiceError('Conta não encontrada.', 404);

    const institution = input.institution?.trim();
    const name = input.name?.trim();
    if (!institution || !name) throw new ServiceError('Instituição e nome da conta são obrigatórios.');
    const initial = roundMoney(input.initialBalance || 0);
    const iconText = (input.iconText?.trim() || institution.slice(0, 2)).toUpperCase().slice(0, 3);
    const color = input.color || '#142B3B';

    db.prepare(
      `UPDATE bank_accounts SET institution = ?, name = ?, account_type = ?, initial_balance = ?, color = ?, icon_text = ?
       WHERE id = ? AND user_id = ?`,
    ).run(institution, name, input.accountType, initial, color, iconText, accountId, userId);

    const currentBalance = recomputeAccountBalance(userId, accountId);
    return {
      id: accountId,
      userId,
      institution,
      name,
      accountType: input.accountType,
      initialBalance: initial,
      currentBalance,
      color,
      iconText,
      createdAt: existing.created_at,
    };
  });
}

export function deleteAccount(userId: string, accountId: string): void {
  const movCount = db
    .prepare('SELECT COUNT(*) as c FROM movements WHERE user_id = ? AND account_id = ?')
    .get(userId, accountId) as { c: number };
  if (movCount.c > 0) {
    throw new ServiceError(
      'Esta conta possui movimentações registradas. Exclua ou mova os lançamentos antes de remover a conta.',
    );
  }
  const info = db.prepare('DELETE FROM bank_accounts WHERE id = ? AND user_id = ?').run(accountId, userId);
  if (info.changes === 0) throw new ServiceError('Conta não encontrada.', 404);
}

export function createTransfer(
  userId: string,
  input: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    date: string;
    description?: string;
    notes?: string;
  },
): void {
  withTransaction(() => {
    if (input.fromAccountId === input.toAccountId) {
      throw new ServiceError('Selecione contas diferentes para realizar uma transferência.');
    }
    const amount = roundMoney(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ServiceError('O valor da transferência deve ser maior que zero.');
    }
    const fromAcc = db
      .prepare('SELECT id, name FROM bank_accounts WHERE id = ? AND user_id = ?')
      .get(input.fromAccountId, userId) as { id: string; name: string } | undefined;
    const toAcc = db
      .prepare('SELECT id, name FROM bank_accounts WHERE id = ? AND user_id = ?')
      .get(input.toAccountId, userId) as { id: string; name: string } | undefined;
    if (!fromAcc || !toAcc) throw new ServiceError('Conta de origem ou destino inválida.', 404);

    const refId = uid();
    const now = new Date().toISOString();
    const desc = input.description?.trim() || `Transferência: ${fromAcc.name} → ${toAcc.name}`;
    const notes = input.notes?.trim() || '';

    db.prepare(
      `INSERT INTO movements (id, user_id, type, account_id, target_account_id, reference_id, description, amount, date, notes, created_at)
       VALUES (?, ?, 'transferencia_saida', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(uid(), userId, fromAcc.id, toAcc.id, refId, desc, amount, input.date, notes, now);

    db.prepare(
      `INSERT INTO movements (id, user_id, type, account_id, target_account_id, reference_id, description, amount, date, notes, created_at)
       VALUES (?, ?, 'transferencia_entrada', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(uid(), userId, toAcc.id, fromAcc.id, refId, desc, amount, input.date, notes, now);

    recomputeAccountBalance(userId, fromAcc.id);
    recomputeAccountBalance(userId, toAcc.id);
  });
}

function getLinkedReceiptMap(userId: string): Map<string, string> {
  const rows = db
    .prepare('SELECT id, linked_type, linked_id FROM receipts WHERE user_id = ?')
    .all(userId) as Array<{ id: string; linked_type: string; linked_id: string }>;
  const map = new Map<string, string>();
  for (const r of rows) {
    map.set(`${r.linked_type}:${r.linked_id}`, r.id);
  }
  return map;
}

function removeLinkedReceiptFiles(userId: string, linkedType: 'income' | 'expense', linkedId: string): void {
  const rows = db
    .prepare('SELECT id, storage_path FROM receipts WHERE user_id = ? AND linked_type = ? AND linked_id = ?')
    .all(userId, linkedType, linkedId) as Array<{ id: string; storage_path: string }>;
  const rootResolved = path.resolve(receiptsRootDir);
  for (const row of rows) {
    const resolved = path.resolve(receiptsRootDir, row.storage_path);
    if (resolved.startsWith(rootResolved + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  }
  db.prepare('DELETE FROM receipts WHERE user_id = ? AND linked_type = ? AND linked_id = ?').run(
    userId,
    linkedType,
    linkedId,
  );
}

// ---------- Incomes ----------
export function listIncomes(userId: string): Income[] {
  const receiptMap = getLinkedReceiptMap(userId);
  const rows = db
    .prepare(
      `SELECT i.id, i.user_id, i.description, i.amount, i.category_id, c.name AS category_name, c.color AS category_color,
              i.receive_date, i.competence_date, i.effective_date, i.account_id, a.name AS account_name, i.status, i.notes, i.created_at
       FROM incomes i
       LEFT JOIN categories c ON c.id = i.category_id
       LEFT JOIN bank_accounts a ON a.id = i.account_id
       WHERE i.user_id = ?
       ORDER BY i.receive_date DESC, i.created_at DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const id = String(r.id);
    return {
      id,
      userId: String(r.user_id),
      description: String(r.description),
      amount: roundMoney(Number(r.amount)),
      categoryId: String(r.category_id),
      categoryName: r.category_name ? String(r.category_name) : 'Sem categoria',
      categoryColor: r.category_color ? String(r.category_color) : '#57C69A',
      receiveDate: String(r.receive_date),
      competenceDate: r.competence_date ? String(r.competence_date) : String(r.receive_date),
      effectiveDate: r.effective_date ? String(r.effective_date) : null,
      accountId: String(r.account_id),
      accountName: r.account_name ? String(r.account_name) : 'Conta',
      status: r.status === 'recebido' ? 'recebido' : 'pendente',
      notes: String(r.notes || ''),
      receiptId: receiptMap.get(`income:${id}`) || null,
      createdAt: String(r.created_at),
    };
  });
}

export function createIncome(
  userId: string,
  input: {
    description: string;
    amount: number;
    categoryId?: string;
    receiveDate?: string;
    competenceDate?: string;
    effectiveDate?: string | null;
    accountId?: string;
    status?: 'recebido' | 'pendente';
    notes?: string;
  },
): Income {
  return withTransaction(() => {
    seedUserDefaults(userId);
    const description = input.description?.trim();
    const amount = roundMoney(input.amount);
    if (!description) throw new ServiceError('Descrição da receita é obrigatória.');
    if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');

    const accountId = resolveAccountId(userId, input.accountId);
    let categoryId = input.categoryId;
    if (categoryId) {
      const cat = db
        .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
        .get(categoryId, userId);
      if (!cat) throw new ServiceError('Categoria inválida.');
    } else {
      const firstCat = db
        .prepare("SELECT id FROM categories WHERE user_id = ? AND kind = 'income' LIMIT 1")
        .get(userId) as { id: string } | undefined;
      if (!firstCat) throw new ServiceError('Nenhuma categoria de receita disponível.');
      categoryId = firstCat.id;
    }

    const receiveDate = input.receiveDate || todayISO();
    const competenceDate = input.competenceDate || receiveDate;
    const status = input.status || 'recebido';
    const effectiveDate = status === 'recebido' ? input.effectiveDate || receiveDate : null;

    const id = uid();
    const createdAt = new Date().toISOString();
    const notes = input.notes?.trim() || '';

    db.prepare(
      `INSERT INTO incomes (id, user_id, description, amount, category_id, receive_date, competence_date, effective_date, account_id, status, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, description, amount, categoryId, receiveDate, competenceDate, effectiveDate, accountId, status, notes, createdAt);

    if (status === 'recebido') {
      db.prepare(
        `INSERT INTO movements (id, user_id, type, account_id, reference_id, description, amount, date, notes, created_at)
         VALUES (?, ?, 'receita', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(uid(), userId, accountId, id, description, amount, effectiveDate || receiveDate, notes, createdAt);
      recomputeAccountBalance(userId, accountId);
    }

    return listIncomes(userId).find((item) => item.id === id)!;
  });
}

export function updateIncome(
  userId: string,
  incomeId: string,
  input: {
    description: string;
    amount: number;
    categoryId: string;
    receiveDate: string;
    competenceDate?: string;
    effectiveDate?: string | null;
    accountId?: string;
    status: 'recebido' | 'pendente';
    notes?: string;
  },
): Income {
  return withTransaction(() => {
    const existing = db
      .prepare('SELECT id, account_id, competence_date FROM incomes WHERE id = ? AND user_id = ?')
      .get(incomeId, userId) as { id: string; account_id: string; competence_date: string | null } | undefined;
    if (!existing) throw new ServiceError('Receita não encontrada.', 404);

    const description = input.description?.trim();
    const amount = roundMoney(input.amount);
    if (!description) throw new ServiceError('Descrição da receita é obrigatória.');
    if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');

    const targetAccountId = resolveAccountId(userId, input.accountId || existing.account_id);
    const cat = db
      .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
      .get(input.categoryId, userId);
    if (!cat) throw new ServiceError('Categoria inválida.');

    const competenceDate = input.competenceDate || existing.competence_date || input.receiveDate;
    const effectiveDate = input.status === 'recebido' ? input.effectiveDate || input.receiveDate : null;
    const notes = input.notes?.trim() || '';
    db.prepare(
      `UPDATE incomes SET description = ?, amount = ?, category_id = ?, receive_date = ?, competence_date = ?, effective_date = ?, account_id = ?, status = ?, notes = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      description,
      amount,
      input.categoryId,
      input.receiveDate,
      competenceDate,
      effectiveDate,
      targetAccountId,
      input.status,
      notes,
      incomeId,
      userId,
    );

    // Replace any existing movement linked to this income (prevents duplicate movements!)
    db.prepare("DELETE FROM movements WHERE user_id = ? AND reference_id = ? AND type = 'receita'").run(
      userId,
      incomeId,
    );

    if (input.status === 'recebido') {
      db.prepare(
        `INSERT INTO movements (id, user_id, type, account_id, reference_id, description, amount, date, notes, created_at)
         VALUES (?, ?, 'receita', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uid(),
        userId,
        targetAccountId,
        incomeId,
        description,
        amount,
        effectiveDate || input.receiveDate,
        notes,
        new Date().toISOString(),
      );
    }

    recomputeAccountBalance(userId, existing.account_id);
    if (existing.account_id !== targetAccountId) {
      recomputeAccountBalance(userId, targetAccountId);
    }

    return listIncomes(userId).find((item) => item.id === incomeId)!;
  });
}

export function deleteIncome(userId: string, incomeId: string): void {
  withTransaction(() => {
    const existing = db
      .prepare('SELECT id, account_id FROM incomes WHERE id = ? AND user_id = ?')
      .get(incomeId, userId) as { id: string; account_id: string } | undefined;
    if (!existing) throw new ServiceError('Receita não encontrada.', 404);

    removeLinkedReceiptFiles(userId, 'income', incomeId);
    db.prepare("DELETE FROM movements WHERE user_id = ? AND reference_id = ? AND type = 'receita'").run(
      userId,
      incomeId,
    );
    db.prepare('DELETE FROM incomes WHERE id = ? AND user_id = ?').run(incomeId, userId);
    recomputeAccountBalance(userId, existing.account_id);
  });
}

// ---------- Expenses & Recurring Monthly Replication ----------
export function ensureRecurringExpensesUpTo(userId: string, requestedTargetMonth?: string): number {
  const activeRecurrences = db
    .prepare(
      `SELECT id, description, amount, category_id, account_id, payment_method, day_of_month, start_month, notes
       FROM recurring_expenses
       WHERE user_id = ? AND status = 'active'`,
    )
    .all(userId) as Array<{
    id: string;
    description: string;
    amount: number;
    category_id: string;
    account_id: string;
    payment_method: PaymentMethod;
    day_of_month: number;
    start_month: string;
    notes: string;
  }>;

  if (activeRecurrences.length === 0) return 0;

  const currentYM = todayISO().slice(0, 7);
  const defaultHorizon = addMonths(currentYM, 3);
  const maxAllowedHorizon = addMonths(currentYM, 24);

  let targetHorizon = defaultHorizon;
  if (requestedTargetMonth && /^\d{4}-\d{2}$/.test(requestedTargetMonth)) {
    if (requestedTargetMonth > targetHorizon) {
      targetHorizon = requestedTargetMonth <= maxAllowedHorizon ? requestedTargetMonth : maxAllowedHorizon;
    }
  }

  let createdCount = 0;

  withTransaction(() => {
    const checkOccStmt = db.prepare(
      'SELECT id FROM recurring_expense_occurrences WHERE recurrence_id = ? AND month = ?',
    );
    const checkExpStmt = db.prepare(
      'SELECT id FROM expenses WHERE recurrence_id = ? AND recurrence_month = ?',
    );
    const insertExpStmt = db.prepare(
      `INSERT INTO expenses (
         id, user_id, description, amount, category_id, date, due_date, effective_date,
         account_id, payment_method, status, notes, recurrence_id, recurrence_month, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'pendente', ?, ?, ?, ?)`,
    );
    const insertOccStmt = db.prepare(
      `INSERT INTO recurring_expense_occurrences (id, user_id, recurrence_id, month, expense_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'generated', ?)`,
    );

    const now = new Date().toISOString();

    for (const rec of activeRecurrences) {
      if (!/^\d{4}-\d{2}$/.test(rec.start_month)) continue;
      if (rec.start_month > targetHorizon) continue;

      let month = rec.start_month;
      let guard = 0;
      while (month <= targetHorizon && guard < 36) {
        guard += 1;
        const existingOcc = checkOccStmt.get(rec.id, month) as { id: string } | undefined;
        if (!existingOcc) {
          const existingExp = checkExpStmt.get(rec.id, month) as { id: string } | undefined;
          if (existingExp) {
            insertOccStmt.run(uid(), userId, rec.id, month, existingExp.id, now);
          } else {
            const expId = uid();
            const dueDate = clampDayInMonth(month, rec.day_of_month);
            insertExpStmt.run(
              expId,
              userId,
              rec.description,
              roundMoney(rec.amount),
              rec.category_id,
              dueDate,
              dueDate,
              rec.account_id,
              rec.payment_method,
              rec.notes || '',
              rec.id,
              month,
              now,
            );
            insertOccStmt.run(uid(), userId, rec.id, month, expId, now);
            createdCount += 1;
          }
        }
        month = addMonths(month, 1);
      }
    }
  });

  if (createdCount > 0) {
    checkpointDb('PASSIVE');
  }
  return createdCount;
}

export function listRecurringExpenses(userId: string): RecurringExpense[] {
  const rows = db
    .prepare(
      `SELECT r.*, c.name AS category_name, c.color AS category_color, a.name AS account_name,
              (SELECT COUNT(*) FROM expenses e WHERE e.user_id = r.user_id AND e.recurrence_id = r.id) AS generated_count
       FROM recurring_expenses r
       LEFT JOIN categories c ON c.id = r.category_id
       LEFT JOIN bank_accounts a ON a.id = r.account_id
       WHERE r.user_id = ?
       ORDER BY CASE WHEN r.status = 'active' THEN 0 ELSE 1 END, r.created_at DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    sourceExpenseId: r.source_expense_id ? String(r.source_expense_id) : null,
    description: String(r.description),
    amount: roundMoney(Number(r.amount)),
    categoryId: String(r.category_id),
    categoryName: r.category_name ? String(r.category_name) : 'Sem categoria',
    categoryColor: r.category_color ? String(r.category_color) : '#0B3B2B',
    accountId: String(r.account_id),
    accountName: r.account_name ? String(r.account_name) : 'Conta',
    paymentMethod: String(r.payment_method) as PaymentMethod,
    dayOfMonth: Number(r.day_of_month),
    startMonth: String(r.start_month),
    frequency: 'monthly',
    status: r.status === 'cancelled' ? 'cancelled' : 'active',
    notes: String(r.notes || ''),
    generatedCount: Number(r.generated_count || 0),
    createdAt: String(r.created_at),
    cancelledAt: r.cancelled_at ? String(r.cancelled_at) : null,
  }));
}

export function createRecurringExpense(
  userId: string,
  input: {
    sourceExpenseId?: string;
    description: string;
    amount: number;
    categoryId: string;
    accountId?: string;
    paymentMethod?: PaymentMethod;
    startMonth: string;
    dayOfMonth?: number;
    notes?: string;
  },
): { recurrence: RecurringExpense; generatedCount: number } {
  const description = input.description?.trim();
  const amount = roundMoney(input.amount);
  if (!description) throw new ServiceError('Descrição da recorrência é obrigatória.');
  if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');
  const startMonth = String(input.startMonth || '').trim();
  if (!/^\d{4}-\d{2}$/.test(startMonth)) {
    throw new ServiceError('Mês inicial inválido. Use o formato AAAA-MM.');
  }

  let sourceRow:
    | {
        id: string;
        due_date: string;
        date: string;
        account_id: string;
        payment_method: PaymentMethod;
        recurrence_id: string | null;
      }
    | undefined;

  if (input.sourceExpenseId) {
    sourceRow = db
      .prepare('SELECT id, due_date, date, account_id, payment_method, recurrence_id FROM expenses WHERE id = ? AND user_id = ?')
      .get(input.sourceExpenseId, userId) as typeof sourceRow;
    if (!sourceRow) {
      throw new ServiceError('Despesa original não encontrada.', 404);
    }
    const existingActiveForSource = db
      .prepare(
        "SELECT id FROM recurring_expenses WHERE user_id = ? AND source_expense_id = ? AND status = 'active'",
      )
      .get(userId, input.sourceExpenseId) as { id: string } | undefined;
    if (existingActiveForSource) {
      throw new ServiceError('Esta despesa já possui uma replicação mensal ativa.');
    }
  }

  const cat = db
    .prepare("SELECT id FROM categories WHERE id = ? AND user_id = ? AND kind = 'expense'")
    .get(input.categoryId, userId);
  if (!cat) throw new ServiceError('Categoria de despesa inválida.');

  const accountId = resolveAccountId(userId, input.accountId || sourceRow?.account_id);
  const prefs = getUserPreferences(userId);
  const paymentMethod: PaymentMethod =
    input.paymentMethod || sourceRow?.payment_method || prefs.defaultPaymentMethod || 'pix';

  const derivedDay = sourceRow
    ? Number((sourceRow.due_date || sourceRow.date).slice(8, 10)) || 1
    : Number(todayISO().slice(8, 10)) || 1;
  const dayOfMonth = Math.min(31, Math.max(1, Math.trunc(input.dayOfMonth || derivedDay)));
  const notes = input.notes?.trim() || '';
  const recurrenceId = uid();
  const now = new Date().toISOString();

  withTransaction(() => {
    db.prepare(
      `INSERT INTO recurring_expenses (
         id, user_id, source_expense_id, description, amount, category_id, account_id,
         payment_method, day_of_month, start_month, frequency, status, notes, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'monthly', 'active', ?, ?)`,
    ).run(
      recurrenceId,
      userId,
      sourceRow?.id || null,
      description,
      amount,
      input.categoryId,
      accountId,
      paymentMethod,
      dayOfMonth,
      startMonth,
      notes,
      now,
    );

    // If the source expense already sits in startMonth, register it as the occurrence for startMonth to prevent duplication
    if (sourceRow) {
      const sourceMonth = (sourceRow.due_date || sourceRow.date).slice(0, 7);
      if (sourceMonth === startMonth && !sourceRow.recurrence_id) {
        db.prepare('UPDATE expenses SET recurrence_id = ?, recurrence_month = ? WHERE id = ? AND user_id = ?').run(
          recurrenceId,
          startMonth,
          sourceRow.id,
          userId,
        );
        db.prepare(
          `INSERT OR IGNORE INTO recurring_expense_occurrences (id, user_id, recurrence_id, month, expense_id, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'generated', ?)`,
        ).run(uid(), userId, recurrenceId, startMonth, sourceRow.id, now);
      }
    }
  });

  // Generate a controlled rolling window (startMonth + next 3 months) right away, never thousands
  const initialHorizon = addMonths(startMonth, 3);
  const generatedCount = ensureRecurringExpensesUpTo(userId, initialHorizon);
  checkpointDb('PASSIVE');

  const recurrence = listRecurringExpenses(userId).find((r) => r.id === recurrenceId)!;
  return { recurrence, generatedCount };
}

export function cancelRecurringExpense(
  userId: string,
  recurrenceId: string,
  options?: { removeFuturePending?: boolean },
): RecurringExpense {
  withTransaction(() => {
    const existing = db
      .prepare('SELECT id, status FROM recurring_expenses WHERE id = ? AND user_id = ?')
      .get(recurrenceId, userId) as { id: string; status: string } | undefined;
    if (!existing) throw new ServiceError('Recorrência não encontrada.', 404);

    const now = new Date().toISOString();
    db.prepare(
      "UPDATE recurring_expenses SET status = 'cancelled', cancelled_at = COALESCE(cancelled_at, ?) WHERE id = ? AND user_id = ?",
    ).run(now, recurrenceId, userId);

    // By default, preserve ALL already-generated entries (past, current, and future).
    // Only remove strictly future pending entries if explicitly requested by the user.
    if (options?.removeFuturePending === true) {
      const currentYM = todayISO().slice(0, 7);
      const futureRows = db
        .prepare(
          `SELECT id, recurrence_month
           FROM expenses
           WHERE user_id = ? AND recurrence_id = ? AND status = 'pendente' AND recurrence_month > ?`,
        )
        .all(userId, recurrenceId, currentYM) as Array<{ id: string; recurrence_month: string | null }>;

      for (const row of futureRows) {
        db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(row.id, userId);
        if (row.recurrence_month) {
          db.prepare(
            "UPDATE recurring_expense_occurrences SET status = 'deleted', expense_id = NULL WHERE user_id = ? AND recurrence_id = ? AND month = ?",
          ).run(userId, recurrenceId, row.recurrence_month);
        }
      }
    }
  });

  checkpointDb('PASSIVE');
  return listRecurringExpenses(userId).find((r) => r.id === recurrenceId)!;
}

export function listExpenses(userId: string, targetMonth?: string): Expense[] {
  ensureRecurringExpensesUpTo(userId, targetMonth);
  const receiptMap = getLinkedReceiptMap(userId);
  const rows = db
    .prepare(
      `SELECT e.id, e.user_id, e.description, e.amount, e.category_id, c.name AS category_name, c.color AS category_color,
              c.is_essential, e.date, e.due_date, e.effective_date, e.account_id, a.name AS account_name, e.payment_method,
              e.status, e.notes, e.recurrence_id, e.recurrence_month, e.created_at
       FROM expenses e
       LEFT JOIN categories c ON c.id = e.category_id
       LEFT JOIN bank_accounts a ON a.id = e.account_id
       WHERE e.user_id = ?
       ORDER BY e.due_date DESC, e.created_at DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const id = String(r.id);
    return {
      id,
      userId: String(r.user_id),
      description: String(r.description),
      amount: roundMoney(Number(r.amount)),
      categoryId: String(r.category_id),
      categoryName: r.category_name ? String(r.category_name) : 'Sem categoria',
      categoryColor: r.category_color ? String(r.category_color) : '#DC2626',
      isEssential: Number(r.is_essential) === 1,
      date: String(r.date),
      dueDate: String(r.due_date),
      effectiveDate: r.effective_date ? String(r.effective_date) : null,
      accountId: String(r.account_id),
      accountName: r.account_name ? String(r.account_name) : 'Conta',
      paymentMethod: String(r.payment_method) as PaymentMethod,
      status: r.status === 'paga' ? 'paga' : 'pendente',
      notes: String(r.notes || ''),
      receiptId: receiptMap.get(`expense:${id}`) || null,
      recurrenceId: r.recurrence_id ? String(r.recurrence_id) : null,
      recurrenceMonth: r.recurrence_month ? String(r.recurrence_month) : null,
      createdAt: String(r.created_at),
    };
  });
}

export function createExpense(
  userId: string,
  input: {
    description: string;
    amount: number;
    categoryId?: string;
    date?: string;
    dueDate?: string;
    effectiveDate?: string | null;
    accountId?: string;
    paymentMethod?: PaymentMethod;
    status?: 'paga' | 'pendente';
    notes?: string;
  },
): Expense {
  return withTransaction(() => {
    seedUserDefaults(userId);
    const description = input.description?.trim();
    const amount = roundMoney(input.amount);
    if (!description) throw new ServiceError('Descrição da despesa é obrigatória.');
    if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');

    const accountId = resolveAccountId(userId, input.accountId);
    const prefs = getUserPreferences(userId);
    const paymentMethod = input.paymentMethod || prefs.defaultPaymentMethod || 'pix';

    let categoryId = input.categoryId;
    if (categoryId) {
      const cat = db
        .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
        .get(categoryId, userId);
      if (!cat) throw new ServiceError('Categoria inválida.');
    } else {
      const firstCat = db
        .prepare("SELECT id FROM categories WHERE user_id = ? AND kind = 'expense' LIMIT 1")
        .get(userId) as { id: string } | undefined;
      if (!firstCat) throw new ServiceError('Nenhuma categoria de despesa disponível.');
      categoryId = firstCat.id;
    }

    const date = input.date || todayISO();
    const dueDate = input.dueDate || date;
    const status = input.status || 'paga';
    const effectiveDate = status === 'paga' ? input.effectiveDate || date : null;

    const id = uid();
    const createdAt = new Date().toISOString();
    const notes = input.notes?.trim() || '';

    db.prepare(
      `INSERT INTO expenses (id, user_id, description, amount, category_id, date, due_date, effective_date, account_id, payment_method, status, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      userId,
      description,
      amount,
      categoryId,
      date,
      dueDate,
      effectiveDate,
      accountId,
      paymentMethod,
      status,
      notes,
      createdAt,
    );

    if (status === 'paga') {
      db.prepare(
        `INSERT INTO movements (id, user_id, type, account_id, reference_id, description, amount, date, notes, created_at)
         VALUES (?, ?, 'despesa', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(uid(), userId, accountId, id, description, amount, effectiveDate || date, notes, createdAt);
      recomputeAccountBalance(userId, accountId);
    }

    return listExpenses(userId).find((item) => item.id === id)!;
  });
}

export function updateExpense(
  userId: string,
  expenseId: string,
  input: {
    description: string;
    amount: number;
    categoryId: string;
    date: string;
    dueDate: string;
    effectiveDate?: string | null;
    accountId?: string;
    paymentMethod: PaymentMethod;
    status: 'paga' | 'pendente';
    notes?: string;
  },
): Expense {
  return withTransaction(() => {
    const existing = db
      .prepare('SELECT id, account_id FROM expenses WHERE id = ? AND user_id = ?')
      .get(expenseId, userId) as { id: string; account_id: string } | undefined;
    if (!existing) throw new ServiceError('Despesa não encontrada.', 404);

    const description = input.description?.trim();
    const amount = roundMoney(input.amount);
    if (!description) throw new ServiceError('Descrição da despesa é obrigatória.');
    if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');

    const targetAccountId = resolveAccountId(userId, input.accountId || existing.account_id);
    const cat = db
      .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
      .get(input.categoryId, userId);
    if (!cat) throw new ServiceError('Categoria inválida.');

    const effectiveDate = input.status === 'paga' ? input.effectiveDate || input.date : null;
    const notes = input.notes?.trim() || '';
    db.prepare(
      `UPDATE expenses SET description = ?, amount = ?, category_id = ?, date = ?, due_date = ?, effective_date = ?, account_id = ?, payment_method = ?, status = ?, notes = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      description,
      amount,
      input.categoryId,
      input.date,
      input.dueDate || input.date,
      effectiveDate,
      targetAccountId,
      input.paymentMethod,
      input.status,
      notes,
      expenseId,
      userId,
    );

    db.prepare("DELETE FROM movements WHERE user_id = ? AND reference_id = ? AND type = 'despesa'").run(
      userId,
      expenseId,
    );

    if (input.status === 'paga') {
      db.prepare(
        `INSERT INTO movements (id, user_id, type, account_id, reference_id, description, amount, date, notes, created_at)
         VALUES (?, ?, 'despesa', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uid(),
        userId,
        targetAccountId,
        expenseId,
        description,
        amount,
        effectiveDate || input.date,
        notes,
        new Date().toISOString(),
      );
    }

    recomputeAccountBalance(userId, existing.account_id);
    if (existing.account_id !== targetAccountId) {
      recomputeAccountBalance(userId, targetAccountId);
    }

    return listExpenses(userId).find((item) => item.id === expenseId)!;
  });
}

export function deleteExpense(userId: string, expenseId: string): void {
  withTransaction(() => {
    const existing = db
      .prepare('SELECT id, account_id, recurrence_id, recurrence_month FROM expenses WHERE id = ? AND user_id = ?')
      .get(expenseId, userId) as
      | { id: string; account_id: string; recurrence_id: string | null; recurrence_month: string | null }
      | undefined;
    if (!existing) throw new ServiceError('Despesa não encontrada.', 404);

    if (existing.recurrence_id && existing.recurrence_month) {
      db.prepare(
        `UPDATE recurring_expense_occurrences
         SET status = 'deleted', expense_id = NULL
         WHERE user_id = ? AND recurrence_id = ? AND month = ?`,
      ).run(userId, existing.recurrence_id, existing.recurrence_month);
    }

    removeLinkedReceiptFiles(userId, 'expense', expenseId);
    db.prepare("DELETE FROM movements WHERE user_id = ? AND reference_id = ? AND type = 'despesa'").run(
      userId,
      expenseId,
    );
    db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(expenseId, userId);
    recomputeAccountBalance(userId, existing.account_id);
  });
  checkpointDb('PASSIVE');
}

// ---------- Credit Cards ----------
export function listCards(userId: string): CreditCard[] {
  const rows = db
    .prepare(
      'SELECT id, user_id, name, institution, total_limit, used_limit, available_limit, closing_day, due_day, color, created_at FROM credit_cards WHERE user_id = ? ORDER BY created_at ASC',
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    institution: String(r.institution),
    totalLimit: roundMoney(Number(r.total_limit)),
    usedLimit: roundMoney(Number(r.used_limit)),
    availableLimit: roundMoney(Number(r.available_limit)),
    closingDay: Number(r.closing_day),
    dueDay: Number(r.due_day),
    color: String(r.color),
    createdAt: String(r.created_at),
  }));
}

export function createCard(
  userId: string,
  input: {
    name: string;
    institution: string;
    totalLimit: number;
    closingDay: number;
    dueDay: number;
    color?: string;
  },
): CreditCard {
  const name = input.name?.trim();
  const institution = input.institution?.trim();
  if (!name || !institution) throw new ServiceError('Nome do cartão e instituição são obrigatórios.');
  const totalLimit = roundMoney(input.totalLimit);
  if (!Number.isFinite(totalLimit) || totalLimit <= 0) throw new ServiceError('Limite total deve ser maior que zero.');
  const closingDay = Math.min(31, Math.max(1, Math.trunc(input.closingDay)));
  const dueDay = Math.min(31, Math.max(1, Math.trunc(input.dueDay)));

  const id = uid();
  const createdAt = new Date().toISOString();
  const color = input.color || '#142B3B';

  db.prepare(
    `INSERT INTO credit_cards (id, user_id, name, institution, total_limit, used_limit, available_limit, closing_day, due_day, color, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
  ).run(id, userId, name, institution, totalLimit, totalLimit, closingDay, dueDay, color, createdAt);

  return {
    id,
    userId,
    name,
    institution,
    totalLimit,
    usedLimit: 0,
    availableLimit: totalLimit,
    closingDay,
    dueDay,
    color,
    createdAt,
  };
}

export function updateCard(
  userId: string,
  cardId: string,
  input: {
    name: string;
    institution: string;
    totalLimit: number;
    closingDay: number;
    dueDay: number;
    color?: string;
  },
): CreditCard {
  return withTransaction(() => {
    const existing = db
      .prepare('SELECT id FROM credit_cards WHERE id = ? AND user_id = ?')
      .get(cardId, userId);
    if (!existing) throw new ServiceError('Cartão não encontrado.', 404);

    const name = input.name?.trim();
    const institution = input.institution?.trim();
    if (!name || !institution) throw new ServiceError('Nome do cartão e instituição são obrigatórios.');
    const totalLimit = roundMoney(input.totalLimit);
    if (!Number.isFinite(totalLimit) || totalLimit <= 0) throw new ServiceError('Limite total deve ser maior que zero.');
    const closingDay = Math.min(31, Math.max(1, Math.trunc(input.closingDay)));
    const dueDay = Math.min(31, Math.max(1, Math.trunc(input.dueDay)));

    db.prepare(
      `UPDATE credit_cards SET name = ?, institution = ?, total_limit = ?, closing_day = ?, due_day = ?, color = ?
       WHERE id = ? AND user_id = ?`,
    ).run(name, institution, totalLimit, closingDay, dueDay, input.color || '#142B3B', cardId, userId);

    recomputeCardState(userId, cardId);
    return listCards(userId).find((c) => c.id === cardId)!;
  });
}

export function deleteCard(userId: string, cardId: string): void {
  const unpaid = db
    .prepare("SELECT COUNT(*) as c FROM card_installments WHERE user_id = ? AND card_id = ? AND status = 'pendente'")
    .get(userId, cardId) as { c: number };
  if (unpaid.c > 0) {
    throw new ServiceError('Existem parcelas em aberto neste cartão. Pague ou exclua as compras antes de remover.');
  }
  const info = db.prepare('DELETE FROM credit_cards WHERE id = ? AND user_id = ?').run(cardId, userId);
  if (info.changes === 0) throw new ServiceError('Cartão não encontrado.', 404);
}

function getOrCreateInvoice(
  userId: string,
  card: { id: string; closing_day: number; due_day: number },
  competence: string,
): { id: string; due_date: string; status: string } {
  const existing = db
    .prepare('SELECT id, due_date, status FROM card_invoices WHERE card_id = ? AND competence = ? AND user_id = ?')
    .get(card.id, competence, userId) as { id: string; due_date: string; status: string } | undefined;

  if (existing) return existing;

  const closingDate = clampDayInMonth(competence, card.closing_day);
  const dueCompetence = card.due_day < card.closing_day ? addMonths(competence, 1) : competence;
  const dueDate = clampDayInMonth(dueCompetence, card.due_day);
  const status = todayISO() > closingDate ? 'fechada' : 'aberta';
  const id = uid();

  db.prepare(
    `INSERT INTO card_invoices (id, user_id, card_id, competence, closing_date, due_date, total_amount, status)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(id, userId, card.id, competence, closingDate, dueDate, status);

  return { id, due_date: dueDate, status };
}

export function createCardPurchase(
  userId: string,
  input: {
    cardId: string;
    description: string;
    totalAmount: number;
    installmentsCount: number;
    purchaseDate: string;
    categoryId: string;
    notes?: string;
  },
): CardPurchase {
  return withTransaction(() => {
    const description = input.description?.trim();
    const totalAmount = roundMoney(input.totalAmount);
    const installmentsCount = Math.trunc(input.installmentsCount || 1);
    if (!description) throw new ServiceError('Descrição da compra é obrigatória.');
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) throw new ServiceError('Valor deve ser maior que zero.');
    if (installmentsCount < 1 || installmentsCount > 48) {
      throw new ServiceError('Parcelamento deve ser entre 1x e 48x.');
    }

    const card = db
      .prepare('SELECT id, name, total_limit, used_limit, closing_day, due_day FROM credit_cards WHERE id = ? AND user_id = ?')
      .get(input.cardId, userId) as
      | { id: string; name: string; total_limit: number; used_limit: number; closing_day: number; due_day: number }
      | undefined;
    if (!card) throw new ServiceError('Cartão não encontrado.', 404);

    const cat = db.prepare('SELECT id, name FROM categories WHERE id = ? AND user_id = ?').get(input.categoryId, userId) as
      | { id: string; name: string }
      | undefined;
    if (!cat) throw new ServiceError('Categoria inválida.');

    const available = roundMoney(card.total_limit - card.used_limit);
    if (totalAmount > available + 0.01) {
      throw new ServiceError(`Limite disponível insuficiente no cartão ${card.name}.`);
    }

    const purchaseId = uid();
    const createdAt = new Date().toISOString();
    const notes = input.notes?.trim() || '';

    db.prepare(
      `INSERT INTO card_purchases (id, user_id, card_id, description, total_amount, installments_count, purchase_date, category_id, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      purchaseId,
      userId,
      card.id,
      description,
      totalAmount,
      installmentsCount,
      input.purchaseDate,
      cat.id,
      notes,
      createdAt,
    );

    // Calculate starting competence based on closing day
    const purchaseYM = input.purchaseDate.slice(0, 7);
    const purchaseDay = Number(input.purchaseDate.slice(8, 10)) || 1;
    let firstCompetence = purchaseDay > card.closing_day ? addMonths(purchaseYM, 1) : purchaseYM;

    // If the starting competence invoice is already paid, shift forward to the next open billing cycle
    let checkInv = db
      .prepare('SELECT status FROM card_invoices WHERE card_id = ? AND competence = ? AND user_id = ?')
      .get(card.id, firstCompetence, userId) as { status: string } | undefined;
    while (checkInv && checkInv.status === 'paga') {
      firstCompetence = addMonths(firstCompetence, 1);
      checkInv = db
        .prepare('SELECT status FROM card_invoices WHERE card_id = ? AND competence = ? AND user_id = ?')
        .get(card.id, firstCompetence, userId) as { status: string } | undefined;
    }

    // Split amount in integer cents so sum matches totalAmount exactly
    const totalCents = Math.round(totalAmount * 100);
    const baseCents = Math.floor(totalCents / installmentsCount);
    const remainderCents = totalCents - baseCents * installmentsCount;

    const insertInst = db.prepare(
      `INSERT INTO card_installments (id, user_id, purchase_id, card_id, invoice_id, competence, installment_number, total_installments, amount, due_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente')`,
    );

    for (let i = 0; i < installmentsCount; i++) {
      const comp = addMonths(firstCompetence, i);
      const inv = getOrCreateInvoice(userId, card, comp);
      const cents = baseCents + (i === 0 ? remainderCents : 0);
      insertInst.run(
        uid(),
        userId,
        purchaseId,
        card.id,
        inv.id,
        comp,
        i + 1,
        installmentsCount,
        roundMoney(cents / 100),
        inv.due_date,
      );
    }

    recomputeCardState(userId, card.id);

    return {
      id: purchaseId,
      userId,
      cardId: card.id,
      cardName: card.name,
      description,
      totalAmount,
      installmentsCount,
      purchaseDate: input.purchaseDate,
      categoryId: cat.id,
      categoryName: cat.name,
      notes,
      createdAt,
    };
  });
}

export function deleteCardPurchase(userId: string, purchaseId: string): void {
  withTransaction(() => {
    const purchase = db
      .prepare('SELECT id, card_id FROM card_purchases WHERE id = ? AND user_id = ?')
      .get(purchaseId, userId) as { id: string; card_id: string } | undefined;
    if (!purchase) throw new ServiceError('Compra não encontrada.', 404);

    const paidCount = db
      .prepare("SELECT COUNT(*) as c FROM card_installments WHERE purchase_id = ? AND user_id = ? AND status = 'paga'")
      .get(purchaseId, userId) as { c: number };
    if (paidCount.c > 0) {
      throw new ServiceError('Não é possível excluir uma compra que já possui parcelas pagas em fatura.');
    }

    db.prepare('DELETE FROM card_installments WHERE purchase_id = ? AND user_id = ?').run(purchaseId, userId);
    db.prepare('DELETE FROM card_purchases WHERE id = ? AND user_id = ?').run(purchaseId, userId);
    recomputeCardState(userId, purchase.card_id);
  });
}

export function listCardDetails(userId: string): {
  cards: CreditCard[];
  invoices: CardInvoice[];
  installments: CardInstallment[];
  purchases: CardPurchase[];
} {
  const cards = listCards(userId);
  for (const c of cards) {
    recomputeCardState(userId, c.id);
  }
  const refreshedCards = listCards(userId);

  const invoiceRows = db
    .prepare(
      `SELECT inv.id, inv.user_id, inv.card_id, cc.name AS card_name, inv.competence, inv.closing_date, inv.due_date,
              inv.total_amount, inv.status, inv.paid_at, inv.paid_account_id
       FROM card_invoices inv
       JOIN credit_cards cc ON cc.id = inv.card_id
       WHERE inv.user_id = ? AND inv.total_amount > 0
       ORDER BY inv.competence ASC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const invoices: CardInvoice[] = invoiceRows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    cardId: String(r.card_id),
    cardName: String(r.card_name),
    competence: String(r.competence),
    closingDate: String(r.closing_date),
    dueDate: String(r.due_date),
    totalAmount: roundMoney(Number(r.total_amount)),
    status: String(r.status) as 'aberta' | 'fechada' | 'paga',
    paidAt: r.paid_at ? String(r.paid_at) : null,
    paidAccountId: r.paid_account_id ? String(r.paid_account_id) : null,
  }));

  const instRows = db
    .prepare(
      `SELECT ci.id, ci.user_id, ci.purchase_id, ci.card_id, cc.name AS card_name, ci.invoice_id, ci.competence,
              ci.installment_number, ci.total_installments, ci.amount, ci.due_date, ci.status,
              cp.description, cp.category_id, cp.purchase_date, cat.name AS category_name, cat.color AS category_color
       FROM card_installments ci
       JOIN card_purchases cp ON cp.id = ci.purchase_id
       JOIN credit_cards cc ON cc.id = ci.card_id
       LEFT JOIN categories cat ON cat.id = cp.category_id
       WHERE ci.user_id = ?
       ORDER BY ci.due_date ASC, cp.purchase_date DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const installments: CardInstallment[] = instRows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    purchaseId: String(r.purchase_id),
    cardId: String(r.card_id),
    cardName: String(r.card_name),
    invoiceId: String(r.invoice_id),
    competence: String(r.competence),
    installmentNumber: Number(r.installment_number),
    totalInstallments: Number(r.total_installments),
    amount: roundMoney(Number(r.amount)),
    dueDate: String(r.due_date),
    description: String(r.description),
    categoryId: String(r.category_id),
    categoryName: r.category_name ? String(r.category_name) : 'Compras',
    categoryColor: r.category_color ? String(r.category_color) : '#142B3B',
    purchaseDate: String(r.purchase_date),
    status: r.status === 'paga' ? 'paga' : 'pendente',
  }));

  const purchaseRows = db
    .prepare(
      `SELECT cp.id, cp.user_id, cp.card_id, cc.name AS card_name, cp.description, cp.total_amount,
              cp.installments_count, cp.purchase_date, cp.category_id, cat.name AS category_name, cp.notes, cp.created_at
       FROM card_purchases cp
       JOIN credit_cards cc ON cc.id = cp.card_id
       LEFT JOIN categories cat ON cat.id = cp.category_id
       WHERE cp.user_id = ?
       ORDER BY cp.purchase_date DESC, cp.created_at DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const purchases: CardPurchase[] = purchaseRows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    cardId: String(r.card_id),
    cardName: String(r.card_name),
    description: String(r.description),
    totalAmount: roundMoney(Number(r.total_amount)),
    installmentsCount: Number(r.installments_count),
    purchaseDate: String(r.purchase_date),
    categoryId: String(r.category_id),
    categoryName: r.category_name ? String(r.category_name) : 'Compras',
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
  }));

  return { cards: refreshedCards, invoices, installments, purchases };
}

export function payCardInvoice(
  userId: string,
  invoiceId: string,
  input: { accountId?: string; paymentDate: string },
): void {
  withTransaction(() => {
    seedUserDefaults(userId);
    const inv = db
      .prepare(
        `SELECT inv.id, inv.card_id, inv.competence, inv.total_amount, inv.status, cc.name AS card_name
         FROM card_invoices inv
         JOIN credit_cards cc ON cc.id = inv.card_id
         WHERE inv.id = ? AND inv.user_id = ?`,
      )
      .get(invoiceId, userId) as
      | { id: string; card_id: string; competence: string; total_amount: number; status: string; card_name: string }
      | undefined;

    if (!inv) throw new ServiceError('Fatura não encontrada.', 404);
    if (inv.status === 'paga') throw new ServiceError('Esta fatura já foi paga.');

    recomputeCardState(userId, inv.card_id);
    const updatedInv = db
      .prepare('SELECT total_amount FROM card_invoices WHERE id = ? AND user_id = ?')
      .get(invoiceId, userId) as { total_amount: number };

    const amount = roundMoney(updatedInv.total_amount);
    if (amount <= 0) throw new ServiceError('Fatura sem saldo a pagar.');

    const accountId = resolveAccountId(userId, input.accountId);

    // Prevent duplicate payment movement
    const existingMov = db
      .prepare("SELECT id FROM movements WHERE user_id = ? AND invoice_id = ? AND type = 'pagamento_fatura'")
      .get(userId, invoiceId);
    if (existingMov) throw new ServiceError('Pagamento de fatura já registrado.');

    const payDate = input.paymentDate || todayISO();

    db.prepare(
      "UPDATE card_invoices SET status = 'paga', paid_at = ?, paid_account_id = ? WHERE id = ? AND user_id = ?",
    ).run(payDate, accountId, invoiceId, userId);

    db.prepare("UPDATE card_installments SET status = 'paga' WHERE invoice_id = ? AND user_id = ?").run(
      invoiceId,
      userId,
    );

    db.prepare(
      `INSERT INTO movements (id, user_id, type, account_id, invoice_id, reference_id, description, amount, date, notes, created_at)
       VALUES (?, ?, 'pagamento_fatura', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uid(),
      userId,
      accountId,
      invoiceId,
      invoiceId,
      `Pagamento fatura ${inv.card_name} (${formatShortMonth(inv.competence)})`,
      amount,
      payDate,
      'Pagamento de fatura de cartão (sem duplicidade de despesa)',
      new Date().toISOString(),
    );

    recomputeAccountBalance(userId, accountId);
    recomputeCardState(userId, inv.card_id);
  });
}

// ---------- Goals (Caixinhas) ----------
export function listGoals(userId: string): Goal[] {
  const rows = db
    .prepare(
      'SELECT id, user_id, name, description, target_amount, current_amount, target_date, color, created_at FROM goals WHERE user_id = ? ORDER BY created_at ASC',
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    description: String(r.description || ''),
    targetAmount: roundMoney(Number(r.target_amount)),
    currentAmount: roundMoney(Number(r.current_amount)),
    targetDate: r.target_date ? String(r.target_date) : null,
    color: String(r.color || '#57C69A'),
    createdAt: String(r.created_at),
  }));
}

export function createGoal(
  userId: string,
  input: {
    name: string;
    description?: string;
    targetAmount: number;
    targetDate?: string | null;
    color?: string;
  },
): Goal {
  const name = input.name?.trim();
  if (!name) throw new ServiceError('Nome da caixinha é obrigatório.');
  const targetAmount = roundMoney(input.targetAmount);
  if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
    throw new ServiceError('Valor desejado deve ser maior que zero.');
  }
  const id = uid();
  const createdAt = new Date().toISOString();
  const color = input.color || '#57C69A';
  const desc = input.description?.trim() || '';
  const targetDate = input.targetDate?.trim() || null;

  db.prepare(
    `INSERT INTO goals (id, user_id, name, description, target_amount, current_amount, target_date, color, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  ).run(id, userId, name, desc, targetAmount, targetDate, color, createdAt);

  return {
    id,
    userId,
    name,
    description: desc,
    targetAmount,
    currentAmount: 0,
    targetDate,
    color,
    createdAt,
  };
}

export function updateGoal(
  userId: string,
  goalId: string,
  input: {
    name: string;
    description?: string;
    targetAmount: number;
    targetDate?: string | null;
    color?: string;
  },
): Goal {
  const existing = db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(goalId, userId);
  if (!existing) throw new ServiceError('Caixinha não encontrada.', 404);
  const name = input.name?.trim();
  if (!name) throw new ServiceError('Nome da caixinha é obrigatório.');
  const targetAmount = roundMoney(input.targetAmount);
  if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
    throw new ServiceError('Valor desejado deve ser maior que zero.');
  }

  db.prepare(
    'UPDATE goals SET name = ?, description = ?, target_amount = ?, target_date = ?, color = ? WHERE id = ? AND user_id = ?',
  ).run(
    name,
    input.description?.trim() || '',
    targetAmount,
    input.targetDate?.trim() || null,
    input.color || '#57C69A',
    goalId,
    userId,
  );

  return listGoals(userId).find((g) => g.id === goalId)!;
}

export function deleteGoal(userId: string, goalId: string, returnAccountId?: string): void {
  withTransaction(() => {
    seedUserDefaults(userId);
    const goal = db
      .prepare('SELECT id, name, current_amount FROM goals WHERE id = ? AND user_id = ?')
      .get(goalId, userId) as { id: string; name: string; current_amount: number } | undefined;
    if (!goal) throw new ServiceError('Caixinha não encontrada.', 404);

    const balance = roundMoney(goal.current_amount);
    if (balance > 0) {
      const targetAccountId = resolveAccountId(userId, returnAccountId);

      db.prepare(
        `INSERT INTO movements (id, user_id, type, account_id, goal_id, reference_id, description, amount, date, notes, created_at)
         VALUES (?, ?, 'retirada_caixinha', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        uid(),
        userId,
        targetAccountId,
        goal.id,
        goal.id,
        `Resgate por encerramento: ${goal.name}`,
        balance,
        todayISO(),
        'Saldo devolvido ao saldo disponível',
        new Date().toISOString(),
      );
      recomputeAccountBalance(userId, targetAccountId);
    }

    db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(goalId, userId);
  });
}

export function moveGoalFunds(
  userId: string,
  goalId: string,
  input: {
    action: 'aporte' | 'retirada';
    accountId?: string;
    amount: number;
    date: string;
    notes?: string;
  },
): Goal {
  return withTransaction(() => {
    seedUserDefaults(userId);
    const goal = db
      .prepare('SELECT id, name, current_amount FROM goals WHERE id = ? AND user_id = ?')
      .get(goalId, userId) as { id: string; name: string; current_amount: number } | undefined;
    if (!goal) throw new ServiceError('Caixinha não encontrada.', 404);

    if (input.action !== 'aporte' && input.action !== 'retirada') {
      throw new ServiceError('Ação inválida. Use "aporte" ou "retirada".', 400);
    }

    const amount = roundMoney(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');

    const accountId = resolveAccountId(userId, input.accountId);

    if (input.action === 'retirada' && amount > roundMoney(goal.current_amount) + 0.001) {
      throw new ServiceError('Saldo insuficiente nesta caixinha para retirada.');
    }

    const nextAmount =
      input.action === 'aporte'
        ? roundMoney(goal.current_amount + amount)
        : roundMoney(goal.current_amount - amount);

    db.prepare('UPDATE goals SET current_amount = ? WHERE id = ? AND user_id = ?').run(nextAmount, goalId, userId);

    const movType = input.action === 'aporte' ? 'aporte_caixinha' : 'retirada_caixinha';
    const desc = input.action === 'aporte' ? `Aporte em ${goal.name}` : `Retirada de ${goal.name}`;

    db.prepare(
      `INSERT INTO movements (id, user_id, type, account_id, goal_id, reference_id, description, amount, date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uid(),
      userId,
      movType,
      accountId,
      goalId,
      goalId,
      desc,
      amount,
      input.date || todayISO(),
      input.notes?.trim() || '',
      new Date().toISOString(),
    );

    recomputeAccountBalance(userId, accountId);
    return listGoals(userId).find((g) => g.id === goalId)!;
  });
}

// ---------- Emergency Reserve ----------
function computeSuggestedEssentialMonthlyExpense(userId: string): number {
  const today = todayISO();
  const threeMonthsAgo = addMonths(today.slice(0, 7), -2) + '-01';
  const direct = db
    .prepare(
      `SELECT COALESCE(SUM(e.amount), 0) AS total
       FROM expenses e
       JOIN categories c ON c.id = e.category_id
       WHERE e.user_id = ? AND c.is_essential = 1 AND e.date >= ? AND e.date <= ?`,
    )
    .get(userId, threeMonthsAgo, today) as { total: number };

  const card = db
    .prepare(
      `SELECT COALESCE(SUM(ci.amount), 0) AS total
       FROM card_installments ci
       JOIN card_purchases cp ON cp.id = ci.purchase_id
       JOIN categories c ON c.id = cp.category_id
       WHERE ci.user_id = ? AND c.is_essential = 1 AND ci.due_date >= ? AND ci.due_date <= ?`,
    )
    .get(userId, threeMonthsAgo, today) as { total: number };

  const total3m = roundMoney(direct.total + card.total);
  if (total3m <= 0) return 0;
  return roundMoney(total3m / 3);
}

export function getEmergencyReserve(userId: string): EmergencyReserveConfig {
  seedUserDefaults(userId);
  const row = db
    .prepare(
      'SELECT id, user_id, current_amount, target_months, monthly_essential_expense, updated_at FROM emergency_reserves WHERE user_id = ?',
    )
    .get(userId) as {
    id: string;
    user_id: string;
    current_amount: number;
    target_months: 3 | 6 | 12;
    monthly_essential_expense: number;
    updated_at: string;
  };

  const suggested = computeSuggestedEssentialMonthlyExpense(userId);
  const monthlyEssential =
    row.monthly_essential_expense > 0 ? roundMoney(row.monthly_essential_expense) : suggested;
  const targetAmount = roundMoney(monthlyEssential * row.target_months);
  const currentAmount = roundMoney(row.current_amount);
  const monthsCovered = monthlyEssential > 0 ? roundMoney(currentAmount / monthlyEssential) : 0;
  const percentCompleted =
    targetAmount > 0 ? Math.min(100, roundMoney((currentAmount / targetAmount) * 100)) : 0;

  return {
    id: row.id,
    userId: row.user_id,
    currentAmount,
    targetMonths: row.target_months,
    monthlyEssentialExpense: roundMoney(row.monthly_essential_expense),
    suggestedMonthlyEssentialExpense: suggested,
    targetAmount,
    monthsCovered,
    percentCompleted,
    updatedAt: row.updated_at,
  };
}

export function updateEmergencyReserveConfig(
  userId: string,
  input: { targetMonths: 3 | 6 | 12; monthlyEssentialExpense: number },
): EmergencyReserveConfig {
  seedUserDefaults(userId);
  if (![3, 6, 12].includes(input.targetMonths)) {
    throw new ServiceError('Escolha uma meta de cobertura de 3, 6 ou 12 meses.');
  }
  const monthly = roundMoney(Math.max(0, input.monthlyEssentialExpense || 0));
  db.prepare(
    'UPDATE emergency_reserves SET target_months = ?, monthly_essential_expense = ?, updated_at = ? WHERE user_id = ?',
  ).run(input.targetMonths, monthly, new Date().toISOString(), userId);

  return getEmergencyReserve(userId);
}

export function moveEmergencyReserveFunds(
  userId: string,
  input: { action: 'aporte' | 'retirada'; accountId?: string; amount: number; date: string; notes?: string },
): EmergencyReserveConfig {
  return withTransaction(() => {
    seedUserDefaults(userId);
    const reserve = db
      .prepare('SELECT id, current_amount FROM emergency_reserves WHERE user_id = ?')
      .get(userId) as { id: string; current_amount: number };

    if (input.action !== 'aporte' && input.action !== 'retirada') {
      throw new ServiceError('Ação inválida. Use "aporte" ou "retirada".', 400);
    }

    const amount = roundMoney(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError('Valor deve ser maior que zero.');

    const accountId = resolveAccountId(userId, input.accountId);

    if (input.action === 'retirada' && amount > roundMoney(reserve.current_amount) + 0.001) {
      throw new ServiceError('Saldo insuficiente na reserva de emergência para retirada.');
    }

    const nextAmount =
      input.action === 'aporte'
        ? roundMoney(reserve.current_amount + amount)
        : roundMoney(reserve.current_amount - amount);

    db.prepare('UPDATE emergency_reserves SET current_amount = ?, updated_at = ? WHERE user_id = ?').run(
      nextAmount,
      new Date().toISOString(),
      userId,
    );

    const movType = input.action === 'aporte' ? 'aporte_reserva' : 'retirada_reserva';
    const desc =
      input.action === 'aporte' ? 'Aporte na Reserva de Emergência' : 'Retirada da Reserva de Emergência';

    db.prepare(
      `INSERT INTO movements (id, user_id, type, account_id, reference_id, description, amount, date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uid(),
      userId,
      movType,
      accountId,
      reserve.id,
      desc,
      amount,
      input.date || todayISO(),
      input.notes?.trim() || '',
      new Date().toISOString(),
    );

    recomputeAccountBalance(userId, accountId);
    return getEmergencyReserve(userId);
  });
}

// ---------- Movements ----------
export function listMovements(userId: string, filters?: { accountId?: string; goalId?: string }): Movement[] {
  let sql = `
    SELECT m.id, m.user_id, m.type, m.account_id, a.name AS account_name,
           m.target_account_id, ta.name AS target_account_name,
           m.goal_id, g.name AS goal_name, m.invoice_id, m.reference_id,
           m.description, m.amount, m.date, m.notes, m.created_at
    FROM movements m
    LEFT JOIN bank_accounts a ON a.id = m.account_id
    LEFT JOIN bank_accounts ta ON ta.id = m.target_account_id
    LEFT JOIN goals g ON g.id = m.goal_id
    WHERE m.user_id = ?
  `;
  const params: Array<string> = [userId];
  if (filters?.accountId) {
    sql += ' AND m.account_id = ?';
    params.push(filters.accountId);
  }
  if (filters?.goalId) {
    sql += ' AND m.goal_id = ?';
    params.push(filters.goalId);
  }
  sql += ' ORDER BY m.date DESC, m.created_at DESC LIMIT 300';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    type: String(r.type) as Movement['type'],
    accountId: r.account_id ? String(r.account_id) : null,
    accountName: r.account_name ? String(r.account_name) : undefined,
    targetAccountId: r.target_account_id ? String(r.target_account_id) : null,
    targetAccountName: r.target_account_name ? String(r.target_account_name) : undefined,
    goalId: r.goal_id ? String(r.goal_id) : null,
    goalName: r.goal_name ? String(r.goal_name) : undefined,
    invoiceId: r.invoice_id ? String(r.invoice_id) : null,
    referenceId: r.reference_id ? String(r.reference_id) : null,
    description: String(r.description),
    amount: roundMoney(Number(r.amount)),
    date: String(r.date),
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
  }));
}

// ---------- Monthly Budgets (Planejamento) ----------
export function getMonthlyPlanning(userId: string, month: string): MonthlyBudgetItem[] {
  ensureTransportSubcategories(userId);
  ensureRecurringExpensesUpTo(userId, month);
  const expenseCategories = listCategories(userId).filter((c) => c.kind === 'expense');
  const budgetRows = db
    .prepare('SELECT id, category_id, limit_amount FROM monthly_budgets WHERE user_id = ? AND month = ?')
    .all(userId, month) as Array<{ id: string; category_id: string; limit_amount: number }>;

  const budgetMap = new Map(budgetRows.map((b) => [b.category_id, b]));
  const monthStart = `${month}-01`;
  const monthEnd = clampDayInMonth(month, 31);

  const directRows = db
    .prepare(
      `SELECT category_id, COALESCE(SUM(amount), 0) AS total
       FROM expenses
       WHERE user_id = ? AND date >= ? AND date <= ?
       GROUP BY category_id`,
    )
    .all(userId, monthStart, monthEnd) as Array<{ category_id: string; total: number }>;

  const cardRows = db
    .prepare(
      `SELECT cp.category_id, COALESCE(SUM(ci.amount), 0) AS total
       FROM card_installments ci
       JOIN card_purchases cp ON cp.id = ci.purchase_id
       WHERE ci.user_id = ? AND ci.competence = ?
       GROUP BY cp.category_id`,
    )
    .all(userId, month) as Array<{ category_id: string; total: number }>;

  const usedMap = new Map<string, number>();
  for (const r of directRows) {
    usedMap.set(r.category_id, roundMoney((usedMap.get(r.category_id) || 0) + r.total));
  }
  for (const r of cardRows) {
    usedMap.set(r.category_id, roundMoney((usedMap.get(r.category_id) || 0) + r.total));
  }

  // Roll up child subcategory spending (e.g., Financiamento, Combustível, Manutenção) into parent category (Transporte)
  const childSumByParent = new Map<string, number>();
  for (const cat of expenseCategories) {
    if (cat.parentCategoryId) {
      const childUsed = usedMap.get(cat.id) || 0;
      if (childUsed > 0) {
        childSumByParent.set(
          cat.parentCategoryId,
          roundMoney((childSumByParent.get(cat.parentCategoryId) || 0) + childUsed),
        );
      }
    }
  }

  return expenseCategories.map((cat) => {
    const b = budgetMap.get(cat.id);
    const limitAmount = b ? roundMoney(b.limit_amount) : 0;
    const ownUsed = roundMoney(usedMap.get(cat.id) || 0);
    const usedAmount = cat.parentCategoryId
      ? ownUsed
      : roundMoney(ownUsed + (childSumByParent.get(cat.id) || 0));
    const remainingAmount = limitAmount > 0 ? roundMoney(limitAmount - usedAmount) : 0;
    const percentUsed = limitAmount > 0 ? roundMoney((usedAmount / limitAmount) * 100) : 0;

    let alertStatus: MonthlyBudgetItem['alertStatus'] = 'unconfigured';
    if (limitAmount > 0) {
      if (percentUsed >= 100) alertStatus = 'exceeded';
      else if (percentUsed >= 90) alertStatus = 'warning';
      else if (percentUsed >= 70) alertStatus = 'caution';
      else alertStatus = 'ok';
    }

    return {
      id: b ? b.id : null,
      categoryId: cat.id,
      categoryName: cat.name,
      categoryColor: cat.color,
      isEssential: cat.isEssential,
      parentCategoryId: cat.parentCategoryId || null,
      systemCode: cat.systemCode || null,
      month,
      limitAmount,
      usedAmount,
      remainingAmount,
      percentUsed,
      alertStatus,
    };
  });
}

export function upsertMonthlyBudget(
  userId: string,
  input: { categoryId: string; month: string; limitAmount: number },
): void {
  const cat = db
    .prepare("SELECT id FROM categories WHERE id = ? AND user_id = ? AND kind = 'expense'")
    .get(input.categoryId, userId);
  if (!cat) throw new ServiceError('Categoria de despesa inválida.');

  const limit = roundMoney(Math.max(0, input.limitAmount || 0));
  if (limit === 0) {
    db.prepare('DELETE FROM monthly_budgets WHERE user_id = ? AND category_id = ? AND month = ?').run(
      userId,
      input.categoryId,
      input.month,
    );
    return;
  }

  const existing = db
    .prepare('SELECT id FROM monthly_budgets WHERE user_id = ? AND category_id = ? AND month = ?')
    .get(userId, input.categoryId, input.month) as { id: string } | undefined;

  if (existing) {
    db.prepare('UPDATE monthly_budgets SET limit_amount = ? WHERE id = ?').run(limit, existing.id);
  } else {
    db.prepare('INSERT INTO monthly_budgets (id, user_id, category_id, month, limit_amount) VALUES (?, ?, ?, ?, ?)').run(
      uid(),
      userId,
      input.categoryId,
      input.month,
      limit,
    );
  }
}

// ---------- Dashboard, Annual, Comparison, History & Reports ----------
export function getDashboardData(userId: string, periodStart: string, periodEnd: string): DashboardData {
  ensureRecurringExpensesUpTo(userId, periodEnd.slice(0, 7));
  const accounts = listAccounts(userId);
  const availableBalance = roundMoney(accounts.reduce((acc, a) => acc + a.currentBalance, 0));

  const cards = listCards(userId);
  for (const c of cards) {
    recomputeCardState(userId, c.id);
  }

  const startYM = periodStart.slice(0, 7);
  const endYM = periodEnd.slice(0, 7);
  const isFullMonthBoundary =
    periodStart.endsWith('-01') && periodEnd === clampDayInMonth(endYM, 31);

  const incReceivedRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS received
       FROM incomes
       WHERE user_id = ? AND status = 'recebido'
         AND COALESCE(effective_date, receive_date) >= ? AND COALESCE(effective_date, receive_date) <= ?`,
    )
    .get(userId, periodStart, periodEnd) as { received: number };

  const incPendingRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS pending
       FROM incomes
       WHERE user_id = ? AND status = 'pendente'
         AND receive_date >= ? AND receive_date <= ?`,
    )
    .get(userId, periodStart, periodEnd) as { pending: number };

  const incStats = {
    received: incReceivedRow.received,
    pending: incPendingRow.pending,
  };

  const expPaidRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS paid, COUNT(*) AS paid_count
       FROM expenses
       WHERE user_id = ? AND status = 'paga'
         AND COALESCE(effective_date, date) >= ? AND COALESCE(effective_date, date) <= ?`,
    )
    .get(userId, periodStart, periodEnd) as { paid: number; paid_count: number };

  const expPendingRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS pending, COUNT(*) AS pending_count
       FROM expenses
       WHERE user_id = ? AND status = 'pendente'
         AND COALESCE(due_date, date) >= ? AND COALESCE(due_date, date) <= ?`,
    )
    .get(userId, periodStart, periodEnd) as { pending: number; pending_count: number };

  const expStats = {
    paid: expPaidRow.paid,
    paid_count: expPaidRow.paid_count,
    pending: expPendingRow.pending,
    pending_count: expPendingRow.pending_count,
  };

  // Only settled/paid credit card installments count as realized period expenses
  const cardPeriodRow = isFullMonthBoundary
    ? (db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS card_total
           FROM card_installments
           WHERE user_id = ? AND status = 'paga' AND competence >= ? AND competence <= ?`,
        )
        .get(userId, startYM, endYM) as { card_total: number })
    : (db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS card_total
           FROM card_installments
           WHERE user_id = ? AND status = 'paga' AND due_date >= ? AND due_date <= ?`,
        )
        .get(userId, periodStart, periodEnd) as { card_total: number });

  const invoicesPeriodRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS total,
              COALESCE(COUNT(CASE WHEN status != 'paga' AND total_amount > 0 THEN 1 END), 0) AS unpaid_count,
              COALESCE(COUNT(CASE WHEN status = 'paga' AND total_amount > 0 THEN 1 END), 0) AS paid_count
       FROM card_invoices
       WHERE user_id = ? AND competence >= ? AND competence <= ?`,
    )
    .get(userId, startYM, endYM) as { total: number; unpaid_count: number; paid_count: number };

  const goalsList = listGoals(userId);
  const totalInGoals = roundMoney(goalsList.reduce((s, g) => s + g.currentAmount, 0));

  const goalsAllocRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'aporte_caixinha' THEN amount ELSE 0 END), 0) AS aportes,
         COALESCE(SUM(CASE WHEN type = 'retirada_caixinha' THEN amount ELSE 0 END), 0) AS retiradas
       FROM movements
       WHERE user_id = ? AND date >= ? AND date <= ?`,
    )
    .get(userId, periodStart, periodEnd) as { aportes: number; retiradas: number };

  const goalsProgress = goalsList.map((g) => ({
    id: g.id,
    name: g.name,
    currentAmount: g.currentAmount,
    targetAmount: g.targetAmount,
    percentage: g.targetAmount > 0 ? Math.min(100, roundMoney((g.currentAmount / g.targetAmount) * 100)) : 0,
    color: g.color,
  }));

  // Monthly trend (up to 6 months ending at endYM)
  const periodMonths = listMonthsBetween(periodStart, periodEnd);
  const trendMonths =
    periodMonths.length >= 2
      ? periodMonths
      : Array.from({ length: 6 }, (_, i) => addMonths(endYM, i - 5));

  const monthlyTrend = trendMonths.map((ym) => {
    const mStart = `${ym}-01`;
    const mEnd = clampDayInMonth(ym, 31);
    const inc = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND COALESCE(effective_date, receive_date) >= ? AND COALESCE(effective_date, receive_date) <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const exp = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND COALESCE(effective_date, date) >= ? AND COALESCE(effective_date, date) <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const cardExp = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE user_id = ? AND status = 'paga' AND competence = ?")
      .get(userId, ym) as { total: number };
    return {
      month: ym,
      label: formatShortMonth(ym),
      incomes: roundMoney(inc.total),
      expenses: roundMoney(exp.total + cardExp.total),
    };
  });

  const totalReceivedIncome = roundMoney(incStats.received);
  const totalPendingIncome = roundMoney(incStats.pending);
  const totalPaidExpenses = roundMoney(expStats.paid);
  const totalPendingExpenses = roundMoney(expStats.pending);
  const totalCardPeriodExpenses = roundMoney(cardPeriodRow.card_total);
  const totalPeriodExpenses = roundMoney(totalPaidExpenses + totalCardPeriodExpenses);
  const monthlyResult = roundMoney(totalReceivedIncome - totalPeriodExpenses);

  const emergencyReserve = getEmergencyReserve(userId);

  const today = todayISO();
  const soonDate = (() => {
    const [y, m, d] = today.split('-').map(Number);
    const dt = new Date(y, m - 1, d + 7);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  })();

  const classifyUrgency = (dueDate: string): UpcomingBill['urgency'] => {
    if (dueDate < today) return 'overdue';
    if (dueDate === today) return 'today';
    if (dueDate <= soonDate) return 'soon';
    return 'future';
  };

  const pendingExpRows = db
    .prepare(
      `SELECT e.id, e.description, e.amount, e.due_date, e.account_id, c.name AS category_name
       FROM expenses e
       LEFT JOIN categories c ON c.id = e.category_id
       WHERE e.user_id = ? AND e.status = 'pendente'
       ORDER BY e.due_date ASC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const unpaidInvoiceRows = db
    .prepare(
      `SELECT inv.id, inv.due_date, inv.total_amount, inv.competence, cc.name AS card_name
       FROM card_invoices inv
       JOIN credit_cards cc ON cc.id = inv.card_id
       WHERE inv.user_id = ? AND inv.status != 'paga' AND inv.total_amount > 0
       ORDER BY inv.due_date ASC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const upcomingBills: UpcomingBill[] = [
    ...pendingExpRows.map((r) => {
      const dueDate = String(r.due_date);
      return {
        id: String(r.id),
        kind: 'expense' as const,
        title: String(r.description),
        subtitle: r.category_name ? String(r.category_name) : 'Despesa pendente',
        amount: roundMoney(Number(r.amount)),
        dueDate,
        accountId: r.account_id ? String(r.account_id) : null,
        urgency: classifyUrgency(dueDate),
      };
    }),
    ...unpaidInvoiceRows.map((r) => {
      const dueDate = String(r.due_date);
      return {
        id: String(r.id),
        kind: 'invoice' as const,
        title: `Fatura ${String(r.card_name)}`,
        subtitle: `Competência ${formatShortMonth(String(r.competence))}`,
        amount: roundMoney(Number(r.total_amount)),
        dueDate,
        accountId: null,
        urgency: classifyUrgency(dueDate),
      };
    }),
  ]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 8);

  const allPendingExpRow = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'pendente'")
    .get(userId) as { total: number };
  const allUnpaidInvRow = db
    .prepare("SELECT COALESCE(SUM(total_amount), 0) AS total FROM card_invoices WHERE user_id = ? AND status != 'paga' AND total_amount > 0")
    .get(userId) as { total: number };
  const totalDebtsAndCommitments = roundMoney(allPendingExpRow.total + allUnpaidInvRow.total);

  // Expense distribution strictly within [periodStart, periodEnd]
  const catDirect = db
    .prepare(
      `SELECT e.category_id, c.name AS category_name, c.color, COALESCE(SUM(e.amount), 0) AS total
       FROM expenses e
       JOIN categories c ON c.id = e.category_id
       WHERE e.user_id = ? AND e.status = 'paga' AND e.date >= ? AND e.date <= ?
       GROUP BY e.category_id`,
    )
    .all(userId, periodStart, periodEnd) as Array<{
    category_id: string;
    category_name: string;
    color: string;
    total: number;
  }>;

  const catCard = isFullMonthBoundary
    ? (db
        .prepare(
          `SELECT cp.category_id, c.name AS category_name, c.color, COALESCE(SUM(ci.amount), 0) AS total
           FROM card_installments ci
           JOIN card_purchases cp ON cp.id = ci.purchase_id
           JOIN categories c ON c.id = cp.category_id
           WHERE ci.user_id = ? AND ci.competence >= ? AND ci.competence <= ?
           GROUP BY cp.category_id`,
        )
        .all(userId, startYM, endYM) as Array<{
        category_id: string;
        category_name: string;
        color: string;
        total: number;
      }>)
    : (db
        .prepare(
          `SELECT cp.category_id, c.name AS category_name, c.color, COALESCE(SUM(ci.amount), 0) AS total
           FROM card_installments ci
           JOIN card_purchases cp ON cp.id = ci.purchase_id
           JOIN categories c ON c.id = cp.category_id
           WHERE ci.user_id = ? AND ci.due_date >= ? AND ci.due_date <= ?
           GROUP BY cp.category_id`,
        )
        .all(userId, periodStart, periodEnd) as Array<{
        category_id: string;
        category_name: string;
        color: string;
        total: number;
      }>);

  const distMap = new Map<string, { categoryId: string; categoryName: string; color: string; amount: number }>();
  for (const row of [...catDirect, ...catCard]) {
    const prev = distMap.get(row.category_id);
    if (prev) {
      prev.amount = roundMoney(prev.amount + row.total);
    } else {
      distMap.set(row.category_id, {
        categoryId: row.category_id,
        categoryName: row.category_name,
        color: row.color,
        amount: roundMoney(row.total),
      });
    }
  }
  const distList = Array.from(distMap.values()).sort((a, b) => b.amount - a.amount);
  const totalDist = distList.reduce((sum, item) => sum + item.amount, 0);
  const expenseDistribution = distList.map((item) => ({
    ...item,
    percentage: totalDist > 0 ? roundMoney((item.amount / totalDist) * 100) : 0,
  }));

  const initialTotalRow = db
    .prepare('SELECT COALESCE(SUM(initial_balance), 0) AS total FROM bank_accounts WHERE user_id = ?')
    .get(userId) as { total: number };
  const initialTotal = initialTotalRow.total;

  const balanceEvolution = trendMonths.map((ym) => {
    const mEnd = clampDayInMonth(ym, 31);
    const sums = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type IN ('receita', 'transferencia_entrada', 'retirada_caixinha', 'retirada_reserva') THEN amount ELSE 0 END), 0) AS inflows,
          COALESCE(SUM(CASE WHEN type IN ('despesa', 'transferencia_saida', 'pagamento_fatura', 'aporte_caixinha', 'aporte_reserva') THEN amount ELSE 0 END), 0) AS outflows
         FROM movements
         WHERE user_id = ? AND date <= ?`,
      )
      .get(userId, mEnd) as { inflows: number; outflows: number };
    return {
      month: ym,
      label: formatShortMonth(ym),
      balance: roundMoney(initialTotal + sums.inflows - sums.outflows),
    };
  });

  const savingsEvolution = trendMonths.map((ym) => {
    const mEnd = clampDayInMonth(ym, 31);
    const sums = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type IN ('aporte_caixinha', 'aporte_reserva') THEN amount ELSE 0 END), 0) AS inflows,
          COALESCE(SUM(CASE WHEN type IN ('retirada_caixinha', 'retirada_reserva') THEN amount ELSE 0 END), 0) AS outflows
         FROM movements
         WHERE user_id = ? AND date <= ?`,
      )
      .get(userId, mEnd) as { inflows: number; outflows: number };
    return {
      month: ym,
      label: formatShortMonth(ym),
      savedTotal: roundMoney(Math.max(0, sums.inflows - sums.outflows)),
    };
  });

  const gamification = getGamificationOverview(userId);

  return {
    periodStart,
    periodEnd,
    availableBalance,
    totalReceivedIncome,
    totalPendingIncome,
    totalPaidExpenses,
    totalPendingExpenses,
    totalCardPeriodExpenses,
    totalPeriodExpenses,
    monthlyResult,
    totalInGoals,
    totalAllocatedGoalsPeriod: roundMoney(Math.max(0, goalsAllocRow.aportes - goalsAllocRow.retiradas)),
    totalDebtsAndCommitments,
    paidBillsCount: Number(expStats.paid_count) + Number(invoicesPeriodRow.paid_count),
    pendingBillsCount: Number(expStats.pending_count) + Number(invoicesPeriodRow.unpaid_count),
    cardInvoicesPeriodTotal: roundMoney(invoicesPeriodRow.total),
    goalsProgress,
    monthlyTrend,
    expenseDistribution,
    balanceEvolution,
    savingsEvolution,
    emergencyReserve,
    upcomingBills,
    accountsCount: accounts.length,
    cardsCount: cards.length,
    gamification,
  };
}

function getAvailableYears(userId: string): number[] {
  const currentYear = new Date().getFullYear();
  const years = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);

  const rows = db
    .prepare(
      `SELECT DISTINCT substr(receive_date, 1, 4) AS y FROM incomes WHERE user_id = ?
       UNION
       SELECT DISTINCT substr(date, 1, 4) AS y FROM expenses WHERE user_id = ?
       UNION
       SELECT DISTINCT substr(competence, 1, 4) AS y FROM card_installments WHERE user_id = ?
       UNION
       SELECT DISTINCT substr(date, 1, 4) AS y FROM movements WHERE user_id = ?`,
    )
    .all(userId, userId, userId, userId) as Array<{ y: string }>;

  for (const r of rows) {
    const n = Number(r.y);
    if (Number.isInteger(n) && n >= 2000 && n <= 2100) {
      years.add(n);
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

export function getAnnualSummary(userId: string, year: number): AnnualSummaryData {
  const safeYear = Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : new Date().getFullYear();
  ensureRecurringExpensesUpTo(userId, `${safeYear}-12`);
  const shortLabels = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const months = shortLabels.map((label, idx) => {
    const mm = String(idx + 1).padStart(2, '0');
    const ym = `${safeYear}-${mm}`;
    const mStart = `${ym}-01`;
    const mEnd = clampDayInMonth(ym, 31);

    const inc = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND receive_date >= ? AND receive_date <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const exp = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND date >= ? AND date <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const cardExp = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE user_id = ? AND competence = ?')
      .get(userId, ym) as { total: number };

    const resMov = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type = 'aporte_reserva' THEN amount ELSE 0 END), 0) AS inflows,
          COALESCE(SUM(CASE WHEN type = 'retirada_reserva' THEN amount ELSE 0 END), 0) AS outflows
         FROM movements
         WHERE user_id = ? AND date <= ?`,
      )
      .get(userId, mEnd) as { inflows: number; outflows: number };

    const incomes = roundMoney(inc.total);
    const expenses = roundMoney(exp.total + cardExp.total);
    return {
      month: ym,
      label,
      incomes,
      expenses,
      result: roundMoney(incomes - expenses),
      reserveBalance: roundMoney(Math.max(0, resMov.inflows - resMov.outflows)),
    };
  });

  const totalIncome = roundMoney(months.reduce((s, m) => s + m.incomes, 0));
  const totalExpense = roundMoney(months.reduce((s, m) => s + m.expenses, 0));
  const annualResult = roundMoney(totalIncome - totalExpense);

  // Average over active months (or 12 if full year / past year)
  const currentYear = new Date().getFullYear();
  const currentMonthNum = new Date().getMonth() + 1;
  const elapsedMonths = safeYear < currentYear ? 12 : safeYear === currentYear ? currentMonthNum : 12;
  const activeMonths = months.filter((m) => m.incomes > 0 || m.expenses > 0);
  const divisor = Math.max(1, activeMonths.length > 0 ? Math.min(12, Math.max(activeMonths.length, elapsedMonths)) : 12);

  const avgMonthlyIncome = roundMoney(totalIncome / divisor);
  const avgMonthlyExpense = roundMoney(totalExpense / divisor);

  const goalsList = listGoals(userId);
  const totalInGoals = roundMoney(goalsList.reduce((s, g) => s + g.currentAmount, 0));

  const yearStart = `${safeYear}-01-01`;
  const yearEnd = `${safeYear}-12-31`;
  const goalsAllocYearRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'aporte_caixinha' THEN amount ELSE 0 END), 0) AS aportes,
         COALESCE(SUM(CASE WHEN type = 'retirada_caixinha' THEN amount ELSE 0 END), 0) AS retiradas
       FROM movements
       WHERE user_id = ? AND date >= ? AND date <= ?`,
    )
    .get(userId, yearStart, yearEnd) as { aportes: number; retiradas: number };

  const reserve = getEmergencyReserve(userId);

  const monthsWithActivity = months.filter((m) => m.incomes > 0 || m.expenses > 0);
  let bestMonth: AnnualSummaryData['bestMonth'] = null;
  let highestExpenseMonth: AnnualSummaryData['highestExpenseMonth'] = null;

  if (monthsWithActivity.length > 0) {
    const best = monthsWithActivity.reduce((a, b) => (b.result > a.result ? b : a));
    bestMonth = { month: best.month, label: best.label, result: best.result };

    const withExp = monthsWithActivity.filter((m) => m.expenses > 0);
    if (withExp.length > 0) {
      const highest = withExp.reduce((a, b) => (b.expenses > a.expenses ? b : a));
      highestExpenseMonth = { month: highest.month, label: highest.label, expenses: highest.expenses };
    }
  }

  return {
    year: safeYear,
    availableYears: getAvailableYears(userId),
    totalIncome,
    totalExpense,
    annualResult,
    avgMonthlyIncome,
    avgMonthlyExpense,
    totalInGoals,
    totalAllocatedGoalsYear: roundMoney(Math.max(0, goalsAllocYearRow.aportes - goalsAllocYearRow.retiradas)),
    emergencyReserveCurrent: reserve.currentAmount,
    bestMonth,
    highestExpenseMonth,
    months,
  };
}

function summarizeMonthOrYear(
  userId: string,
  kind: 'month' | 'year',
  key: string,
): { incomes: number; expenses: number; result: number } {
  if (kind === 'month') {
    const mStart = `${key}-01`;
    const mEnd = clampDayInMonth(key, 31);
    const inc = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND receive_date >= ? AND receive_date <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const exp = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND date >= ? AND date <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const cardExp = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE user_id = ? AND competence = ?')
      .get(userId, key) as { total: number };
    const incomes = roundMoney(inc.total);
    const expenses = roundMoney(exp.total + cardExp.total);
    return { incomes, expenses, result: roundMoney(incomes - expenses) };
  }

  const yStart = `${key}-01-01`;
  const yEnd = `${key}-12-31`;
  const inc = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND receive_date >= ? AND receive_date <= ?",
    )
    .get(userId, yStart, yEnd) as { total: number };
  const exp = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND date >= ? AND date <= ?",
    )
    .get(userId, yStart, yEnd) as { total: number };
  const cardExp = db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE user_id = ? AND competence >= ? AND competence <= ?')
    .get(userId, `${key}-01`, `${key}-12`) as { total: number };
  const incomes = roundMoney(inc.total);
  const expenses = roundMoney(exp.total + cardExp.total);
  return { incomes, expenses, result: roundMoney(incomes - expenses) };
}

function calcPercentChange(current: number, base: number): number | null {
  if (Math.abs(base) < 0.005) {
    return current === 0 ? 0 : null;
  }
  return roundMoney(((current - base) / Math.abs(base)) * 100);
}

export function getPeriodComparison(
  userId: string,
  input: {
    mode: 'mom' | 'yoy_month' | 'yoy_year';
    monthA?: string;
    monthB?: string;
    yearA?: number;
    yearB?: number;
  },
): PeriodComparisonData {
  const currentYM = todayISO().slice(0, 7);
  const currentYear = new Date().getFullYear();

  let kind: 'month' | 'year' = 'month';
  let keyA = currentYM;
  let keyB = addMonths(currentYM, -1);
  let labelA = formatShortMonth(keyA);
  let labelB = formatShortMonth(keyB);

  if (input.mode === 'yoy_year') {
    kind = 'year';
    const yA = input.yearA || currentYear;
    const yB = input.yearB || yA - 1;
    keyA = String(yA);
    keyB = String(yB);
    labelA = keyA;
    labelB = keyB;
  } else if (input.mode === 'yoy_month') {
    kind = 'month';
    keyA = input.monthA || currentYM;
    const [yA, mA] = keyA.split('-');
    keyB = input.monthB || `${Number(yA) - 1}-${mA}`;
    labelA = formatShortMonth(keyA);
    labelB = formatShortMonth(keyB);
  } else {
    kind = 'month';
    keyA = input.monthA || currentYM;
    keyB = input.monthB || addMonths(keyA, -1);
    labelA = formatShortMonth(keyA);
    labelB = formatShortMonth(keyB);
  }

  const periodA = summarizeMonthOrYear(userId, kind, keyA);
  const periodB = summarizeMonthOrYear(userId, kind, keyB);

  return {
    labelA,
    labelB,
    periodA,
    periodB,
    diff: {
      incomesAmount: roundMoney(periodA.incomes - periodB.incomes),
      incomesPercent: calcPercentChange(periodA.incomes, periodB.incomes),
      expensesAmount: roundMoney(periodA.expenses - periodB.expenses),
      expensesPercent: calcPercentChange(periodA.expenses, periodB.expenses),
      resultAmount: roundMoney(periodA.result - periodB.result),
      resultPercent: calcPercentChange(periodA.result, periodB.result),
    },
  };
}

export function getFinancialHistory(
  userId: string,
  filters: {
    year?: string;
    month?: string;
    categoryId?: string;
    type?: string;
    q?: string;
    accountId?: string;
  },
): HistoryResponse {
  if (filters.year && /^\d{4}$/.test(filters.year)) {
    const targetM = filters.month && filters.month !== 'all' ? filters.month.padStart(2, '0') : '12';
    ensureRecurringExpensesUpTo(userId, `${filters.year}-${targetM}`);
  } else {
    ensureRecurringExpensesUpTo(userId);
  }
  const receiptMap = getLinkedReceiptMap(userId);
  const items: HistoryRecord[] = [];

  // 1. Incomes
  const incomeRows = db
    .prepare(
      `SELECT i.id, i.description, i.amount, i.receive_date, i.effective_date, i.category_id, c.name AS category_name, c.color AS category_color,
              i.account_id, a.name AS account_name, i.status
       FROM incomes i
       LEFT JOIN categories c ON c.id = i.category_id
       LEFT JOIN bank_accounts a ON a.id = i.account_id
       WHERE i.user_id = ?`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  for (const r of incomeRows) {
    const rawId = String(r.id);
    items.push({
      id: `inc-${rawId}`,
      source: 'income',
      kindLabel: 'Receita',
      movementType: 'receita',
      description: String(r.description),
      amount: roundMoney(Number(r.amount)),
      sign: 'in',
      date: String(r.receive_date),
      effectiveDate: r.effective_date ? String(r.effective_date) : null,
      categoryId: r.category_id ? String(r.category_id) : null,
      categoryName: r.category_name ? String(r.category_name) : 'Receita',
      categoryColor: r.category_color ? String(r.category_color) : '#57C69A',
      accountId: r.account_id ? String(r.account_id) : null,
      accountName: r.account_name ? String(r.account_name) : 'Conta',
      status: String(r.status),
      receiptId: receiptMap.get(`income:${rawId}`) || null,
    });
  }

  // 2. Direct Expenses
  const expenseRows = db
    .prepare(
      `SELECT e.id, e.description, e.amount, e.date, e.effective_date, e.category_id, c.name AS category_name, c.color AS category_color,
              e.account_id, a.name AS account_name, e.status
       FROM expenses e
       LEFT JOIN categories c ON c.id = e.category_id
       LEFT JOIN bank_accounts a ON a.id = e.account_id
       WHERE e.user_id = ?`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  for (const r of expenseRows) {
    const rawId = String(r.id);
    items.push({
      id: `exp-${rawId}`,
      source: 'expense',
      kindLabel: 'Despesa',
      movementType: 'despesa',
      description: String(r.description),
      amount: roundMoney(Number(r.amount)),
      sign: 'out',
      date: String(r.date),
      effectiveDate: r.effective_date ? String(r.effective_date) : null,
      categoryId: r.category_id ? String(r.category_id) : null,
      categoryName: r.category_name ? String(r.category_name) : 'Despesa',
      categoryColor: r.category_color ? String(r.category_color) : '#DC2626',
      accountId: r.account_id ? String(r.account_id) : null,
      accountName: r.account_name ? String(r.account_name) : 'Conta',
      status: String(r.status),
      receiptId: receiptMap.get(`expense:${rawId}`) || null,
    });
  }

  // 3. Card Installments (in their respective competence month!)
  const instRows = db
    .prepare(
      `SELECT ci.id, cp.description, ci.amount, ci.competence, ci.installment_number, ci.total_installments, ci.due_date, ci.status,
              cp.category_id, c.name AS category_name, c.color AS category_color, cc.name AS card_name
       FROM card_installments ci
       JOIN card_purchases cp ON cp.id = ci.purchase_id
       JOIN credit_cards cc ON cc.id = ci.card_id
       LEFT JOIN categories c ON c.id = cp.category_id
       WHERE ci.user_id = ?`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  for (const r of instRows) {
    const instNum = Number(r.installment_number);
    const totalInst = Number(r.total_installments);
    const labelSuffix = totalInst > 1 ? ` (${instNum}/${totalInst})` : '';
    items.push({
      id: `card-${String(r.id)}`,
      source: 'card_installment',
      kindLabel: 'Cartão de Crédito',
      movementType: 'compra_cartao',
      description: `${String(r.description)}${labelSuffix}`,
      amount: roundMoney(Number(r.amount)),
      sign: 'out',
      date: `${String(r.competence)}-01`,
      effectiveDate: String(r.due_date),
      categoryId: r.category_id ? String(r.category_id) : null,
      categoryName: r.category_name ? String(r.category_name) : 'Cartão',
      categoryColor: r.category_color ? String(r.category_color) : '#142B3B',
      accountId: null,
      accountName: String(r.card_name),
      status: String(r.status),
    });
  }

  // 4. Internal allocation & transfers & invoice payments (kept in history, never counted as income/expense)
  const movRows = db
    .prepare(
      `SELECT m.id, m.type, m.description, m.amount, m.date, m.account_id, a.name AS account_name
       FROM movements m
       LEFT JOIN bank_accounts a ON a.id = m.account_id
       WHERE m.user_id = ? AND m.type IN ('transferencia_saida', 'transferencia_entrada', 'pagamento_fatura', 'aporte_caixinha', 'retirada_caixinha', 'aporte_reserva', 'retirada_reserva')`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const movLabelMap: Record<string, string> = {
    transferencia_saida: 'Transferência enviada',
    transferencia_entrada: 'Transferência recebida',
    pagamento_fatura: 'Pagamento de fatura',
    aporte_caixinha: 'Aporte em caixinha',
    retirada_caixinha: 'Retirada de caixinha',
    aporte_reserva: 'Aporte na reserva',
    retirada_reserva: 'Retirada da reserva',
  };

  for (const r of movRows) {
    const mType = String(r.type);
    items.push({
      id: `mov-${String(r.id)}`,
      source: 'movement',
      kindLabel: movLabelMap[mType] || mType,
      movementType: mType,
      description: String(r.description),
      amount: roundMoney(Number(r.amount)),
      sign: 'neutral',
      date: String(r.date),
      effectiveDate: String(r.date),
      categoryId: null,
      categoryName: 'Alocação / Transferência',
      categoryColor: '#64748B',
      accountId: r.account_id ? String(r.account_id) : null,
      accountName: r.account_name ? String(r.account_name) : 'Conta',
      status: 'efetivada',
    });
  }

  const q = filters.q?.trim().toLowerCase() || '';
  const filtered = items
    .filter((item) => {
      if (filters.year && filters.year !== 'all' && !item.date.startsWith(`${filters.year}-`)) return false;
      if (filters.month && filters.month !== 'all') {
        const mm = filters.month.padStart(2, '0');
        if (item.date.slice(5, 7) !== mm) return false;
      }
      if (filters.categoryId && filters.categoryId !== 'all' && item.categoryId !== filters.categoryId) return false;
      if (filters.type && filters.type !== 'all') {
        if (filters.type === 'caixinhas') {
          if (!['aporte_caixinha', 'retirada_caixinha', 'aporte_reserva', 'retirada_reserva'].includes(item.movementType)) {
            return false;
          }
        } else if (filters.type === 'transferencia') {
          if (!['transferencia_saida', 'transferencia_entrada'].includes(item.movementType)) {
            return false;
          }
        } else if (item.movementType !== filters.type) {
          return false;
        }
      }
      if (filters.accountId && filters.accountId !== 'all' && item.accountId !== filters.accountId) return false;
      if (q && !`${item.description} ${item.categoryName} ${item.accountName}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalIncomes = roundMoney(
    filtered.filter((i) => i.sign === 'in' && i.status === 'recebido').reduce((s, i) => s + i.amount, 0),
  );
  const totalExpenses = roundMoney(
    filtered
      .filter((i) => i.sign === 'out' && (i.source === 'card_installment' || i.status === 'paga'))
      .reduce((s, i) => s + i.amount, 0),
  );

  const catTotals = new Map<string, { categoryId: string; categoryName: string; color: string; amount: number }>();
  for (const item of filtered) {
    if (item.sign !== 'out') continue;
    if (item.source === 'expense' && item.status !== 'paga') continue;
    const key = item.categoryId || 'other';
    const prev = catTotals.get(key);
    if (prev) {
      prev.amount = roundMoney(prev.amount + item.amount);
    } else {
      catTotals.set(key, {
        categoryId: key,
        categoryName: item.categoryName,
        color: item.categoryColor,
        amount: item.amount,
      });
    }
  }
  const catList = Array.from(catTotals.values()).sort((a, b) => b.amount - a.amount);
  const catSum = catList.reduce((s, c) => s + c.amount, 0);

  return {
    items: filtered.slice(0, 400),
    totals: {
      incomes: totalIncomes,
      expenses: totalExpenses,
      net: roundMoney(totalIncomes - totalExpenses),
      count: filtered.length,
    },
    byCategory: catList.map((c) => ({
      ...c,
      percentage: catSum > 0 ? roundMoney((c.amount / catSum) * 100) : 0,
    })),
  };
}

export function getReportsData(userId: string, periodStart: string, periodEnd: string): ReportsData {
  ensureRecurringExpensesUpTo(userId, periodEnd.slice(0, 7));
  // Ensure at least 6 months window for longitudinal charts if period is only 1 month
  const periodMonths = listMonthsBetween(periodStart, periodEnd);
  const chartMonths =
    periodMonths.length >= 2
      ? periodMonths
      : (() => {
          const endYM = periodEnd.slice(0, 7);
          const list: string[] = [];
          for (let i = 5; i >= 0; i--) {
            list.push(addMonths(endYM, -i));
          }
          return list;
        })();

  const incomeVsExpense = chartMonths.map((ym) => {
    const mStart = `${ym}-01`;
    const mEnd = clampDayInMonth(ym, 31);
    const inc = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND receive_date >= ? AND receive_date <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const exp = db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND date >= ? AND date <= ?",
      )
      .get(userId, mStart, mEnd) as { total: number };
    const cardExp = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE user_id = ? AND competence = ?')
      .get(userId, ym) as { total: number };

    return {
      month: ym,
      label: formatShortMonth(ym),
      incomes: roundMoney(inc.total),
      expenses: roundMoney(exp.total + cardExp.total),
    };
  });

  // Expense distribution strictly within [periodStart, periodEnd]
  const catDirect = db
    .prepare(
      `SELECT e.category_id, c.name AS category_name, c.color, COALESCE(SUM(e.amount), 0) AS total
       FROM expenses e
       JOIN categories c ON c.id = e.category_id
       WHERE e.user_id = ? AND e.status = 'paga' AND e.date >= ? AND e.date <= ?
       GROUP BY e.category_id`,
    )
    .all(userId, periodStart, periodEnd) as Array<{
    category_id: string;
    category_name: string;
    color: string;
    total: number;
  }>;

  const startYM = periodStart.slice(0, 7);
  const endYM = periodEnd.slice(0, 7);
  const isFullMonthBoundary = periodStart.endsWith('-01') && periodEnd === clampDayInMonth(endYM, 31);

  const catCard = isFullMonthBoundary
    ? (db
        .prepare(
          `SELECT cp.category_id, c.name AS category_name, c.color, COALESCE(SUM(ci.amount), 0) AS total
           FROM card_installments ci
           JOIN card_purchases cp ON cp.id = ci.purchase_id
           JOIN categories c ON c.id = cp.category_id
           WHERE ci.user_id = ? AND ci.competence >= ? AND ci.competence <= ?
           GROUP BY cp.category_id`,
        )
        .all(userId, startYM, endYM) as Array<{
        category_id: string;
        category_name: string;
        color: string;
        total: number;
      }>)
    : (db
        .prepare(
          `SELECT cp.category_id, c.name AS category_name, c.color, COALESCE(SUM(ci.amount), 0) AS total
           FROM card_installments ci
           JOIN card_purchases cp ON cp.id = ci.purchase_id
           JOIN categories c ON c.id = cp.category_id
           WHERE ci.user_id = ? AND ci.due_date >= ? AND ci.due_date <= ?
           GROUP BY cp.category_id`,
        )
        .all(userId, periodStart, periodEnd) as Array<{
        category_id: string;
        category_name: string;
        color: string;
        total: number;
      }>);

  const distMap = new Map<string, { categoryId: string; categoryName: string; color: string; amount: number }>();
  for (const row of [...catDirect, ...catCard]) {
    const prev = distMap.get(row.category_id);
    if (prev) {
      prev.amount = roundMoney(prev.amount + row.total);
    } else {
      distMap.set(row.category_id, {
        categoryId: row.category_id,
        categoryName: row.category_name,
        color: row.color,
        amount: roundMoney(row.total),
      });
    }
  }
  const distList = Array.from(distMap.values()).sort((a, b) => b.amount - a.amount);
  const totalDist = distList.reduce((sum, item) => sum + item.amount, 0);
  const expenseDistribution = distList.map((item) => ({
    ...item,
    percentage: totalDist > 0 ? roundMoney((item.amount / totalDist) * 100) : 0,
  }));

  // Balance evolution at end of each month in chartMonths
  const initialSumRow = db
    .prepare('SELECT COALESCE(SUM(initial_balance), 0) AS total FROM bank_accounts WHERE user_id = ?')
    .get(userId) as { total: number };
  const initialTotal = initialSumRow.total;

  const balanceEvolution = chartMonths.map((ym) => {
    const mEnd = clampDayInMonth(ym, 31);
    const sums = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type IN ('receita', 'transferencia_entrada', 'retirada_caixinha', 'retirada_reserva') THEN amount ELSE 0 END), 0) AS inflows,
          COALESCE(SUM(CASE WHEN type IN ('despesa', 'transferencia_saida', 'pagamento_fatura', 'aporte_caixinha', 'aporte_reserva') THEN amount ELSE 0 END), 0) AS outflows
         FROM movements
         WHERE user_id = ? AND date <= ?`,
      )
      .get(userId, mEnd) as { inflows: number; outflows: number };
    return {
      month: ym,
      label: formatShortMonth(ym),
      balance: roundMoney(initialTotal + sums.inflows - sums.outflows),
    };
  });

  // Goals progress
  const goalsProgress = listGoals(userId).map((g) => ({
    id: g.id,
    name: g.name,
    currentAmount: g.currentAmount,
    targetAmount: g.targetAmount,
    percentage: g.targetAmount > 0 ? Math.min(100, roundMoney((g.currentAmount / g.targetAmount) * 100)) : 0,
    color: g.color,
  }));

  // Reserve evolution
  const reserve = getEmergencyReserve(userId);
  const reserveEvolution = chartMonths.map((ym) => {
    const mEnd = clampDayInMonth(ym, 31);
    const sums = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN type = 'aporte_reserva' THEN amount ELSE 0 END), 0) AS inflows,
          COALESCE(SUM(CASE WHEN type = 'retirada_reserva' THEN amount ELSE 0 END), 0) AS outflows
         FROM movements
         WHERE user_id = ? AND date <= ?`,
      )
      .get(userId, mEnd) as { inflows: number; outflows: number };
    return {
      month: ym,
      label: formatShortMonth(ym),
      balance: roundMoney(Math.max(0, sums.inflows - sums.outflows)),
      target: reserve.targetAmount,
    };
  });

  const xpEvolution = getXpEvolutionByMonth(userId, chartMonths);

  return {
    periodStart,
    periodEnd,
    incomeVsExpense,
    expenseDistribution,
    balanceEvolution,
    goalsProgress,
    reserveEvolution,
    xpEvolution,
  };
}

// ---------- Backup & Recovery ----------
export function exportUserBackup(userId: string): Record<string, unknown> {
  return {
    exportedAt: new Date().toISOString(),
    app: 'GRANA GO',
    version: 2,
    categories: db.prepare('SELECT * FROM categories WHERE user_id = ?').all(userId),
    bankAccounts: db.prepare('SELECT * FROM bank_accounts WHERE user_id = ?').all(userId),
    incomes: db.prepare('SELECT * FROM incomes WHERE user_id = ?').all(userId),
    expenses: db.prepare('SELECT * FROM expenses WHERE user_id = ?').all(userId),
    recurringExpenses: db.prepare('SELECT * FROM recurring_expenses WHERE user_id = ?').all(userId),
    creditCards: db.prepare('SELECT * FROM credit_cards WHERE user_id = ?').all(userId),
    cardInvoices: db.prepare('SELECT * FROM card_invoices WHERE user_id = ?').all(userId),
    cardPurchases: db.prepare('SELECT * FROM card_purchases WHERE user_id = ?').all(userId),
    cardInstallments: db.prepare('SELECT * FROM card_installments WHERE user_id = ?').all(userId),
    goals: db.prepare('SELECT * FROM goals WHERE user_id = ?').all(userId),
    emergencyReserves: db.prepare('SELECT * FROM emergency_reserves WHERE user_id = ?').all(userId),
    movements: db.prepare('SELECT * FROM movements WHERE user_id = ?').all(userId),
    monthlyBudgets: db.prepare('SELECT * FROM monthly_budgets WHERE user_id = ?').all(userId),
    xpEvents: db.prepare('SELECT * FROM xp_events WHERE user_id = ?').all(userId),
    userBadges: db.prepare('SELECT * FROM user_badges WHERE user_id = ?').all(userId),
    challenges: db.prepare('SELECT * FROM challenges WHERE user_id = ?').all(userId),
    receipts: db
      .prepare(
        'SELECT id, linked_type, linked_id, file_name, mime_type, file_size, operation_type, amount, receipt_date, receipt_time, description, payer_name, payee_name, institution, transaction_id, created_at FROM receipts WHERE user_id = ?',
      )
      .all(userId),
  };
}
