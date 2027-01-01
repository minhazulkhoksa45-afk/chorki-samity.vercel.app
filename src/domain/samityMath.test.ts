import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIndividualFineWaiveEntry,
  buildSingleTickEntry,
  buildSingleUntickEntry,
  calcServiceCharge,
  computeArrearsWatchlist,
  computeCooperativeSummary,
  computeMemberBalances,
  computeMemberLedger,
  computeMemberWeekStatus,
  computeMonthlyReport,
  computeWeeklyReport,
  csvCell,
  emailToKey,
  formatBnMoney,
  getSharesForWeek,
  memberDocId,
  parseLegacyBackupJson,
  upsertShareHistory,
} from './samityMath';
import { DEFAULT_CONFIG, MemberRecord, SamityConfig, SamityState } from './types';

const TEST_CONFIG: SamityConfig = {
  ...DEFAULT_CONFIG,
  sharePrice: 100,
  finePerWeek: 10,
  chargePerThousand: 5,
  startIso: '2026-11-06',
};

function makeMember(id: number, shares: number, joinedIso = '2026-11-06'): MemberRecord {
  return {
    id,
    code: String(id).padStart(2, '0'),
    name: `সদস্য ${id}`,
    guardian: 'পিতা',
    phone: '01711000001',
    address: 'কমলাপুর',
    linkedEmail: '',
    joinedIso,
    currentShares: shares,
    shareHistory: [{ effectiveFrom: joinedIso, shares, note: 'প্রাথমিক' }],
    inactive: false,
  };
}

test('single-member tick ONLY marks that member on that single Friday without silently covering past weeks', () => {
  const m1 = makeMember(1, 2);
  const m2 = makeMember(2, 3);
  const stateEntries: Record<string, Record<string, any>> = {
    [memberDocId(1)]: {},
    [memberDocId(2)]: {},
  };

  // Member 1 ticks on week 3 (2026-11-20) without selecting past arrears
  const entry = buildSingleTickEntry(m1, stateEntries[memberDocId(1)], '2026-11-20', TEST_CONFIG, 'ক্যাশিয়ার', []);
  stateEntries[memberDocId(1)]['2026-11-20'] = entry;

  assert.equal(entry.paid, true);
  assert.equal(entry.savings, 200); // ONLY 2026-11-20's due (2 shares * 100)
  assert.deepEqual(entry.covers, []); // Does NOT silently cover 2026-11-06 or 2026-11-13

  const m1Week1 = computeMemberWeekStatus(m1, stateEntries[memberDocId(1)], '2026-11-06', TEST_CONFIG, '2026-11-20');
  const m1Week3 = computeMemberWeekStatus(m1, stateEntries[memberDocId(1)], '2026-11-20', TEST_CONFIG, '2026-11-20');
  const m2Week3 = computeMemberWeekStatus(m2, stateEntries[memberDocId(2)], '2026-11-20', TEST_CONFIG, '2026-11-20');

  assert.equal(m1Week1.isPaid, false); // Week 1 stays unpaid!
  assert.equal(m1Week3.isPaid, true);  // Week 3 is paid!
  assert.equal(m2Week3.isPaid, false); // Member 2 is completely untouched!
});

test('explicit arrears collection only covers explicitly selected weeks', () => {
  const m = makeMember(1, 2);
  const entries: Record<string, any> = {};
  // Explicitly pay 2026-11-20 AND ONLY 2026-11-06 (skipping 2026-11-13)
  const ticked = buildSingleTickEntry(m, entries, '2026-11-20', TEST_CONFIG, 'সভাপতি', ['2026-11-06']);
  entries['2026-11-20'] = ticked;

  assert.equal(ticked.savings, 400); // 200 (this week) + 200 (2026-11-06)
  assert.deepEqual(ticked.covers, ['2026-11-06']);

  const w1 = computeMemberWeekStatus(m, entries, '2026-11-06', TEST_CONFIG, '2026-11-20');
  const w2 = computeMemberWeekStatus(m, entries, '2026-11-13', TEST_CONFIG, '2026-11-20');
  assert.equal(w1.isPaid, true);
  assert.equal(w1.coveredByIso, '2026-11-20');
  assert.equal(w2.isPaid, false); // Still clearly unpaid!
});

