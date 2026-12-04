export type PeriodPreset =
  | 'current_month'
  | 'previous_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'current_year'
  | 'custom';

export type AccountType = 'corrente' | 'poupanca' | 'carteira' | 'investimento';

export type PaymentMethod =
  | 'pix'
  | 'debito'
  | 'boleto'
  | 'dinheiro'
  | 'transferencia';

export type CategoryKind = 'income' | 'expense';

export type AvatarGender = 'male' | 'female';
export type AvatarId = 'casco' | 'leia';

export interface UserProfile {
  id: string;
  name: string;
  username: string | null;
  cpf: string | null;
  avatarGender: AvatarGender | null;
  avatarId: AvatarId | null;
  createdAt: string;
}

export interface Category {
  id: string;
  userId: string;
  name: string;
  kind: CategoryKind;
  color: string;
  isEssential: boolean;
  parentCategoryId?: string | null;
  systemCode?: string | null;
}

export interface BankAccount {
  id: string;
  userId: string;
  institution: string;
  name: string;
  accountType: AccountType;
  initialBalance: number;
  currentBalance: number;
  color: string;
  iconText: string;
  createdAt: string;
}

export interface Income {
  id: string;
  userId: string;
  description: string;
  amount: number;
  categoryId: string;
  categoryName?: string;
  categoryColor?: string;
  receiveDate: string; // YYYY-MM-DD (data prevista / recebimento)
  competenceDate?: string; // YYYY-MM-DD
  effectiveDate?: string | null; // YYYY-MM-DD quando efetivado
  accountId: string;
  accountName?: string;
  status: 'recebido' | 'pendente';
  notes: string;
  receiptId?: string | null;
  createdAt: string;
}

export interface Expense {
  id: string;
  userId: string;
  description: string;
  amount: number;
  categoryId: string;
  categoryName?: string;
  categoryColor?: string;
  isEssential?: boolean;
  date: string; // YYYY-MM-DD (competência)
  dueDate: string; // YYYY-MM-DD (vencimento)
  effectiveDate?: string | null; // YYYY-MM-DD (data efetiva de pagamento)
  accountId: string;
  accountName?: string;
  paymentMethod: PaymentMethod;
  status: 'paga' | 'pendente';
  notes: string;
  receiptId?: string | null;
  recurrenceId?: string | null;
  recurrenceMonth?: string | null;
  createdAt: string;
}

export interface RecurringExpense {
  id: string;
  userId: string;
  sourceExpenseId: string | null;
  description: string;
  amount: number;
  categoryId: string;
  categoryName?: string;
  categoryColor?: string;
  accountId: string;
  accountName?: string;
  paymentMethod: PaymentMethod;
  dayOfMonth: number;
  startMonth: string; // YYYY-MM
  frequency: 'monthly';
  status: 'active' | 'cancelled';
  notes: string;
  generatedCount: number;
  createdAt: string;
  cancelledAt: string | null;
}

export interface UserPreferences {
  defaultAccountId: string | null;
  defaultPaymentMethod: PaymentMethod;
}

export interface CreditCard {
  id: string;
  userId: string;
  name: string;
  institution: string;
  totalLimit: number;
  usedLimit: number;
  availableLimit: number;
  closingDay: number;
  dueDay: number;
  color: string;
  createdAt: string;
}

export interface CardInvoice {
  id: string;
  userId: string;
  cardId: string;
  cardName?: string;
  competence: string; // YYYY-MM
  closingDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  totalAmount: number;
  status: 'aberta' | 'fechada' | 'paga';
  paidAt: string | null;
  paidAccountId: string | null;
}

export interface CardInstallment {
  id: string;
  userId: string;
  purchaseId: string;
  cardId: string;
  cardName?: string;
  invoiceId: string;
  competence: string; // YYYY-MM
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  dueDate: string;
  description: string;
  categoryId: string;
  categoryName?: string;
  categoryColor?: string;
  purchaseDate: string;
  status: 'pendente' | 'paga';
}

export interface CardPurchase {
  id: string;
  userId: string;
  cardId: string;
  cardName?: string;
  description: string;
  totalAmount: number;
  installmentsCount: number;
  purchaseDate: string;
  categoryId: string;
  categoryName?: string;
  notes: string;
  createdAt: string;
}

export interface Goal {
  id: string;
  userId: string;
  name: string;
  description: string;
  targetAmount: number;
  currentAmount: number;
  targetDate: string | null;
  color: string;
  createdAt: string;
}

