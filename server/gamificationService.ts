import crypto from 'node:crypto';
import { db } from './db.ts';
import type {
  BadgeDefinition,
  ChallengeRecord,
  ChallengeType,
  GamificationOverview,
  GamificationSummary,
  LevelDefinition,
  MascotMessage,
  XpEventRecord,
} from '../src/types/finance.ts';

function uid(): string {
  return crypto.randomUUID();
}

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function currentMonthYM(): string {
  return todayISO().slice(0, 7);
}

function clampDayInMonth(yearMonth: string, day: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const maxDay = new Date(y, m, 0).getDate();
  const safeDay = Math.min(Math.max(1, day), maxDay);
  return `${y}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export const LEVELS: LevelDefinition[] = [
  {
    level: 1,
    name: 'Iniciante Financeiro',
    minXp: 0,
    maxXp: 500,
    badgeTitle: 'Primeiro Passo',
    description: 'Começando a organizar receitas, despesas e hábitos financeiros.',
  },
  {
    level: 2,
    name: 'Organizado',
    minXp: 500,
    maxXp: 1500,
    badgeTitle: 'Controle Ativo',
    description: 'Mantém os lançamentos em dia e acompanha seus gastos mensais.',
  },
  {
    level: 3,
    name: 'Estrategista',
    minXp: 1500,
    maxXp: 3000,
    badgeTitle: 'Visão Clara',
    description: 'Planeja orçamentos por categoria e antecipa compromissos.',
  },
  {
    level: 4,
    name: 'Investidor',
    minXp: 3000,
    maxXp: 6000,
    badgeTitle: 'Construtor de Reservas',
    description: 'Fortalece caixinhas, reserva de emergência e metas de longo prazo.',
  },
  {
    level: 5,
    name: 'Mestre Financeiro',
    minXp: 6000,
    maxXp: null,
    badgeTitle: 'Domínio Total',
    description: 'Disciplina consistente, reservas sólidas e controle completo da grana.',
  },
];

export const BADGE_CATALOG: Array<{
  code: string;
  name: string;
  description: string;
  xpReward: number;
  icon: string;
}> = [
  {
    code: 'primeira_economia',
    name: 'Primeira Economia',
    description: 'Realize seu primeiro aporte em uma caixinha ou na reserva de emergência.',
    xpReward: 25,
    icon: 'piggy',
  },
  {
    code: 'primeira_meta',
    name: 'Primeira Meta Concluída',
    description: 'Alcance 100% do valor desejado em uma caixinha financeira.',
    xpReward: 50,
    icon: 'trophy',
  },
  {
    code: 'reserva_protegida',
    name: 'Reserva Protegida',
    description: 'Complete 100% da meta configurada na sua Reserva de Emergência.',
    xpReward: 100,
    icon: 'shield',
  },
  {
    code: 'disciplina_7_dias',
    name: '7 Dias de Controle',
    description: 'Registre movimentações financeiras em pelo menos 7 dias distintos.',
    xpReward: 40,
    icon: 'flame',
  },
  {
    code: 'organizacao_30_dias',
    name: '30 Dias de Organização',
    description: 'Mantenha registros financeiros ativos em 30 dias distintos.',
    xpReward: 120,
    icon: 'calendar',
  },
  {
    code: 'mestre_economias',
    name: 'Mestre das Economias',
    description: 'Acumule R$ 5.000,00 ou mais somando caixinhas e reserva de emergência.',
    xpReward: 80,
    icon: 'coins',
  },
  {
    code: 'cartao_sob_controle',
    name: 'Cartão Sob Controle',
    description: 'Quite integralmente pelo menos uma fatura de cartão de crédito.',
    xpReward: 40,
    icon: 'card',
  },
  {
    code: 'divida_quitada',
    name: 'Compromisso Quitado',
    description: 'Pague contas pendentes ou faturas sem deixar compromissos acumularem.',
    xpReward: 35,
    icon: 'check',
  },
  {
    code: 'planejamento_ouro',
    name: 'Planejamento de Ouro',
    description: 'Configure metas mensais e mantenha todas as categorias dentro do limite.',
    xpReward: 60,
    icon: 'target',
  },
];

export function resolveLevelFromXp(totalXp: number): {
  currentLevel: LevelDefinition;
  nextLevel: LevelDefinition | null;
  xpInCurrentLevel: number;
  xpRequiredForNext: number;
  progressPercent: number;
} {
  let currentLevel = LEVELS[0];
  for (const lvl of LEVELS) {
    if (totalXp >= lvl.minXp) {
      currentLevel = lvl;
    }
  }
  const nextLevel = LEVELS.find((l) => l.level === currentLevel.level + 1) || null;
  if (!nextLevel) {
    return {
      currentLevel,
      nextLevel: null,
      xpInCurrentLevel: totalXp - currentLevel.minXp,
      xpRequiredForNext: 0,
      progressPercent: 100,
    };
  }
  const span = nextLevel.minXp - currentLevel.minXp;
  const gained = Math.max(0, totalXp - currentLevel.minXp);
  const progressPercent = Math.min(100, Math.round((gained / span) * 100));
  return {
    currentLevel,
    nextLevel,
    xpInCurrentLevel: gained,
    xpRequiredForNext: span,
    progressPercent,
  };
}

/**
 * Anti-fraud XP ledger writer: inserts strictly once per (user_id, event_key).
 */
export function awardXpOnce(
  userId: string,
  input: {
    eventKey: string;
    eventType: string;
    xpAmount: number;
    description: string;
    metadata?: Record<string, unknown>;
  },
): boolean {
  if (input.xpAmount <= 0) return false;
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO xp_events (id, user_id, event_key, event_type, xp_amount, description, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      uid(),
      userId,
      input.eventKey,
      input.eventType,
      Math.trunc(input.xpAmount),
      input.description,
      JSON.stringify(input.metadata || {}),
      new Date().toISOString(),
    );
  return Number(result.changes) > 0;
}

/**
 * Anti-fraud daily cap for routine entry XP (max 5 entries/day = 25 XP/day).
 * Deleting and recreating transactions will NOT grant extra XP because slots 1..5 are already claimed.
 */
export function awardDailyTransactionXp(userId: string, actionLabel: string): boolean {
  const today = todayISO();
  const maxSlots = 5;
  for (let slot = 1; slot <= maxSlots; slot++) {
    const key = `tx_daily:${today}:${slot}`;
    const exists = db
      .prepare('SELECT id FROM xp_events WHERE user_id = ? AND event_key = ?')
      .get(userId, key);
    if (!exists) {
      return awardXpOnce(userId, {
        eventKey: key,
        eventType: 'tx_log',
        xpAmount: 5,
        description: `Registro financeiro (${actionLabel})`,
        metadata: { date: today, slot },
      });
    }
  }
  return false;
}

export function awardDailyReceiptXp(userId: string): boolean {
  const today = todayISO();
  for (let slot = 1; slot <= 3; slot++) {
    const key = `receipt_daily:${today}:${slot}`;
    const exists = db
      .prepare('SELECT id FROM xp_events WHERE user_id = ? AND event_key = ?')
      .get(userId, key);
    if (!exists) {
      return awardXpOnce(userId, {
        eventKey: key,
        eventType: 'receipt_scan',
        xpAmount: 10,
        description: 'Comprovante digitalizado e conferido',
        metadata: { date: today, slot },
      });
    }
  }
  return false;
}

function getDistinctActiveDaysCount(userId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM (
        SELECT receive_date AS d FROM incomes WHERE user_id = ?
        UNION
        SELECT date AS d FROM expenses WHERE user_id = ?
        UNION
        SELECT purchase_date AS d FROM card_purchases WHERE user_id = ?
        UNION
        SELECT date AS d FROM movements WHERE user_id = ?
      ) WHERE d IS NOT NULL AND d != ''`,
    )
    .get(userId, userId, userId, userId) as { cnt: number };
  return Number(row.cnt || 0);
}

