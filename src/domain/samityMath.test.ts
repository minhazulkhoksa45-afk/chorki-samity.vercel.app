import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIndividualFineWaiveEntry,
  buildSingleTickEntry,
  buildSingleUntickEntry,
  calcServiceCharge,
  computeCooperativeSummary,
  computeMemberLedger,
  computeMemberWeekStatus,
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