export interface EmergencyReserveConfig {
  id: string;
  userId: string;
  currentAmount: number;
  targetMonths: 3 | 6 | 12;
  monthlyEssentialExpense: number;
  suggestedMonthlyEssentialExpense: number;
  targetAmount: number;
  monthsCovered: number;
  percentCompleted: number;
  updatedAt: string;
}

export type MovementType =
  | 'receita'
  | 'despesa'
  | 'transferencia_saida'
  | 'transferencia_entrada'
  | 'pagamento_fatura'
  | 'aporte_caixinha'
  | 'retirada_caixinha'
  | 'aporte_reserva'
  | 'retirada_reserva';

export interface Movement {
  id: string;
  userId: string;
  type: MovementType;
  accountId: string | null;
  accountName?: string;
  targetAccountId: string | null;
  targetAccountName?: string;
  goalId: string | null;
  goalName?: string;
  invoiceId: string | null;
  referenceId: string | null;
  description: string;
  amount: number;
  date: string; // YYYY-MM-DD
  notes: string;
  createdAt: string;
}

export interface MonthlyBudgetItem {
  id: string | null;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  isEssential: boolean;
  parentCategoryId?: string | null;
  systemCode?: string | null;
  month: string; // YYYY-MM
  limitAmount: number;
  usedAmount: number;
  remainingAmount: number;
  percentUsed: number;
  alertStatus: 'ok' | 'caution' | 'warning' | 'exceeded' | 'unconfigured';
}

export interface UpcomingBill {
  id: string;
  kind: 'expense' | 'invoice';
  title: string;
  subtitle: string;
  amount: number;
  dueDate: string;
  accountId: string | null;
  urgency: 'overdue' | 'today' | 'soon' | 'future';
}

export interface LevelDefinition {
  level: number;
  name: string;
  minXp: number;
  maxXp: number | null;
  badgeTitle: string;
  description: string;
}

export interface BadgeDefinition {
  code: string;
  name: string;
  description: string;
  xpReward: number;
  icon: string;
  unlocked: boolean;
  unlockedAt: string | null;
}

export interface XpEventRecord {
  id: string;
  eventType: string;
  xpAmount: number;
  description: string;
  createdAt: string;
}

export type ChallengeType =
  | 'savings'
  | 'spending_cap'
  | 'streak'
  | 'reserve'
  | 'no_debt'
  | 'custom_manual';

export interface ChallengeRecord {
  id: string;
  templateCode: string | null;
  title: string;
  description: string;
  challengeType: ChallengeType;
  categoryId: string | null;
  targetValue: number;
  currentValue: number;
  rewardXp: number;
  deadline: string | null;
  status: 'active' | 'completed' | 'expired';
  isCustom: boolean;
  createdAt: string;
  completedAt: string | null;
  progressPercent: number;
}

export interface MascotMessage {
  id: string;
  tone: 'positive' | 'warning' | 'milestone' | 'tip';
  title: string;
  message: string;
}

export interface GamificationOverview {
  totalXp: number;
  currentLevel: LevelDefinition;
  nextLevel: LevelDefinition | null;
  xpInCurrentLevel: number;
  xpRequiredForNext: number;
  progressPercent: number;
  streakDays: number;
  badgesUnlockedCount: number;
  totalBadgesCount: number;
  mascotMessage: MascotMessage;
}

export interface GamificationSummary extends GamificationOverview {
  levels: LevelDefinition[];
  badges: BadgeDefinition[];
  challenges: ChallengeRecord[];
  recentXpEvents: XpEventRecord[];
}

export interface DashboardData {
  periodStart: string;
  periodEnd: string;
  availableBalance: number;
  totalReceivedIncome: number;
  totalPendingIncome: number;
  totalPaidExpenses: number;
  totalPendingExpenses: number;
  totalCardPeriodExpenses: number;
  totalPeriodExpenses: number;
  monthlyResult: number;
  totalInGoals: number;
  totalAllocatedGoalsPeriod: number;
  totalDebtsAndCommitments: number;
  paidBillsCount: number;
  pendingBillsCount: number;
  cardInvoicesPeriodTotal: number;
  goalsProgress: Array<{
    id: string;
    name: string;
    currentAmount: number;
    targetAmount: number;
    percentage: number;
    color: string;
  }>;
  monthlyTrend: Array<{
    month: string;
    label: string;
    incomes: number;
    expenses: number;
  }>;
  expenseDistribution: Array<{
    categoryId: string;
    categoryName: string;
    color: string;
    amount: number;
    percentage: number;
  }>;
  balanceEvolution: Array<{
    month: string;
    label: string;
    balance: number;
  }>;
  savingsEvolution: Array<{
    month: string;
    label: string;
    savedTotal: number;
  }>;
  emergencyReserve: EmergencyReserveConfig;
  upcomingBills: UpcomingBill[];
  accountsCount: number;
  cardsCount: number;
  gamification?: GamificationOverview;
}