function getConsecutiveOrRecentStreakDays(userId: string): number {
  const rows = db
    .prepare(
      `SELECT DISTINCT d FROM (
        SELECT receive_date AS d FROM incomes WHERE user_id = ?
        UNION
        SELECT date AS d FROM expenses WHERE user_id = ?
        UNION
        SELECT purchase_date AS d FROM card_purchases WHERE user_id = ?
        UNION
        SELECT date AS d FROM movements WHERE user_id = ?
      ) WHERE d IS NOT NULL AND d != '' ORDER BY d DESC LIMIT 60`,
    )
    .all(userId, userId, userId, userId) as Array<{ d: string }>;

  if (rows.length === 0) return 0;

  const set = new Set(rows.map((r) => r.d));
  const today = todayISO();
  const parseISO = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const fmtISO = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  // Allow streak to start today or yesterday
  let cursor = parseISO(today);
  if (!set.has(today)) {
    const yesterday = new Date(cursor);
    yesterday.setDate(yesterday.getDate() - 1);
    if (!set.has(fmtISO(yesterday))) {
      // Return distinct days in last 30 days if streak broke, or 1 if they started before
      return 0;
    }
    cursor = yesterday;
  }

  let streak = 0;
  while (set.has(fmtISO(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function seedStarterChallenges(userId: string): void {
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM challenges WHERE user_id = ? AND is_custom = 0')
    .get(userId) as { cnt: number };
  if (countRow.cnt > 0) return;

  const ym = currentMonthYM();
  const monthEnd = clampDayInMonth(ym, 31);
  const now = new Date().toISOString();

  const starters: Array<{
    templateCode: string;
    title: string;
    description: string;
    challengeType: ChallengeType;
    targetValue: number;
    rewardXp: number;
    deadline: string | null;
  }> = [
    {
      templateCode: `save_500_${ym}`,
      title: 'Economizar R$ 500 este mês',
      description: 'Mantenha saldo positivo ou destine R$ 500 para suas caixinhas e reserva.',
      challengeType: 'savings',
      targetValue: 500,
      rewardXp: 80,
      deadline: monthEnd,
    },
    {
      templateCode: `budget_ok_${ym}`,
      title: 'Ficar dentro do orçamento mensal',
      description: 'Configure ao menos 1 limite mensal no Planejamento e mantenha todas as categorias <= 100%.',
      challengeType: 'spending_cap',
      targetValue: 100,
      rewardXp: 100,
      deadline: monthEnd,
    },
    {
      templateCode: `reserve_300_${ym}`,
      title: 'Reforçar a Reserva de Emergência',
      description: 'Acumule R$ 300 em aportes na sua Reserva de Emergência.',
      challengeType: 'reserve',
      targetValue: 300,
      rewardXp: 70,
      deadline: monthEnd,
    },
    {
      templateCode: 'streak_7_days',
      title: '7 dias de organização financeira',
      description: 'Registre movimentações em 7 dias distintos para consolidar o hábito.',
      challengeType: 'streak',
      targetValue: 7,
      rewardXp: 50,
      deadline: null,
    },
  ];

  const stmt = db.prepare(
    `INSERT INTO challenges (id, user_id, template_code, title, description, challenge_type, target_value, current_value, reward_xp, deadline, status, is_custom, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'active', 0, ?)`,
  );
  for (const s of starters) {
    stmt.run(uid(), userId, s.templateCode, s.title, s.description, s.challengeType, s.targetValue, s.rewardXp, s.deadline, now);
  }
}

function checkMonthlyBudgetsStatus(userId: string, month: string): {
  configuredCount: number;
  maxPercent: number;
  exceededCount: number;
  cautionCount: number;
  warningCount: number;
  topAlertCategory: string | null;
  topAlertPercent: number;
} {
  const budgets = db
    .prepare(
      `SELECT mb.category_id, mb.limit_amount, c.name AS category_name
       FROM monthly_budgets mb
       JOIN categories c ON c.id = mb.category_id
       WHERE mb.user_id = ? AND mb.month = ? AND mb.limit_amount > 0`,
    )
    .all(userId, month) as Array<{ category_id: string; limit_amount: number; category_name: string }>;

  if (budgets.length === 0) {
    return {
      configuredCount: 0,
      maxPercent: 0,
      exceededCount: 0,
      cautionCount: 0,
      warningCount: 0,
      topAlertCategory: null,
      topAlertPercent: 0,
    };
  }

  const mStart = `${month}-01`;
  const mEnd = clampDayInMonth(month, 31);

  let maxPercent = 0;
  let exceededCount = 0;
  let cautionCount = 0;
  let warningCount = 0;
  let topAlertCategory: string | null = null;
  let topAlertPercent = 0;

  for (const b of budgets) {
    const direct = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND category_id = ? AND date >= ? AND date <= ?')
      .get(userId, b.category_id, mStart, mEnd) as { total: number };
    const card = db
      .prepare(
        `SELECT COALESCE(SUM(ci.amount), 0) AS total
         FROM card_installments ci
         JOIN card_purchases cp ON cp.id = ci.purchase_id
         WHERE ci.user_id = ? AND cp.category_id = ? AND ci.competence = ?`,
      )
      .get(userId, b.category_id, month) as { total: number };

    const used = Number(direct.total || 0) + Number(card.total || 0);
    const pct = (used / b.limit_amount) * 100;
    if (pct > maxPercent) maxPercent = pct;
    if (pct > topAlertPercent) {
      topAlertPercent = pct;
      topAlertCategory = b.category_name;
    }
    if (pct >= 100) exceededCount += 1;
    else if (pct >= 90) warningCount += 1;
    else if (pct >= 70) cautionCount += 1;
  }

  return {
    configuredCount: budgets.length,
    maxPercent,
    exceededCount,
    cautionCount,
    warningCount,
    topAlertCategory,
    topAlertPercent,
  };
}

function unlockBadge(userId: string, code: string): boolean {
  const def = BADGE_CATALOG.find((b) => b.code === code);
  if (!def) return false;

  const existing = db
    .prepare('SELECT id FROM user_badges WHERE user_id = ? AND badge_code = ?')
    .get(userId, code);
  if (existing) return false;

  const now = new Date().toISOString();
  const res = db
    .prepare(
      'INSERT OR IGNORE INTO user_badges (id, user_id, badge_code, xp_awarded, unlocked_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(uid(), userId, code, def.xpReward, now);

  if (Number(res.changes) > 0) {
    awardXpOnce(userId, {
      eventKey: `badge:${code}`,
      eventType: 'badge_unlock',
      xpAmount: def.xpReward,
      description: `Medalha desbloqueada: ${def.name}`,
      metadata: { badgeCode: code },
    });
    return true;
  }
  return false;
}

export function evaluateUserGamification(
  userId: string,
  hint?: {
    action?: 'tx' | 'receipt' | 'goal_deposit' | 'reserve_deposit' | 'invoice_paid' | 'expense_paid' | 'budget_saved';
    amount?: number;
    referenceId?: string;
  },
): GamificationSummary {
  seedStarterChallenges(userId);

  // 1. Apply action-specific anti-fraud XP rewards
  if (hint?.action === 'tx') {
    awardDailyTransactionXp(userId, 'movimentação');
  } else if (hint?.action === 'receipt') {
    awardDailyReceiptXp(userId);
  } else if (hint?.action === 'goal_deposit' && (hint.amount ?? 0) >= 5) {
    const today = todayISO();
    awardXpOnce(userId, {
      eventKey: `goal_deposit:${today}`,
      eventType: 'goal_deposit',
      xpAmount: 15,
      description: 'Aporte em caixinha financeira',
      metadata: { date: today },
    });
  } else if (hint?.action === 'reserve_deposit' && (hint.amount ?? 0) >= 10) {
    const today = todayISO();
    awardXpOnce(userId, {
      eventKey: `reserve_deposit:${today}`,
      eventType: 'reserve_deposit',
      xpAmount: 20,
      description: 'Aporte na Reserva de Emergência',
      metadata: { date: today },
    });
  } else if ((hint?.action === 'invoice_paid' || hint?.action === 'expense_paid') && hint.referenceId) {
    awardXpOnce(userId, {
      eventKey: `debt_paid:${hint.referenceId}`,
      eventType: 'debt_paid',
      xpAmount: 40,
      description: hint.action === 'invoice_paid' ? 'Fatura de cartão quitada' : 'Conta paga em dia',
      metadata: { referenceId: hint.referenceId },
    });
  }

  // 2. Evaluate milestone XP & Badges from persisted state
  const distinctDays = getDistinctActiveDaysCount(userId);
  if (distinctDays >= 7) {
    awardXpOnce(userId, {
      eventKey: 'milestone:streak_7',
      eventType: 'streak',
      xpAmount: 30,
      description: '7 dias de controle financeiro registrados',
    });
    unlockBadge(userId, 'disciplina_7_dias');
  }
  if (distinctDays >= 30) {
    awardXpOnce(userId, {
      eventKey: 'milestone:streak_30',
      eventType: 'streak',
      xpAmount: 150,
      description: '30 dias de organização financeira',
    });
    unlockBadge(userId, 'organizacao_30_dias');
  }

  // Completed goals
  const goals = db
    .prepare('SELECT id, name, target_amount, current_amount FROM goals WHERE user_id = ?')
    .all(userId) as Array<{ id: string; name: string; target_amount: number; current_amount: number }>;

  let anyGoalCompleted = false;
  let totalInGoals = 0;
  for (const g of goals) {
    totalInGoals += Number(g.current_amount || 0);
    if (g.target_amount > 0 && g.current_amount >= g.target_amount) {
      anyGoalCompleted = true;
      awardXpOnce(userId, {
        eventKey: `goal_reached:${g.id}`,
        eventType: 'goal_completed',
        xpAmount: 100,
        description: `Meta concluída: ${g.name}`,
        metadata: { goalId: g.id },
      });
    }
  }
  if (anyGoalCompleted) {
    unlockBadge(userId, 'primeira_meta');
  }

  // First savings contribution & Reserve check
  const savingsMovCount = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM movements WHERE user_id = ? AND type IN ('aporte_caixinha', 'aporte_reserva')",
    )
    .get(userId) as { cnt: number };
  if (savingsMovCount.cnt > 0) {
    unlockBadge(userId, 'primeira_economia');
  }

  const reserveRow = db
    .prepare(
      'SELECT current_amount, target_months, monthly_essential_expense FROM emergency_reserves WHERE user_id = ?',
    )
    .get(userId) as { current_amount: number; target_months: number; monthly_essential_expense: number } | undefined;

  const reserveAmount = Number(reserveRow?.current_amount || 0);
  const reserveTarget =
    Number(reserveRow?.monthly_essential_expense || 0) * Number(reserveRow?.target_months || 6);

  if (reserveTarget > 0 && reserveAmount >= reserveTarget) {
    unlockBadge(userId, 'reserva_protegida');
  }
  if (totalInGoals + reserveAmount >= 5000) {
    unlockBadge(userId, 'mestre_economias');
  }

  // Paid invoices & paid pending bills
  const paidInvoicesCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM card_invoices WHERE user_id = ? AND status = 'paga'")
    .get(userId) as { cnt: number };
  if (paidInvoicesCount.cnt > 0) {
    unlockBadge(userId, 'cartao_sob_controle');
  }

  const debtPaidEventsCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM xp_events WHERE user_id = ? AND event_type = 'debt_paid'")
    .get(userId) as { cnt: number };
  if (debtPaidEventsCount.cnt > 0 || paidInvoicesCount.cnt > 0) {
    unlockBadge(userId, 'divida_quitada');
  }

  // Monthly budget check (current month & previous closed months)
  const ym = currentMonthYM();
  const budgetStatus = checkMonthlyBudgetsStatus(userId, ym);
  if (budgetStatus.configuredCount > 0 && budgetStatus.exceededCount === 0) {
    const expThisMonth = db
      .prepare('SELECT COUNT(*) AS cnt FROM expenses WHERE user_id = ? AND date >= ?')
      .get(userId, `${ym}-01`) as { cnt: number };
    if (expThisMonth.cnt >= 2) {
      unlockBadge(userId, 'planejamento_ouro');
    }
  }
  // Award +100 XP for past closed months where user kept all configured budgets <= 100%
  const pastBudgetMonths = db
    .prepare('SELECT DISTINCT month FROM monthly_budgets WHERE user_id = ? AND month < ? AND limit_amount > 0')
    .all(userId, ym) as Array<{ month: string }>;
  for (const row of pastBudgetMonths) {
    const st = checkMonthlyBudgetsStatus(userId, row.month);
    if (st.configuredCount > 0 && st.exceededCount === 0) {
      awardXpOnce(userId, {
        eventKey: `budget_met:${row.month}`,
        eventType: 'monthly_budget_met',
        xpAmount: 100,
        description: `Orçamento mensal respeitado (${row.month})`,
        metadata: { month: row.month },
      });
      unlockBadge(userId, 'planejamento_ouro');
    }
  }

  // 3. Recompute Challenges progress
  const mStart = `${ym}-01`;
  const mEnd = clampDayInMonth(ym, 31);
  const incMonth = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND receive_date >= ? AND receive_date <= ?",
    )
    .get(userId, mStart, mEnd) as { total: number };
  const expMonth = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND date >= ? AND date <= ?",
    )
    .get(userId, mStart, mEnd) as { total: number };
  const cardMonth = db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM card_installments WHERE user_id = ? AND competence = ?')
    .get(userId, ym) as { total: number };
  const savedAllocMonth = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM movements WHERE user_id = ? AND type IN ('aporte_caixinha', 'aporte_reserva') AND date >= ? AND date <= ?",
    )
    .get(userId, mStart, mEnd) as { total: number };
  const reserveAportesMonth = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM movements WHERE user_id = ? AND type = 'aporte_reserva' AND date >= ? AND date <= ?",
    )
    .get(userId, mStart, mEnd) as { total: number };
  const pendingDebtsCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM expenses WHERE user_id = ? AND status = 'pendente'")
    .get(userId) as { cnt: number };

  const monthlyNet = Math.max(0, Number(incMonth.total || 0) - (Number(expMonth.total || 0) + Number(cardMonth.total || 0)));
  const monthlySavingsMetric = Math.max(monthlyNet, Number(savedAllocMonth.total || 0));

  const challengeRows = db
    .prepare('SELECT * FROM challenges WHERE user_id = ? ORDER BY status ASC, created_at DESC')
    .all(userId) as Array<Record<string, unknown>>;

  const nowIso = new Date().toISOString();
  const today = todayISO();

  for (const row of challengeRows) {
    const cId = String(row.id);
    const cType = String(row.challenge_type) as ChallengeType;
    const status = String(row.status);
    const targetVal = Math.max(1, Number(row.target_value));
    const rewardXp = Number(row.reward_xp || 50);
    const deadline = row.deadline ? String(row.deadline) : null;

    if (status === 'completed') continue;

    let currentVal = Number(row.current_value || 0);
    let completedNow = false;

    if (cType === 'savings') {
      currentVal = Math.round(monthlySavingsMetric * 100) / 100;
      if (currentVal >= targetVal) completedNow = true;
    } else if (cType === 'reserve') {
      currentVal = Math.round(Math.max(Number(reserveAportesMonth.total || 0), reserveAmount) * 100) / 100;
      if (currentVal >= targetVal) completedNow = true;
    } else if (cType === 'streak') {
      currentVal = distinctDays;
      if (currentVal >= targetVal) completedNow = true;
    } else if (cType === 'spending_cap') {
      if (budgetStatus.configuredCount > 0 && budgetStatus.exceededCount === 0) {
        currentVal = 100;
        // Complete if month has ended or user has >= 3 expenses tracked cleanly
        const expCnt = db
          .prepare('SELECT COUNT(*) AS cnt FROM expenses WHERE user_id = ? AND date >= ? AND date <= ?')
          .get(userId, mStart, mEnd) as { cnt: number };
        if (expCnt.cnt >= 3 || (deadline && today >= deadline)) {
          completedNow = true;
        }
      } else {
        currentVal = budgetStatus.configuredCount > 0 ? Math.max(0, Math.round(100 - Math.max(0, budgetStatus.maxPercent - 100))) : 0;
      }
    } else if (cType === 'no_debt') {
      currentVal = pendingDebtsCount.cnt === 0 ? targetVal : 0;
      if (pendingDebtsCount.cnt === 0) completedNow = true;
    }

    if (completedNow) {
      db.prepare("UPDATE challenges SET current_value = ?, status = 'completed', completed_at = ? WHERE id = ? AND user_id = ?").run(
        targetVal,
        nowIso,
        cId,
        userId,
      );
      awardXpOnce(userId, {
        eventKey: `challenge_done:${cId}`,
        eventType: 'challenge_completed',
        xpAmount: rewardXp,
        description: `Desafio concluído: ${String(row.title)}`,
        metadata: { challengeId: cId },
      });
    } else if (deadline && today > deadline) {
      db.prepare("UPDATE challenges SET current_value = ?, status = 'expired' WHERE id = ? AND user_id = ?").run(
        currentVal,
        cId,
        userId,
      );
    } else {
      db.prepare('UPDATE challenges SET current_value = ? WHERE id = ? AND user_id = ?').run(
        currentVal,
        cId,
        userId,
      );
    }
  }

  return getGamificationSummary(userId);
}

