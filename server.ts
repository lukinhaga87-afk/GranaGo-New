import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { checkDatabaseHealth, checkpointDb, db, withTransaction } from './server/db.ts';
import {
  clearSessionCookie,
  createAuthRateLimiter,
  createUserSession,
  extractRequestToken,
  findUserByIdentifier,
  generateRecoveryCode,
  hashPassword,
  isCsrfSafeForCookieMutation,
  isValidUsername,
  normalizeStoredAvatar,
  normalizeUsername,
  requireAuth,
  resolveAvatarSelection,
  revokeAllUserSessions,
  revokeSessionToken,
  setSessionCookie,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  completeManualChallenge,
  createCustomChallenge,
  deleteCustomChallenge,
  evaluateUserGamification,
} from './server/gamificationService.ts';
import {
  ServiceError,
  cancelRecurringExpense,
  createAccount,
  createCard,
  createCardPurchase,
  createCategory,
  createExpense,
  createGoal,
  createIncome,
  createRecurringExpense,
  createTransfer,
  deleteAccount,
  deleteCard,
  deleteCardPurchase,
  deleteCategory,
  deleteExpense,
  deleteGoal,
  deleteIncome,
  exportUserBackup,
  getAnnualSummary,
  getDashboardData,
  getEmergencyReserve,
  getFinancialHistory,
  getMonthlyPlanning,
  getPeriodComparison,
  getReportsData,
  getUserPreferences,
  listAccounts,
  listCardDetails,
  listCategories,
  listExpenses,
  listGoals,
  listIncomes,
  listMovements,
  listRecurringExpenses,
  moveEmergencyReserveFunds,
  moveGoalFunds,
  payCardInvoice,
  seedUserDefaults,
  updateAccount,
  updateCard,
  updateCategory,
  updateEmergencyReserveConfig,
  updateExpense,
  updateGoal,
  updateIncome,
  updateUserPreferences,
  upsertMonthlyBudget,
} from './server/financeService.ts';
import {
  ReceiptDuplicateError,
  analyzeReceiptDocument,
  confirmReceiptAndCreateEntry,
  deleteReceiptAttachment,
  deleteReceiptDraft,
  findReceiptDuplicates,
  getReceiptDraftFileForUser,
  getReceiptFileForUser,
  listReceiptDrafts,
  listReceipts,
  reanalyzeReceiptDraft,
} from './server/receiptService.ts';

import {
  buildMonthlyDiagnostic,
  getSmartBudgetForUser,
  getTransportIntelligenceForUser,
  runFinancialSimulation,
  updateAssistantReserveSettings,
} from './server/assistantEngine.ts';
import {
  approveSmartBudgetDistribution,
  rejectSmartBudgetDistribution,
} from './server/smartBudgetService.ts';
import {
  approveTransportDistribution,
  updateTransportProfile,
} from './server/transportService.ts';
import {
  createAssistantConversation,
  deleteAssistantConversation,
  getAssistantConversationMessages,
  listAssistantConversations,
  sendAssistantMessage,
} from './server/assistantService.ts';
import {
  generateMonthlyClosing,
  getMonthlyClosingDetail,
  getMonthlyClosingHistory,
  runAutoClosingForUser,
  runScheduledMonthlyClosingSweep,
} from './server/monthlyClosingService.ts';

import { isValidCpf, normalizeCpf } from './src/utils/cpf.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Strict CORS allowlist for the Netlify frontend.
// Set CORS_ORIGINS to the exact frontend origin(s), comma-separated, in Render.
const allowedCorsOrigins = new Set(
  String(process.env.CORS_ORIGINS || '')
    .split(',')
    .map((value) => value.trim().replace(/\/$/, ''))
    .filter(Boolean),
);

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = String(req.headers.origin || '').replace(/\/$/, '');
  res.vary('Origin');

  if (origin) {
    if (!allowedCorsOrigins.has(origin)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
});

// Baseline HTTP security headers (iframe-compatible)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

app.use(express.json({ limit: '20mb' }));