test('individual per-week fine waiver supports full waive, partial waive, and keeps other weeks unchanged', () => {
  const m = makeMember(1, 1);
  const entries: Record<string, any> = {};

  // Partially waive week 1 (6 BDT waived out of 10 BDT -> 4 BDT due)
  entries['2026-11-06'] = buildIndividualFineWaiveEntry(null, '2026-11-06', 10, 6, 'আংশিক মাফ', 'সভাপতি');
  // Fully waive week 2 (10 BDT waived -> 0 BDT due)
  entries['2026-11-13'] = buildIndividualFineWaiveEntry(null, '2026-11-13', 10, 10, 'অসুস্থতার জন্য মাফ', 'সভাপতি');

  const statusW3 = computeMemberWeekStatus(m, entries, '2026-11-27', TEST_CONFIG, '2026-11-27');
  assert.equal(statusW3.unpaidPreviousWeeks.length, 3);
  assert.equal(statusW3.unpaidPreviousWeeks[0].netFine, 4);  // 2026-11-06 partial waive
  assert.equal(statusW3.unpaidPreviousWeeks[1].netFine, 0);  // 2026-11-13 full waive
  assert.equal(statusW3.unpaidPreviousWeeks[2].netFine, 10); // 2026-11-20 unchanged
  assert.equal(statusW3.totalPreviousFineDue, 14);
});

test('effective-dated future share change never alters past week dues', () => {
  let m = makeMember(1, 2, '2026-11-06');
  const nextHistory = upsertShareHistory(m, '2026-11-20', 5, 'শেয়ার বৃদ্ধি');
  m = { ...m, shareHistory: nextHistory, currentShares: 5 };

  assert.equal(getSharesForWeek(m, '2026-11-06'), 2);
  assert.equal(getSharesForWeek(m, '2026-11-13'), 2);
  assert.equal(getSharesForWeek(m, '2026-11-20'), 5);
  assert.equal(getSharesForWeek(m, '2026-12-04'), 5);

  const ledger = computeMemberLedger(m, {}, TEST_CONFIG);
  const w1 = ledger.rows.find((r) => r.iso === '2026-11-06')!;
  const w3 = ledger.rows.find((r) => r.iso === '2026-11-20')!;
  assert.equal(w1.weeklyDue, 200);
  assert.equal(w3.weeklyDue, 500);
});

test('unticking preserves loan and withdraw amounts recorded on the same Friday', () => {
  const existing = {
    iso: '2026-11-13',
    savings: 200,
    withdraw: 50,
    loanOut: 5000,
    loanIn: 500,
    charge: 25,
    fine: 10,
    fineWaived: false,
    waivedAmount: 0,
    waiveNote: '',
    paid: true,
    covers: ['2026-11-06'],
    collector: 'ক্যাশিয়ার',
    note: 'ঋণসহ',
  };
  const unticked = buildSingleUntickEntry(existing, '2026-11-13', 'সভাপতি');
  assert.equal(unticked.paid, false);
  assert.equal(unticked.savings, 0);
  assert.equal(unticked.loanOut, 5000);
  assert.equal(unticked.loanIn, 500);
  assert.equal(unticked.withdraw, 50);
  assert.deepEqual(unticked.covers, []);
});

test('service charge, money formatting, cash summary, emailToKey, csv escaping, and legacy JSON import', () => {
  assert.equal(calcServiceCharge(10000, 5), 50);
  assert.equal(formatBnMoney(12500), '৳১২,৫০০');
  assert.equal(formatBnMoney(-250), '-৳২৫০');
  assert.equal(emailToKey('Minhazul.Khoksa45@gmail.com'), 'minhazul_khoksa45_gmail_com');
  assert.equal(csvCell('=SUM(A1)'), '"\'=SUM(A1)"');

  const state: SamityState = {
    config: TEST_CONFIG,
    officers: [],
    members: [makeMember(1, 2)],
    entriesByMember: {
      m001: {
        '2026-11-06': {
          iso: '2026-11-06', savings: 200, withdraw: 0, loanOut: 1000, loanIn: 0,
          charge: 0, fine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '',
          paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '',
        },
        '2026-11-13': {
          iso: '2026-11-13', savings: 200, withdraw: 0, loanOut: 0, loanIn: 200,
          charge: 5, fine: 10, fineWaived: false, waivedAmount: 0, waiveNote: '',
          paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '',
        },
      },
    },
    cashEntries: [
      { id: 'c1', type: 'expense', title: 'খাতা', amount: 50, dateIso: '2026-11-06', collector: 'ক্যাশিয়ার', note: '' },
      { id: 'c2', type: 'income', title: 'ভর্তি ফি', amount: 100, dateIso: '2026-11-06', collector: 'ক্যাশিয়ার', note: '' },
    ],
    auditLogs: [],
  };

  const sum = computeCooperativeSummary(state);
  // capital 200 + sav 400 + loanIn 200 + charge 5 + fine 10 + income 100 - loanOut 1000 - exp 50 = -135
  assert.equal(sum.cashInHand, -135);
  assert.equal(sum.loanBalance, 800);

  const legacy = JSON.stringify({
    data: {
      startIso: '2026-11-06',
      members: [{ id: 1, name: 'রহিম', shares: 3, phone: '01711111111' }],
      entries: { m1: { '2026-11-06': { savings: 300, paid: true, covers: [] } } },
      expenses: [{ id: 101, title: 'কলম', amount: 20 }],
    },
  });
  const imported = parseLegacyBackupJson(legacy);
  assert.equal(imported.members.length, 1);
  assert.equal(imported.members[0].currentShares, 3);
  assert.equal(imported.entriesByMember.m001['2026-11-06'].savings, 300);
  assert.equal(imported.cashEntries[0].amount, 20);
});