export function getGamificationSummary(userId: string): GamificationSummary {
  seedStarterChallenges(userId);

  const xpRow = db
    .prepare('SELECT COALESCE(SUM(xp_amount), 0) AS total FROM xp_events WHERE user_id = ?')
    .get(userId) as { total: number };
  const totalXp = Number(xpRow.total || 0);
  const levelInfo = resolveLevelFromXp(totalXp);

  const unlockedRows = db
    .prepare('SELECT badge_code, unlocked_at FROM user_badges WHERE user_id = ?')
    .all(userId) as Array<{ badge_code: string; unlocked_at: string }>;
  const unlockedMap = new Map(unlockedRows.map((r) => [r.badge_code, r.unlocked_at]));

  const badges: BadgeDefinition[] = BADGE_CATALOG.map((b) => ({
    ...b,
    unlocked: unlockedMap.has(b.code),
    unlockedAt: unlockedMap.get(b.code) || null,
  }));

  const challengeRows = db
    .prepare('SELECT * FROM challenges WHERE user_id = ? ORDER BY CASE status WHEN \'active\' THEN 0 WHEN \'completed\' THEN 1 ELSE 2 END, created_at DESC')
    .all(userId) as Array<Record<string, unknown>>;

  const challenges: ChallengeRecord[] = challengeRows.map((r) => {
    const target = Math.max(1, Number(r.target_value));
    const current = Number(r.current_value || 0);
    return {
      id: String(r.id),
      templateCode: r.template_code ? String(r.template_code) : null,
      title: String(r.title),
      description: String(r.description || ''),
      challengeType: String(r.challenge_type) as ChallengeType,
      categoryId: r.category_id ? String(r.category_id) : null,
      targetValue: target,
      currentValue: current,
      rewardXp: Number(r.reward_xp || 50),
      deadline: r.deadline ? String(r.deadline) : null,
      status: String(r.status) as 'active' | 'completed' | 'expired',
      isCustom: Number(r.is_custom) === 1,
      createdAt: String(r.created_at),
      completedAt: r.completed_at ? String(r.completed_at) : null,
      progressPercent: String(r.status) === 'completed' ? 100 : Math.min(100, Math.round((current / target) * 100)),
    };
  });

  const xpEventRows = db
    .prepare(
      'SELECT id, event_type, xp_amount, description, created_at FROM xp_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 25',
    )
    .all(userId) as Array<{
    id: string;
    event_type: string;
    xp_amount: number;
    description: string;
    created_at: string;
  }>;

  const recentXpEvents: XpEventRecord[] = xpEventRows.map((e) => ({
    id: e.id,
    eventType: e.event_type,
    xpAmount: Number(e.xp_amount),
    description: e.description,
    createdAt: e.created_at,
  }));

  const streakDays = getConsecutiveOrRecentStreakDays(userId);
  const mascotMessage = buildContextualMascotMessage(userId, totalXp, levelInfo, badges);

  return {
    totalXp,
    currentLevel: levelInfo.currentLevel,
    nextLevel: levelInfo.nextLevel,
    xpInCurrentLevel: levelInfo.xpInCurrentLevel,
    xpRequiredForNext: levelInfo.xpRequiredForNext,
    progressPercent: levelInfo.progressPercent,
    streakDays,
    badgesUnlockedCount: unlockedRows.length,
    totalBadgesCount: BADGE_CATALOG.length,
    mascotMessage,
    levels: LEVELS,
    badges,
    challenges,
    recentXpEvents,
  };
}

