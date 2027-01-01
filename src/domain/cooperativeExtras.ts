import {
  MemberRecord,
  NoticeCategory,
  SamityConfig,
  SamityState,
  WeeklyEntryRecord,
} from './types';
import {
  calcServiceCharge,
  computeCooperativeSummary,
  computeMemberLedger,
  computeMemberWeekStatus,
  computeWeeklyReport,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  fromBnDigits,
  getLatestShares,
  memberDocId,
  round2,
  toBnDigits,
} from './samityMath';

// ==================== NOTICE HELPERS ====================

export const NOTICE_CATEGORY_LABELS: Record<NoticeCategory, string> = {
  general: 'সাধারণ বিজ্ঞপ্তি',
  meeting: 'সভা ও মিটিং',
  holiday: 'ছুটি ও বন্ধ',
  rule: 'নিয়মাবলি পরিবর্তন',
};

// ==================== 1. RECEIPT / WHATSAPP / SMS ====================

/**
 * Normalize a Bangladesh phone number to international digits (e.g. "8801712345678")
 * suitable for `https://wa.me/<digits>?text=...`. Returns empty string if invalid.
 */
export function normalizeBdPhoneForWa(rawPhone: string): string {
  const digits = fromBnDigits(String(rawPhone || '')).replace(/\D/g, '');
  if (/^01[3-9]\d{8}$/.test(digits)) return `88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return digits;
  if (/^1[3-9]\d{8}$/.test(digits)) return `880${digits}`;
  return '';
}

/**
 * Normalize a Bangladesh phone number for `sms:<local>?body=...`.
 */
export function normalizeBdPhoneForSms(rawPhone: string): string {
  const digits = fromBnDigits(String(rawPhone || '')).replace(/\D/g, '');
  if (/^01[3-9]\d{8}$/.test(digits)) return digits;
  if (/^8801[3-9]\d{8}$/.test(digits)) return digits.slice(2);
  if (/^1[3-9]\d{8}$/.test(digits)) return `0${digits}`;
  return '';
}

export function buildWhatsAppUrl(phone: string, text: string): string {
  const waPhone = normalizeBdPhoneForWa(phone);
  const encoded = encodeURIComponent(text);
  return waPhone ? `https://wa.me/${waPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildSmsUrl(phone: string, text: string): string {
  const smsPhone = normalizeBdPhoneForSms(phone);
  const encoded = encodeURIComponent(text);
  return smsPhone ? `sms:${smsPhone}?body=${encoded}` : `sms:?body=${encoded}`;
}

export function buildMemberReceiptText({
  config,
  member,
  entries,
  iso,
}: {
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord> | undefined;
  iso: string;
}): string {
  const memberEntries = entries || {};
  const entry = memberEntries[iso] || null;
  const ledger = computeMemberLedger(member, memberEntries, config, iso);
  const bnSerial = formatWeekBnSerial(iso, config.startIso);
  const bnDate = formatIsoToBnDate(iso);

  const lines: string[] = [
    `${config.name}`,
    `${config.address}`,
    `— সাপ্তাহিক আদায় রসিদ —`,
    `তারিখ: ${bnDate} (সপ্তাহ #${bnSerial})`,
    `সদস্য: #${toBnDigits(member.code)} ${member.name}`,
  ];

  if (entry) {
    const totalPaid = round2(
      (entry.savings || 0) + (entry.loanIn || 0) + (entry.charge || 0) + (entry.fine || 0)
    );
    if (entry.savings > 0) lines.push(`সঞ্চয় জমা: ${formatBnMoney(entry.savings)}`);
    if (entry.loanIn > 0) lines.push(`ঋণ পরিশোধ: ${formatBnMoney(entry.loanIn)}`);
    if (entry.charge > 0) lines.push(`সার্ভিস চার্জ: ${formatBnMoney(entry.charge)}`);
    if (entry.fine > 0) lines.push(`জরিমানা: ${formatBnMoney(entry.fine)}`);
    if (entry.loanOut > 0) lines.push(`নতুন ঋণ গ্রহণ: ${formatBnMoney(entry.loanOut)}`);
    if (entry.withdraw > 0) lines.push(`সঞ্চয় উত্তোলন: ${formatBnMoney(entry.withdraw)}`);
    lines.push(`এই সপ্তাহে মোট জমা: ${formatBnMoney(totalPaid)}`);
    if (entry.covers && entry.covers.length > 0) {
      lines.push(`আওতাভুক্ত পূর্বের সপ্তাহ: ${toBnDigits(entry.covers.length)}টি`);
    }
    if (entry.collector) lines.push(`আদায়কারী: ${entry.collector}`);
    if (entry.note) lines.push(`নোট: ${entry.note}`);
  } else {
    lines.push(`এই সপ্তাহে কোনো জমা রেকর্ড হয়নি।`);
  }

  lines.push(`────────────────`);
  lines.push(`মোট সঞ্চয় জমা: ${formatBnMoney(ledger.totalSavings)}`);
  if (ledger.loanBalance > 0) {
    lines.push(`বর্তমান ঋণ বাকি: ${formatBnMoney(ledger.loanBalance)}`);
  }
  lines.push(`ধন্যবাদ — ${config.name}`);

  return lines.join('\n');
}

