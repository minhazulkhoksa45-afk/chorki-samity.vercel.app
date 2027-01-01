export const OFFICER_ROLES = [
  'সভাপতি',
  'সাধারণ সম্পাদক',
  'ক্যাশিয়ার',
  'কোষাধ্যক্ষ',
] as const;

export type OfficerRole = (typeof OFFICER_ROLES)[number];

export type UserAccessRole = 'admin' | 'officer' | 'member' | 'none';

export interface ShareHistoryEntry {
  effectiveFrom: string; // YYYY-MM-DD (Friday ISO)
  shares: number;
  note: string;
}

export interface RateHistoryEntry {
  effectiveFrom: string; // YYYY-MM-DD
  value: number;
  note: string;
}

export interface SamityConfig {
  name: string;
  address: string;
  established: string;
  sharePrice: number;
  maxShares: number;
  finePerWeek: number;
  chargePerThousand: number;
  startIso: string; // YYYY-MM-DD
  sharePriceHistory?: RateHistoryEntry[];
  fineHistory?: RateHistoryEntry[];
  autoLockOnComplete?: boolean;
}

export interface OfficerRecord {
  email: string;
  name: string;
  role: OfficerRole;
  active: boolean;
}

export interface AccessRequestRecord {
  uid: string;
  loginId: string; // normalized BD phone (01XXXXXXXXX) or lowercase email
  loginType: 'phone' | 'email';
  authEmail: string; // real email or synthetic phone.<digits>@chorki.samity.local
  requestedName: string;
  createdAtMs: number;
}

export interface UidAccessRecord {
  uid: string;
  loginId: string;
  loginType: 'phone' | 'email';
  role: 'officer' | 'member';
  displayName: string;
  officerRole?: OfficerRole;
  memberId?: string;
  memberName?: string;
  active: boolean;
  updatedAtMs: number;
}

export interface MemberRecord {
  id: number;
  code: string;
  name: string;
  guardian: string;
  phone: string;
  address: string;
  linkedEmail: string;
  joinedIso: string;
  currentShares: number;
  shareHistory: ShareHistoryEntry[];
  ledgerPage?: string;
  inactive: boolean;
}

export interface WeeklyEntryRecord {
  iso: string;
  savings: number;
  withdraw: number;
  loanOut: number;
  loanIn: number;
  charge: number;
  fine: number;
  arrearsFine?: number;
  fineWaived: boolean;
  waivedAmount: number;
  waiveNote: string;
  paid: boolean;
  covers: string[];
  collector: string;
  note: string;
  updatedAtMs?: number;
}

export interface CashEntryRecord {
  id: string;
  type: 'expense' | 'income';
  title: string;
  amount: number;
  dateIso: string;
  collector: string;
  note: string;
}

export interface AuditLogRecord {
  id: string;
  who: string;
  whoEmail: string;
  action: string;
  detail: string;
  createdAtMs: number;
}

export interface FridayInfo {
  idx: number;
  serial: number;
  bnSerial: string;
  iso: string;
  bnDate: string;
  monthKey: string;
  monthLabel: string;
}

export interface MemberWeekStatus {
  iso: string;
  entry: WeeklyEntryRecord | null;
  sharesOnWeek: number;
  weeklyDue: number;
  loanBalanceBefore: number;
  suggestedCharge: number;
  isPaidSelf: boolean;
  coveredByIso: string | null;
  isPaid: boolean;
  baseFine: number;
  waivedAmount: number;
  netFine: number;
  arrearsFinePaid?: number;
  fineWaived: boolean;
  waiveNote: string;
  unpaidPreviousWeeks: UnpaidWeekBreakdown[];
  totalPreviousSavingsDue: number;
  totalPreviousFineDue: number;
  totalThisWeekCashDue: number;
  isJoiningWeek?: boolean;
  preJoiningWeeksCount?: number;
  preJoiningSavingsDue?: number;
}

export interface UnpaidWeekBreakdown {
  iso: string;
  bnSerial: string;
  bnDate: string;
  sharesOnWeek: number;
  savingsDue: number;
  baseFine: number;
  waivedAmount: number;
  netFine: number;
  fineWaived: boolean;
  waiveNote: string;
  isPreJoining?: boolean;
}

export interface MemberLedgerRow {
  iso: string;
  serial: number;
  bnSerial: string;
  bnDate: string;
  monthKey: string;
  sharesOnWeek: number;
  weeklyDue: number;
  savings: number;
  withdraw: number;
  loanOut: number;
  loanIn: number;
  charge: number;
  fine: number;
  waivedAmount: number;
  fineWaived: boolean;
  waiveNote: string;
  paid: boolean;
  coveredByIso: string | null;
  cumSavings: number;
  loanBalance: number;
  cumCharge: number;
  cumFine: number;
  suggestedCharge: number;
  collector: string;
  note: string;
  hasEntry: boolean;
}

export interface MemberLedgerSummary {
  rows: MemberLedgerRow[];
  totalSavings: number;
  totalWithdraw: number;
  totalSavingsIn: number;
  totalLoanOut: number;
  totalLoanIn: number;
  loanBalance: number;
  totalCharge: number;
  totalFine: number;
  totalWaived: number;
  paidWeeksCount: number;
}

export const NOTICE_CATEGORIES = ['general', 'meeting', 'holiday', 'rule'] as const;
export type NoticeCategory = (typeof NOTICE_CATEGORIES)[number];

export interface NoticeRecord {
  id: string;
  title: string;
  body: string;
  category: NoticeCategory;
  pinned: boolean;
  dateIso: string; // YYYY-MM-DD
  authorName: string;
  createdAtMs: number;
  updatedAtMs?: number;
}

export interface WeekClosingRecord {
  iso: string; // YYYY-MM-DD (Friday)
  expectedCash: number;
  countedCash: number;
  diff: number;
  note: string;
  locked: boolean;
  closedBy: string;
  closedAtMs: number;
}

export interface SamityState {
  config: SamityConfig;
  officers: OfficerRecord[];
  members: MemberRecord[];
  entriesByMember: Record<string, Record<string, WeeklyEntryRecord>>;
  cashEntries: CashEntryRecord[];
  auditLogs: AuditLogRecord[];
  notices?: NoticeRecord[];
  weekClosings?: Record<string, WeekClosingRecord>;
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'minhazulkhoksa45@gmail.com';
export const DEFAULT_SAMITY_ADDRESS = 'কমলাপুর, খোকসা, কুষ্টিয়া';

export const DEFAULT_CONFIG: SamityConfig = {
  name: 'চরকী সঞ্চয় সমিতি',
  address: DEFAULT_SAMITY_ADDRESS,
  established: '২০২৩ খ্রি. সন',
  sharePrice: 100,
  maxShares: 25,
  finePerWeek: 10,
  chargePerThousand: 5,
  startIso: '2026-11-20',
};

// Schema limits synced verbatim with firebase-blueprint.json & firestore.rules
export const SCHEMA_LIMITS = {
  NAME_MAX: 120,
  ADDRESS_MAX: 200,
  PHONE_MAX: 30,
  EMAIL_MAX: 160,
  NOTE_MAX: 240,
  WAIVE_NOTE_MAX: 200,
  SHARE_HISTORY_MAX: 30,
  RATE_HISTORY_MAX: 30,
  COVERS_MAX: 60,
  LEDGER_PAGE_MAX: 40,
  MAX_SHARES_HARD: 500,
  MAX_AMOUNT: 100000000,
  NOTICE_TITLE_MAX: 140,
  NOTICE_BODY_MAX: 1000,
  CLOSING_NOTE_MAX: 240,
} as const;