// Rate limiters for authentication & password recovery routes
const loginRateLimiter = createAuthRateLimiter({
  namespace: 'auth_login',
  windowMs: 15 * 60 * 1000,
  maxPerIp: 40,
  maxPerIdentifier: 10,
  message: 'Muitas tentativas de login. Aguarde alguns minutos antes de tentar novamente.',
});

const registerRateLimiter = createAuthRateLimiter({
  namespace: 'auth_register',
  windowMs: 15 * 60 * 1000,
  maxPerIp: 20,
  maxPerIdentifier: 5,
  message: 'Muitas tentativas de cadastro em sequência. Aguarde alguns minutos.',
});

const recoveryRateLimiter = createAuthRateLimiter({
  namespace: 'auth_recovery',
  windowMs: 15 * 60 * 1000,
  maxPerIp: 20,
  maxPerIdentifier: 6,
  message: 'Muitas tentativas de redefinição de senha. Aguarde alguns minutos e tente novamente.',
});

// Health check for database availability
app.get('/api/health', (_req: Request, res: Response) => {
  const health = checkDatabaseHealth();
  if (!health.ok) {
    res.status(503).json({ ok: false, error: 'Banco de dados indisponível.' });
    return;
  }
  res.json({ ok: true });
});

// ---------- Auth Routes ----------
app.post('/api/auth/register', registerRateLimiter.middleware, (req: Request, res: Response) => {
  const name = String(req.body?.name || '').trim();
  const rawUsername = String(req.body?.username || '').trim();
  const rawCpf = String(req.body?.cpf || '').trim();
  const password = String(req.body?.password || '');

  if (!name || name.length < 2) {
    res.status(400).json({ error: 'Informe seu nome (mínimo 2 caracteres).' });
    return;
  }

  let username: string | null = null;
  if (rawUsername) {
    const normalizedUser = normalizeUsername(rawUsername);
    if (!isValidUsername(normalizedUser)) {
      res.status(400).json({ error: 'O nome de usuário deve ter 3 a 32 caracteres (letras, números, ., _ ou -).' });
      return;
    }
    username = normalizedUser;
  }

  let cpf: string | null = null;
  if (rawCpf) {
    const cleanCpf = normalizeCpf(rawCpf);
    if (!isValidCpf(cleanCpf)) {
      res.status(400).json({ error: 'CPF inválido. Deixe em branco se não quiser informar agora.' });
      return;
    }
    cpf = cleanCpf;
  }

  if (!username && !cpf) {
    res.status(400).json({ error: 'Informe um nome de usuário ou CPF para criar sua conta.' });
    return;
  }

  if (password.length < 6) {
    res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres.' });
    return;
  }

  const parsedAvatar = resolveAvatarSelection(req.body?.avatarGender, req.body?.avatarId);
  if (parsedAvatar === 'INVALID') {
    res.status(400).json({ error: 'Seleção de avatar inválida. Escolha Masculino (Casco) ou Feminino (Leia).' });
    return;
  }
  const avatarGender = parsedAvatar ? parsedAvatar.avatarGender : null;
  const avatarId = parsedAvatar ? parsedAvatar.avatarId : null;

  if (username) {
    const existingUsername = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = ?')
      .get(username.toLowerCase());
    if (existingUsername) {
      res.status(409).json({ error: 'Este nome de usuário já está em uso.' });
      return;
    }
  }

  if (cpf) {
    const existingCpf = db.prepare('SELECT id FROM users WHERE cpf = ?').get(cpf);
    if (existingCpf) {
      res.status(409).json({ error: 'Já existe uma conta cadastrada com este CPF.' });
      return;
    }
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const passwordHash = hashPassword(password);
  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = hashPassword(recoveryCode);

  withTransaction(() => {
    db.prepare(
      'INSERT INTO users (id, name, username, cpf, password_hash, recovery_code_hash, avatar_gender, avatar_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, name, username, cpf, passwordHash, recoveryCodeHash, avatarGender, avatarId, createdAt);
    seedUserDefaults(id);
  });
  evaluateUserGamification(id);

  const token = createUserSession(id, String(req.headers['user-agent'] || ''));
  setSessionCookie(req, res, token);
  res.status(201).json({
    user: { id, name, username, cpf, avatarGender, avatarId, createdAt },
    token,
    recoveryCode,
  });
});

app.post('/api/auth/login', loginRateLimiter.middleware, (req: Request, res: Response) => {
  const identifier = String(req.body?.identifier || req.body?.username || req.body?.cpf || '').trim();
  const password = String(req.body?.password || '');

  if (!identifier || !password) {
    res.status(400).json({ error: 'Informe usuário (ou CPF) e senha.' });
    return;
  }

  const user = findUserByIdentifier(identifier);
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Usuário/CPF ou senha incorretos.' });
    return;
  }

  loginRateLimiter.resetIdentifier(req, identifier);
  seedUserDefaults(user.id);
  evaluateUserGamification(user.id);
  const token = createUserSession(user.id, String(req.headers['user-agent'] || ''));
  setSessionCookie(req, res, token);
  const avatar = normalizeStoredAvatar(user.avatar_gender, user.avatar_id);
  res.json({
    user: {
      id: user.id,
      name: user.name,
      username: user.username || null,
      cpf: user.cpf || null,
      avatarGender: avatar.avatarGender,
      avatarId: avatar.avatarId,
      createdAt: user.created_at,
    },
    token,
  });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const { token, source } = extractRequestToken(req);
  if (source === 'cookie' && !isCsrfSafeForCookieMutation(req)) {
    res.status(403).json({ error: 'Requisição bloqueada por validação de origem.' });
    return;
  }
  if (token) {
    try {
      revokeSessionToken(token);
    } catch (err) {
      console.warn('Error revoking session on logout:', err);
    }
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.authUser });
});

