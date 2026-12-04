import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { checkpointDb, db } from './db.ts';
import { normalizeCpf } from '../src/utils/cpf.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : EPHEMERAL_SECRET;

export const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
export const AUTH_COOKIE_NAME = 'gf_session';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return `GRANA-${pick(4)}-${pick(4)}`;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase().replace(/\s+/g, '');
}

export function isValidUsername(raw: string): boolean {
  const clean = normalizeUsername(raw);
  return /^[a-z0-9._-]{3,32}$/.test(clean);
}

export type AvatarGender = 'male' | 'female';
export type AvatarId = 'casco' | 'leia';

export function resolveAvatarSelection(
  rawGender?: unknown,
  rawId?: unknown,
): { avatarGender: AvatarGender; avatarId: AvatarId } | null | 'INVALID' {
  const g = rawGender !== undefined && rawGender !== null ? String(rawGender).trim().toLowerCase() : '';
  const id = rawId !== undefined && rawId !== null ? String(rawId).trim().toLowerCase() : '';

  if (!g && !id) return null;

  if (g) {
    if (g === 'male') {
      if (id && id !== 'casco') return 'INVALID';
      return { avatarGender: 'male', avatarId: 'casco' };
    }
    if (g === 'female') {
      if (id && id !== 'leia') return 'INVALID';
      return { avatarGender: 'female', avatarId: 'leia' };
    }
    return 'INVALID';
  }

  if (id === 'casco') return { avatarGender: 'male', avatarId: 'casco' };
  if (id === 'leia') return { avatarGender: 'female', avatarId: 'leia' };
  return 'INVALID';
}

export function normalizeStoredAvatar(
  rawGender?: string | null,
  rawId?: string | null,
): { avatarGender: AvatarGender | null; avatarId: AvatarId | null } {
  const resolved = resolveAvatarSelection(rawGender, rawId);
  if (!resolved || resolved === 'INVALID') {
    return { avatarGender: null, avatarId: null };
  }
  return resolved;
}

export interface UserRow {
  id: string;
  name: string;
  username: string | null;
  cpf: string | null;
  password_hash: string;
  recovery_code_hash: string | null;
  avatar_gender: string | null;
  avatar_id: string | null;
  created_at: string;
}