export interface AnnualSummaryData {
  year: number;
  availableYears: number[];
  totalIncome: number;
  totalExpense: number;
  annualResult: number;
  avgMonthlyIncome: number;
  avgMonthlyExpense: number;
  totalInGoals: number;
  totalAllocatedGoalsYear: number;
  emergencyReserveCurrent: number;
  bestMonth: {
    month: string;
    label: string;
    result: number;
  } | null;
  highestExpenseMonth: {
    month: string;
    label: string;
    expenses: number;
  } | null;
  months: Array<{
    month: string;
    label: string;
    incomes: number;
    expenses: number;
    result: number;
    reserveBalance: number;
  }>;
}

export interface PeriodComparisonData {
  labelA: string;
  labelB: string;
  periodA: {
    incomes: number;
    expenses: number;
    result: number;
  };
  periodB: {
    incomes: number;
    expenses: number;
    result: number;
  };
  diff: {
    incomesAmount: number;
    incomesPercent: number | null;
    expensesAmount: number;
    expensesPercent: number | null;
    resultAmount: number;
    resultPercent: number | null;
  };
}

export interface HistoryRecord {
  id: string;
  source: 'income' | 'expense' | 'card_installment' | 'movement';
  kindLabel: string;
  movementType: string;
  description: string;
  amount: number;
  sign: 'in' | 'out' | 'neutral';
  date: string;
  effectiveDate: string | null;
  categoryId: string | null;
  categoryName: string;
  categoryColor: string;
  accountId: string | null;
  accountName: string;
  status: string;
  receiptId?: string | null;
}

export interface HistoryResponse {
  items: HistoryRecord[];
  totals: {
    incomes: number;
    expenses: number;
    net: number;
    count: number;
  };
  byCategory: Array<{
    categoryId: string;
    categoryName: string;
    color: string;
    amount: number;
    percentage: number;
  }>;
}

export interface ReportsData {
  periodStart: string;
  periodEnd: string;
  incomeVsExpense: Array<{
    month: string;
    label: string;
    incomes: number;
    expenses: number;
  }>;
  expenseDistribution: Array<{
    categoryId: string;
    categoryName: string;
    color: string;
    amount: number;
    percentage: number;
  }>;
  balanceEvolution: Array<{
    month: string;
    label: string;
    balance: number;
  }>;
  goalsProgress: Array<{
    id: string;
    name: string;
    currentAmount: number;
    targetAmount: number;
    percentage: number;
    color: string;
  }>;
  reserveEvolution: Array<{
    month: string;
    label: string;
    balance: number;
    target: number;
  }>;
  xpEvolution: Array<{
    month: string;
    label: string;
    xpEarned: number;
    cumulativeXp: number;
    level: number;
  }>;
}

export type ReceiptOperationType =
  | 'pix_enviado'
  | 'pix_recebido'
  | 'transferencia'
  | 'boleto'
  | 'pagamento'
  | 'nao_identificado';

export interface ReceiptDuplicateMatch {
  id: string;
  source: 'income' | 'expense' | 'receipt';
  description: string;
  amount: number;
  date: string;
  reason: string;
}

export interface ReceiptLineItem {
  name: string;
  quantity?: number | null;
  unitPrice?: number | null;
  totalPrice?: number | null;
}

export interface ReceiptAnalysisResult {
  draftId?: string | null;
  ocrFailed?: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
  modelUsed?: string | null;
  operationType: ReceiptOperationType;
  merchantName?: string | null;
  amount: number | null;
  date: string | null;
  time: string | null;
  description: string | null;
  items?: ReceiptLineItem[];
  paymentMethodDetected?: string | null;
  payerName: string | null;
  payeeName: string | null;
  institution: string | null;
  transactionId: string | null;
  unrecognizedFields: string[];
  confidenceNotes: string | null;
  suggestedKind: CategoryKind;
  suggestedCategoryId: string | null;
  suggestedAccountId: string | null;
  suggestedPaymentMethod: PaymentMethod;
  fileHash: string;
  duplicateMatches: ReceiptDuplicateMatch[];
}