app.put('/api/auth/avatar', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  // Enforce strict per-user ownership: reject any attempt to target another userId
  const requestedUserId = req.body?.userId ? String(req.body.userId).trim() : '';
  if (requestedUserId && requestedUserId !== req.authUser!.id) {
    res.status(403).json({ error: 'Você só pode alterar o avatar do seu próprio perfil.' });
    return;
  }

  const parsed = resolveAvatarSelection(req.body?.avatarGender, req.body?.avatarId);
  if (!parsed || parsed === 'INVALID') {
    res.status(400).json({ error: 'Selecione uma opção válida: Masculino (Casco) ou Feminino (Leia).' });
    return;
  }

  db.prepare('UPDATE users SET avatar_gender = ?, avatar_id = ? WHERE id = ?').run(
    parsed.avatarGender,
    parsed.avatarId,
    req.authUser!.id,
  );
  checkpointDb('PASSIVE');

  const updatedUser = {
    ...req.authUser!,
    avatarGender: parsed.avatarGender,
    avatarId: parsed.avatarId,
  };
  res.json({ user: updatedUser });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: 'Informe a senha atual e a nova senha.' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    return;
  }
  if (newPassword === currentPassword) {
    res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual.' });
    return;
  }

  const row = db
    .prepare('SELECT id, password_hash FROM users WHERE id = ?')
    .get(req.authUser!.id) as { id: string; password_hash: string } | undefined;

  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Senha atual incorreta.' });
    return;
  }

  const nextHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, req.authUser!.id);
  revokeAllUserSessions(req.authUser!.id, req.authToken);
  res.json({ ok: true });
});

function handleIdentifierPasswordChange(req: Request, res: Response) {
  const identifier = String(req.body?.identifier || req.body?.cpf || req.body?.username || '').trim();
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (!identifier || !currentPassword || !newPassword) {
    res.status(400).json({ error: 'Informe usuário/CPF, senha atual e nova senha.' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    return;
  }
  if (newPassword === currentPassword) {
    res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual.' });
    return;
  }

  const user = findUserByIdentifier(identifier);
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    res.status(401).json({ error: 'Usuário/CPF ou senha atual incorretos.' });
    return;
  }

  const nextHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, user.id);
  revokeAllUserSessions(user.id);
  checkpointDb('PASSIVE');
  res.json({ ok: true });
}