test('weekly report, monthly report, arrears watchlist, and fast balance sum are exact', () => {
  const m1 = makeMember(1, 2, '2026-11-06');
  const m2 = makeMember(2, 1, '2026-11-06');
  const state: SamityState = {
    config: { ...DEFAULT_CONFIG, startIso: '2026-11-06', finePerWeek: 10 },
    officers: [],
    members: [m1, m2],
    entriesByMember: {
      m001: {
        '2026-11-06': {
          iso: '2026-11-06', savings: 200, withdraw: 0, loanOut: 1000, loanIn: 0,
          charge: 0, fine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '',
          paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '',
        },
        '2026-11-13': {
          iso: '2026-11-13', savings: 200, withdraw: 50, loanOut: 0, loanIn: 300,
          charge: 5, fine: 0, fineWaived: true, waivedAmount: 10, waiveNote: 'অসুস্থতা',
          paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '',
        },
      },
      m002: {},
    },
    cashEntries: [
      { id: 'c1', type: 'income', title: 'ভর্তি ফি', amount: 120, dateIso: '2026-11-06', collector: 'ক্যাশিয়ার', note: '' },
      { id: 'c2', type: 'expense', title: 'খাতা ও কলম', amount: 40, dateIso: '2026-11-15', collector: 'ক্যাশিয়ার', note: '' },
    ],
    auditLogs: [],
  };

  const w1 = computeWeeklyReport(state, '2026-11-06');
  assert.equal(w1.paidCount, 1);
  assert.equal(w1.unpaidCount, 1);
  assert.equal(w1.collectionPercent, 50);
  assert.equal(w1.savingsIn, 200);
  assert.equal(w1.loanOut, 1000);
  assert.equal(w1.otherIncomeIn, 120);
  assert.equal(w1.totalInflow, 320);
  assert.equal(w1.totalOutflow, 1000);
  assert.equal(w1.netCashFlow, -680);

  const month = computeMonthlyReport(state, '2026-11');
  assert.equal(month.savingsIn, 400);
  assert.equal(month.withdrawOut, 50);
  assert.equal(month.loanOut, 1000);
  assert.equal(month.loanIn, 300);
  assert.equal(month.chargeIn, 5);
  assert.equal(month.fineWaived, 10);
  // Both 2026-11-06 income AND mid-week 2026-11-15 expense are included in monthly report!
  assert.equal(month.otherIncomeIn, 120);
  assert.equal(month.expenseOut, 40);
  assert.equal(month.totalInflow, 825);
  assert.equal(month.totalOutflow, 1090);
  assert.equal(month.netCashFlow, -265);

  const watchlist = computeArrearsWatchlist(state, '2026-11-20', 5);
  assert.equal(watchlist.length, 1);
  assert.equal(watchlist[0].member.id, 2);
  assert.equal(watchlist[0].missedWeeks, 2);
  assert.equal(watchlist[0].savingsDue, 200);
  assert.equal(watchlist[0].fineDue, 20);

  const bal1 = computeMemberBalances(state.entriesByMember.m001);
  assert.equal(bal1.totalSavings, 350);
  assert.equal(bal1.loanBalance, 700);
});

test('paying arrears preserves arrears fine even when current week fine is waived, and waiving own week never wipes arrears fine', () => {
  const m = makeMember(1, 2, '2026-11-06');
  const entries: Record<string, any> = {};

  // Current week 3 (2026-11-20) has its OWN fine waived
  entries['2026-11-20'] = buildIndividualFineWaiveEntry(null, '2026-11-20', 10, 10, 'এই সপ্তাহ মাফ', 'সভাপতি');

  // Tick week 3 while explicitly collecting 2 unpaid arrears weeks (each with 10 BDT fine)
  const ticked = buildSingleTickEntry(m, entries, '2026-11-20', TEST_CONFIG, 'সভাপতি', ['2026-11-06', '2026-11-13']);
  entries['2026-11-20'] = ticked;

  assert.equal(ticked.savings, 600); // 200 (w3) + 200 (w1) + 200 (w2)
  assert.equal(ticked.arrearsFine, 20); // 10 (w1) + 10 (w2)
  assert.equal(ticked.fine, 20); // Own fine waived (0) + arrears fine (20) = 20 (NOT 0!)

  // Week 3 status should NOT treat arrears fine (20) as week 3's own baseFine!
  const stAfter = computeMemberWeekStatus(m, entries, '2026-11-20', TEST_CONFIG, '2026-11-20');
  assert.equal(stAfter.arrearsFinePaid, 20);
  assert.equal(stAfter.netFine, 0); // Own fine is 0 because it was waived

  // Now test paying week 3 WITHOUT prior waiver when week 3 also has 10 own fine + 20 arrears fine
  const entries2: Record<string, any> = {
    '2026-11-20': {
      iso: '2026-11-20', savings: 600, withdraw: 0, loanOut: 0, loanIn: 0,
      charge: 0, fine: 30, arrearsFine: 20, fineWaived: false, waivedAmount: 0, waiveNote: '',
      paid: true, covers: ['2026-11-06', '2026-11-13'], collector: 'ক্যাশিয়ার', note: '',
    },
  };
  const st2 = computeMemberWeekStatus(m, entries2, '2026-11-20', TEST_CONFIG, '2026-11-20');
  assert.equal(st2.baseFine, 10); // Own fine ONLY, NOT 30!
  assert.equal(st2.arrearsFinePaid, 20);

  // Waiving week 3's own fine (10) keeps arrears fine (20) intact!
  const waivedOwn = buildIndividualFineWaiveEntry(
    entries2['2026-11-20'], '2026-11-20', st2.baseFine, 10, 'মওকুফ', 'সভাপতি', st2.arrearsFinePaid
  );
  assert.equal(waivedOwn.fineWaived, true);
  assert.equal(waivedOwn.waivedAmount, 10);
  assert.equal(waivedOwn.fine, 20);
  assert.equal(waivedOwn.arrearsFine, 20);
});