export interface ReceiptDraftRecord {
  id: string;
  userId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  status: 'analyzing' | 'analyzed' | 'ocr_failed' | 'confirmed';
  lastError: string | null;
  analysis: ReceiptAnalysisResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReceiptRecord {
  id: string;
  userId: string;
  linkedType: 'income' | 'expense';
  linkedId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  operationType: ReceiptOperationType;
  merchantName?: string;
  paymentMethodDetected?: string;
  items?: ReceiptLineItem[];
  amount: number | null;
  receiptDate: string | null;
  receiptTime: string | null;
  description: string;
  payerName: string;
  payeeName: string;
  institution: string;
  transactionId: string;
  createdAt: string;
  linkedTitle?: string;
  linkedStatus?: string;
  accountName?: string;
  categoryName?: string;
}

// ---------- Intelligent Financial Assistant ----------

export interface AssistantMetricChip {
  label: string;
  value: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  hint?: string;
}

export interface AssistantAlert {
  id: string;
  severity: 'critical' | 'warning' | 'info' | 'positive';
  category:
    | 'overspending'
    | 'negative_balance'
    | 'high_commitment'
    | 'low_reserve'
    | 'upcoming_bill'
    | 'savings_opportunity'
    | 'positive_trend';
  title: string;
  description: string;
  metricLabel?: string;
  metricValue?: string;
  actionRoute?: string;
}

export interface AssistantReserveAnalysis {
  percentTarget: number;
  lastThreeMonthsLabels: string[];
  lastThreeMonthsIncomeTotal: number;
  averageMonthlyIncome3m: number;
  monthsWithIncomeData: number;
  referenceMonthlyContribution: number;
  availableAfterObligations: number;
  recommendedMonthlyContribution: number;
  accumulatedReserve: number;
  emergencyTargetAmount: number;
  targetMonths: 3 | 6 | 12;
  monthlyEssentialExpense: number;
  projectedReserve3Months: number;
  projectedReserve12Months: number;
  monthsToReachTarget: number | null;
  status: 'on_track' | 'below_reference' | 'insufficient_data' | 'goal_reached';
}

export interface AssistantCategoryInsight {
  categoryId: string;
  categoryName: string;
  color: string;
  isEssential: boolean;
  currentAmount: number;
  historicalAvg3m: number;
  deltaPercent: number | null;
  sharePercent: number;
  budgetLimit: number | null;
  budgetStatus: string;
}

export interface AssistantProjectionMonth {
  month: string;
  label: string;
  expectedIncome: number;
  fixedAndRecurringExpenses: number;
  cardInvoicesAndInstallments: number;
  variableEstimatedExpenses: number;
  totalProjectedExpenses: number;
  projectedNet: number;
  projectedEndingBalance: number;
  riskOfNegativeBalance: boolean;
}

export interface AssistantMonthlyDiagnostic {
  month: string;
  monthLabel: string;
  dataCompleteness: {
    hasAccounts: boolean;
    hasIncomes: boolean;
    hasExpenses: boolean;
    monthsOfHistory: number;
    warnings: string[];
  };
  summary: {
    availableBalance: number;
    totalAccountsBalance: number;
    receivedIncome: number;
    expectedIncome: number;
    totalMonthIncome: number;
    paidExpenses: number;
    pendingExpenses: number;
    cardInvoicesMonth: number;
    recurringCommitmentsMonth: number;
    totalMonthExpenses: number;
    essentialExpenses: number;
    nonEssentialExpenses: number;
    projectedMonthEndBalance: number;
    safeToSpendThisMonth: number;
    incomeCommitmentPercent: number;
    savingsCapacity: number;
    healthScore: number;
    healthLabel: 'Excelente' | 'Saudável' | 'Atenção' | 'Crítico';
  };
  reserve: AssistantReserveAnalysis;
  categories: AssistantCategoryInsight[];
  projectionNext3Months: AssistantProjectionMonth[];
  upcomingCommitments: Array<{
    title: string;
    amount: number;
    dueDate: string;
    kind: 'expense' | 'invoice';
    urgency: string;
  }>;
  goalsSummary: Array<{
    id: string;
    name: string;
    currentAmount: number;
    targetAmount: number;
    remainingAmount: number;
    percentCompleted: number;
    targetDate: string | null;
    monthlyNeededToHitTarget: number | null;
  }>;
  recurringCount: number;
  activeCardsCount: number;
  receiptsCount: number;
  cardUsedLimit: number;
  cardAvailableLimit: number;
  alerts: AssistantAlert[];
  suggestedQuestions: string[];
  transport?: TransportBudgetIntelligence;
  provisions?: FinancialProvisionsSummary;
  smartBudget?: SmartBudgetDistribution;
}

export type TransportSubcategoryCode = 'financing' | 'fuel' | 'maintenance';

export interface TransportFuelMonthPoint {
  month: string;
  label: string;
  amount: number;
  entriesCount: number;
}

export interface TransportDistributionProposal {
  ready: boolean;
  autoSplitApplied: false;
  reason: string;
  totalReference: number;
  proposedTotal: number;
  financingLimit: number;
  fuelLimit: number;
  maintenanceLimit: number;
  suggestedMaintenanceProvision: number;
  exceedsReferenceBy: number;
  alreadyApprovedAt: string | null;
}

export interface FinancialProvisionsSummary {
  mainReserve: {
    label: string;
    percentTarget: number;
    referenceMonthly: number;
    recommendedMonthly: number;
    accumulatedBalance: number;
    projected3m: number;
    projected12m: number;
  };
  vehicleMaintenanceProvision: {
    label: string;
    monthlyProvision: number;
    suggestedMonthlyProvision: number;
    accumulatedBalance: number;
    projected3m: number;
    projected12m: number;
    countedAsRealizedExpense: false;
  };
  extraordinaryProvision: {
    label: string;
    monthlyProvision: number;
    accumulatedBalance: number;
    projected3m: number;
    projected12m: number;
    countedAsRealizedExpense: false;
  };
  totalMonthlyProvisions: number;
  totalMonthlyPlanningCommitments: number;
  safeToSpendAfterProvisions: number;
}

export interface TransportBudgetIntelligence {
  month: string;
  monthLabel: string;
  parentCategoryId: string;
  parentCategoryName: string;
  totalBudgetReference: number;
  hasConfiguredSubcategoryLimits: boolean;
  distributionApprovedAt: string | null;
  subcategories: {
    financing: {
      categoryId: string;
      categoryName: string;
      nature: 'fixed';
      currentMonthAmount: number;
      configuredLimit: number;
      dueDay: number | null;
      remainingInstallments: number | null;
      contractNotes: string;
      entriesCount: number;
      contractProtectionNote: string;
    };
    fuel: {
      categoryId: string;
      categoryName: string;
      nature: 'variable';
      currentMonthAmount: number;
      configuredLimit: number;
      last3Months: TransportFuelMonthPoint[];
      average3m: number;
      deltaPercentVs3m: number | null;
      variationStatus: 'spike' | 'rising' | 'stable' | 'saving' | 'insufficient_data';
      entriesCount: number;
      savingsOpportunities: string[];
    };
    maintenance: {
      categoryId: string;
      categoryName: string;
      nature: 'variable_with_provision';
      realizedCurrentMonth: number;
      realizedLast6MonthsTotal: number;
      realizedMonthlyAverage6m: number;
      configuredLimit: number;
      monthlyProvision: number;
      suggestedMonthlyProvision: number;
      accumulatedProvisionBalance: number;
      projectedProvision12m: number;
      entriesCount: number;
      provisionAccountingNote: string;
    };
  };
  otherTransportAmount: number;
  otherTransportCount: number;
  totals: {
    fixedVehicleCosts: number;
    variableVehicleCosts: number;
    totalRealizedAndPendingVehicleCost: number;
    monthlyMaintenanceProvision: number;
    totalMonthlyVehicleCommitment: number;
    budgetReferenceRemaining: number;
    budgetReferenceUsedPercent: number;
    referenceIncome: number;
    vehicleIncomeImpactPercent: number;
    vehicleWithProvisionIncomeImpactPercent: number;
  };
  distributionProposal: TransportDistributionProposal;
  reductionOpportunities: string[];
  alerts: AssistantAlert[];
  provisions: FinancialProvisionsSummary;
}

export interface SmartBudgetCategoryAllocation {
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  isEssential: boolean;
  systemCode: string | null;
  nature: 'fixed' | 'mixed' | 'variable' | 'needs_evaluation';
  fixedAndRecurringAmount: number;
  currentMonthSpent: number;
  historicalAvg3m: number;
  monthsWithHistory: number;
  currentApprovedLimit: number;
  recommendedLimit: number;
  shareOfReceivedIncomePercent: number;
  pressureLevel: 'high' | 'moderate' | 'low' | 'none';
  hasSufficientHistory: boolean;
  needsUserEvaluation: boolean;
  isContractualProtected: boolean;
  justification: string;
  transportSubcategoriesSummary?: {
    totalReference: number;
    autoSplitApplied: false;
    financingFixed: number;
    fuelVariable: number;
    maintenanceRealized: number;
    maintenanceProvision: number;
    subcategoriesApproved: boolean;
  };
}

export interface SmartBudgetDecisionRecord {
  id: string;
  month: string;
  status: 'approved' | 'rejected';
  receivedIncomeSnapshot: number;
  reserveAmount: number;
  maintenanceProvision: number;
  extraordinaryProvision: number;
  notes: string;
  createdAt: string;
}

export interface SmartBudgetDiagnosticSummary {
  isIncomeSufficient: boolean;
  deficitAmount: number;
  sufficiencyExplanation: string;
  reservedTotal: number;
  committedTotal: number;
  fixedCommitmentsTotal: number;
  variableBudgetsTotal: number;
  plannedRemainingBalance: number;
  safetyMarginRetained: number;
  strictlyDiscretionaryAvailable: number;
  remainingBalanceNote: string;
  pressuredCategories: Array<{
    categoryId: string;
    categoryName: string;
    recommendedLimit: number;
    sharePercent: number;
    reason: string;
  }>;
  categoriesNeedingEvaluation: string[];
  balanceAdjustments: string[];
}

export interface SmartBudgetDistribution {
  month: string;
  monthLabel: string;
  assistedMode: true;
  proposalStatus: 'awaiting_income' | 'pending_approval' | 'approved' | 'rejected' | 'needs_review';
  hasReceivedIncome: boolean;
  incomeSummary: {
    receivedIncomeMonth: number;
    receivedIncomesCount: number;
    pendingIncomeMonth: number;
    pendingIncomesCount: number;
    averageMonthlyIncome3m: number;
    lastThreeMonthsIncomeTotal: number;
    pendingExcludedNote: string;
  };
  reserveAndProvisions: {
    mainReservePercent: number;
    mainReserveReferenceMonth: number;
    mainReserveReference3m: number;
    mainReserveRecommended: number;
    maintenanceProvisionRecommended: number;
    extraordinaryProvisionRecommended: number;
    totalReserveAndProvisions: number;
    provisionsExcludedFromExpensesNote: string;
  };
  categories: SmartBudgetCategoryAllocation[];
  totals: {
    receivedIncomeMonth: number;
    totalFixedCommitments: number;
    totalCategoriesRecommended: number;
    totalReserveAndProvisions: number;
    totalAllocated: number;
    plannedRemainingBalance: number;
    withinAvailableIncome: boolean;
  };
  diagnostic: SmartBudgetDiagnosticSummary;
  latestDecision: SmartBudgetDecisionRecord | null;
  transport: TransportBudgetIntelligence;
  provisions: FinancialProvisionsSummary;
}

export type AssistantScenarioType =
  | 'purchase_cash'
  | 'installment_purchase'
  | 'expense_reduction'
  | 'extra_income'
  | 'reserve_boost'
  | 'advance_payment';

export interface AssistantSimulationInput {
  scenarioType: AssistantScenarioType;
  description: string;
  amount: number;
  installments?: number;
  startMonth?: string;
  monthsDuration?: number;
}

export interface AssistantSimulationResult {
  input: AssistantSimulationInput;
  dryRun: true;
  verdict: 'recomendado' | 'cautela' | 'desaconselhado';
  verdictTitle: string;
  summaryText: string;
  comparison: {
    currentAvailableBalance: number;
    simulatedAvailableBalance: number;
    currentMonthEndBalance: number;
    simulatedMonthEndBalance: number;
    currentCommitmentPercent: number;
    simulatedCommitmentPercent: number;
    currentSafeToSpend: number;
    simulatedSafeToSpend: number;
    currentProjectedReserve3m: number;
    simulatedProjectedReserve3m: number;
    cashVsInstallmentNote?: string | null;
  };
  monthlyImpact: Array<{
    month: string;
    label: string;
    baselineBalance: number;
    simulatedBalance: number;
    delta: number;
    riskOfNegative: boolean;
  }>;
  metrics: AssistantMetricChip[];
  consequences: string[];
}

export interface AssistantMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  metrics: AssistantMetricChip[];
  recommendations: string[];
  simulationSummary?: AssistantSimulationResult | null;
  createdAt: string;
}