app.post('/api/auth/change-password-cpf', recoveryRateLimiter.middleware, handleIdentifierPasswordChange);
app.post('/api/auth/change-password-identifier', recoveryRateLimiter.middleware, handleIdentifierPasswordChange);

app.post('/api/auth/recovery-code/regenerate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = hashPassword(recoveryCode);
  db.prepare('UPDATE users SET recovery_code_hash = ? WHERE id = ?').run(recoveryCodeHash, req.authUser!.id);
  res.json({ recoveryCode });
});

app.post('/api/auth/admin-recover', recoveryRateLimiter.middleware, (req: Request, res: Response) => {
  const identifier = String(req.body?.identifier || '').trim();
  const recoveryCode = String(req.body?.recoveryCode || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!identifier || !recoveryCode || !newPassword) {
    res.status(400).json({ error: 'Informe usuário/CPF, código de recuperação e a nova senha.' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
    return;
  }

  const user = findUserByIdentifier(identifier);
  if (!user) {
    res.status(401).json({ error: 'Usuário ou código de recuperação inválido.' });
    return;
  }

  let authorized = false;
  if (user.recovery_code_hash && verifyPassword(recoveryCode.toUpperCase(), user.recovery_code_hash)) {
    authorized = true;
  }
  if (!authorized && user.recovery_code_hash && verifyPassword(recoveryCode, user.recovery_code_hash)) {
    authorized = true;
  }

  const adminMasterKey = process.env.ADMIN_RECOVERY_KEY?.trim();
  if (!authorized && adminMasterKey && adminMasterKey.length >= 8) {
    const providedBuf = Buffer.from(recoveryCode, 'utf8');
    const expectedBuf = Buffer.from(adminMasterKey, 'utf8');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      authorized = true;
    }
  }

  if (!authorized) {
    res.status(401).json({ error: 'Código de recuperação ou chave administrativa inválida.' });
    return;
  }

  const nextPasswordHash = hashPassword(newPassword);
  const nextRecoveryCode = generateRecoveryCode();
  const nextRecoveryHash = hashPassword(nextRecoveryCode);

  db.prepare('UPDATE users SET password_hash = ?, recovery_code_hash = ? WHERE id = ?').run(
    nextPasswordHash,
    nextRecoveryHash,
    user.id,
  );
  revokeAllUserSessions(user.id);
  checkpointDb('PASSIVE');

  res.json({ ok: true, newRecoveryCode: nextRecoveryCode });
});

// ---------- Finance Routes ----------
app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(2, '0');
  const start = String(req.query.start || `${y}-${m}-01`);
  const end = String(req.query.end || `${y}-${m}-${lastDay}`);
  res.json(getDashboardData(req.authUser!.id, start, end));
});

app.get('/api/reports', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(2, '0');
  const start = String(req.query.start || `${y}-${m}-01`);
  const end = String(req.query.end || `${y}-${m}-${lastDay}`);
  res.json(getReportsData(req.authUser!.id, start, end));
});

// User Preferences (Quick Launch defaults)
app.get('/api/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(getUserPreferences(req.authUser!.id));
});

app.put('/api/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(updateUserPreferences(req.authUser!.id, req.body));
});

// Annual Summary (21.2.3)
app.get('/api/summary/annual', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const yearParam = Number(req.query.year) || new Date().getFullYear();
  res.json(getAnnualSummary(req.authUser!.id, yearParam));
});

// Period Comparison (21.2.4)
app.get('/api/comparison', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const rawMode = String(req.query.mode || 'mom');
  const mode: 'mom' | 'yoy_month' | 'yoy_year' =
    rawMode === 'yoy_month' || rawMode === 'yoy_year' ? rawMode : 'mom';
  res.json(
    getPeriodComparison(req.authUser!.id, {
      mode,
      monthA: req.query.monthA ? String(req.query.monthA) : undefined,
      monthB: req.query.monthB ? String(req.query.monthB) : undefined,
      yearA: req.query.yearA ? Number(req.query.yearA) : undefined,
      yearB: req.query.yearB ? Number(req.query.yearB) : undefined,
    }),
  );
});

