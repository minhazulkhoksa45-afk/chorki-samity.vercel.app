import {
  CashEntryRecord,
  DEFAULT_CONFIG,
  DEFAULT_SAMITY_ADDRESS,
  FridayInfo,
  MemberLedgerRow,
  MemberLedgerSummary,
  MemberRecord,
  MemberWeekStatus,
  RateHistoryEntry,
  SamityConfig,
  SamityState,
  SCHEMA_LIMITS,
  ShareHistoryEntry,
  UnpaidWeekBreakdown,
  WeeklyEntryRecord,
} from './types';

export const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
export const BN_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

export function toBnDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
}

export function fromBnDigits(input: string | number): string {
  return String(input).replace(/[০-৯]/g, (d) => {
    const idx = BN_DIGITS.indexOf(d);
    return idx >= 0 ? String(idx) : d;
  });
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function round2(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function clampNonNeg(val: unknown): number {
  const n = Number(fromBnDigits(String(val ?? '0')).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(SCHEMA_LIMITS.MAX_AMOUNT, round2(n));
}

export function clampShares(val: unknown, maxAllowed = 25): number {
  const raw = Math.round(Number(fromBnDigits(String(val ?? '1'))) || 1);
  const ceiling = Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, maxAllowed));
  return Math.max(1, Math.min(ceiling, raw));
}

export function isValidIso(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  return trimmed === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function normalizeBdPhoneDigits(phone: string): string {
  let cleaned = fromBnDigits(String(phone || '')).replace(/[\s\-()+]/g, '');
  if (cleaned.startsWith('8801') && cleaned.length === 13) {
    cleaned = cleaned.slice(2);
  }
  return cleaned;
}

export function isValidBdPhone(phone: string): boolean {
  return /^01[3-9]\d{8}$/.test(normalizeBdPhoneDigits(phone));
}

/** Matches Firestore security rule emailToKey() verbatim */
export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export const PHONE_AUTH_DOMAIN = 'chorki.samity.local';

export interface NormalizedLoginId {
  loginType: 'phone' | 'email';
  loginId: string; // e.g. '01712345678' or 'user@gmail.com'
  authEmail: string; // e.g. 'phone.01712345678@chorki.samity.local' or 'user@gmail.com'
}

/**
 * Normalize either a Bangladeshi mobile number (01XXXXXXXXX, Bengali or English digits)
 * or a standard email address for Firebase Authentication.
 */
export function normalizeLoginIdentifier(raw: string): NormalizedLoginId {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('মোবাইল নাম্বার অথবা ইমেইল লিখুন।');
  }

  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      throw new Error('সঠিক ইমেইল ঠিকানা লিখুন।');
    }
    return { loginType: 'email', loginId: email, authEmail: email };
  }

  let digits = fromBnDigits(trimmed).replace(/[\s\-()+]/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    digits = digits.slice(2);
  }
  if (!/^01[3-9]\d{8}$/.test(digits)) {
    throw new Error('সঠিক ১১ সংখ্যার মোবাইল নাম্বার (যেমন 017XXXXXXXX) অথবা ইমেইল লিখুন।');
  }

  return {
    loginType: 'phone',
    loginId: digits,
    authEmail: `phone.${digits}@${PHONE_AUTH_DOMAIN}`,
  };
}

export function memberDocId(id: number): string {
  return `m${String(Math.round(id)).padStart(3, '0')}`;
}

export function formatBnMoney(amount: number): string {
  const val = round2(amount);
  const neg = val < 0;
  const abs = Math.abs(val);
  const parts = (Number.isInteger(abs) ? String(abs) : abs.toFixed(2)).split('.');
  let ip = parts[0];
  if (ip.length > 3) {
    const last3 = ip.slice(-3);
    const rest = ip.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    ip = `${rest},${last3}`;
  }
  const numStr = parts.length > 1 ? `${ip}.${parts[1]}` : ip;
  return `${neg ? '-৳' : '৳'}${toBnDigits(numStr)}`;
}

export function formatIsoToBnDate(iso: string): string {
  if (!isValidIso(iso)) return iso;
  const [y, m, d] = iso.split('-');
  return toBnDigits(`${d}/${m}/${y}`);
}

export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function calcServiceCharge(loanBalance: number, chargePerThousand = 5): number {
  const bal = Math.max(0, Number(loanBalance) || 0);
  const rate = Math.max(0, Number(chargePerThousand) || 0);
  return round2((bal / 1000) * rate);
}