export interface AssistantConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessagePreview?: string;
}

// =============================================================================
// DIAGNÓSTICO FINANCEIRO MENSAL AUTOMÁTICO & HISTÓRICO FINANCEIRO MENSAL
// =============================================================================

export type MonthlyClosingClassification = 'positivo' | 'negativo' | 'insuficiente';
export type MonthlyClosingTriggerMode = 'auto' | 'manual';
export type MonthlyClosingStatus = 'closed' | 'revised';
export type MonthlyClosingTrend = 'melhorando' | 'estavel' | 'piorando' | 'sem_base';

export interface MonthlyClosingCategoryPerformance {
  categoryId: string;
  categoryName: string;
  color: string;
  isEssential: boolean;
  plannedLimit: number;
  realizedAmount: number;
  pendingAmount: number;
  utilizationPercent: number;
  remainingAmount: number;
  prevMonthAmount: number;
  avg3mAmount: number;
  deltaVsAvg3mPercent: number | null;
  status: 'dentro' | 'atencao' | 'acima' | 'sem_limite';
}

export interface MonthlyClosingExtraordinaryItem {
  id: string;
  description: string;
  categoryName: string;
  amount: number;
  date: string;
  reason: string;
}

export interface MonthlyClosingActionItem {
  id: string;
  priority: 'alta' | 'media' | 'baixa';
  area: 'orcamento' | 'reserva' | 'provisoes' | 'compromissos' | 'gastos' | 'receitas';
  title: string;
  description: string;
  suggestedTargetAmount?: number | null;
  preservesEssential: boolean;
  requiresUserApproval: boolean;
  linkedRoute: 'planning' | 'accounts' | 'goals' | 'expenses' | 'assistant';
}