export function buildArrearsReminderText({
  config,
  member,
  entries,
  iso,
}: {
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord> | undefined;
  iso: string;
}): string {
  const status = computeMemberWeekStatus(member, entries, iso, config, iso);
  const ledger = computeMemberLedger(member, entries, config, iso);
  const bnDate = formatIsoToBnDate(iso);

  const lines: string[] = [
    `আসসালামু আলাইকুম, ${member.name} (#${toBnDigits(member.code)})`,
    `${config.name}-এর পক্ষ থেকে বিনীত অনুরোধ:`,
  ];

  const prevCount = status.unpaidPreviousWeeks.length;
  const currentDue = status.isPaid ? 0 : status.weeklyDue;
  const currentFine = status.isPaid ? 0 : status.netFine;
  const grandTotal = round2(
    status.totalPreviousSavingsDue + status.totalPreviousFineDue + currentDue + currentFine
  );

  if (prevCount > 0) {
    lines.push(
      `পূর্বের বকেয়া: ${toBnDigits(prevCount)} সপ্তাহ — সঞ্চয় ${formatBnMoney(status.totalPreviousSavingsDue)}${status.totalPreviousFineDue > 0 ? ` + জরিমানা ${formatBnMoney(status.totalPreviousFineDue)}` : ''}`
    );
  }
  if (!status.isPaid) {
    lines.push(
      `চলতি শুক্রবার (${bnDate}): সঞ্চয় ${formatBnMoney(currentDue)}${currentFine > 0 ? ` + জরিমানা ${formatBnMoney(currentFine)}` : ''}`
    );
  }
  if (grandTotal > 0) {
    lines.push(`মোট প্রদেয়: ${formatBnMoney(grandTotal)}`);
  }
  if (ledger.loanBalance > 0) {
    lines.push(`বর্তমান ঋণ বাকি: ${formatBnMoney(ledger.loanBalance)} (সাপ্তাহিক চার্জ ${formatBnMoney(status.suggestedCharge)})`);
  }
  lines.push(`আগামী শুক্রবারের সভায় অনুগ্রহ করে পরিশোধ করবেন। ধন্যবাদ!`);

  return lines.join('\n');
}

// ==================== 2. LOAN PORTFOLIO TRACKER ====================

export interface LoanPortfolioItem {
  member: MemberRecord;
  totalLoanOut: number;
  totalLoanIn: number;
  loanBalance: number;
  totalChargePaid: number;
  suggestedWeeklyCharge: number;
  firstLoanIso: string | null;
  lastLoanIso: string | null;
  lastRepaymentIso: string | null;
  weeksSinceLastActivity: number;
  repaidPercent: number;
  status: 'active' | 'cleared';
}

export interface LoanPortfolioSummary {
  items: LoanPortfolioItem[];
  activeCount: number;
  clearedCount: number;
  totalDisbursed: number;
  totalRepaid: number;
  totalOutstanding: number;
  totalChargeCollected: number;
  expectedWeeklyCharge: number;
  overdueAttentionCount: number;
}