// Financial History (21.2.5)
app.get('/api/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(
    getFinancialHistory(req.authUser!.id, {
      year: req.query.year ? String(req.query.year) : undefined,
      month: req.query.month ? String(req.query.month) : undefined,
      categoryId: req.query.categoryId ? String(req.query.categoryId) : undefined,
      type: req.query.type ? String(req.query.type) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      accountId: req.query.accountId ? String(req.query.accountId) : undefined,
    }),
  );
});

// Categories
app.get('/api/categories', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listCategories(req.authUser!.id));
});

app.post('/api/categories', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(201).json(createCategory(req.authUser!.id, req.body));
});

app.put('/api/categories/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(updateCategory(req.authUser!.id, String(req.params.id), req.body));
});

app.delete('/api/categories/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteCategory(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});

// Bank Accounts & Transfers
app.get('/api/accounts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listAccounts(req.authUser!.id));
});

app.post('/api/accounts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(201).json(createAccount(req.authUser!.id, req.body));
});

app.put('/api/accounts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(updateAccount(req.authUser!.id, String(req.params.id), req.body));
});

app.delete('/api/accounts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteAccount(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/transfers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  createTransfer(req.authUser!.id, req.body);
  res.status(201).json({ ok: true });
});

// Incomes
app.get('/api/incomes', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listIncomes(req.authUser!.id));
});

app.post('/api/incomes', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const created = createIncome(req.authUser!.id, req.body);
  evaluateUserGamification(req.authUser!.id, { action: 'tx', referenceId: created.id });
  res.status(201).json(created);
});

app.put('/api/incomes/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updated = updateIncome(req.authUser!.id, String(req.params.id), req.body);
  evaluateUserGamification(req.authUser!.id);
  res.json(updated);
});

app.delete('/api/incomes/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteIncome(req.authUser!.id, String(req.params.id));
  evaluateUserGamification(req.authUser!.id);
  res.json({ ok: true });
});

// Expenses
app.get('/api/expenses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const targetMonth = req.query.targetMonth ? String(req.query.targetMonth) : undefined;
  res.json(listExpenses(req.authUser!.id, targetMonth));
});

app.post('/api/expenses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const created = createExpense(req.authUser!.id, req.body);
  evaluateUserGamification(req.authUser!.id, { action: 'tx', referenceId: created.id });
  checkpointDb('PASSIVE');
  res.status(201).json(created);
});

app.put('/api/expenses/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updated = updateExpense(req.authUser!.id, String(req.params.id), req.body);
  evaluateUserGamification(
    req.authUser!.id,
    updated.status === 'paga' ? { action: 'expense_paid', referenceId: updated.id } : undefined,
  );
  checkpointDb('PASSIVE');
  res.json(updated);
});

app.delete('/api/expenses/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteExpense(req.authUser!.id, String(req.params.id));
  evaluateUserGamification(req.authUser!.id);
  res.json({ ok: true });
});

// Recurring Expenses (Replicação Mensal por Prazo Indeterminado)
app.get('/api/recurring-expenses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listRecurringExpenses(req.authUser!.id));
});

app.post('/api/recurring-expenses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const result = createRecurringExpense(req.authUser!.id, req.body || {});
  evaluateUserGamification(req.authUser!.id);
  res.status(201).json(result);
});

app.post('/api/recurring-expenses/:id/cancel', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updated = cancelRecurringExpense(req.authUser!.id, String(req.params.id), {
    removeFuturePending: req.body?.removeFuturePending === true,
  });
  res.json(updated);
});

// Credit Cards
app.get('/api/cards', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listCardDetails(req.authUser!.id));
});

app.post('/api/cards', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(201).json(createCard(req.authUser!.id, req.body));
});

app.put('/api/cards/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(updateCard(req.authUser!.id, String(req.params.id), req.body));
});