export interface MonthlyClosingReport {
  month: string; // YYYY-MM
  year: number;
  monthNumber: number;
  monthLabel: string;
  classification: MonthlyClosingClassification;
  classificationLabel: string;
  executiveSummary: string;
  classificationReasons: string[];
  limitations: string[];
  hasPendingEntries: boolean;
  hasInsufficientData: boolean;
  extraordinarySustainable: boolean;

  // Core 13 Report Highlights
  receivedIncome: number;
  realizedExpenses: number;
  totalCommitments: number;
  effectiveReserveContribution: number;
  provisionsAccumulated: number;
  provisionsUsedInMonth: number;
  effectiveBalance: number;

  // Indicator A — Receitas
  incomesIndicator: {
    receivedTotal: number;
    expectedTotal: number;
    totalPlanned: number;
    expectedVsReceivedDiff: number;
    receivedRatioPercent: number;
    previousMonthReceived: number;
    avgLast3MonthsReceived: number;
    vsPreviousMonthPercent: number | null;
    vsAvg3mPercent: number | null;
    regularity: 'regular' | 'parcial' | 'irregular' | 'sem_dados';
    regularityNote: string;
  };

  // Indicator B — Despesas
  expensesIndicator: {
    paidCashExpenses: number;
    paidCardInstallments: number;
    realizedTotal: number;
    pendingExpenses: number;
    openCardInstallments: number;
    pendingTotal: number;
    approvedBudgetTotal: number;
    budgetVariance: number;
    overBudgetCategories: string[];
    essentialTotal: number;
    nonEssentialTotal: number;
    extraordinaryTotal: number;
    extraordinaryItems: MonthlyClosingExtraordinaryItem[];
    recurringTotal: number;
    reductionOpportunities: string[];
  };