function diffWeeksBetweenIso(olderIso: string, newerIso: string): number {
  const a = Date.parse(`${olderIso}T00:00:00Z`);
  const b = Date.parse(`${newerIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.floor((b - a) / (7 * 24 * 60 * 60 * 1000));
}

export function computeLoanPortfolio(
  state: SamityState,
  asOfIso: string
): LoanPortfolioSummary {
  const items: LoanPortfolioItem[] = [];
  let activeCount = 0;
  let clearedCount = 0;
  let totalDisbursed = 0;
  let totalRepaid = 0;
  let totalOutstanding = 0;
  let totalChargeCollected = 0;
  let expectedWeeklyCharge = 0;
  let overdueAttentionCount = 0;

  for (const m of state.members) {
    const entries = state.entriesByMember[memberDocId(m.id)] || {};
    const isos = Object.keys(entries).sort();
    let loanOut = 0;
    let loanIn = 0;
    let chargePaid = 0;
    let firstLoanIso: string | null = null;
    let lastLoanIso: string | null = null;
    let lastRepaymentIso: string | null = null;

    for (const iso of isos) {
      if (iso > asOfIso) continue;
      const r = entries[iso];
      if (!r) continue;
      if (r.loanOut > 0) {
        loanOut += r.loanOut;
        if (!firstLoanIso) firstLoanIso = iso;
        lastLoanIso = iso;
      }
      if (r.loanIn > 0) {
        loanIn += r.loanIn;
        lastRepaymentIso = iso;
      }
      if (r.charge > 0) {
        chargePaid += r.charge;
      }
    }

    if (loanOut <= 0 && loanIn <= 0) continue;

    loanOut = round2(loanOut);
    loanIn = round2(loanIn);
    chargePaid = round2(chargePaid);
    const loanBalance = round2(Math.max(0, loanOut - loanIn));
    const status: 'active' | 'cleared' = loanBalance > 0 ? 'active' : 'cleared';
    const suggestedWeeklyCharge =
      status === 'active'
        ? calcServiceCharge(loanBalance, state.config.chargePerThousand)
        : 0;
    const referenceIso = lastRepaymentIso || lastLoanIso || asOfIso;
    const weeksSinceLastActivity = status === 'active' ? diffWeeksBetweenIso(referenceIso, asOfIso) : 0;
    const repaidPercent = loanOut > 0 ? Math.min(100, Math.round((loanIn / loanOut) * 100)) : 100;

    if (status === 'active') {
      activeCount++;
      totalOutstanding += loanBalance;
      expectedWeeklyCharge += suggestedWeeklyCharge;
      if (weeksSinceLastActivity >= 4) overdueAttentionCount++;
    } else {
      clearedCount++;
    }
    totalDisbursed += loanOut;
    totalRepaid += loanIn;
    totalChargeCollected += chargePaid;

    items.push({
      member: m,
      totalLoanOut: loanOut,
      totalLoanIn: loanIn,
      loanBalance,
      totalChargePaid: chargePaid,
      suggestedWeeklyCharge,
      firstLoanIso,
      lastLoanIso,
      lastRepaymentIso,
      weeksSinceLastActivity,
      repaidPercent,
      status,
    });
  }

  items.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return b.loanBalance - a.loanBalance || b.weeksSinceLastActivity - a.weeksSinceLastActivity || a.member.id - b.member.id;
  });

  return {
    items,
    activeCount,
    clearedCount,
    totalDisbursed: round2(totalDisbursed),
    totalRepaid: round2(totalRepaid),
    totalOutstanding: round2(totalOutstanding),
    totalChargeCollected: round2(totalChargeCollected),
    expectedWeeklyCharge: round2(expectedWeeklyCharge),
    overdueAttentionCount,
  };
}

// ==================== 3. ANNUAL PROFIT & DIVIDEND CALCULATOR ====================

export interface DividendAllocationRow {
  member: MemberRecord;
  shares: number;
  sharePercent: number;
  dividendAmount: number;
  totalSavings: number;
  loanBalance: number;
}

export interface ProfitDividendReport {
  periodLabel: string;
  yearFilter: string; // 'all' or 'YYYY'
  chargeIn: number;
  fineIn: number;
  otherIncomeIn: number;
  grossIncome: number;
  expenseOut: number;
  netProfit: number;
  reservePercent: number;
  reserveAmount: number;
  distributableProfit: number;
  totalEligibleShares: number;
  profitPerShare: number;
  rows: DividendAllocationRow[];
}

export function getAvailableReportYears(state: SamityState): string[] {
  const years = new Set<string>();
  if (state.config.startIso) years.add(state.config.startIso.slice(0, 4));
  for (const mid of Object.keys(state.entriesByMember)) {
    for (const iso of Object.keys(state.entriesByMember[mid] || {})) {
      if (iso.length >= 4) years.add(iso.slice(0, 4));
    }
  }
  for (const c of state.cashEntries) {
    if (c.dateIso.length >= 4) years.add(c.dateIso.slice(0, 4));
  }
  return Array.from(years).sort();
}

export function computeProfitDividendReport(
  state: SamityState,
  yearFilter: string, // 'all' or 'YYYY'
  reservePercent: number,
  includeInactive = false
): ProfitDividendReport {
  const safeReservePct = Math.max(0, Math.min(80, Number.isFinite(reservePercent) ? reservePercent : 0));
  const matchPeriod = (iso: string) => yearFilter === 'all' || iso.startsWith(`${yearFilter}-`);

  let chargeIn = 0;
  let fineIn = 0;
  let otherIncomeIn = 0;
  let expenseOut = 0;

  const memberBalances = new Map<number, { savings: number; loan: number }>();

  for (const m of state.members) {
    const entries = state.entriesByMember[memberDocId(m.id)] || {};
    let sav = 0;
    let loanOut = 0;
    let loanIn = 0;
    for (const iso of Object.keys(entries)) {
      const r = entries[iso];
      if (!r) continue;
      sav += (r.savings || 0) - (r.withdraw || 0);
      loanOut += r.loanOut || 0;
      loanIn += r.loanIn || 0;
      if (!matchPeriod(iso)) continue;
      chargeIn += r.charge || 0;
      fineIn += r.fine || 0;
    }
    memberBalances.set(m.id, {
      savings: round2(sav),
      loan: round2(Math.max(0, loanOut - loanIn)),
    });
  }

  for (const c of state.cashEntries) {
    if (!matchPeriod(c.dateIso)) continue;
    if (c.type === 'income') otherIncomeIn += c.amount || 0;
    else expenseOut += c.amount || 0;
  }

  chargeIn = round2(chargeIn);
  fineIn = round2(fineIn);
  otherIncomeIn = round2(otherIncomeIn);
  expenseOut = round2(expenseOut);
  const grossIncome = round2(chargeIn + fineIn + otherIncomeIn);
  const netProfit = round2(grossIncome - expenseOut);
  const reserveAmount = netProfit > 0 ? round2((netProfit * safeReservePct) / 100) : 0;
  const distributableProfit = netProfit > 0 ? round2(netProfit - reserveAmount) : 0;

  const eligibleMembers = state.members.filter((m) => includeInactive || !m.inactive);
  const totalEligibleShares = eligibleMembers.reduce(
    (sum, m) => sum + getLatestShares(m.shareHistory, m.currentShares),
    0
  );
  const profitPerShare =
    totalEligibleShares > 0 && distributableProfit > 0
      ? round2(distributableProfit / totalEligibleShares)
      : 0;

  const rows: DividendAllocationRow[] = eligibleMembers
    .map((m) => {
      const shares = getLatestShares(m.shareHistory, m.currentShares);
      const sharePercent = totalEligibleShares > 0 ? (shares / totalEligibleShares) * 100 : 0;
      const dividendAmount =
        totalEligibleShares > 0 && distributableProfit > 0
          ? round2((distributableProfit * shares) / totalEligibleShares)
          : 0;
      const bal = memberBalances.get(m.id) || { savings: 0, loan: 0 };
      return {
        member: m,
        shares,
        sharePercent,
        dividendAmount,
        totalSavings: bal.savings,
        loanBalance: bal.loan,
      };
    })
    .sort((a, b) => b.shares - a.shares || a.member.id - b.member.id);

  return {
    periodLabel: yearFilter === 'all' ? 'সর্বমোট (শুরু থেকে আজ)' : `${toBnDigits(yearFilter)} সাল`,
    yearFilter,
    chargeIn,
    fineIn,
    otherIncomeIn,
    grossIncome,
    expenseOut,
    netProfit,
    reservePercent: safeReservePct,
    reserveAmount,
    distributableProfit,
    totalEligibleShares,
    profitPerShare,
    rows,
  };
}

// ==================== 4. WEEKLY CASH CLOSING SNAPSHOT ====================

export interface FridayClosingSnapshot {
  iso: string;
  bnSerial: string;
  bnDate: string;
  expectedCash: number;
  savingsIn: number;
  loanIn: number;
  chargeIn: number;
  fineIn: number;
  otherIncomeIn: number;
  loanOut: number;
  withdrawOut: number;
  expenseOut: number;
  paidCount: number;
  activeCount: number;
}

export function computeFridayClosingSnapshot(
  state: SamityState,
  iso: string
): FridayClosingSnapshot {
  const rep = computeWeeklyReport(state, iso, true);
  return {
    iso: rep.iso,
    bnSerial: rep.bnSerial,
    bnDate: rep.bnDate,
    expectedCash: rep.netCashFlow,
    savingsIn: rep.savingsIn,
    loanIn: rep.loanIn,
    chargeIn: rep.chargeIn,
    fineIn: rep.fineIn,
    otherIncomeIn: rep.otherIncomeIn,
    loanOut: rep.loanOut,
    withdrawOut: rep.withdrawOut,
    expenseOut: rep.expenseOut,
    paidCount: rep.paidCount,
    activeCount: rep.activeCount,
  };
}

// ==================== 5. RECONCILIATION AUDIT & BACKUP REMINDER ====================

export interface ReconciliationIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  actionTab: 'collection' | 'members' | 'finance' | 'settings';
  memberId?: number;
}

export interface BackupHealthStatus {
  daysSinceBackup: number | null;
  needsReminder: boolean;
  label: string;
}

export function computeBackupHealth(
  lastBackupAtMs: number | null | undefined,
  nowMs: number = Date.now(),
  warnAfterDays = 7
): BackupHealthStatus {
  if (!lastBackupAtMs || !Number.isFinite(lastBackupAtMs) || lastBackupAtMs <= 0) {
    return {
      daysSinceBackup: null,
      needsReminder: true,
      label: 'এখনো কোনো ম্যানুয়াল ব্যাকআপ নেওয়া হয়নি',
    };
  }
  const days = Math.max(0, Math.floor((nowMs - lastBackupAtMs) / (24 * 60 * 60 * 1000)));
  if (days === 0) {
    return { daysSinceBackup: 0, needsReminder: false, label: 'আজই ব্যাকআপ নেওয়া হয়েছে' };
  }
  if (days < warnAfterDays) {
    return {
      daysSinceBackup: days,
      needsReminder: false,
      label: `${toBnDigits(days)} দিন আগে ব্যাকআপ নেওয়া হয়েছে`,
    };
  }
  return {
    daysSinceBackup: days,
    needsReminder: true,
    label: `${toBnDigits(days)} দিন হয়ে গেছে, নতুন ব্যাকআপ নিন`,
  };
}

export function computeReconciliationAlerts(
  state: SamityState,
  asOfIso: string,
  lastBackupAtMs?: number | null,
  nowMs: number = Date.now()
): ReconciliationIssue[] {
  const issues: ReconciliationIssue[] = [];
  const summary = computeCooperativeSummary(state);

  // 1. Negative overall recorded cash
  if (summary.recordedCashBalance < 0) {
    issues.push({
      id: 'negative-cash',
      severity: 'error',
      title: 'রেকর্ডকৃত নগদ তহবিল ঋণাত্মক',
      detail: `বর্তমান জমা-খরচের ব্যালেন্স ${formatBnMoney(summary.recordedCashBalance)}। ঋণ বিতরণ বা পূর্বের জমা এন্ট্রি যাচাই করুন।`,
      actionTab: 'settings',
    });
  }

  // 2. Per-member anomalies
  for (const m of state.members) {
    const entries = state.entriesByMember[memberDocId(m.id)] || {};
    let savings = 0;
    let loanOut = 0;
    let loanIn = 0;
    let hasZeroSavingsPaid = false;

    for (const iso of Object.keys(entries)) {
      const r = entries[iso];
      if (!r) continue;
      savings += (r.savings || 0) - (r.withdraw || 0);
      loanOut += r.loanOut || 0;
      loanIn += r.loanIn || 0;
      if (r.paid && (r.savings || 0) <= 0 && (!r.covers || r.covers.length === 0)) {
        hasZeroSavingsPaid = true;
      }
    }

    if (savings < 0) {
      issues.push({
        id: `neg-sav-${m.id}`,
        severity: 'error',
        title: `#${toBnDigits(m.code)} ${m.name}-এর সঞ্চয় ঋণাত্মক`,
        detail: `মোট উত্তোলন জমার চেয়ে বেশি (${formatBnMoney(round2(savings))})। পাসবই যাচাই করুন।`,
        actionTab: 'members',
        memberId: m.id,
      });
    }

    if (loanIn > loanOut + 0.01) {
      issues.push({
        id: `overpay-loan-${m.id}`,
        severity: 'warning',
        title: `#${toBnDigits(m.code)} ${m.name}-এর ঋণ পরিশোধ বেশি`,
        detail: `গৃহীত ঋণ ${formatBnMoney(round2(loanOut))}, কিন্তু পরিশোধ দেখানো আছে ${formatBnMoney(round2(loanIn))}।`,
        actionTab: 'finance',
        memberId: m.id,
      });
    }

    if (hasZeroSavingsPaid) {
      issues.push({
        id: `zero-paid-${m.id}`,
        severity: 'warning',
        title: `#${toBnDigits(m.code)} ${m.name}-এর টিক দেওয়া সপ্তাহে ৳০ সঞ্চয়`,
        detail: 'আদায় টিক দেওয়া আছে কিন্তু সঞ্চয়ের পরিমাণ শূন্য লেখা হয়েছে।',
        actionTab: 'members',
        memberId: m.id,
      });
    }

    if (!m.inactive && (!m.shareHistory || m.shareHistory.length === 0)) {
      issues.push({
        id: `no-share-hist-${m.id}`,
        severity: 'warning',
        title: `#${toBnDigits(m.code)} ${m.name}-এর শেয়ার ইতিহাস নেই`,
        detail: 'সঠিক হিসাবের জন্য সদস্যের প্রাথমিক শেয়ার নির্ধারণ করুন।',
        actionTab: 'members',
        memberId: m.id,
      });
    }
  }

  // 3. Stale active loans (>= 4 weeks with no repayment)
  const loans = computeLoanPortfolio(state, asOfIso);
  if (loans.overdueAttentionCount > 0) {
    issues.push({
      id: 'stale-loans',
      severity: 'warning',
      title: `${toBnDigits(loans.overdueAttentionCount)} জন ঋণগ্রহীতার ৪+ সপ্তাহ কিস্তি আসেনি`,
      detail: 'ঋণ তালিকা খুলে তাদের সর্বশেষ কিস্তির তারিখ ও বকেয়া যাচাই করুন।',
      actionTab: 'finance',
    });
  }

  // 4. Backup reminder
  const backup = computeBackupHealth(lastBackupAtMs, nowMs, 7);
  if (backup.needsReminder) {
    issues.push({
      id: 'backup-reminder',
      severity: 'info',
      title: 'ব্যাকআপ রিমাইন্ডার',
      detail: `${backup.label}। সেটিংস থেকে JSON ডাউনলোড বা Google Drive-এ সংরক্ষণ করুন।`,
      actionTab: 'settings',
    });
  }

  // 5. Missing phone numbers summary (helpful for WhatsApp/SMS receipts!)
  const missingPhoneCount = state.members.filter((m) => !m.inactive && !m.phone?.trim()).length;
  if (missingPhoneCount > 0 && state.members.length > 0) {
    issues.push({
      id: 'missing-phones',
      severity: 'info',
      title: `${toBnDigits(missingPhoneCount)} জন সক্রিয় সদস্যের মোবাইল নম্বর নেই`,
      detail: 'হোয়াটসঅ্যাপ বা এসএমএস রসিদ পাঠাতে তাদের মোবাইল নম্বর যোগ করুন।',
      actionTab: 'members',
    });
  }

  return issues;
}
