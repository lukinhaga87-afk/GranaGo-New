import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const defaultDataDir = path.resolve(process.cwd(), 'data');
const dbPath = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(defaultDataDir, 'gestao_financeira.db');
const dataDir = path.dirname(dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const receiptsRootDir = process.env.RECEIPTS_DIR
  ? path.resolve(process.env.RECEIPTS_DIR)
  : path.join(dataDir, 'receipts');
if (!fs.existsSync(receiptsRootDir)) {
  fs.mkdirSync(receiptsRootDir, { recursive: true });
}

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_PATH) {
  console.warn(
    '[GRANA GO] Aviso de produção: DATABASE_PATH não definido. Em ambientes efêmeros/serverless, monte um volume persistente ou configure DATABASE_PATH e RECEIPTS_DIR.',
  );
}

export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = FULL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

export function checkpointDb(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): void {
  try {
    db.exec(`PRAGMA wal_checkpoint(${mode});`);
  } catch (err) {
    console.warn('WAL checkpoint warning:', err);
  }
}

export function checkDatabaseHealth(): { ok: boolean; error?: string } {
  try {
    const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return { ok: row?.ok === 1 };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Banco de dados indisponível.' };
  }
}

let shutdownRegistered = false;
if (!shutdownRegistered) {
  shutdownRegistered = true;
  const flushOnExit = () => {
    checkpointDb('TRUNCATE');
  };
  process.once('SIGINT', () => {
    flushOnExit();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    flushOnExit();
    process.exit(0);
  });
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT,
    cpf TEXT,
    password_hash TEXT NOT NULL,
    recovery_code_hash TEXT,
    created_at TEXT NOT NULL,
    default_account_id TEXT,
    default_payment_method TEXT NOT NULL DEFAULT 'pix',
    avatar_gender TEXT,
    avatar_id TEXT
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('income', 'expense')),
    color TEXT NOT NULL,
    is_essential INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS bank_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    institution TEXT NOT NULL,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL CHECK(account_type IN ('corrente', 'poupanca', 'carteira', 'investimento')),
    initial_balance REAL NOT NULL DEFAULT 0,
    current_balance REAL NOT NULL DEFAULT 0,
    color TEXT NOT NULL DEFAULT '#14532D',
    icon_text TEXT NOT NULL DEFAULT 'CT',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS incomes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    category_id TEXT NOT NULL,
    receive_date TEXT NOT NULL,
    account_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('recebido', 'pendente')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id),
    FOREIGN KEY (account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    category_id TEXT NOT NULL,
    date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    account_id TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('pix', 'debito', 'boleto', 'dinheiro', 'transferencia')),
    status TEXT NOT NULL CHECK(status IN ('paga', 'pendente')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id),
    FOREIGN KEY (account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS credit_cards (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    institution TEXT NOT NULL,
    total_limit REAL NOT NULL,
    used_limit REAL NOT NULL DEFAULT 0,
    available_limit REAL NOT NULL DEFAULT 0,
    closing_day INTEGER NOT NULL,
    due_day INTEGER NOT NULL,
    color TEXT NOT NULL DEFAULT '#14532D',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS card_invoices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    competence TEXT NOT NULL,
    closing_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    total_amount REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK(status IN ('aberta', 'fechada', 'paga')),
    paid_at TEXT,
    paid_account_id TEXT,
    UNIQUE(card_id, competence),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (card_id) REFERENCES credit_cards(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS card_purchases (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    description TEXT NOT NULL,
    total_amount REAL NOT NULL,
    installments_count INTEGER NOT NULL,
    purchase_date TEXT NOT NULL,
    category_id TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (card_id) REFERENCES credit_cards(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id)
  );

  CREATE TABLE IF NOT EXISTS card_installments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    purchase_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    invoice_id TEXT NOT NULL,
    competence TEXT NOT NULL,
    installment_number INTEGER NOT NULL,
    total_installments INTEGER NOT NULL,
    amount REAL NOT NULL,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pendente', 'paga')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (purchase_id) REFERENCES card_purchases(id) ON DELETE CASCADE,
    FOREIGN KEY (card_id) REFERENCES credit_cards(id) ON DELETE CASCADE,
    FOREIGN KEY (invoice_id) REFERENCES card_invoices(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS goals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    target_amount REAL NOT NULL,
    current_amount REAL NOT NULL DEFAULT 0,
    target_date TEXT,
    color TEXT NOT NULL DEFAULT '#16A34A',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS emergency_reserves (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    current_amount REAL NOT NULL DEFAULT 0,
    target_months INTEGER NOT NULL DEFAULT 6 CHECK(target_months IN (3, 6, 12)),
    monthly_essential_expense REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS movements (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN (
      'receita',
      'despesa',
      'transferencia_saida',
      'transferencia_entrada',
      'pagamento_fatura',
      'aporte_caixinha',
      'retirada_caixinha',
      'aporte_reserva',
      'retirada_reserva'
    )),
    account_id TEXT,
    target_account_id TEXT,
    goal_id TEXT,
    invoice_id TEXT,
    reference_id TEXT,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    date TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monthly_budgets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    category_id TEXT NOT NULL,
    month TEXT NOT NULL,
    limit_amount REAL NOT NULL,
    UNIQUE(user_id, category_id, month),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    linked_type TEXT NOT NULL CHECK(linked_type IN ('income', 'expense')),
    linked_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    file_hash TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    operation_type TEXT NOT NULL,
    amount REAL,
    receipt_date TEXT,
    receipt_time TEXT,
    description TEXT NOT NULL DEFAULT '',
    payer_name TEXT NOT NULL DEFAULT '',
    payee_name TEXT NOT NULL DEFAULT '',
    institution TEXT NOT NULL DEFAULT '',
    transaction_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS xp_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event_key TEXT NOT NULL,
    event_type TEXT NOT NULL,
    xp_amount INTEGER NOT NULL,
    description TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE(user_id, event_key),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_badges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    badge_code TEXT NOT NULL,
    xp_awarded INTEGER NOT NULL DEFAULT 0,
    unlocked_at TEXT NOT NULL,
    UNIQUE(user_id, badge_code),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    template_code TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    challenge_type TEXT NOT NULL CHECK(challenge_type IN ('savings', 'spending_cap', 'streak', 'reserve', 'no_debt', 'custom_manual')),
    category_id TEXT,
    target_value REAL NOT NULL,
    current_value REAL NOT NULL DEFAULT 0,
    reward_xp INTEGER NOT NULL DEFAULT 50,
    deadline TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'expired')),
    is_custom INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_incomes_user_date ON incomes(user_id, receive_date);
  CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, due_date);
  CREATE INDEX IF NOT EXISTS idx_movements_user_date ON movements(user_id, date);
  CREATE INDEX IF NOT EXISTS idx_movements_ref ON movements(user_id, reference_id);
  CREATE INDEX IF NOT EXISTS idx_installments_user_comp ON card_installments(user_id, competence);
  CREATE INDEX IF NOT EXISTS idx_receipts_user_created ON receipts(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_receipts_user_linked ON receipts(user_id, linked_type, linked_id);
  CREATE INDEX IF NOT EXISTS idx_receipts_user_hash ON receipts(user_id, file_hash);
  CREATE INDEX IF NOT EXISTS idx_xp_events_user_created ON xp_events(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_challenges_user_status ON challenges(user_id, status);
`);

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

ensureColumn('users', 'default_account_id', 'TEXT');
ensureColumn('users', 'default_payment_method', "TEXT NOT NULL DEFAULT 'pix'");
ensureColumn('incomes', 'competence_date', 'TEXT');
ensureColumn('incomes', 'effective_date', 'TEXT');
ensureColumn('expenses', 'effective_date', 'TEXT');
ensureColumn('expenses', 'recurrence_id', 'TEXT');
ensureColumn('expenses', 'recurrence_month', 'TEXT');
ensureColumn('receipts', 'merchant_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('receipts', 'payment_method_detected', "TEXT NOT NULL DEFAULT ''");
ensureColumn('receipts', 'items_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('emergency_reserves', 'monthly_reserve_percent', 'REAL NOT NULL DEFAULT 10');
ensureColumn('categories', 'parent_category_id', 'TEXT');
ensureColumn('categories', 'system_code', 'TEXT');

// Safe additive tables for persistent revocable sessions, recurring expenses, preserved receipt drafts, and financial assistant
db.exec(`
  CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recurring_expenses (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    source_expense_id TEXT,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    category_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('pix', 'debito', 'boleto', 'dinheiro', 'transferencia')),
    day_of_month INTEGER NOT NULL CHECK(day_of_month >= 1 AND day_of_month <= 31),
    start_month TEXT NOT NULL,
    frequency TEXT NOT NULL DEFAULT 'monthly' CHECK(frequency IN ('monthly')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cancelled')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id),
    FOREIGN KEY (account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS recurring_expense_occurrences (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    recurrence_id TEXT NOT NULL,
    month TEXT NOT NULL,
    expense_id TEXT,
    status TEXT NOT NULL DEFAULT 'generated' CHECK(status IN ('generated', 'deleted')),
    created_at TEXT NOT NULL,
    UNIQUE(recurrence_id, month),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (recurrence_id) REFERENCES recurring_expenses(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS receipt_drafts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    file_hash TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'analyzing' CHECK(status IN ('analyzing', 'analyzed', 'ocr_failed', 'confirmed')),
    last_error TEXT,
    analysis_json TEXT,
    linked_receipt_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS assistant_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS assistant_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    metrics_json TEXT NOT NULL DEFAULT '[]',
    recommendations_json TEXT NOT NULL DEFAULT '[]',
    simulation_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES assistant_conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transport_budget_profiles (
    user_id TEXT PRIMARY KEY,
    total_budget_reference REAL NOT NULL DEFAULT 1650,
    financing_monthly_amount REAL,
    financing_due_day INTEGER,
    financing_remaining_installments INTEGER,
    financing_contract_notes TEXT NOT NULL DEFAULT '',
    maintenance_provision_monthly REAL NOT NULL DEFAULT 0,
    maintenance_provision_balance REAL NOT NULL DEFAULT 0,
    extraordinary_provision_monthly REAL NOT NULL DEFAULT 0,
    extraordinary_provision_balance REAL NOT NULL DEFAULT 0,
    distribution_approved_at TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS smart_budget_decisions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    month TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('approved', 'rejected')),
    received_income_snapshot REAL NOT NULL,
    reserve_amount REAL NOT NULL DEFAULT 0,
    maintenance_provision REAL NOT NULL DEFAULT 0,
    extraordinary_provision REAL NOT NULL DEFAULT 0,
    allocations_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monthly_closings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    month TEXT NOT NULL,
    classification TEXT NOT NULL CHECK(classification IN ('positivo', 'negativo', 'insuficiente')),
    trigger_mode TEXT NOT NULL CHECK(trigger_mode IN ('auto', 'manual')),
    user_timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    status TEXT NOT NULL DEFAULT 'closed' CHECK(status IN ('closed', 'revised')),
    revision_count INTEGER NOT NULL DEFAULT 0,
    data_fingerprint TEXT NOT NULL,
    report_json TEXT NOT NULL,
    original_report_json TEXT NOT NULL,
    generated_at TEXT NOT NULL,
    last_revised_at TEXT,
    UNIQUE(user_id, month),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monthly_closing_revisions (
    id TEXT PRIMARY KEY,
    closing_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    month TEXT NOT NULL,
    revision_number INTEGER NOT NULL,
    previous_classification TEXT NOT NULL,
    new_classification TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL,
    revised_at TEXT NOT NULL,
    FOREIGN KEY (closing_id) REFERENCES monthly_closings(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_sessions_hash ON user_sessions(token_hash);
  CREATE INDEX IF NOT EXISTS idx_recurring_expenses_user_status ON recurring_expenses(user_id, status);
  CREATE INDEX IF NOT EXISTS idx_rec_occ_user_rec ON recurring_expense_occurrences(user_id, recurrence_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_recurrence_month
    ON expenses(recurrence_id, recurrence_month)
    WHERE recurrence_id IS NOT NULL AND recurrence_month IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_receipt_drafts_user_status ON receipt_drafts(user_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_assistant_conv_user ON assistant_conversations(user_id, updated_at);
  CREATE INDEX IF NOT EXISTS idx_assistant_msg_conv ON assistant_messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(user_id, parent_category_id);
  CREATE INDEX IF NOT EXISTS idx_smart_budget_decisions_user_month ON smart_budget_decisions(user_id, month, created_at);
  CREATE INDEX IF NOT EXISTS idx_monthly_closings_user_month ON monthly_closings(user_id, month DESC);
  CREATE INDEX IF NOT EXISTS idx_monthly_closing_revisions_closing ON monthly_closing_revisions(closing_id, revision_number DESC);
`);

// Migrate legacy users table safely to allow nullable cpf + username + recovery_code_hash
const userColumns = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string; notnull: number }>;
const hasEmailCol = userColumns.some((c) => c.name === 'email');
const hasCpfCol = userColumns.some((c) => c.name === 'cpf');
const hasUsernameCol = userColumns.some((c) => c.name === 'username');
const hasRecoveryCol = userColumns.some((c) => c.name === 'recovery_code_hash');
const cpfIsNotNull = userColumns.some((c) => c.name === 'cpf' && c.notnull === 1);

if (hasEmailCol || !hasCpfCol || !hasUsernameCol || !hasRecoveryCol || cpfIsNotNull) {
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        username TEXT,
        cpf TEXT,
        password_hash TEXT NOT NULL,
        recovery_code_hash TEXT,
        created_at TEXT NOT NULL,
        default_account_id TEXT,
        default_payment_method TEXT NOT NULL DEFAULT 'pix'
      );
    `);
    const cpfSourceExpr = hasCpfCol ? "NULLIF(cpf, '')" : hasEmailCol ? "NULLIF(email, '')" : 'NULL';
    const usernameSourceExpr = hasUsernameCol ? "NULLIF(username, '')" : 'NULL';
    const recoverySourceExpr = hasRecoveryCol ? 'recovery_code_hash' : 'NULL';
    db.exec(`
      INSERT INTO users_new (id, name, username, cpf, password_hash, recovery_code_hash, created_at, default_account_id, default_payment_method)
      SELECT id, name, ${usernameSourceExpr}, ${cpfSourceExpr}, password_hash, ${recoverySourceExpr}, created_at, default_account_id, COALESCE(default_payment_method, 'pix')
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cpf_unique ON users(cpf) WHERE cpf IS NOT NULL AND cpf != '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(LOWER(username)) WHERE username IS NOT NULL AND username != '';
`);

// Safe additive migration for per-user avatar fields (legacy users remain NULL and continue working seamlessly)
const postUserColumns = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
if (!postUserColumns.some((c) => c.name === 'avatar_gender')) {
  db.exec('ALTER TABLE users ADD COLUMN avatar_gender TEXT;');
}
if (!postUserColumns.some((c) => c.name === 'avatar_id')) {
  db.exec('ALTER TABLE users ADD COLUMN avatar_id TEXT;');
}

// Backfill competence_date and effective_date for existing rows
db.exec(`
  UPDATE incomes SET competence_date = receive_date WHERE competence_date IS NULL;
  UPDATE incomes SET effective_date = receive_date WHERE status = 'recebido' AND effective_date IS NULL;
  UPDATE expenses SET effective_date = date WHERE status = 'paga' AND effective_date IS NULL;
`);

let transactionDepth = 0;

export function withTransaction<T>(fn: () => T): T {
  const depth = transactionDepth;
  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE;');
  } else {
    db.exec(`SAVEPOINT sp_${depth};`);
  }
  transactionDepth += 1;

  try {
    const result = fn();
    transactionDepth -= 1;
    if (depth === 0) {
      db.exec('COMMIT;');
    } else {
      db.exec(`RELEASE SAVEPOINT sp_${depth};`);
    }
    return result;
  } catch (error) {
    transactionDepth -= 1;
    try {
      if (depth === 0) {
        db.exec('ROLLBACK;');
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT sp_${depth}; RELEASE SAVEPOINT sp_${depth};`);
      }
    } catch {
      // Ignore rollback errors
    }
    throw error;
  }
}