export function getGamificationOverview(userId: string): GamificationOverview {
  const full = getGamificationSummary(userId);
  return {
    totalXp: full.totalXp,
    currentLevel: full.currentLevel,
    nextLevel: full.nextLevel,
    xpInCurrentLevel: full.xpInCurrentLevel,
    xpRequiredForNext: full.xpRequiredForNext,
    progressPercent: full.progressPercent,
    streakDays: full.streakDays,
    badgesUnlockedCount: full.badgesUnlockedCount,
    totalBadgesCount: full.totalBadgesCount,
    mascotMessage: full.mascotMessage,
  };
}

function buildContextualMascotMessage(
  userId: string,
  totalXp: number,
  levelInfo: ReturnType<typeof resolveLevelFromXp>,
  badges: BadgeDefinition[],
): MascotMessage {
  const ym = currentMonthYM();
  const budgetStatus = checkMonthlyBudgetsStatus(userId, ym);

  if (budgetStatus.exceededCount > 0 && budgetStatus.topAlertCategory) {
    return {
      id: `budget-exceeded-${ym}`,
      tone: 'warning',
      title: 'Atenção no orçamento!',
      message: `A categoria ${budgetStatus.topAlertCategory} passou de 100% do limite deste mês. Vale revisar os próximos gastos para proteger seu saldo.`,
    };
  }

  if (budgetStatus.warningCount > 0 && budgetStatus.topAlertCategory) {
    return {
      id: `budget-90-${ym}`,
      tone: 'warning',
      title: 'Quase no limite!',
      message: `Você já usou ${Math.round(budgetStatus.topAlertPercent)}% do orçamento de ${budgetStatus.topAlertCategory}. Seguindo com cuidado você garante +100 XP no mês!`,
    };
  }

  if (budgetStatus.cautionCount > 0 && budgetStatus.topAlertCategory) {
    return {
      id: `budget-70-${ym}`,
      tone: 'tip',
      title: 'Ritmo de gastos sob observação',
      message: `${budgetStatus.topAlertCategory} atingiu ${Math.round(budgetStatus.topAlertPercent)}% do planejado para o mês. Bom momento para acompanhar de perto.`,
    };
  }

  if (levelInfo.nextLevel && levelInfo.nextLevel.minXp - totalXp <= 80) {
    const remaining = levelInfo.nextLevel.minXp - totalXp;
    return {
      id: `near-lvl-${levelInfo.nextLevel.level}`,
      tone: 'milestone',
      title: 'Evolução à vista!',
      message: `Faltam apenas ${remaining} XP para você chegar ao nível ${levelInfo.nextLevel.level} (${levelInfo.nextLevel.name})!`,
    };
  }

  const overdueBills = db
    .prepare("SELECT COUNT(*) AS cnt FROM expenses WHERE user_id = ? AND status = 'pendente' AND due_date < ?")
    .get(userId, todayISO()) as { cnt: number };
  if (overdueBills.cnt > 0) {
    return {
      id: `overdue-${overdueBills.cnt}`,
      tone: 'warning',
      title: 'Contas aguardando atenção',
      message: `Você tem ${overdueBills.cnt} conta${overdueBills.cnt > 1 ? 's' : ''} vencida${overdueBills.cnt > 1 ? 's' : ''}. Quitá-las mantém suas finanças em paz e rende +40 XP.`,
    };
  }

  const mStart = `${ym}-01`;
  const mEnd = clampDayInMonth(ym, 31);
  const inc = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM incomes WHERE user_id = ? AND status = 'recebido' AND receive_date >= ? AND receive_date <= ?")
    .get(userId, mStart, mEnd) as { total: number };
  const exp = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE user_id = ? AND status = 'paga' AND date >= ? AND date <= ?")
    .get(userId, mStart, mEnd) as { total: number };

  if (inc.total > exp.total && inc.total > 0) {
    return {
      id: `positive-${ym}`,
      tone: 'positive',
      title: 'Mês no azul!',
      message: 'Suas receitas estão superando suas despesas neste mês. Que tal reforçar uma caixinha ou sua reserva de emergência?',
    };
  }

  const nextLocked = badges.find((b) => !b.unlocked);
  if (nextLocked) {
    return {
      id: `next-badge-${nextLocked.code}`,
      tone: 'tip',
      title: `Dica do Casco: ${nextLocked.name}`,
      message: nextLocked.description,
    };
  }

  return {
    id: 'master-steady',
    tone: 'positive',
    title: 'Evolução constante!',
    message: 'Continue registrando seus lançamentos e acompanhando suas metas no Grana GO.',
  };
}