test('weekly report never counts already-paid fine as due', () => {
  const m1 = makeMember(1, 1, '2026-11-06');
  const state: SamityState = {
    config: { ...TEST_CONFIG, finePerWeek: 10 },
    officers: [],
    members: [m1],
    entriesByMember: {
      m001: {
        '2026-11-06': {
          iso: '2026-11-06', savings: 100, withdraw: 0, loanOut: 0, loanIn: 0,
          charge: 0, fine: 10, arrearsFine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '',
          paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '',
        },
      },
    },
    cashEntries: [],
    auditLogs: [],
  };
  const rep = computeWeeklyReport(state, '2026-11-06');
  assert.equal(rep.fineIn, 10);
  assert.equal(rep.totalFineDue, 0); // Paid fine is NOT due!
});

test('recordedCashBalance is unaffected when a member becomes inactive', () => {
  const m1 = makeMember(1, 5, '2026-11-06');
  const stateActive: SamityState = {
    config: TEST_CONFIG,
    officers: [],
    members: [m1],
    entriesByMember: {
      m001: {
        '2026-11-06': {
          iso: '2026-11-06', savings: 500, withdraw: 0, loanOut: 0, loanIn: 0,
          charge: 0, fine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '',
          paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '',
        },
      },
    },
    cashEntries: [],
    auditLogs: [],
  };
  const stateInactive: SamityState = {
    ...stateActive,
    members: [{ ...m1, inactive: true }],
  };
  const activeSum = computeCooperativeSummary(stateActive);
  const inactiveSum = computeCooperativeSummary(stateInactive);
  assert.equal(activeSum.recordedCashBalance, 500);
  assert.equal(inactiveSum.recordedCashBalance, 500); // Unchanged!
  assert.equal(activeSum.shareCapital, 500);
  assert.equal(inactiveSum.shareCapital, 0);
});

test('effective-dated sharePriceHistory and fineHistory preserve past week dues', async () => {
  const { upsertRateHistory, getSharePriceForWeek, getFineForWeek } = await import('./samityMath');
  const cfg: SamityConfig = {
    ...TEST_CONFIG,
    sharePrice: 200,
    finePerWeek: 20,
    sharePriceHistory: upsertRateHistory(undefined, 100, '2026-11-06', '2026-11-20', 200, 'নতুন হার'),
    fineHistory: upsertRateHistory(undefined, 10, '2026-11-06', '2026-11-20', 20, 'জরিমানা বৃদ্ধি'),
  };
  assert.equal(getSharePriceForWeek(cfg, '2026-11-06'), 100);
  assert.equal(getSharePriceForWeek(cfg, '2026-11-13'), 100);
  assert.equal(getSharePriceForWeek(cfg, '2026-11-20'), 200);
  assert.equal(getFineForWeek(cfg, '2026-11-06'), 10);
  assert.equal(getFineForWeek(cfg, '2026-11-20'), 20);

  const m = makeMember(1, 2, '2026-11-06');
  const st = computeMemberWeekStatus(m, {}, '2026-11-20', cfg, '2026-11-20');
  assert.equal(st.weeklyDue, 400); // 2 * 200
  assert.equal(st.unpaidPreviousWeeks[0].savingsDue, 200); // 2 * 100 (preserved!)
  assert.equal(st.unpaidPreviousWeeks[0].baseFine, 10); // old fine (preserved!)
});