  // Indicator C — Compromissos Financeiros
  commitmentsIndicator: {
    fixedAndRecurringTotal: number;
    financingAndInstallmentsTotal: number;
    futureObligationsNext3Months: number;
    futureMonthlyAverage: number;
    futureCommitmentRatioPercent: number;
    unpaidCommitmentsTotal: number;
    unpaidCount: number;
    incomeCommitmentPercent: number;
    impactNote: string;
  };

  // Indicator D — Reserva Financeira
  reserveIndicator: {
    effectiveContribution: number;
    withdrawals: number;
    netMonthChange: number;
    withdrawalReasons: string[];
    referenceTargetPercent: number;
    referenceTargetAmount: number;
    achievedPercentOfIncome: number;
    metReference10Percent: boolean;
    accumulatedBalance: number;
    previousMonthContribution: number;
    avgLast3MonthsContribution: number;
    evolutionStatus: 'cresceu' | 'estavel' | 'reduziu';
    recurringReserveDrain: boolean;
    note: string;
  };

  // Indicator E — Provisões
  provisionsIndicator: {
    vehicleMaintenance: {
      monthlyPlanned: number;
      accumulatedBalance: number;
      usedInMonth: number;
      sufficient: boolean;
      statusNote: string;
    };
    extraordinary: {
      monthlyPlanned: number;
      accumulatedBalance: number;
      usedInMonth: number;
      sufficient: boolean;
      statusNote: string;
    };
    totalAccumulated: number;
    totalUsedInMonth: number;
    overallSufficiency: 'adequada' | 'parcial' | 'insuficiente';
  };