app.delete('/api/cards/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteCard(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/card-purchases', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const created = createCardPurchase(req.authUser!.id, req.body);
  evaluateUserGamification(req.authUser!.id, { action: 'tx', referenceId: created.id });
  res.status(201).json(created);
});

app.delete('/api/card-purchases/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteCardPurchase(req.authUser!.id, String(req.params.id));
  evaluateUserGamification(req.authUser!.id);
  res.json({ ok: true });
});

app.post('/api/card-invoices/:id/pay', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const invoiceId = String(req.params.id);
  payCardInvoice(req.authUser!.id, invoiceId, req.body);
  evaluateUserGamification(req.authUser!.id, { action: 'invoice_paid', referenceId: invoiceId });
  res.json({ ok: true });
});

// Goals (Caixinhas)
app.get('/api/goals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listGoals(req.authUser!.id));
});

app.post('/api/goals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(201).json(createGoal(req.authUser!.id, req.body));
});

app.put('/api/goals/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(updateGoal(req.authUser!.id, String(req.params.id), req.body));
});

app.delete('/api/goals/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const returnAccountId = req.query.returnAccountId ? String(req.query.returnAccountId) : undefined;
  deleteGoal(req.authUser!.id, String(req.params.id), returnAccountId);
  evaluateUserGamification(req.authUser!.id);
  res.json({ ok: true });
});

app.post('/api/goals/:id/move', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const moved = moveGoalFunds(req.authUser!.id, String(req.params.id), req.body);
  evaluateUserGamification(
    req.authUser!.id,
    req.body?.action === 'aporte'
      ? { action: 'goal_deposit', amount: Number(req.body?.amount || 0), referenceId: moved.id }
      : undefined,
  );
  res.json(moved);
});

// Emergency Reserve
app.get('/api/emergency-reserve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(getEmergencyReserve(req.authUser!.id));
});

app.put('/api/emergency-reserve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updated = updateEmergencyReserveConfig(req.authUser!.id, req.body);
  evaluateUserGamification(req.authUser!.id);
  res.json(updated);
});

app.post('/api/emergency-reserve/move', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updated = moveEmergencyReserveFunds(req.authUser!.id, req.body);
  evaluateUserGamification(
    req.authUser!.id,
    req.body?.action === 'aporte'
      ? { action: 'reserve_deposit', amount: Number(req.body?.amount || 0) }
      : undefined,
  );
  res.json(updated);
});

// Movements
app.get('/api/movements', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(
    listMovements(req.authUser!.id, {
      accountId: req.query.accountId ? String(req.query.accountId) : undefined,
      goalId: req.query.goalId ? String(req.query.goalId) : undefined,
    }),
  );
});

// Monthly Planning
app.get('/api/planning', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const month = String(req.query.month || defaultMonth);
  res.json(getMonthlyPlanning(req.authUser!.id, month));
});

app.put('/api/planning', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  upsertMonthlyBudget(req.authUser!.id, req.body);
  evaluateUserGamification(req.authUser!.id, { action: 'budget_saved' });
  res.json({ ok: true });
});

// Gamification (Jornada Grana GO)
app.get('/api/gamification', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(evaluateUserGamification(req.authUser!.id));
});

app.post('/api/gamification/evaluate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(evaluateUserGamification(req.authUser!.id));
});

app.post('/api/gamification/challenges', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const created = createCustomChallenge(req.authUser!.id, req.body || {});
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar desafio.' });
  }
});

app.post('/api/gamification/challenges/:id/complete', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(completeManualChallenge(req.authUser!.id, String(req.params.id)));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao concluir desafio.' });
  }
});

app.delete('/api/gamification/challenges/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    deleteCustomChallenge(req.authUser!.id, String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao excluir desafio.' });
  }
});

// Backup export
app.get('/api/backup/export', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(exportUserBackup(req.authUser!.id));
});

// Receipts (23 - Leitura Inteligente e Armazenamento de Comprovantes)
app.post('/api/receipts/analyze', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const result = await analyzeReceiptDocument(req.authUser!.id, req.body || {});
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/receipts/drafts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listReceiptDrafts(req.authUser!.id));
});