export function createCustomChallenge(
  userId: string,
  input: {
    title: string;
    description?: string;
    challengeType: ChallengeType;
    targetValue: number;
    rewardXp?: number;
    deadline?: string | null;
  },
): ChallengeRecord {
  const title = input.title?.trim();
  if (!title || title.length < 3) {
    throw new Error('Informe um título com pelo menos 3 caracteres para o desafio.');
  }
  const targetValue = Math.max(1, Number(input.targetValue || 1));
  const rewardXp = Math.min(200, Math.max(20, Math.trunc(Number(input.rewardXp || 60))));
  const id = uid();
  const createdAt = new Date().toISOString();
  const allowedTypes: ChallengeType[] = ['savings', 'spending_cap', 'streak', 'reserve', 'no_debt', 'custom_manual'];
  const cType: ChallengeType = allowedTypes.includes(input.challengeType) ? input.challengeType : 'custom_manual';

  db.prepare(
    `INSERT INTO challenges (id, user_id, template_code, title, description, challenge_type, target_value, current_value, reward_xp, deadline, status, is_custom, created_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, 0, ?, ?, 'active', 1, ?)`,
  ).run(
    id,
    userId,
    title,
    input.description?.trim() || '',
    cType,
    targetValue,
    rewardXp,
    input.deadline?.trim() || null,
    createdAt,
  );

  const summary = evaluateUserGamification(userId);
  return summary.challenges.find((c) => c.id === id)!;
}