export function findUserByIdentifier(rawIdentifier: string): UserRow | undefined {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return undefined;

  const digits = normalizeCpf(trimmed);
  const looksLikeCpf = /^[\d.\-\s]+$/.test(trimmed) && digits.length === 11;

  if (looksLikeCpf) {
    const byCpf = db
      .prepare('SELECT id, name, username, cpf, password_hash, recovery_code_hash, avatar_gender, avatar_id, created_at FROM users WHERE cpf = ?')
      .get(digits) as UserRow | undefined;
    if (byCpf) return byCpf;
  }

  const lower = normalizeUsername(trimmed);
  if (lower) {
    const byUsername = db
      .prepare(
        'SELECT id, name, username, cpf, password_hash, recovery_code_hash, avatar_gender, avatar_id, created_at FROM users WHERE LOWER(username) = ?',
      )
      .get(lower) as UserRow | undefined;
    if (byUsername) return byUsername;
  }

  if (digits.length === 11) {
    return db
      .prepare('SELECT id, name, username, cpf, password_hash, recovery_code_hash, avatar_gender, avatar_id, created_at FROM users WHERE cpf = ?')
      .get(digits) as UserRow | undefined;
  }

  return undefined;
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Creates a persistent, database-backed opaque session token for the user.
 * Survives server restarts, works across devices, and can be revoked on logout.
 */
export function createUserSession(userId: string, userAgent = ''): string {
  const rawToken = `gg_${crypto.randomBytes(36).toString('base64url')}`;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TOKEN_TTL_MS).toISOString();
  const id = crypto.randomUUID();

  db.prepare(
    `INSERT INTO user_sessions (id, user_id, token_hash, user_agent, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, tokenHash, userAgent.slice(0, 240), now.toISOString(), now.toISOString(), expiresAt);

  // Prune expired or very old revoked sessions lazily
  try {
    db.prepare('DELETE FROM user_sessions WHERE expires_at < ?').run(now.toISOString());
  } catch {
    // Non-fatal cleanup
  }

  checkpointDb('PASSIVE');
  return rawToken;
}

export function revokeSessionToken(token: string): void {
  if (!token) return;
  const tokenHash = hashSessionToken(token);
  db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(
    new Date().toISOString(),
    tokenHash,
  );
  checkpointDb('PASSIVE');
}

export function revokeAllUserSessions(userId: string, exceptToken?: string): void {
  const now = new Date().toISOString();
  if (exceptToken) {
    const keepHash = hashSessionToken(exceptToken);
    db.prepare(
      'UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL',
    ).run(now, userId, keepHash);
  } else {
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, userId);
  }
  checkpointDb('PASSIVE');
}

interface LegacyTokenPayload {
  uid: string;
  sub: string;
  exp: number;
}

function verifyLegacyHmacToken(token: string): LegacyTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as LegacyTokenPayload;
    if (!payload.uid || !payload.exp || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): { uid: string; sessionId?: string } | null {
  if (!token) return null;

  // Primary path: persistent DB-backed opaque session
  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT id, user_id, expires_at, revoked_at
       FROM user_sessions
       WHERE token_hash = ?`,
    )
    .get(tokenHash) as { id: string; user_id: string; expires_at: string; revoked_at: string | null } | undefined;

  if (row) {
    if (row.revoked_at) return null;
    if (Date.parse(row.expires_at) <= Date.now()) return null;
    try {
      db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    } catch {
      // Non-fatal
    }
    return { uid: row.user_id, sessionId: row.id };
  }

  // Backwards-compatible fallback for any pre-existing signed HMAC token
  const legacy = verifyLegacyHmacToken(token);
  if (legacy) {
    return { uid: legacy.uid };
  }

  return null;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractRequestToken(req: Request): { token: string; source: 'bearer' | 'cookie' | null } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[AUTH_COOKIE_NAME] || '';
  if (cookieToken) return { token: cookieToken, source: 'cookie' };
  return { token: '', source: null };
}

export function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (req.secure) return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Max-Age=${maxAgeSec}`,
    'Path=/',
    'HttpOnly',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${AUTH_COOKIE_NAME}=`,
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function isCsrfSafeForCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with']) return true;

  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!origin || !host) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

interface RateBucket {
  timestamps: number[];
}

export interface AuthRateLimiter {
  checkAndConsume: (req: Request, identifierKey?: string) => { allowed: boolean; retryAfterSec: number };
  resetIdentifier: (req: Request, identifierKey?: string) => void;
  middleware: (req: Request, res: Response, next: NextFunction) => void;
}