app.post('/api/receipts/drafts/:id/reanalyze', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const result = await reanalyzeReceiptDraft(req.authUser!.id, String(req.params.id));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/receipts/drafts/:id/file', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const fileInfo = getReceiptDraftFileForUser(req.authUser!.id, String(req.params.id));
  const download = req.query.download === '1' || req.query.download === 'true';
  const safeName = fileInfo.fileName.replace(/["\r\n]/g, '_');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', fileInfo.mimeType);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  res.sendFile(fileInfo.fullPath);
});

app.delete('/api/receipts/drafts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteReceiptDraft(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});

app.post('/api/receipts/check-duplicate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const matches = findReceiptDuplicates(req.authUser!.id, {
    amount: req.body?.amount,
    date: req.body?.date,
    kind: req.body?.kind === 'income' ? 'income' : 'expense',
    transactionId: req.body?.transactionId,
    fileHash: req.body?.fileHash,
  });
  res.json({ duplicateMatches: matches });
});

app.post('/api/receipts/confirm', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = confirmReceiptAndCreateEntry(req.authUser!.id, req.body);
    evaluateUserGamification(req.authUser!.id, { action: 'receipt', referenceId: result.receipt?.id });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof ReceiptDuplicateError) {
      res.status(409).json({
        error: err.message,
        duplicateMatches: err.duplicateMatches,
      });
      return;
    }
    throw err;
  }
});

app.get('/api/receipts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(
    listReceipts(req.authUser!.id, {
      q: req.query.q ? String(req.query.q) : undefined,
      year: req.query.year ? String(req.query.year) : undefined,
      month: req.query.month ? String(req.query.month) : undefined,
      operationType: req.query.operationType ? String(req.query.operationType) : undefined,
    }),
  );
});

app.get('/api/receipts/:id/file', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const fileInfo = getReceiptFileForUser(req.authUser!.id, String(req.params.id));
  const download = req.query.download === '1' || req.query.download === 'true';
  const safeName = fileInfo.fileName.replace(/["\r\n]/g, '_');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', fileInfo.mimeType);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  res.sendFile(fileInfo.fullPath);
});

app.delete('/api/receipts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteReceiptAttachment(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});

// Assistente Financeiro Inteligente (Diagnóstico, Reserva, Simulação Somente Leitura e Chat)
app.get('/api/assistant/overview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const month = req.query.month ? String(req.query.month) : undefined;
  res.json(buildMonthlyDiagnostic(req.authUser!.id, month));
});

app.put('/api/assistant/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const updatedReserve = updateAssistantReserveSettings(req.authUser!.id, req.body || {});
  evaluateUserGamification(req.authUser!.id);
  res.json(updatedReserve);
});

app.post('/api/assistant/simulate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const month = req.body?.month ? String(req.body.month) : undefined;
  res.json(runFinancialSimulation(req.authUser!.id, req.body || {}, month));
});

app.get('/api/assistant/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(listAssistantConversations(req.authUser!.id));
});

app.post('/api/assistant/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(201).json(createAssistantConversation(req.authUser!.id, req.body?.title));
});

app.get('/api/assistant/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json(getAssistantConversationMessages(req.authUser!.id, String(req.params.id)));
});

app.post(
  '/api/assistant/conversations/:id/messages',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await sendAssistantMessage(req.authUser!.id, String(req.params.id), {
        message: String(req.body?.message || ''),
        month: req.body?.month ? String(req.body.month) : undefined,
        simulation: req.body?.simulation || undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

app.delete('/api/assistant/conversations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  deleteAssistantConversation(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});

// Orçamento Inteligente de Transporte & Provisões (Modo Assistido)
app.get('/api/transport/intelligence', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const month = req.query.month ? String(req.query.month) : undefined;
  res.json(getTransportIntelligenceForUser(req.authUser!.id, month));
});

app.put('/api/transport/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  updateTransportProfile(req.authUser!.id, req.body || {});
  const month = req.body?.month ? String(req.body.month) : undefined;
  res.json(getTransportIntelligenceForUser(req.authUser!.id, month));
});

app.post('/api/transport/approve-distribution', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  approveTransportDistribution(req.authUser!.id, req.body || {});
  evaluateUserGamification(req.authUser!.id, { action: 'budget_saved' });
  const month = req.body?.month ? String(req.body.month) : undefined;
  res.json(getTransportIntelligenceForUser(req.authUser!.id, month));
});

// Orçamento Inteligente Global (Distribuição Integral da Receita Recebida em Modo Assistido)
app.get('/api/budget/smart', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const month = req.query.month ? String(req.query.month) : undefined;
  res.json(getSmartBudgetForUser(req.authUser!.id, month));
});