test('csvCell preserves negative numbers, isValidBdPhone accepts +880, calendar extends past 2029, and ledger page survives share edit', async () => {
  const { ALL_FRIDAYS, isValidBdPhone } = await import('./samityMath');
  const { getMemberLedgerPage } = await import('./chorkiMembers');

  assert.equal(csvCell(-500), '"-500"');
  assert.equal(csvCell('-125.50'), '"-125.50"');
  assert.equal(csvCell('=cmd()'), '"\'=cmd()"');

  assert.equal(isValidBdPhone('01712345678'), true);
  assert.equal(isValidBdPhone('+8801712345678'), true);
  assert.equal(isValidBdPhone('8801712345678'), true);
  assert.equal(isValidBdPhone('+৮৮০১৭১২৩৪৫৬৭৮'), true);
  assert.equal(isValidBdPhone('12345'), false);

  const lastFriday = ALL_FRIDAYS[ALL_FRIDAYS.length - 1].iso;
  assert.ok(lastFriday >= '2035-12-01', `expected calendar past 2035, got ${lastFriday}`);

  const m: MemberRecord = {
    ...makeMember(1, 5, '2026-11-20'),
    shareHistory: [{ effectiveFrom: '2026-11-20', shares: 5, note: 'খতিয়ান পৃষ্ঠা ২–৩' }],
  };
  const updatedHist = upsertShareHistory(m, '2026-11-20', 8, 'শেয়ার পরিবর্তন');
  assert.equal(getMemberLedgerPage({ ...m, shareHistory: updatedHist }), '২–৩');
});

test('week numbers, ledger rows, and monthly report start from config.startIso (2026-11-20 = Week 01)', async () => {
  const { formatWeekBnSerial, getWeekSerialForStart } = await import('./samityMath');
  const startIso = '2026-11-20';
  const cfg: SamityConfig = { ...DEFAULT_CONFIG, startIso };
  const m = makeMember(1, 2, startIso);
  const state: SamityState = {
    config: cfg,
    members: [m],
    entriesByMember: {},
    cashEntries: [],
    officers: [],
    auditLogs: [],
  };

  assert.equal(getWeekSerialForStart('2026-11-20', startIso), 1);
  assert.equal(formatWeekBnSerial('2026-11-20', startIso), '০১');
  assert.equal(formatWeekBnSerial('2026-11-27', startIso), '০২');
  assert.equal(formatWeekBnSerial('2026-11-06', startIso), '—');

  const w1 = computeWeeklyReport(state, '2026-11-20');
  assert.equal(w1.bnSerial, '০১');
  assert.equal(w1.bnDate, '২০/১১/২০২৬');

  const nov = computeMonthlyReport(state, '2026-11');
  assert.equal(nov.weeks.length, 2); // Only 20/11 and 27/11 (not 06/11 or 13/11)
  assert.equal(nov.weeks[0].iso, '2026-11-20');
  assert.equal(nov.weeks[0].bnSerial, '০১');
  assert.equal(nov.weeks[1].iso, '2026-11-27');
  assert.equal(nov.weeks[1].bnSerial, '০২');

  const ledger = computeMemberLedger(m, {}, cfg, '2026-11-27');
  assert.equal(ledger.rows.length, 2);
  assert.equal(ledger.rows[0].iso, '2026-11-20');
  assert.equal(ledger.rows[0].bnSerial, '০১');
  assert.equal(ledger.rows[1].bnSerial, '০২');

  const statusW2 = computeMemberWeekStatus(m, {}, '2026-11-27', cfg, '2026-11-27');
  assert.equal(statusW2.unpaidPreviousWeeks.length, 1);
  assert.equal(statusW2.unpaidPreviousWeeks[0].iso, '2026-11-20');
  assert.equal(statusW2.unpaidPreviousWeeks[0].bnSerial, '০১');
});