export function completeManualChallenge(userId: string, challengeId: string): GamificationSummary {
  const row = db
    .prepare('SELECT id, title, target_value, reward_xp, status, is_custom, challenge_type FROM challenges WHERE id = ? AND user_id = ?')
    .get(challengeId, userId) as
    | { id: string; title: string; target_value: number; reward_xp: number; status: string; is_custom: number; challenge_type: string }
    | undefined;
  if (!row) throw new Error('Desafio não encontrado.');
  if (row.status === 'completed') return getGamificationSummary(userId);
  if (row.is_custom !== 1 || row.challenge_type !== 'custom_manual') {
    throw new Error('Desafios automáticos são concluídos conforme suas movimentações reais.');
  }

  db.prepare("UPDATE challenges SET current_value = ?, status = 'completed', completed_at = ? WHERE id = ? AND user_id = ?").run(
    row.target_value,
    new Date().toISOString(),
    challengeId,
    userId,
  );

  awardXpOnce(userId, {
    eventKey: `challenge_done:${challengeId}`,
    eventType: 'challenge_completed',
    xpAmount: Math.min(200, Number(row.reward_xp || 50)),
    description: `Desafio pessoal concluído: ${row.title}`,
    metadata: { challengeId },
  });

  return evaluateUserGamification(userId);
}