  // Indicator F — Orçamento
  budgetIndicator: {
    totalPlannedLimit: number;
    totalRealizedInBudgeted: number;
    categoriesWithinLimit: number;
    categoriesOverLimit: number;
    categoriesWithUnusedBalance: number;
    plannedBalance: number;
    actualAvailableBalance: number;
    plannedVsActualGap: number;
    distributionAdequate: boolean;
    distributionNote: string;
    categories: MonthlyClosingCategoryPerformance[];
  };

  // Qualitative highlights (items 10-13 of report)
  bestPerformingCategories: Array<{
    categoryName: string;
    utilizationPercent: number;
    savedAmount: number;
    note: string;
  }>;
  attentionCategories: Array<{
    categoryName: string;
    realizedAmount: number;
    plannedLimit: number;
    utilizationPercent: number;
    note: string;
  }>;
  strengths: string[];
  managementMistakes: string[];
  recommendations: string[];

  // Historical Comparison (Section 5)
  historicalComparison: {
    previousMonth: string;
    previousMonthLabel: string;
    incomeDeltaVsPrev: number;
    expenseDeltaVsPrev: number;
    incomeDeltaVsAvg3m: number;
    expenseDeltaVsAvg3m: number;
    reserveDeltaVsPrev: number;
    commitmentDeltaPp: number | null;
    trend: MonthlyClosingTrend;
    trendLabel: string;
    trendSummary: string;
    categoryEvolution: Array<{
      categoryName: string;
      monthAmount: number;
      prevMonthAmount: number;
      avg3mAmount: number;
      deltaVsAvg3mPercent: number | null;
      direction: 'subiu' | 'estavel' | 'caiu';
    }>;
  };

  // Action Plan for Next Month (Section 6)
  actionPlan: MonthlyClosingActionItem[];

  // Charts Series (Section 4)
  charts: {
    incomeVsExpense: Array<{
      month: string;
      label: string;
      receivedIncome: number;
      realizedExpenses: number;
      pendingExpenses: number;
    }>;
    budgetPlannedVsRealized: Array<{
      categoryId: string;
      categoryName: string;
      color: string;
      planned: number;
      realized: number;
      utilizationPercent: number;
    }>;
  };
}

export interface MonthlyClosingRevision {
  id: string;
  closingId: string;
  month: string;
  revisionNumber: number;
  previousClassification: MonthlyClosingClassification;
  newClassification: MonthlyClosingClassification;
  reason: string;
  revisedAt: string;
}

export interface MonthlyClosingRecord {
  id: string;
  month: string;
  monthLabel: string;
  classification: MonthlyClosingClassification;
  triggerMode: MonthlyClosingTriggerMode;
  userTimeZone: string;
  status: MonthlyClosingStatus;
  revisionCount: number;
  generatedAt: string;
  lastRevisedAt: string | null;
  hasPostClosingChanges: boolean;
  report: MonthlyClosingReport;
  originalClassification: MonthlyClosingClassification;
  revisions: MonthlyClosingRevision[];
}

export interface MonthlyClosingHistoryItem {
  id: string;
  month: string;
  monthLabel: string;
  classification: MonthlyClosingClassification;
  classificationLabel: string;
  triggerMode: MonthlyClosingTriggerMode;
  status: MonthlyClosingStatus;
  revisionCount: number;
  generatedAt: string;
  lastRevisedAt: string | null;
  receivedIncome: number;
  realizedExpenses: number;
  effectiveBalance: number;
  effectiveReserveContribution: number;
  reserveAchievedPercent: number;
  incomeCommitmentPercent: number;
  trend: MonthlyClosingTrend;
  executiveSummary: string;
  hasPendingEntries: boolean;
  hasPostClosingChanges: boolean;
}

export interface MonthlyClosingHistoryResponse {
  currentLocalMonth: string;
  previousCompletedMonth: string;
  userTimeZone: string;
  autoGeneratedMonth: string | null;
  closings: MonthlyClosingHistoryItem[];
}

export interface MonthlyClosingDetailResponse {
  month: string;
  isClosed: boolean;
  closing: MonthlyClosingRecord | null;
  preview: MonthlyClosingReport;
  hasPostClosingChanges: boolean;
  revisions: MonthlyClosingRevision[];
}