test('share history edit/delete preserves ledger page, blocks deleting last baseline, and calculates exact Fariha 5->8 catch-up on 25/12/2026', async () => {
  const {
    blankWeeklyEntry,
    computeShareChangeCatchUp,
    getLatestShares,
    removeShareHistoryEntry,
    updateShareHistoryEntry,
  } = await import('./samityMath');
  const { getMemberLedgerPage } = await import('./chorkiMembers');

  const cfg: SamityConfig = { ...DEFAULT_CONFIG, startIso: '2026-11-20', sharePrice: 100 };
  const fariha: MemberRecord = {
    ...makeMember(92, 5, '2026-11-20'),
    name: 'ফারিহা',
    shareHistory: [
      { effectiveFrom: '2026-11-20', shares: 5, note: 'খতিয়ান পৃষ্ঠা ১৮৪–১৮৫ · প্রাথমিক শেয়ার' },
      { effectiveFrom: '2026-12-18', shares: 8, note: 'ভুল তারিখ' },
    ],
  };

  // Edit mistaken share-change date 2026-12-18 -> 2026-12-25
  const edited = updateShareHistoryEntry(fariha, '2026-12-18', '2026-12-25', 8, 'সংশোধিত তারিখ', 25);
  assert.equal(edited.length, 2);
  assert.equal(edited[0].effectiveFrom, '2026-11-20');
  assert.equal(edited[1].effectiveFrom, '2026-12-25');
  assert.equal(edited[1].shares, 8);
  assert.equal(getLatestShares(edited), 8);

  // Delete mistaken entry -> drops back cleanly to 5 shares
  const afterDelete = removeShareHistoryEntry({ ...fariha, shareHistory: edited }, '2026-12-25');
  assert.equal(afterDelete.length, 1);
  assert.equal(getLatestShares(afterDelete), 5);
  assert.equal(getMemberLedgerPage({ ...fariha, shareHistory: afterDelete }), '১৮৪–১৮৫');

  // Cannot delete the final remaining baseline entry
  assert.throws(() => removeShareHistoryEntry({ ...fariha, shareHistory: afterDelete }, '2026-11-20'));

  // Exact Fariha catch-up math: started 20/11/2026 (5 shares) -> 8 shares (+3), pays on 25/12/2026
  // Past weeks: 20/11, 27/11, 04/12, 11/12, 18/12 = 5 weeks * 3 shares * 100 = 1,500
  // 25/12 base (5 shares) = 500, extra (3 shares) = 300, total new week = 800
  // Combined with new rate = 2,300 (or catch-up + 500 base = 2,000)
  const calc = computeShareChangeCatchUp(
    { ...fariha, shareHistory: afterDelete },
    {
      '2026-11-20': { ...blankWeeklyEntry('2026-11-20'), savings: 500, paid: true },
      '2026-11-27': { ...blankWeeklyEntry('2026-11-27'), savings: 500, paid: true },
      '2026-12-04': { ...blankWeeklyEntry('2026-12-04'), savings: 500, paid: true },
      '2026-12-11': { ...blankWeeklyEntry('2026-12-11'), savings: 500, paid: true },
      '2026-12-18': { ...blankWeeklyEntry('2026-12-18'), savings: 500, paid: true },
    },
    cfg,
    '2026-11-20',
    '2026-12-25',
    5,
    8
  );
  assert.equal(calc.extraShares, 3);
  assert.equal(calc.pastWeeksCount, 5);
  assert.equal(calc.catchUpTotal, 1500);
  assert.equal(calc.paymentWeekBaseDue, 500);
  assert.equal(calc.paymentWeekExtraDue, 300);
  assert.equal(calc.paymentWeekNewDue, 800);
  assert.equal(calc.suggestedTotalWithBaseOnly, 2000);
  assert.equal(calc.suggestedTotalWithNewRate, 2300);
});

test('smart share increase handles unpaid arrears, chained increases without double counting, and linked delete preview', async () => {
  const {
    blankWeeklyEntry,
    computeShareChangeCatchUp,
    computeShareHistoryDeletePreview,
    getSmartCatchUpFromIso,
  } = await import('./samityMath');

  const cfg: SamityConfig = { ...DEFAULT_CONFIG, startIso: '2026-11-20', sharePrice: 100 };
  const member: MemberRecord = {
    ...makeMember(15, 3, '2026-11-20'),
    name: 'রহিমা',
    shareHistory: [{ effectiveFrom: '2026-11-20', shares: 3, note: 'প্রাথমিক শেয়ার' }],
  };

  // Scenario 1: Paid Week #01 (300), MISSED Week #02 (0), increases 3->5 (+2) on Week #03 (04/12/2026)
  const calc = computeShareChangeCatchUp(
    member,
    {
      '2026-11-20': { ...blankWeeklyEntry('2026-11-20'), savings: 300, paid: true },
    },
    cfg,
    '2026-11-20',
    '2026-12-04',
    3,
    5
  );
  assert.equal(calc.unpaidPastWeeksCount, 1);
  assert.deepEqual(calc.unpaidPastIsos, ['2026-11-27']);
  assert.equal(calc.unpaidPastBaseTotal, 300);
  assert.equal(calc.catchUpTotal, 400);
  assert.equal(calc.pastShortfallTotal, 700);
  assert.equal(calc.suggestedTotalWithNewRate, 900);
  assert.equal(calc.suggestedFullArrearsTotal, 1200); // 300 + 1200 = 1500 = 3 weeks x 500!

  // Scenario 2: Chained share increases 3->4 on 04/12, then 4->6 on 18/12
  const chainedMember: MemberRecord = {
    ...member,
    currentShares: 4,
    shareHistory: [
      { effectiveFrom: '2026-11-20', shares: 3, note: 'প্রাথমিক শেয়ার' },
      { effectiveFrom: '2026-12-04', shares: 4, note: 'শেয়ার বৃদ্ধি' },
    ],
  };
  assert.equal(getSmartCatchUpFromIso(chainedMember, '2026-12-18', '2026-11-20'), '2026-12-04');

  // Scenario 3: Smart delete preview detects linked catch-up entry + covers on 04/12
  const impact = computeShareHistoryDeletePreview(
    {
      ...member,
      currentShares: 5,
      shareHistory: [
        { effectiveFrom: '2026-11-20', shares: 3, note: 'প্রাথমিক শেয়ার' },
        { effectiveFrom: '2026-12-04', shares: 5, note: 'শেয়ার বৃদ্ধি (৩→৫)' },
      ],
    },
    {
      '2026-12-04': {
        ...blankWeeklyEntry('2026-12-04'),
        savings: 1200,
        paid: true,
        covers: ['2026-11-27'],
        note: 'শেয়ার ৩→৫ (+২): পূর্বের ১ বকেয়াসহ সমন্বয় ৳৭০০ + ০৪/১২/২০২৬ সঞ্চয়',
      },
    },
    cfg,
    '2026-12-04'
  );
  assert.equal(impact.hasEntryOnDate, true);
  assert.equal(impact.looksLikeShareAdjustment, true);
  assert.equal(impact.revertedDue, 300);
  assert.equal(impact.coversCount, 1);
  assert.equal(impact.revertedEntry?.savings, 300);
  assert.deepEqual(impact.revertedEntry?.covers, []);
  assert.equal(impact.revertedEntry?.note, '');
});