export function deleteCustomChallenge(userId: string, challengeId: string): void {
  const row = db
    .prepare('SELECT id, is_custom FROM challenges WHERE id = ? AND user_id = ?')
    .get(challengeId, userId) as { id: string; is_custom: number } | undefined;
  if (!row) throw new Error('Desafio não encontrado.');
  if (row.is_custom !== 1) throw new Error('Desafios do sistema não podem ser excluídos.');
  db.prepare('DELETE FROM challenges WHERE id = ? AND user_id = ?').run(challengeId, userId);
}

export function getXpEvolutionByMonth(
  userId: string,
  months: string[],
): Array<{ month: string; label: string; xpEarned: number; cumulativeXp: number; level: number }> {
  const shortNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const rows = db
    .prepare("SELECT substr(created_at, 1, 7) AS ym, COALESCE(SUM(xp_amount), 0) AS xp FROM xp_events WHERE user_id = ? GROUP BY ym ORDER BY ym ASC")
    .all(userId) as Array<{ ym: string; xp: number }>;

  const xpMap = new Map(rows.map((r) => [r.ym, Number(r.xp || 0)]));
  const firstChartMonth = months[0] || currentMonthYM();

  let runningXp = 0;
  for (const [ym, xp] of xpMap.entries()) {
    if (ym < firstChartMonth) {
      runningXp += xp;
    }
  }

  return months.map((ym) => {
    const [y, m] = ym.split('-').map(Number);
    const label = `${shortNames[(m || 1) - 1]}/${String(y).slice(2)}`;
    const earned = xpMap.get(ym) || 0;
    runningXp += earned;
    const lvl = resolveLevelFromXp(runningXp).currentLevel.level;
    return {
      month: ym,
      label,
      xpEarned: earned,
      cumulativeXp: runningXp,
      level: lvl,
    };
  });
}