app.post('/api/budget/smart/approve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const decision = approveSmartBudgetDistribution(req.authUser!.id, req.body || {});
  evaluateUserGamification(req.authUser!.id, { action: 'budget_saved' });
  const month = req.body?.month ? String(req.body.month) : undefined;
  res.json({
    decision,
    smartBudget: getSmartBudgetForUser(req.authUser!.id, month),
  });
});

app.post('/api/budget/smart/reject', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const decision = rejectSmartBudgetDistribution(req.authUser!.id, req.body || {});
  const month = req.body?.month ? String(req.body.month) : undefined;
  res.json({
    decision,
    smartBudget: getSmartBudgetForUser(req.authUser!.id, month),
  });
});

// Diagnóstico Financeiro Mensal Automático & Histórico Financeiro Mensal (somente leitura sobre dados financeiros)
app.get('/api/monthly-closing/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const tz = req.query.tz ? String(req.query.tz) : undefined;
  res.json(getMonthlyClosingHistory(req.authUser!.id, tz));
});

app.post('/api/monthly-closing/auto-check', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const tz = req.body?.timeZone ? String(req.body.timeZone) : undefined;
  res.json(runAutoClosingForUser(req.authUser!.id, tz));
});

app.get('/api/monthly-closing/:month', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const month = String(req.params.month || '');
  res.json(getMonthlyClosingDetail(req.authUser!.id, month));
});

app.post('/api/monthly-closing/generate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const month = String(req.body?.month || '');
  const mode = req.body?.mode === 'auto' ? 'auto' : 'manual';
  const timeZone = req.body?.timeZone ? String(req.body.timeZone) : undefined;
  const forceRevision = Boolean(req.body?.forceRevision);
  const revisionReason = req.body?.revisionReason ? String(req.body.revisionReason) : undefined;
  const result = generateMonthlyClosing(req.authUser!.id, month, {
    mode,
    timeZone,
    forceRevision,
    revisionReason,
  });
  res.status(result.created ? 201 : 200).json(result);
});

// Global API Error Handler
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ReceiptDuplicateError) {
    res.status(409).json({ error: err.message, duplicateMatches: err.duplicateMatches });
    return;
  }
  if (err instanceof ServiceError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const errObj = err as { code?: string; errcode?: number; message?: string } | null;
  const msg = errObj?.message || '';
  if (
    errObj?.code === 'ERR_SQLITE_ERROR' ||
    msg.includes('SQLITE_BUSY') ||
    msg.includes('SQLITE_CANTOPEN') ||
    msg.includes('SQLITE_IOERR') ||
    msg.includes('SQLITE_READONLY') ||
    msg.includes('database is locked')
  ) {
    console.error('Database availability error:', err);
    res.status(503).json({
      error: 'Banco de dados temporariamente indisponível ou ocupado. Tente novamente em alguns segundos.',
    });
    return;
  }
  console.error('API Error:', err);
  res.status(500).json({ error: 'Erro interno ao processar operação financeira.' });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`GRANA GO rodando na porta ${port}`);
    // Run initial non-blocking sweep and schedule hourly checks for automatic monthly closing
    setTimeout(() => runScheduledMonthlyClosingSweep(), 2500);
    setInterval(() => runScheduledMonthlyClosingSweep(), 60 * 60 * 1000).unref();
  });
}

startServer();