test('mid-cycle member appears only from joinedIso, pays fine-free pre-joining arrears on joining day, and pays full extra-share arrears without double counting', async () => {
  const {
    blankWeeklyEntry,
    buildSingleTickEntry,
    computeArrearsWatchlist,
    computeMemberWeekStatus,
    computeShareChangeCatchUp,
    computeWeeklyReport,
    getSmartCatchUpFromIso,
    isMemberActiveForWeek,
  } = await import('./samityMath');

  const cfg: SamityConfig = {
    ...DEFAULT_CONFIG,
    startIso: '2026-11-20',
    sharePrice: 100,
    finePerWeek: 10,
  };
  const baseMember = makeMember(1, 2, '2026-11-20');
  const lateMember: MemberRecord = {
    ...makeMember(103, 3, '2026-12-11'), // Week #04
    name: 'নতুন সদস্য করিম',
    joinedIso: '2026-12-11',
    shareHistory: [{ effectiveFrom: '2026-12-11', shares: 3, note: 'প্রাথমিক শেয়ার' }],
  };

  // 1. Visibility: absent before joinedIso (W1..W3), present from W4 onward
  assert.equal(isMemberActiveForWeek(lateMember, '2026-11-20', cfg.startIso), false);
  assert.equal(isMemberActiveForWeek(lateMember, '2026-11-27', cfg.startIso), false);
  assert.equal(isMemberActiveForWeek(lateMember, '2026-12-04', cfg.startIso), false);
  assert.equal(isMemberActiveForWeek(lateMember, '2026-12-11', cfg.startIso), true);
  assert.equal(isMemberActiveForWeek(lateMember, '2026-12-18', cfg.startIso), true);

  const stateBefore: SamityState = {
    config: cfg,
    officers: [],
    members: [baseMember, lateMember],
    entriesByMember: {},
    cashEntries: [],
    auditLogs: [],
  };
  // On W3 (before lateMember joined), weekly report & watchlist count ONLY baseMember
  const repW3 = computeWeeklyReport(stateBefore, '2026-12-04');
  assert.equal(repW3.activeCount, 1);
  assert.equal(repW3.expectedSavings, 200);
  const watchW3 = computeArrearsWatchlist(stateBefore, '2026-12-04');
  assert.deepEqual(watchW3.map((w) => w.member.id), [1]);

  // On W4 (joining day), weekly report includes BOTH members
  const repW4 = computeWeeklyReport(stateBefore, '2026-12-11');
  assert.equal(repW4.activeCount, 2);
  assert.equal(repW4.expectedSavings, 500);

  // 2. Joining day status: 3 pre-joining weeks with ZERO fine
  const stJoin = computeMemberWeekStatus(lateMember, {}, '2026-12-11', cfg, '2026-12-11');
  assert.equal(stJoin.isJoiningWeek, true);
  assert.equal(stJoin.preJoiningWeeksCount, 3);
  assert.equal(stJoin.preJoiningSavingsDue, 900);
  assert.equal(stJoin.totalPreviousFineDue, 0);
  assert.equal(stJoin.unpaidPreviousWeeks.every((w) => w.isPreJoining && w.netFine === 0), true);

  // 3. Single tick on joining day auto-collects 3 pre-joining weeks (900) + W4 (300) = 1200 with 0 fine
  const joinEntry = buildSingleTickEntry(lateMember, {}, '2026-12-11', cfg, 'সভাপতি');
  assert.equal(joinEntry.paid, true);
  assert.equal(joinEntry.savings, 1200);
  assert.equal(joinEntry.fine, 0);
  assert.equal(joinEntry.arrearsFine, 0);
  assert.deepEqual(joinEntry.covers, ['2026-11-20', '2026-11-27', '2026-12-04']);

  // If member misses W5 after joining, W5 accrues fine while W1..W3 stay covered
  const stW6Missed = computeMemberWeekStatus(
    lateMember,
    { '2026-12-11': joinEntry },
    '2026-12-25',
    cfg,
    '2026-12-25'
  );
  assert.equal(stW6Missed.unpaidPreviousWeeks.length, 1);
  assert.equal(stW6Missed.unpaidPreviousWeeks[0].iso, '2026-12-18');
  assert.equal(stW6Missed.unpaidPreviousWeeks[0].isPreJoining, false);
  assert.equal(stW6Missed.unpaidPreviousWeeks[0].netFine, 10);

  // 4. Share increase 3 -> 5 on W6 (2026-12-25) after paying W4 (1200 covering W1..W3) + W5 (300)
  // Must calculate extra 2 shares for ALL 5 past weeks (W1..W5) with NO double counting!
  const entriesPaid = {
    '2026-12-11': joinEntry,
    '2026-12-18': { ...blankWeeklyEntry('2026-12-18'), paid: true, savings: 300 },
  };
  const fromIso = getSmartCatchUpFromIso(lateMember, '2026-12-25', cfg.startIso);
  assert.equal(fromIso, '2026-11-20');
  const shareCalc = computeShareChangeCatchUp(lateMember, entriesPaid, cfg, fromIso, '2026-12-25', 3, 5);
  assert.equal(shareCalc.pastWeeksCount, 5);
  assert.equal(shareCalc.alreadyPaidPastSavings, 1500);
  assert.equal(shareCalc.pastShortfallTotal, 1000); // 5 weeks x 2 extra x 100
  assert.equal(shareCalc.paymentWeekNewDue, 500);
  assert.equal(shareCalc.suggestedFullArrearsTotal, 1500); // 1200 + 300 + 1500 = 3000 = 6 x 500!

  // 5. Unpaid mid-cycle joiner increases 3 -> 5 on W6 -> covers all 5 missed weeks + W6 = 3000
  const unpaidCalc = computeShareChangeCatchUp(lateMember, {}, cfg, fromIso, '2026-12-25', 3, 5);
  assert.equal(unpaidCalc.unpaidPastWeeksCount, 5);
  assert.equal(unpaidCalc.alreadyPaidPastSavings, 0);
  assert.equal(unpaidCalc.suggestedFullArrearsTotal, 3000);
});