function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createAuthRateLimiter(options: {
  namespace: string;
  windowMs: number;
  maxPerIp: number;
  maxPerIdentifier?: number;
  message?: string;
}): AuthRateLimiter {
  const buckets = new Map<string, RateBucket>();
  const {
    namespace,
    windowMs,
    maxPerIp,
    maxPerIdentifier = maxPerIp,
    message = 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.',
  } = options;

  let lastPrune = Date.now();
  function pruneIfNeeded(now: number): void {
    if (now - lastPrune < 60_000) return;
    lastPrune = now;
    const cutoff = now - windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.timestamps.length === 0) buckets.delete(key);
    }
  }

  function inspectBucket(key: string, limit: number, now: number): { allowed: boolean; retryAfterSec: number } {
    const cutoff = now - windowMs;
    const existing = buckets.get(key);
    const active = existing ? existing.timestamps.filter((t) => t > cutoff) : [];
    if (active.length >= limit) {
      const oldest = active[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      buckets.set(key, { timestamps: active });
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  function recordBucket(key: string, now: number): void {
    const cutoff = now - windowMs;
    const existing = buckets.get(key);
    const active = existing ? existing.timestamps.filter((t) => t > cutoff) : [];
    active.push(now);
    buckets.set(key, { timestamps: active });
  }

  function normalizeIdent(raw?: string): string {
    return String(raw || '').trim().toLowerCase().slice(0, 80);
  }

  function checkAndConsume(req: Request, identifierKey?: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    pruneIfNeeded(now);
    const ip = getClientIp(req);
    const ipKey = `${namespace}:ip:${ip}`;
    const ipCheck = inspectBucket(ipKey, maxPerIp, now);
    if (!ipCheck.allowed) return ipCheck;

    const normId = normalizeIdent(identifierKey);
    if (normId) {
      const idKey = `${namespace}:id:${ip}:${normId}`;
      const idCheck = inspectBucket(idKey, maxPerIdentifier, now);
      if (!idCheck.allowed) return idCheck;
      recordBucket(idKey, now);
    }

    recordBucket(ipKey, now);
    return { allowed: true, retryAfterSec: 0 };
  }

  function resetIdentifier(req: Request, identifierKey?: string): void {
    const normId = normalizeIdent(identifierKey);
    if (!normId) return;
    const ip = getClientIp(req);
    buckets.delete(`${namespace}:id:${ip}:${normId}`);
  }

  function middleware(req: Request, res: Response, next: NextFunction): void {
    const ident = String(req.body?.identifier || req.body?.username || req.body?.cpf || '').trim();
    const result = checkAndConsume(req, ident);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({ error: message });
      return;
    }
    next();
  }

  return { checkAndConsume, resetIdentifier, middleware };
}

export interface AuthUser {
  id: string;
  name: string;
  username: string | null;
  cpf: string | null;
  avatarGender: AvatarGender | null;
  avatarId: AvatarId | null;
  createdAt: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authToken?: string;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const { token, source } = extractRequestToken(req);

  if (!token) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
    return;
  }

  if (source === 'cookie' && !isCsrfSafeForCookieMutation(req)) {
    res.status(403).json({ error: 'Requisição bloqueada por validação de origem.' });
    return;
  }

  let payload: { uid: string; sessionId?: string } | null = null;
  try {
    payload = verifySessionToken(token);
  } catch (err) {
    console.error('Database error verifying session:', err);
    res.status(503).json({ error: 'Serviço de banco de dados temporariamente indisponível. Tente novamente.' });
    return;
  }

  if (!payload) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente.' });
    return;
  }

  let row:
    | {
        id: string;
        name: string;
        username: string | null;
        cpf: string | null;
        avatar_gender: string | null;
        avatar_id: string | null;
        created_at: string;
      }
    | undefined;
  try {
    row = db
      .prepare('SELECT id, name, username, cpf, avatar_gender, avatar_id, created_at FROM users WHERE id = ?')
      .get(payload.uid) as
      | {
          id: string;
          name: string;
          username: string | null;
          cpf: string | null;
          avatar_gender: string | null;
          avatar_id: string | null;
          created_at: string;
        }
      | undefined;
  } catch (err) {
    console.error('Database error loading user:', err);
    res.status(503).json({ error: 'Banco de dados temporariamente indisponível. Tente novamente em instantes.' });
    return;
  }

  if (!row) {
    res.status(401).json({ error: 'Usuário não encontrado. Faça login novamente.' });
    return;
  }

  const avatar = normalizeStoredAvatar(row.avatar_gender, row.avatar_id);

  req.authUser = {
    id: row.id,
    name: row.name,
    username: row.username || null,
    cpf: row.cpf || null,
    avatarGender: avatar.avatarGender,
    avatarId: avatar.avatarId,
    createdAt: row.created_at,
  };
  req.authToken = token;
  next();
}