/** Build Friday calendar from Nov 2026 to Dec 2029 */
export function buildFridayCalendar(
  startYear = 2026,
  startMonthIdx = 10,
  endYear = 2029,
  endMonthIdx = 11
): { fridays: FridayInfo[]; byIso: Record<string, FridayInfo>; months: { key: string; label: string }[] } {
  const fridays: FridayInfo[] = [];
  const byIso: Record<string, FridayInfo> = {};
  const months: { key: string; label: string }[] = [];
  const seenMonths: Record<string, boolean> = {};

  const cur = new Date(startYear, startMonthIdx, 1);
  const end = new Date(endYear, endMonthIdx + 1, 0);
  let serial = 1;

  while (cur <= end) {
    if (cur.getDay() === 5) {
      const y = cur.getFullYear();
      const m = cur.getMonth();
      const d = cur.getDate();
      const iso = `${y}-${pad2(m + 1)}-${pad2(d)}`;
      const monthKey = `${y}-${pad2(m + 1)}`;
      const monthLabel = `${BN_MONTHS[m]} ${toBnDigits(y)}`;
      const info: FridayInfo = {
        idx: serial - 1,
        serial,
        bnSerial: toBnDigits(pad2(serial)),
        iso,
        bnDate: toBnDigits(`${pad2(d)}/${pad2(m + 1)}/${y}`),
        monthKey,
        monthLabel,
      };
      fridays.push(info);
      byIso[iso] = info;
      if (!seenMonths[monthKey]) {
        seenMonths[monthKey] = true;
        months.push({ key: monthKey, label: monthLabel });
      }
      serial++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return { fridays, byIso, months };
}

export const CALENDAR = buildFridayCalendar(
  2026,
  10,
  Math.max(2035, new Date().getFullYear() + 5),
  11
);
export const ALL_FRIDAYS = CALENDAR.fridays;
export const FRI_BY_ISO = CALENDAR.byIso;
export const MONTH_LIST = CALENDAR.months;

export function latestFridayIso(referenceIso?: string): string {
  const ref = referenceIso && isValidIso(referenceIso) ? referenceIso : todayIso();
  let best = ALL_FRIDAYS[0].iso;
  for (const f of ALL_FRIDAYS) {
    if (f.iso <= ref) best = f.iso;
    else break;
  }
  return best;
}

/**
 * Return a compact window of Fridays for dropdown selectors (instead of all 478+ options through 2035),
 * always including startIso and selectedIso so active selections never disappear.
 */
export function getVisibleFridayOptions(
  startIso?: string,
  selectedIso?: string,
  futureWeeks = 26
): FridayInfo[] {
  const now = new Date();
  const futureDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + futureWeeks * 7);
  let maxIso = `${futureDate.getFullYear()}-${pad2(futureDate.getMonth() + 1)}-${pad2(futureDate.getDate())}`;
  if (selectedIso && isValidIso(selectedIso) && selectedIso > maxIso) {
    maxIso = selectedIso;
  }
  const minIso = startIso && isValidIso(startIso) ? startIso : ALL_FRIDAYS[0].iso;
  const effectiveMin = selectedIso && isValidIso(selectedIso) && selectedIso < minIso ? selectedIso : minIso;
  const sliced = ALL_FRIDAYS.filter((f) => f.iso >= effectiveMin && f.iso <= maxIso);
  return sliced.length > 0 ? sliced : ALL_FRIDAYS.slice(0, 52);
}

/**
 * 1-based week number relative to the samity's configured startIso Friday.
 * Returns <= 0 for Fridays before startIso.
 */
export function getWeekSerialForStart(iso: string, startIso?: string): number {
  const fri = FRI_BY_ISO[iso];
  if (!fri) return 1;
  if (!startIso || !isValidIso(startIso)) return fri.serial;
  const startFri = FRI_BY_ISO[startIso];
  if (!startFri) return fri.serial;
  return fri.idx - startFri.idx + 1;
}

export function formatWeekBnSerial(iso: string, startIso?: string): string {
  const serial = getWeekSerialForStart(iso, startIso);
  if (serial < 1) return '—';
  return toBnDigits(pad2(serial));
}

/**
 * Effective-dated share lookup:
 * Changing shares from a future Friday ONLY affects that Friday and later weeks,
 * never corrupting historical dues!
 */
export function sortShareHistory(history: ShareHistoryEntry[]): ShareHistoryEntry[] {
  return [...history].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

export function getSharesForWeek(member: MemberRecord, iso: string): number {
  const history = member.shareHistory && member.shareHistory.length > 0
    ? sortShareHistory(member.shareHistory)
    : [{ effectiveFrom: member.joinedIso || '2026-11-06', shares: member.currentShares || 1, note: 'প্রাথমিক শেয়ার' }];

  let effective = history[0].shares;
  for (const item of history) {
    if (item.effectiveFrom <= iso) {
      effective = item.shares;
    } else {
      break;
    }
  }
  return Math.max(1, effective);
}

/** Add or replace an effective-dated share change on a member */
export function upsertShareHistory(
  member: MemberRecord,
  effectiveFrom: string,
  newShares: number,
  note: string,
  maxShares = 25
): ShareHistoryEntry[] {
  const safeShares = clampShares(newShares, maxShares);
  const existing = member.shareHistory ? [...member.shareHistory] : [];
  const prevSameDate = existing.find((h) => h.effectiveFrom === effectiveFrom);
  let safeNote = String(note || 'শেয়ার পরিবর্তন').trim().slice(0, SCHEMA_LIMITS.NAME_MAX);
  // Preserve ledger page note prefix if replacing an entry that stored it
  if (prevSameDate && /খতিয়ান পৃষ্ঠা/.test(prevSameDate.note || '') && !/খতিয়ান পৃষ্ঠা/.test(safeNote)) {
    const pagePart = prevSameDate.note.split('·')[0].trim();
    safeNote = `${pagePart} · ${safeNote}`.slice(0, SCHEMA_LIMITS.NAME_MAX);
  }
  const filtered = existing.filter((h) => h.effectiveFrom !== effectiveFrom);
  filtered.push({ effectiveFrom, shares: safeShares, note: safeNote });
  const sorted = sortShareHistory(filtered);
  return sorted.slice(-SCHEMA_LIMITS.SHARE_HISTORY_MAX);
}

export function getLatestShares(history: ShareHistoryEntry[], fallback = 1): number {
  if (!history || history.length === 0) return fallback;
  const sorted = sortShareHistory(history);
  return sorted[sorted.length - 1].shares;
}

/**
 * Edit an existing share-history entry (effective date, share count, and/or note).
 * Preserves any "খতিয়ান পৃষ্ঠা ..." note prefix stored on the original entry.
 */
export function updateShareHistoryEntry(
  member: MemberRecord,
  originalEffectiveFrom: string,
  nextEffectiveFrom: string,
  nextShares: number,
  nextNote: string,
  maxShares = 25
): ShareHistoryEntry[] {
  const safeShares = clampShares(nextShares, maxShares);
  const existing = member.shareHistory ? [...member.shareHistory] : [];
  const orig = existing.find((h) => h.effectiveFrom === originalEffectiveFrom);
  let safeNote = String(nextNote || 'শেয়ার পরিবর্তন').trim().slice(0, SCHEMA_LIMITS.NAME_MAX);
  if (orig && /খতিয়ান পৃষ্ঠা/.test(orig.note || '') && !/খতিয়ান পৃষ্ঠা/.test(safeNote)) {
    const pagePart = orig.note.split('·')[0].trim();
    safeNote = `${pagePart} · ${safeNote}`.slice(0, SCHEMA_LIMITS.NAME_MAX);
  }
  const prevTarget =
    originalEffectiveFrom !== nextEffectiveFrom
      ? existing.find((h) => h.effectiveFrom === nextEffectiveFrom)
      : null;
  if (prevTarget && /খতিয়ান পৃষ্ঠা/.test(prevTarget.note || '') && !/খতিয়ান পৃষ্ঠা/.test(safeNote)) {
    const pagePart = prevTarget.note.split('·')[0].trim();
    safeNote = `${pagePart} · ${safeNote}`.slice(0, SCHEMA_LIMITS.NAME_MAX);
  }
  const filtered = existing.filter(
    (h) => h.effectiveFrom !== originalEffectiveFrom && h.effectiveFrom !== nextEffectiveFrom
  );
  filtered.push({ effectiveFrom: nextEffectiveFrom, shares: safeShares, note: safeNote });
  return sortShareHistory(filtered).slice(-SCHEMA_LIMITS.SHARE_HISTORY_MAX);
}

/**
 * Delete a mistaken share-history entry by its effectiveFrom Friday.
 * Always keeps at least 1 baseline entry so a member never loses share history.
 */
export function removeShareHistoryEntry(
  member: MemberRecord,
  effectiveFrom: string
): ShareHistoryEntry[] {
  const existing = sortShareHistory(member.shareHistory || []);
  if (existing.length <= 1) {
    throw new Error('অন্তত একটি প্রাথমিক শেয়ার এন্ট্রি অবশ্যই থাকতে হবে। এটি মুছতে পারবেন না, তবে সম্পাদনা করতে পারবেন।');
  }
  const target = existing.find((h) => h.effectiveFrom === effectiveFrom);
  const remaining = existing.filter((h) => h.effectiveFrom !== effectiveFrom);
  if (remaining.length === 0) {
    throw new Error('অন্তত একটি প্রাথমিক শেয়ার এন্ট্রি অবশ্যই থাকতে হবে।');
  }
  // If deleting an entry that carried the ledger page prefix, keep it on the first remaining entry
  if (target && /খতিয়ান পৃষ্ঠা/.test(target.note || '')) {
    const pagePart = target.note.split('·')[0].trim();
    if (!/খতিয়ান পৃষ্ঠা/.test(remaining[0].note || '')) {
      remaining[0] = {
        ...remaining[0],
        note: `${pagePart}${remaining[0].note ? ` · ${remaining[0].note}` : ''}`.slice(0, SCHEMA_LIMITS.NAME_MAX),
      };
    }
  }
  return remaining;
}

/**
 * Whether a member belongs in the collection list / weekly report on a given Friday.
 * Members only appear starting from their joining date (joinedIso).
 */
export function isMemberActiveForWeek(
  member: MemberRecord,
  iso: string,
  configStartIso?: string
): boolean {
  if (member.inactive) return false;
  const effectiveJoin =
    member.joinedIso && isValidIso(member.joinedIso) && (!configStartIso || member.joinedIso > configStartIso)
      ? member.joinedIso
      : configStartIso || '';
  return !effectiveJoin || iso >= effectiveJoin;
}

/**
 * Pick the smartest default Friday to start retroactive share catch-up calculations.
 * Starts from samity startIso (even for mid-cycle joiners, so extra shares always cover
 * every week since the samity began). If the member already had an earlier share change
 * before `targetIso`, default to that date (so chained increases 3->4->6 never double-count).
 */
export function getSmartCatchUpFromIso(
  member: MemberRecord,
  targetIso: string,
  configStartIso: string,
  excludeEffectiveFrom?: string | null
): string {
  const minIso = configStartIso;
  // Skip the initial baseline entry (index 0) so mid-cycle members still catch up from samity startIso
  const priorChanges = sortShareHistory(member.shareHistory || [])
    .slice(1)
    .filter((h) => h.effectiveFrom < targetIso && h.effectiveFrom !== excludeEffectiveFrom);
  if (priorChanges.length > 0) {
    const latestPrior = priorChanges[priorChanges.length - 1].effectiveFrom;
    return latestPrior > minIso ? latestPrior : minIso;
  }
  return minIso;
}

export interface ShareCatchUpWeek {
  iso: string;
  bnSerial: string;
  bnDate: string;
  sharePrice: number;
  previousDue: number;
  newDue: number;
  diffAmount: number;
  recordedSavings: number;
  shortfallAtNewRate: number;
  isPaid: boolean;
  coveredByIso: string | null;
}

export interface ShareChangeCatchUpResult {
  fromIso: string;
  paymentIso: string;
  previousShares: number;
  newShares: number;
  extraShares: number;
  pastWeeks: ShareCatchUpWeek[];
  pastWeeksCount: number;
  unpaidPastWeeksCount: number;
  unpaidPastIsos: string[];
  unpaidPastBaseTotal: number;
  alreadyPaidPastSavings: number;
  catchUpTotal: number; // pure diff (extraShares * price) across past weeks
  pastShortfallTotal: number; // includes unpaid base savings + share increase diff
  paymentWeekSharePrice: number;
  paymentWeekBaseDue: number;
  paymentWeekExtraDue: number;
  paymentWeekNewDue: number;
  existingSavingsOnPaymentDay: number;
  suggestedTotalWithNewRate: number; // pure diff + payment week new rate
  suggestedTotalWithBaseOnly: number; // pure diff + payment week old rate
  suggestedFullArrearsTotal: number; // full shortfall (unpaid past base + diff) + payment week new rate
}

/**
 * Pure calculator for retroactive share-increase catch-up savings.
 * Correctly accounts for:
 *  - Paid past weeks (only extra-share difference is due)
 *  - Unpaid past weeks (tracks unpaid base + extra difference + unpaidPastIsos for `covers`)
 *  - Historical share prices per week
 * Example (Fariha): started 20/11/2026 with 5 shares, increases to 8 (+3) and pays on 25/12/2026:
 *   - 5 past weeks (20/11..18/12) x 3 extra shares x 100 = 1,500
 *   - 25/12 base (5 x 100) = 500, extra (3 x 100) = 300, new week total = 800
 *   - Total with new rate on 25/12 = 2,300 (or base + catch-up = 2,000)
 */
export function computeShareChangeCatchUp(
  member: MemberRecord,
  memberEntries: Record<string, WeeklyEntryRecord>,
  config: SamityConfig,
  fromIso: string,
  paymentIso: string,
  previousShares: number,
  newShares: number
): ShareChangeCatchUpResult {
  const minIso = config.startIso;
  const safeFrom = fromIso && isValidIso(fromIso) ? fromIso : minIso;
  const effectiveFrom = safeFrom > minIso ? safeFrom : minIso;
  const extraShares = Math.round(newShares - previousShares);
  const paidMap = buildMemberPaidMap(memberEntries);

  const pastWeeks: ShareCatchUpWeek[] = [];
  const unpaidPastIsos: string[] = [];
  let catchUpTotal = 0;
  let unpaidPastBaseTotal = 0;
  let alreadyPaidPastSavings = 0;
  let pastExpectedAtNewRate = 0;

  for (const f of ALL_FRIDAYS) {
    if (f.iso < effectiveFrom) continue;
    if (f.iso >= paymentIso) break;
    const sharePrice = getSharePriceForWeek(config, f.iso);
    const previousDue = round2(previousShares * sharePrice);
    const newDue = round2(newShares * sharePrice);
    const diffAmount = round2(extraShares * sharePrice);
    const entry = memberEntries[f.iso] || null;
    const recordedSavings = round2(entry?.savings || 0);
    const isPaidSelf = !!(entry && entry.paid);
    const coveredByIso =
      !isPaidSelf && paidMap[f.iso] && paidMap[f.iso] !== 'self' ? paidMap[f.iso] : null;
    const isPaid = isPaidSelf || !!coveredByIso;

    if (!isPaid) {
      unpaidPastIsos.push(f.iso);
      unpaidPastBaseTotal = round2(unpaidPastBaseTotal + previousDue);
    }

    const shortfallAtNewRate = coveredByIso
      ? diffAmount
      : round2(Math.max(0, newDue - recordedSavings));

    pastWeeks.push({
      iso: f.iso,
      bnSerial: formatWeekBnSerial(f.iso, config.startIso),
      bnDate: f.bnDate,
      sharePrice,
      previousDue,
      newDue,
      diffAmount,
      recordedSavings,
      shortfallAtNewRate,
      isPaid,
      coveredByIso,
    });

    catchUpTotal = round2(catchUpTotal + diffAmount);
    pastExpectedAtNewRate = round2(pastExpectedAtNewRate + newDue);
    if (!coveredByIso) {
      alreadyPaidPastSavings = round2(alreadyPaidPastSavings + recordedSavings);
    } else if (coveredByIso < effectiveFrom || coveredByIso >= paymentIso) {
      // Only credit previousDue when the covering payment lies outside [effectiveFrom, paymentIso),
      // otherwise its full savings (own + covered weeks) was already counted on the covering Friday!
      alreadyPaidPastSavings = round2(alreadyPaidPastSavings + previousDue);
    }
  }

  const pastShortfallTotal =
    unpaidPastIsos.length > 0
      ? round2(Math.max(catchUpTotal, pastExpectedAtNewRate - alreadyPaidPastSavings))
      : round2(Math.max(0, pastExpectedAtNewRate - alreadyPaidPastSavings));

  const paymentWeekSharePrice = getSharePriceForWeek(config, paymentIso);
  const paymentWeekBaseDue = round2(previousShares * paymentWeekSharePrice);
  const paymentWeekExtraDue = round2(extraShares * paymentWeekSharePrice);
  const paymentWeekNewDue = round2(newShares * paymentWeekSharePrice);
  const existingSavingsOnPaymentDay = round2(memberEntries[paymentIso]?.savings || 0);

  return {
    fromIso: effectiveFrom,
    paymentIso,
    previousShares,
    newShares,
    extraShares,
    pastWeeks,
    pastWeeksCount: pastWeeks.length,
    unpaidPastWeeksCount: unpaidPastIsos.length,
    unpaidPastIsos,
    unpaidPastBaseTotal,
    alreadyPaidPastSavings,
    catchUpTotal,
    pastShortfallTotal,
    paymentWeekSharePrice,
    paymentWeekBaseDue,
    paymentWeekExtraDue,
    paymentWeekNewDue,
    existingSavingsOnPaymentDay,
    suggestedTotalWithNewRate: round2(catchUpTotal + paymentWeekNewDue),
    suggestedTotalWithBaseOnly: round2(catchUpTotal + paymentWeekBaseDue),
    suggestedFullArrearsTotal: round2(pastShortfallTotal + paymentWeekNewDue),
  };
}

export interface ShareDeleteImpact {
  hasEntryOnDate: boolean;
  entrySavings: number;
  looksLikeShareAdjustment: boolean;
  revertedDue: number;
  coversCount: number;
  revertedEntry: WeeklyEntryRecord | null;
}

/**
 * Inspect whether deleting a mistaken share-history entry leaves behind a linked catch-up
 * savings entry on that same Friday, and compute the clean reverted entry if the user chooses
 * to undo both together.
 */
export function computeShareHistoryDeletePreview(
  member: MemberRecord,
  memberEntries: Record<string, WeeklyEntryRecord>,
  config: SamityConfig,
  targetIso: string
): ShareDeleteImpact {
  const entry = memberEntries[targetIso] || null;
  const remaining = sortShareHistory(member.shareHistory || []).filter(
    (h) => h.effectiveFrom !== targetIso
  );
  const revertedMember: MemberRecord = {
    ...member,
    shareHistory: remaining.length > 0 ? remaining : member.shareHistory,
  };
  const revertedShares = getSharesForWeek(revertedMember, targetIso);
  const revertedDue = round2(revertedShares * getSharePriceForWeek(config, targetIso));

  if (!entry) {
    return {
      hasEntryOnDate: false,
      entrySavings: 0,
      looksLikeShareAdjustment: false,
      revertedDue,
      coversCount: 0,
      revertedEntry: null,
    };
  }

  const coversCount = Array.isArray(entry.covers) ? entry.covers.length : 0;
  const looksLikeShareAdjustment =
    /শেয়ার\s/.test(entry.note || '') ||
    /→/.test(entry.note || '') ||
    entry.savings > revertedDue ||
    coversCount > 0;

  const cleanedNote = (entry.note || '')
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part && !/^শেয়ার\s/.test(part) && !part.includes('→'))
    .join(' | ')
    .slice(0, SCHEMA_LIMITS.NOTE_MAX);

  const revertedEntry: WeeklyEntryRecord = {
    ...entry,
    savings: entry.paid ? revertedDue : 0,
    covers: [],
    arrearsFine: 0,
    note: cleanedNote,
  };

  return {
    hasEntryOnDate: true,
    entrySavings: round2(entry.savings || 0),
    looksLikeShareAdjustment,
    revertedDue,
    coversCount,
    revertedEntry,
  };
}

export function sortRateHistory(history: RateHistoryEntry[]): RateHistoryEntry[] {
  return [...history].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

function getRateForWeek(
  history: RateHistoryEntry[] | undefined,
  fallbackValue: number,
  iso: string
): number {
  if (!history || history.length === 0) return round2(Math.max(0, fallbackValue));
  const sorted = sortRateHistory(history);
  let effective = sorted[0].value;
  for (const item of sorted) {
    if (item.effectiveFrom <= iso) {
      effective = item.value;
    } else {
      break;
    }
  }
  return round2(Math.max(0, effective));
}

export function getSharePriceForWeek(config: SamityConfig, iso: string): number {
  return getRateForWeek(config.sharePriceHistory, config.sharePrice, iso);
}

export function getFineForWeek(config: SamityConfig, iso: string): number {
  return getRateForWeek(config.fineHistory, config.finePerWeek, iso);
}

export function upsertRateHistory(
  existing: RateHistoryEntry[] | undefined,
  previousDefault: number,
  startIso: string,
  effectiveFrom: string,
  newValue: number,
  note: string
): RateHistoryEntry[] {
  const safeVal = round2(Math.max(0, newValue));
  const base: RateHistoryEntry[] =
    existing && existing.length > 0
      ? [...existing]
      : [{ effectiveFrom: startIso, value: round2(Math.max(0, previousDefault)), note: 'প্রাথমিক হার' }];
  const filtered = base.filter((h) => h.effectiveFrom !== effectiveFrom);
  filtered.push({
    effectiveFrom,
    value: safeVal,
    note: String(note || 'হার পরিবর্তন').trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
  });
  return sortRateHistory(filtered).slice(-SCHEMA_LIMITS.RATE_HISTORY_MAX);
}

export function blankWeeklyEntry(iso: string): WeeklyEntryRecord {
  return {
    iso,
    savings: 0,
    withdraw: 0,
    loanOut: 0,
    loanIn: 0,
    charge: 0,
    fine: 0,
    arrearsFine: 0,
    fineWaived: false,
    waivedAmount: 0,
    waiveNote: '',
    paid: false,
    covers: [],
    collector: '',
    note: '',
  };
}

export function isWeeklyEntryEmpty(r: WeeklyEntryRecord): boolean {
  return (
    !r.paid &&
    !r.fineWaived &&
    !(r.waivedAmount > 0) &&
    !r.waiveNote &&
    !r.note &&
    (!Array.isArray(r.covers) || r.covers.length === 0) &&
    !(r.savings || r.withdraw || r.loanOut || r.loanIn || r.charge || r.fine || r.arrearsFine)
  );
}

/** Map of Friday ISO -> 'self' | coveringFridayIso */
export function buildMemberPaidMap(entries: Record<string, WeeklyEntryRecord>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const iso of Object.keys(entries)) {
    const r = entries[iso];
    if (r && r.paid) map[iso] = 'self';
  }
  for (const iso of Object.keys(entries)) {
    const r = entries[iso];
    if (r && r.paid && Array.isArray(r.covers)) {
      for (const coveredIso of r.covers) {
        if (!map[coveredIso]) map[coveredIso] = iso;
      }
    }
  }
  return map;
}

export function loanBalanceBeforeWeek(entries: Record<string, WeeklyEntryRecord>, iso: string): number {
  let bal = 0;
  for (const k of Object.keys(entries)) {
    if (k < iso) {
      const r = entries[k];
      if (r) bal += (r.loanOut || 0) - (r.loanIn || 0);
    }
  }
  return round2(Math.max(0, bal));
}

function resolveEntryArrearsFine(
  memberEntries: Record<string, WeeklyEntryRecord>,
  entry: WeeklyEntryRecord | null,
  config: SamityConfig
): number {
  if (!entry || !(entry.fine > 0)) return 0;
  if (typeof entry.arrearsFine === 'number' && Number.isFinite(entry.arrearsFine)) {
    return round2(Math.max(0, Math.min(entry.fine, entry.arrearsFine)));
  }
  // Backward-compatible fallback for older entries recorded before arrearsFine existed
  if (Array.isArray(entry.covers) && entry.covers.length > 0) {
    let inferred = 0;
    for (const coveredIso of entry.covers) {
      const prevEntry = memberEntries[coveredIso];
      const base = getFineForWeek(config, coveredIso);
      const waived = prevEntry?.fineWaived
        ? base
        : Math.min(base, prevEntry?.waivedAmount || 0);
      inferred += Math.max(0, base - waived);
    }
    return round2(Math.min(entry.fine, inferred));
  }
  return 0;
}

/**
 * Compute detailed week status for a single member on a single Friday.
 * Separates THIS week's due and fine strictly from previous unpaid weeks so ticking
 * or waiving one Friday NEVER silently alters other weeks or drops arrears fines.
 */
export function computeMemberWeekStatus(
  member: MemberRecord,
  entries: Record<string, WeeklyEntryRecord> | undefined,
  iso: string,
  config: SamityConfig,
  cutoffIso?: string
): MemberWeekStatus {
  const memberEntries = entries || {};
  const entry = memberEntries[iso] || null;
  const paidMap = buildMemberPaidMap(memberEntries);
  const sharesOnWeek = getSharesForWeek(member, iso);
  const weekSharePrice = getSharePriceForWeek(config, iso);
  const weekFineRate = getFineForWeek(config, iso);
  const weeklyDue = round2(sharesOnWeek * weekSharePrice);
  const loanBalBefore = loanBalanceBeforeWeek(memberEntries, iso);
  const suggestedCharge = calcServiceCharge(loanBalBefore, config.chargePerThousand);

  const isPaidSelf = !!(entry && entry.paid);
  const coveredByIso = !isPaidSelf && paidMap[iso] && paidMap[iso] !== 'self' ? paidMap[iso] : null;
  const isPaid = isPaidSelf || !!coveredByIso;

  const memberJoinIso =
    member.joinedIso && isValidIso(member.joinedIso) && member.joinedIso > config.startIso
      ? member.joinedIso
      : config.startIso;
  const isJoiningWeek = memberJoinIso > config.startIso && iso === memberJoinIso;
  const maxRefIso = cutoffIso && isValidIso(cutoffIso) ? cutoffIso : iso;
  const unpaidPreviousWeeks: UnpaidWeekBreakdown[] = [];

  for (const f of ALL_FRIDAYS) {
    if (f.iso < config.startIso) continue;
    if (f.iso >= iso) break;
    if (f.iso > maxRefIso) break;
    if (paidMap[f.iso]) continue;

    const isPreJoining = f.iso < memberJoinIso;
    const prevEntry = memberEntries[f.iso] || null;
    const prevShares = getSharesForWeek(member, f.iso);
    const prevSavingsDue = round2(prevShares * getSharePriceForWeek(config, f.iso));
    const prevBaseFine = isPreJoining ? 0 : getFineForWeek(config, f.iso);
    const prevWaived = !isPreJoining && prevEntry ? !!prevEntry.fineWaived : false;
    const prevWaivedAmt = isPreJoining
      ? 0
      : prevWaived
        ? prevBaseFine
        : round2(Math.min(prevBaseFine, prevEntry?.waivedAmount || 0));
    const prevNetFine = isPreJoining ? 0 : round2(Math.max(0, prevBaseFine - prevWaivedAmt));

    unpaidPreviousWeeks.push({
      iso: f.iso,
      bnSerial: formatWeekBnSerial(f.iso, config.startIso),
      bnDate: f.bnDate,
      sharesOnWeek: prevShares,
      savingsDue: prevSavingsDue,
      baseFine: prevBaseFine,
      waivedAmount: prevWaivedAmt,
      netFine: prevNetFine,
      fineWaived: prevWaived,
      waiveNote: prevEntry?.waiveNote || '',
      isPreJoining,
    });
  }

  // Isolate ONLY this week's own fine (never mixing arrearsFine collected together!)
  const arrearsFinePaid = isPaidSelf ? resolveEntryArrearsFine(memberEntries, entry, config) : 0;
  const ownRecordedFine = entry ? round2(Math.max(0, (entry.fine || 0) - arrearsFinePaid)) : 0;
  const isOverdueSelf = iso < (cutoffIso || todayIso()) && !isPaid && iso >= memberJoinIso;
  const hasExplicitWaiver = !!(entry && (entry.fineWaived || (entry.waivedAmount || 0) > 0));

  const baseFine = entry && (ownRecordedFine > 0 || hasExplicitWaiver)
    ? round2(ownRecordedFine + (entry.waivedAmount || 0))
    : isOverdueSelf
      ? weekFineRate
      : 0;

  const fineWaived = !!(entry && entry.fineWaived);
  const waivedAmount = fineWaived
    ? baseFine
    : round2(Math.min(baseFine, entry?.waivedAmount || 0));
  const netFine = entry && isPaidSelf
    ? ownRecordedFine
    : round2(Math.max(0, baseFine - waivedAmount));

  const totalPreviousSavingsDue = round2(
    unpaidPreviousWeeks.reduce((sum, w) => sum + w.savingsDue, 0)
  );
  const totalPreviousFineDue = round2(
    unpaidPreviousWeeks.reduce((sum, w) => sum + w.netFine, 0)
  );
  const preJoiningWeeks = unpaidPreviousWeeks.filter((w) => w.isPreJoining);
  const preJoiningWeeksCount = preJoiningWeeks.length;
  const preJoiningSavingsDue = round2(
    preJoiningWeeks.reduce((sum, w) => sum + w.savingsDue, 0)
  );

  // Default cash due for ONLY THIS Friday (does NOT silently add normal previous weeks!)
  const totalThisWeekCashDue = round2(weeklyDue + suggestedCharge + netFine);

  return {
    iso,
    entry,
    sharesOnWeek,
    weeklyDue,
    loanBalanceBefore: loanBalBefore,
    suggestedCharge,
    isPaidSelf,
    coveredByIso,
    isPaid,
    baseFine,
    waivedAmount,
    netFine,
    arrearsFinePaid,
    fineWaived,
    waiveNote: entry?.waiveNote || '',
    unpaidPreviousWeeks,
    totalPreviousSavingsDue,
    totalPreviousFineDue,
    totalThisWeekCashDue,
    isJoiningWeek,
    preJoiningWeeksCount,
    preJoiningSavingsDue,
  };
}

/**
 * Pure transition: Tick ONE member for ONLY THIS Friday (explicit single-week collection).
 * Optionally pass `selectedArrearIsos` if the officer explicitly chose to collect specific missed weeks.
 * Preserves arrears fines even if THIS week's own fine is waived.
 */
export function buildSingleTickEntry(
  member: MemberRecord,
  entries: Record<string, WeeklyEntryRecord> | undefined,
  iso: string,
  config: SamityConfig,
  collectorName: string,
  selectedArrearIsos: string[] = []
): WeeklyEntryRecord {
  const status = computeMemberWeekStatus(member, entries, iso, config, iso);
  const prevEntry = status.entry;
  // On a late-joining member's joining Friday, automatically collect fine-free pre-joining arrears
  const autoPreJoiningIsos = status.isJoiningWeek
    ? status.unpaidPreviousWeeks.filter((w) => w.isPreJoining).map((w) => w.iso)
    : [];
  const effectiveSelectedIsos = Array.from(new Set([...selectedArrearIsos, ...autoPreJoiningIsos]));
  const validArrears = status.unpaidPreviousWeeks.filter((w) =>
    effectiveSelectedIsos.includes(w.iso)
  );

  const arrearsSavings = round2(validArrears.reduce((s, w) => s + w.savingsDue, 0));
  const arrearsFine = round2(validArrears.reduce((s, w) => s + w.netFine, 0));
  const ownFine = prevEntry?.fineWaived ? 0 : status.netFine;
  const preJoiningCount = validArrears.filter((w) => w.isPreJoining).length;
  const autoNote =
    preJoiningCount > 0 && !prevEntry?.note
      ? `যোগদান বকেয়া (${toBnDigits(preJoiningCount)} সপ্তাহ, জরিমানা ব্যতিত) সহ আদায়`
      : prevEntry?.note || '';

  return {
    ...(prevEntry || blankWeeklyEntry(iso)),
    iso,
    paid: true,
    covers: validArrears.map((w) => w.iso).slice(0, SCHEMA_LIMITS.COVERS_MAX),
    savings: round2(status.weeklyDue + arrearsSavings),
    charge: prevEntry?.charge && prevEntry.charge > 0 ? prevEntry.charge : status.suggestedCharge,
    fine: round2(ownFine + arrearsFine),
    arrearsFine,
    collector: collectorName,
    note: autoNote.slice(0, SCHEMA_LIMITS.NOTE_MAX),
  };
}

/**
 * Pure transition: Untick ONE member for ONLY THIS Friday (preserves loan/withdraw if present).
 */
export function buildSingleUntickEntry(
  existing: WeeklyEntryRecord | null | undefined,
  iso: string,
  collectorName: string
): WeeklyEntryRecord {
  return {
    ...(existing || blankWeeklyEntry(iso)),
    iso,
    paid: false,
    covers: [],
    savings: 0,
    charge: 0,
    fine: 0,
    arrearsFine: 0,
    collector: collectorName,
  };
}

export interface PassbookRowDraft {
  paid: boolean;
  savings: string;
  withdraw: string;
  loanOut: string;
  loanIn: string;
  charge: string;
  fine: string;
  note: string;
}

export function passbookDraftFromEntry(entry: WeeklyEntryRecord | null | undefined): PassbookRowDraft {
  return {
    paid: !!entry?.paid,
    savings: entry && entry.savings > 0 ? String(entry.savings) : '',
    withdraw: entry && entry.withdraw > 0 ? String(entry.withdraw) : '',
    loanOut: entry && entry.loanOut > 0 ? String(entry.loanOut) : '',
    loanIn: entry && entry.loanIn > 0 ? String(entry.loanIn) : '',
    charge: entry && entry.charge > 0 ? String(entry.charge) : '',
    fine: entry && entry.fine > 0 ? String(entry.fine) : '',
    note: entry?.note || '',
  };
}

/** Whether a passbook row draft differs from the stored entry on that Friday */
export function isPassbookDraftDirty(
  existing: WeeklyEntryRecord | null | undefined,
  draft: PassbookRowDraft
): boolean {
  const prevPaid = !!existing?.paid;
  if (draft.paid !== prevPaid) return true;
  if (clampNonNeg(draft.savings) !== round2(existing?.savings || 0)) return true;
  if (clampNonNeg(draft.withdraw) !== round2(existing?.withdraw || 0)) return true;
  if (clampNonNeg(draft.loanOut) !== round2(existing?.loanOut || 0)) return true;
  if (clampNonNeg(draft.loanIn) !== round2(existing?.loanIn || 0)) return true;
  if (clampNonNeg(draft.charge) !== round2(existing?.charge || 0)) return true;
  if (clampNonNeg(draft.fine) !== round2(existing?.fine || 0)) return true;
  if (draft.note.trim().slice(0, SCHEMA_LIMITS.NOTE_MAX) !== (existing?.note || '').trim()) return true;
  return false;
}

/** Build a WeeklyEntryRecord from a passbook row draft while preserving covers & fine waiver fields */
export function buildPassbookDraftEntry(
  existing: WeeklyEntryRecord | null | undefined,
  iso: string,
  draft: PassbookRowDraft,
  collectorName: string
): WeeklyEntryRecord {
  const prev = existing || blankWeeklyEntry(iso);
  return {
    ...prev,
    iso,
    paid: draft.paid,
    savings: clampNonNeg(draft.savings),
    withdraw: clampNonNeg(draft.withdraw),
    loanOut: clampNonNeg(draft.loanOut),
    loanIn: clampNonNeg(draft.loanIn),
    charge: clampNonNeg(draft.charge),
    fine: clampNonNeg(draft.fine),
    note: draft.note.trim().slice(0, SCHEMA_LIMITS.NOTE_MAX),
    collector: collectorName,
  };
}

/**
 * Pure transition: Individual per-week fine waiver (supports FULL waive, PARTIAL waive, or RESTORE).
 * Only modifies THIS week's own fine, never wiping any separately recorded arrearsFine!
 */
export function buildIndividualFineWaiveEntry(
  existing: WeeklyEntryRecord | null | undefined,
  iso: string,
  baseFineForWeek: number,
  waiveAmount: number,
  waiveNote: string,
  collectorName: string,
  knownArrearsFine?: number
): WeeklyEntryRecord {
  const base = round2(Math.max(0, baseFineForWeek));
  const clampedWaive = round2(Math.max(0, Math.min(base, waiveAmount)));
  const isFullWaive = base > 0 && clampedWaive >= base;
  const current = existing || blankWeeklyEntry(iso);
  const arrearsFine =
    typeof knownArrearsFine === 'number' && Number.isFinite(knownArrearsFine)
      ? round2(Math.max(0, knownArrearsFine))
      : round2(Math.max(0, Math.min(current.fine || 0, current.arrearsFine || 0)));
  const nextOwnFine = round2(Math.max(0, base - clampedWaive));

  return {
    ...current,
    iso,
    fineWaived: isFullWaive,
    waivedAmount: clampedWaive,
    waiveNote: String(waiveNote || '').trim().slice(0, SCHEMA_LIMITS.WAIVE_NOTE_MAX),
    fine: current.paid ? round2(nextOwnFine + arrearsFine) : current.fine,
    arrearsFine: current.paid ? arrearsFine : 0,
    collector: collectorName,
  };
}

export function computeMemberLedger(
  member: MemberRecord,
  entries: Record<string, WeeklyEntryRecord> | undefined,
  config: SamityConfig,
  maxIso?: string
): MemberLedgerSummary {
  const memberEntries = entries || {};
  const paidMap = buildMemberPaidMap(memberEntries);
  const rows: MemberLedgerRow[] = [];
  let cumSavings = 0;
  let totalWithdraw = 0;
  let totalSavingsIn = 0;
  let totalLoanOut = 0;
  let totalLoanIn = 0;
  let loanBalance = 0;
  let totalCharge = 0;
  let totalFine = 0;
  let totalWaived = 0;
  let paidWeeksCount = 0;

  for (const f of ALL_FRIDAYS) {
    if (maxIso && f.iso > maxIso) break;
    if (f.iso < config.startIso && !memberEntries[f.iso]) continue;
    const r = memberEntries[f.iso] || null;
    const sharesOnWeek = getSharesForWeek(member, f.iso);
    const weeklyDue = round2(sharesOnWeek * getSharePriceForWeek(config, f.iso));
    const suggestedCharge = calcServiceCharge(loanBalance, config.chargePerThousand);

    const savings = r ? round2(r.savings) : 0;
    const withdraw = r ? round2(r.withdraw) : 0;
    const loanOut = r ? round2(r.loanOut) : 0;
    const loanIn = r ? round2(r.loanIn) : 0;
    const charge = r ? round2(r.charge) : 0;
    const fine = r ? round2(r.fine) : 0;
    const waivedAmount = r ? round2(r.waivedAmount || 0) : 0;
    const paid = !!(r && r.paid);
    const coveredByIso = !paid && paidMap[f.iso] && paidMap[f.iso] !== 'self' ? paidMap[f.iso] : null;

    if (paid || coveredByIso) paidWeeksCount++;
    cumSavings = round2(cumSavings + savings - withdraw);
    totalSavingsIn = round2(totalSavingsIn + savings);
    totalWithdraw = round2(totalWithdraw + withdraw);
    totalLoanOut = round2(totalLoanOut + loanOut);
    totalLoanIn = round2(totalLoanIn + loanIn);
    loanBalance = round2(Math.max(0, loanBalance + loanOut - loanIn));
    totalCharge = round2(totalCharge + charge);
    totalFine = round2(totalFine + fine);
    totalWaived = round2(totalWaived + waivedAmount);

    rows.push({
      iso: f.iso,
      serial: getWeekSerialForStart(f.iso, config.startIso),
      bnSerial: formatWeekBnSerial(f.iso, config.startIso),
      bnDate: f.bnDate,
      monthKey: f.monthKey,
      sharesOnWeek,
      weeklyDue,
      savings,
      withdraw,
      loanOut,
      loanIn,
      charge,
      fine,
      waivedAmount,
      fineWaived: !!(r && r.fineWaived),
      waiveNote: r?.waiveNote || '',
      paid,
      coveredByIso,
      cumSavings,
      loanBalance,
      cumCharge: totalCharge,
      cumFine: totalFine,
      suggestedCharge,
      collector: r?.collector || '',
      note: r?.note || '',
      hasEntry: !!r,
    });
  }

  return {
    rows,
    totalSavings: cumSavings,
    totalWithdraw,
    totalSavingsIn,
    totalLoanOut,
    totalLoanIn,
    loanBalance,
    totalCharge,
    totalFine,
    totalWaived,
    paidWeeksCount,
  };
}

/** Fast O(saved entries) balance sum for list views without building full 162-week row arrays */
export function computeMemberBalances(
  entries: Record<string, WeeklyEntryRecord> | undefined
): { totalSavings: number; loanBalance: number } {
  if (!entries) return { totalSavings: 0, loanBalance: 0 };
  let totalSavings = 0;
  let loanBalance = 0;
  const isos = Object.keys(entries).sort();
  for (const iso of isos) {
    const r = entries[iso];
    if (!r) continue;
    totalSavings += (Number(r.savings) || 0) - (Number(r.withdraw) || 0);
    loanBalance = Math.max(0, loanBalance + (Number(r.loanOut) || 0) - (Number(r.loanIn) || 0));
  }
  return { totalSavings: round2(totalSavings), loanBalance: round2(loanBalance) };
}

export interface CooperativeCashSummary {
  shareCapital: number;
  totalShares: number;
  savingsIn: number;
  withdrawOut: number;
  netSavings: number;
  loanOut: number;
  loanIn: number;
  loanBalance: number;
  chargeIn: number;
  fineIn: number;
  otherIncomeIn: number;
  expenseOut: number;
  /** Cash computed strictly from actual recorded entries (never drops when member becomes inactive) */
  recordedCashBalance: number;
  /** Assumed total including active members' share capital */
  cashInHand: number;
}

export function computeCooperativeSummary(state: SamityState): CooperativeCashSummary {
  let totalShares = 0;
  let savingsIn = 0;
  let withdrawOut = 0;
  let loanOut = 0;
  let loanIn = 0;
  let chargeIn = 0;
  let fineIn = 0;

  for (const m of state.members) {
    if (!m.inactive) {
      totalShares += getLatestShares(m.shareHistory, m.currentShares);
    }
    const entries = state.entriesByMember[memberDocId(m.id)] || {};
    for (const iso of Object.keys(entries)) {
      const r = entries[iso];
      if (!r) continue;
      savingsIn += r.savings || 0;
      withdrawOut += r.withdraw || 0;
      loanOut += r.loanOut || 0;
      loanIn += r.loanIn || 0;
      chargeIn += r.charge || 0;
      fineIn += r.fine || 0;
    }
  }

  let otherIncomeIn = 0;
  let expenseOut = 0;
  for (const c of state.cashEntries) {
    if (c.type === 'income') otherIncomeIn += c.amount || 0;
    else expenseOut += c.amount || 0;
  }

  const shareCapital = round2(totalShares * state.config.sharePrice);
  const netSavings = round2(savingsIn - withdrawOut);
  const loanBalance = round2(Math.max(0, loanOut - loanIn));
  const recordedCashBalance = round2(
    savingsIn + loanIn + chargeIn + fineIn + otherIncomeIn - loanOut - withdrawOut - expenseOut
  );
  const cashInHand = round2(shareCapital + recordedCashBalance);

  return {
    shareCapital,
    totalShares,
    savingsIn: round2(savingsIn),
    withdrawOut: round2(withdrawOut),
    netSavings,
    loanOut: round2(loanOut),
    loanIn: round2(loanIn),
    loanBalance,
    chargeIn: round2(chargeIn),
    fineIn: round2(fineIn),
    otherIncomeIn: round2(otherIncomeIn),
    expenseOut: round2(expenseOut),
    recordedCashBalance,
    cashInHand,
  };
}

export interface PeriodReportTotals {
  savingsIn: number;
  withdrawOut: number;
  loanOut: number;
  loanIn: number;
  chargeIn: number;
  fineIn: number;
  fineWaived: number;
  otherIncomeIn: number;
  expenseOut: number;
  totalInflow: number;
  totalOutflow: number;
  netCashFlow: number;
}

export interface WeeklyReportSummary extends PeriodReportTotals {
  iso: string;
  bnSerial: string;
  bnDate: string;
  monthKey: string;
  activeCount: number;
  paidCount: number;
  unpaidCount: number;
  expectedSavings: number;
  totalFineDue: number;
  waivedMembersCount: number;
  collectionPercent: number;
}

export interface MonthlyReportSummary extends PeriodReportTotals {
  monthKey: string;
  monthLabel: string;
  weeks: WeeklyReportSummary[];
  activeCount: number;
  avgCollectionPercent: number;
  totalExpectedSavings: number;
  totalFineDueEnd: number;
}

export interface ArrearsWatchItem {
  member: MemberRecord;
  missedWeeks: number;
  savingsDue: number;
  fineDue: number;
  isCurrentUnpaid: boolean;
}

function emptyPeriodTotals(): PeriodReportTotals {
  return {
    savingsIn: 0,
    withdrawOut: 0,
    loanOut: 0,
    loanIn: 0,
    chargeIn: 0,
    fineIn: 0,
    fineWaived: 0,
    otherIncomeIn: 0,
    expenseOut: 0,
    totalInflow: 0,
    totalOutflow: 0,
    netCashFlow: 0,
  };
}

function finalizePeriodTotals(t: PeriodReportTotals): PeriodReportTotals {
  const savingsIn = round2(t.savingsIn);
  const withdrawOut = round2(t.withdrawOut);
  const loanOut = round2(t.loanOut);
  const loanIn = round2(t.loanIn);
  const chargeIn = round2(t.chargeIn);
  const fineIn = round2(t.fineIn);
  const fineWaived = round2(t.fineWaived);
  const otherIncomeIn = round2(t.otherIncomeIn);
  const expenseOut = round2(t.expenseOut);
  const totalInflow = round2(savingsIn + loanIn + chargeIn + fineIn + otherIncomeIn);
  const totalOutflow = round2(loanOut + withdrawOut + expenseOut);
  return {
    savingsIn,
    withdrawOut,
    loanOut,
    loanIn,
    chargeIn,
    fineIn,
    fineWaived,
    otherIncomeIn,
    expenseOut,
    totalInflow,
    totalOutflow,
    netCashFlow: round2(totalInflow - totalOutflow),
  };
}

/**
 * Pure report builder for ONE specific Friday (includes savings, withdrawals,
 * loans, repayments, service charges, fines, waivers, and cashEntries dated within that Friday).
 */
export function computeWeeklyReport(
  state: SamityState,
  iso: string,
  includeCashWindow = true
): WeeklyReportSummary {
  const fri = FRI_BY_ISO[iso] || ALL_FRIDAYS[0];
  const totals = emptyPeriodTotals();
  let activeCount = 0;
  let paidCount = 0;
  let expectedSavings = 0;
  let totalFineDue = 0;
  let waivedMembersCount = 0;

  for (const m of state.members) {
    const entries = state.entriesByMember[memberDocId(m.id)] || {};
    const entry = entries[fri.iso] || null;
    if (entry) {
      totals.savingsIn += entry.savings || 0;
      totals.withdrawOut += entry.withdraw || 0;
      totals.loanOut += entry.loanOut || 0;
      totals.loanIn += entry.loanIn || 0;
      totals.chargeIn += entry.charge || 0;
      totals.fineIn += entry.fine || 0;
      if (entry.fineWaived) {
        totals.fineWaived += round2(Math.max(entry.waivedAmount || 0, getFineForWeek(state.config, fri.iso)));
      } else {
        totals.fineWaived += entry.waivedAmount || 0;
      }
    }

    if (!isMemberActiveForWeek(m, fri.iso, state.config.startIso)) continue;
    activeCount++;
    const st = computeMemberWeekStatus(m, entries, fri.iso, state.config, fri.iso);
    expectedSavings += st.weeklyDue;
    if (st.isPaid) {
      paidCount++;
    } else {
      // Only count UNPAID fine as due (already-paid fine is NOT due!)
      totalFineDue += st.netFine;
    }
    totalFineDue += st.totalPreviousFineDue;
    if (
      st.fineWaived ||
      st.waivedAmount > 0 ||
      st.unpaidPreviousWeeks.some((w) => w.fineWaived || w.waivedAmount > 0)
    ) {
      waivedMembersCount++;
    }
  }

  if (includeCashWindow) {
    for (const c of state.cashEntries) {
      if (c.dateIso !== fri.iso) continue;
      if (c.type === 'income') totals.otherIncomeIn += c.amount || 0;
      else totals.expenseOut += c.amount || 0;
    }
  }

  const fin = finalizePeriodTotals(totals);
  const unpaidCount = Math.max(0, activeCount - paidCount);
  const collectionPercent = activeCount > 0 ? Math.round((paidCount / activeCount) * 100) : 0;

  return {
    ...fin,
    iso: fri.iso,
    bnSerial: formatWeekBnSerial(fri.iso, state.config.startIso),
    bnDate: fri.bnDate,
    monthKey: fri.monthKey,
    activeCount,
    paidCount,
    unpaidCount,
    expectedSavings: round2(expectedSavings),
    totalFineDue: round2(totalFineDue),
    waivedMembersCount,
    collectionPercent,
  };
}

/**
 * Pure monthly report builder: aggregates all Fridays in the given YYYY-MM month
 * plus ALL other income/expense cashEntries dated inside YYYY-MM.
 */
export function computeMonthlyReport(state: SamityState, monthKey: string): MonthlyReportSummary {
  const monthMeta = MONTH_LIST.find((m) => m.key === monthKey);
  const monthFridays = ALL_FRIDAYS.filter(
    (f) => f.monthKey === monthKey && f.iso >= state.config.startIso
  );
  const weeks = monthFridays.map((f) => computeWeeklyReport(state, f.iso, false));
  const totals = emptyPeriodTotals();

  for (const w of weeks) {
    totals.savingsIn += w.savingsIn;
    totals.withdrawOut += w.withdrawOut;
    totals.loanOut += w.loanOut;
    totals.loanIn += w.loanIn;
    totals.chargeIn += w.chargeIn;
    totals.fineIn += w.fineIn;
    totals.fineWaived += w.fineWaived;
  }

  // Include ALL cash entries dated anywhere in this month (not only on Fridays)
  for (const c of state.cashEntries) {
    if (!c.dateIso.startsWith(monthKey)) continue;
    if (c.type === 'income') totals.otherIncomeIn += c.amount || 0;
    else totals.expenseOut += c.amount || 0;
  }

  const fin = finalizePeriodTotals(totals);
  const activeCount = weeks[0]?.activeCount ?? state.members.filter((m) => !m.inactive).length;
  const totalExpectedSavings = round2(weeks.reduce((s, w) => s + w.expectedSavings, 0));
  const totalFineDueEnd = weeks.length > 0 ? weeks[weeks.length - 1].totalFineDue : 0;
  const avgCollectionPercent =
    weeks.length > 0
      ? Math.round(weeks.reduce((s, w) => s + w.collectionPercent, 0) / weeks.length)
      : 0;

  return {
    ...fin,
    monthKey,
    monthLabel: monthMeta?.label || monthKey,
    weeks,
    activeCount,
    avgCollectionPercent,
    totalExpectedSavings,
    totalFineDueEnd,
  };
}

/**
 * Pure helper returning active members who have unpaid past weeks (sorted highest arrears first).
 */
export function computeArrearsWatchlist(
  state: SamityState,
  iso: string,
  maxItems = 6
): ArrearsWatchItem[] {
  const items: ArrearsWatchItem[] = [];
  for (const m of state.members) {
    if (!isMemberActiveForWeek(m, iso, state.config.startIso)) continue;
    const entries = state.entriesByMember[memberDocId(m.id)] || {};
    const st = computeMemberWeekStatus(m, entries, iso, state.config, iso);
    const missedWeeks = st.unpaidPreviousWeeks.length;
    if (missedWeeks === 0) continue;
    items.push({
      member: m,
      missedWeeks,
      savingsDue: st.totalPreviousSavingsDue,
      fineDue: st.totalPreviousFineDue,
      isCurrentUnpaid: !st.isPaid,
    });
  }
  items.sort((a, b) => b.missedWeeks - a.missedWeeks || b.savingsDue - a.savingsDue || a.member.id - b.member.id);
  return items.slice(0, maxItems);
}

export function memberMatchesQuery(member: MemberRecord, rawQuery: string): boolean {
  const q = fromBnDigits(String(rawQuery || '')).toLowerCase().trim();
  if (!q) return true;
  return (
    fromBnDigits(member.name).toLowerCase().includes(q) ||
    member.code.includes(q) ||
    String(member.id) === q ||
    fromBnDigits(member.phone).includes(q) ||
    fromBnDigits(member.guardian).toLowerCase().includes(q) ||
    member.linkedEmail.toLowerCase().includes(q)
  );
}

/** CSV cell escaping with formula-injection protection (preserves numeric & negative numbers) */
export function csvCell(v: unknown): string {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return `"${String(v)}"`;
  }
  let s = String(v == null ? '' : v);
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    return `"${s}"`;
  }
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Parse legacy Chorki v4/v5 JSON backup format cleanly into the new schema */
export function parseLegacyBackupJson(rawText: string): {
  members: MemberRecord[];
  entriesByMember: Record<string, Record<string, WeeklyEntryRecord>>;
  cashEntries: CashEntryRecord[];
  startIso: string;
} {
  const parsed = JSON.parse(rawText);
  const data = parsed && parsed.data ? parsed.data : parsed;
  if (!data || typeof data !== 'object' || !Array.isArray(data.members) || data.members.length === 0) {
    throw new Error('ব্যাকআপ ফাইলে বৈধ সদস্য তালিকা পাওয়া যায়নি।');
  }

  const startIso = isValidIso(data.startIso)
    ? data.startIso
    : isValidIso(data.config?.startIso)
      ? data.config.startIso
      : DEFAULT_CONFIG.startIso;

  const members: MemberRecord[] = [];
  for (const m of data.members) {
    if (!m || typeof m !== 'object') continue;
    const id = Math.round(Number(m.id));
    if (!(id > 0)) continue;
    const shares = clampShares(m.currentShares ?? m.shares ?? 1, SCHEMA_LIMITS.MAX_SHARES_HARD);
    const history: ShareHistoryEntry[] = Array.isArray(m.shareHistory) && m.shareHistory.length > 0
      ? m.shareHistory
          .filter((h: any) => h && isValidIso(h.effectiveFrom))
          .map((h: any) => ({
            effectiveFrom: h.effectiveFrom,
            shares: clampShares(h.shares, SCHEMA_LIMITS.MAX_SHARES_HARD),
            note: String(h.note || 'শেয়ার').slice(0, SCHEMA_LIMITS.NAME_MAX),
          }))
      : [{ effectiveFrom: startIso, shares, note: 'প্রাথমিক শেয়ার' }];

    members.push({
      id,
      code: String(id).padStart(2, '0'),
      name: String(m.name || `সদস্য ${toBnDigits(String(id).padStart(2, '0'))}`).slice(0, SCHEMA_LIMITS.NAME_MAX),
      guardian: String(m.guardian || '').slice(0, SCHEMA_LIMITS.NAME_MAX),
      phone: String(m.phone === '—' ? '' : m.phone || '').slice(0, SCHEMA_LIMITS.PHONE_MAX),
      address: String(m.address || DEFAULT_SAMITY_ADDRESS).slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
      linkedEmail: String(m.linkedEmail || '').trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
      joinedIso: isValidIso(m.joinedIso) ? m.joinedIso : startIso,
      currentShares: getLatestShares(history, shares),
      shareHistory: sortShareHistory(history).slice(-SCHEMA_LIMITS.SHARE_HISTORY_MAX),
      ...(typeof m.ledgerPage === 'string' && m.ledgerPage.trim()
        ? { ledgerPage: m.ledgerPage.trim().slice(0, SCHEMA_LIMITS.LEDGER_PAGE_MAX) }
        : {}),
      inactive: !!m.inactive,
    });
  }

  const entriesByMember: Record<string, Record<string, WeeklyEntryRecord>> = {};
  const rawEntries = data.entriesByMember || data.entries || {};
  for (const key of Object.keys(rawEntries)) {
    const midNum = Number(String(key).replace(/^m/, ''));
    if (!(midNum > 0)) continue;
    const docKey = memberDocId(midNum);
    const byDate = rawEntries[key];
    if (!byDate || typeof byDate !== 'object') continue;
    const out: Record<string, WeeklyEntryRecord> = {};
    for (const iso of Object.keys(byDate)) {
      if (!isValidIso(iso)) continue;
      const r = byDate[iso];
      if (!r || r.deleted) continue;
      out[iso] = {
        iso,
        savings: clampNonNeg(r.savings),
        withdraw: clampNonNeg(r.withdraw),
        loanOut: clampNonNeg(r.loanOut),
        loanIn: clampNonNeg(r.loanIn),
        charge: clampNonNeg(r.charge),
        fine: clampNonNeg(r.fine),
        ...(typeof r.arrearsFine === 'number' && Number.isFinite(r.arrearsFine)
          ? { arrearsFine: clampNonNeg(r.arrearsFine) }
          : {}),
        fineWaived: !!r.fineWaived,
        waivedAmount: clampNonNeg(r.waivedAmount),
        waiveNote: String(r.waiveNote || '').slice(0, SCHEMA_LIMITS.WAIVE_NOTE_MAX),
        paid: !!r.paid,
        covers: Array.isArray(r.covers) ? r.covers.filter(isValidIso).slice(0, SCHEMA_LIMITS.COVERS_MAX) : [],
        collector: String(r.collector || '').slice(0, 80),
        note: String(r.note || '').slice(0, SCHEMA_LIMITS.NOTE_MAX),
      };
    }
    if (Object.keys(out).length > 0) entriesByMember[docKey] = out;
  }

  const rawCash = Array.isArray(data.cashEntries)
    ? data.cashEntries
    : Array.isArray(data.expenses)
      ? data.expenses
      : [];
  const cashEntries: CashEntryRecord[] = [];
  for (const ex of rawCash) {
    if (!ex || ex.deleted) continue;
    const amount = clampNonNeg(ex.amount);
    if (!(amount > 0)) continue;
    const idStr = String(ex.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    cashEntries.push({
      id: idStr,
      type: ex.type === 'income' ? 'income' : 'expense',
      title: String(ex.title || 'অন্যান্য').slice(0, 200),
      amount,
      dateIso: isValidIso(ex.dateIso) ? ex.dateIso : startIso,
      collector: String(ex.collector || '').slice(0, 80),
      note: String(ex.note || '').slice(0, SCHEMA_LIMITS.NOTE_MAX),
    });
  }

  return { members, entriesByMember, cashEntries, startIso };
}