test('multi-week passbook batch entry helpers detect dirty rows cleanly and preserve covers and fine waivers', async () => {
  const {
    blankWeeklyEntry,
    buildPassbookDraftEntry,
    isPassbookDraftDirty,
    passbookDraftFromEntry,
  } = await import('./samityMath');

  // Empty row -> blank draft is NOT dirty
  const blankDraft = passbookDraftFromEntry(null);
  assert.equal(isPassbookDraftDirty(null, blankDraft), false);

  // Typing savings marks row dirty and builds clean entry
  const filledDraft = { ...blankDraft, paid: true, savings: '500', loanOut: '2000', note: 'নতুন ঋণ' };
  assert.equal(isPassbookDraftDirty(null, filledDraft), true);
  const built = buildPassbookDraftEntry(null, '2026-11-27', filledDraft, 'ক্যাশিয়ার');
  assert.equal(built.paid, true);
  assert.equal(built.savings, 500);
  assert.equal(built.loanOut, 2000);
  assert.equal(built.collector, 'ক্যাশিয়ার');
  assert.equal(built.note, 'নতুন ঋণ');

  // Editing an existing entry with covers & waiver preserves those hidden fields intact
  const existing = {
    ...blankWeeklyEntry('2026-12-11'),
    paid: true,
    savings: 1200,
    covers: ['2026-11-20', '2026-11-27', '2026-12-04'],
    arrearsFine: 20,
    fine: 20,
    fineWaived: true,
    waivedAmount: 10,
    waiveNote: 'অসুস্থতা',
    note: 'যোগদান বকেয়া',
  };
  const roundTripDraft = passbookDraftFromEntry(existing);
  assert.equal(isPassbookDraftDirty(existing, roundTripDraft), false);

  const editedDraft = { ...roundTripDraft, loanIn: '500' };
  assert.equal(isPassbookDraftDirty(existing, editedDraft), true);
  const updated = buildPassbookDraftEntry(existing, '2026-12-11', editedDraft, 'সভাপতি');
  assert.equal(updated.savings, 1200);
  assert.equal(updated.loanIn, 500);
  assert.deepEqual(updated.covers, ['2026-11-20', '2026-11-27', '2026-12-04']);
  assert.equal(updated.arrearsFine, 20);
  assert.equal(updated.fineWaived, true);
  assert.equal(updated.waivedAmount, 10);
  assert.equal(updated.waiveNote, 'অসুস্থতা');
});



