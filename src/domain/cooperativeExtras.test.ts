import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArrearsReminderText,
  buildMemberReceiptText,
  buildSmsUrl,
  buildWhatsAppUrl,
  computeBackupHealth,
  computeFridayClosingSnapshot,
  computeLoanPortfolio,
  computeProfitDividendReport,
  computeReconciliationAlerts,
  normalizeBdPhoneForSms,
  normalizeBdPhoneForWa,
} from './cooperativeExtras';
import { blankWeeklyEntry, memberDocId } from './samityMath';
import { DEFAULT_CONFIG, MemberRecord, SamityConfig, SamityState } from './types';

const CFG: SamityConfig = {
  ...DEFAULT_CONFIG,
  startIso: '2026-11-20',
  sharePrice: 100,
  finePerWeek: 10,
  chargePerThousand: 5,
};

function makeMember(id: number, shares: number, phone = '01711223344'): MemberRecord {
  return {
    id,
    code: String(id).padStart(2, '0'),
    name: `সদস্য ${id}`,
    guardian: 'অভিভাবক',
    phone,
    address: 'কমলাপুর',
    linkedEmail: '',
    joinedIso: '2026-11-20',
    currentShares: shares,
    shareHistory: [{ effectiveFrom: '2026-11-20', shares, note: 'প্রাথমিক' }],
    inactive: false,
  };
}

test('receipt & arrears reminder text plus BD WhatsApp/SMS URL normalization', () => {
  assert.equal(normalizeBdPhoneForWa('01712-345678'), '8801712345678');
  assert.equal(normalizeBdPhoneForWa('+৮৮০১৭১২৩৪৫৬৭৮'), '8801712345678');
  assert.equal(normalizeBdPhoneForSms('+8801911223344'), '01911223344');
  assert.equal(normalizeBdPhoneForWa('123'), '');

  const m = makeMember(1, 2, '01711223344');
  const entries = {
    '2026-11-20': {
      ...blankWeeklyEntry('2026-11-20'),
      paid: true,
      savings: 200,
      loanOut: 5000,
      collector: 'ক্যাশিয়ার',
    },
    '2026-11-27': {
      ...blankWeeklyEntry('2026-11-27'),
      paid: true,
      savings: 200,
      loanIn: 1000,
      charge: 25,
      collector: 'ক্যাশিয়ার',
    },
  };

  const receipt = buildMemberReceiptText({ config: CFG, member: m, entries, iso: '2026-11-27' });
  assert.ok(receipt.includes('সাপ্তাহিক আদায় রসিদ'));
  assert.ok(receipt.includes('৳২০০'));
  assert.ok(receipt.includes('৳১,০০০'));
  assert.ok(receipt.includes('৳৪,০০০')); // remaining loan

  const waUrl = buildWhatsAppUrl(m.phone, receipt);
  const smsUrl = buildSmsUrl(m.phone, receipt);
  assert.ok(waUrl.startsWith('https://wa.me/8801711223344?text='));
  assert.ok(smsUrl.startsWith('sms:01711223344?body='));

  const reminder = buildArrearsReminderText({
    config: CFG,
    member: makeMember(2, 3),
    entries: {},
    iso: '2026-11-27',
  });
  assert.ok(reminder.includes('পূর্বের বকেয়া'));
  assert.ok(reminder.includes('৳৩০০'));
  assert.ok(reminder.includes('৳৬১০')); // W1 (300+10) + W2 (300) = 610
});

test('loan portfolio tracks active & cleared loans, remaining balance, and weeks since last repayment', () => {
  const m1 = makeMember(1, 2);
  const m2 = makeMember(2, 3);
  const state: SamityState = {
    config: CFG,
    officers: [],
    members: [m1, m2],
    entriesByMember: {
      [memberDocId(1)]: {
        '2026-11-20': { ...blankWeeklyEntry('2026-11-20'), paid: true, savings: 200, loanOut: 10000 },
        '2026-11-27': { ...blankWeeklyEntry('2026-11-27'), paid: true, savings: 200, loanIn: 2000, charge: 50 },
      },
      [memberDocId(2)]: {
        '2026-11-20': { ...blankWeeklyEntry('2026-11-20'), paid: true, savings: 300, loanOut: 4000 },
        '2026-12-04': { ...blankWeeklyEntry('2026-12-04'), paid: true, savings: 300, loanIn: 4000, charge: 20 },
      },
    },
    cashEntries: [],
    auditLogs: [],
  };

  // As of 2027-01-01 (5 weeks after m1's last repayment on 2026-11-27)
  const port = computeLoanPortfolio(state, '2027-01-01');
  assert.equal(port.activeCount, 1);
  assert.equal(port.clearedCount, 1);
  assert.equal(port.totalDisbursed, 14000);
  assert.equal(port.totalRepaid, 6000);
  assert.equal(port.totalOutstanding, 8000);
  assert.equal(port.expectedWeeklyCharge, 40); // 8k * 5/1k
  assert.equal(port.overdueAttentionCount, 1);
  assert.equal(port.items[0].member.id, 1);
  assert.equal(port.items[0].status, 'active');
  assert.equal(port.items[0].weeksSinceLastActivity, 5);
  assert.equal(port.items[1].status, 'cleared');
});

test('profit & dividend calculator splits distributable profit proportionally by shares after reserve', () => {
  const m1 = makeMember(1, 2); // 20%
  const m2 = makeMember(2, 8); // 80%
  const state: SamityState = {
    config: CFG,
    officers: [],
    members: [m1, m2],
    entriesByMember: {
      [memberDocId(1)]: {
        '2026-12-04': { ...blankWeeklyEntry('2026-12-04'), paid: true, savings: 200, charge: 600, fine: 100 },
      },
      [memberDocId(2)]: {
        '2026-12-04': { ...blankWeeklyEntry('2026-12-04'), paid: true, savings: 800, charge: 400, fine: 100 },
      },
    },
    cashEntries: [
      { id: 'i1', type: 'income', title: 'ভর্তি ফি', amount: 300, dateIso: '2026-12-10', collector: 'ক্যাশিয়ার', note: '' },
      { id: 'e1', type: 'expense', title: 'আপ্যায়ন', amount: 500, dateIso: '2026-12-12', collector: 'ক্যাশিয়ার', note: '' },
    ],
    auditLogs: [],
  };

  // Gross: 600+400 (charge) + 100+100 (fine) + 300 (other) = 1500
  // Net: 1500 - 500 = 1000. Reserve 10% = 100. Distributable = 900.
  const report = computeProfitDividendReport(state, '2026', 10);
  assert.equal(report.grossIncome, 1500);
  assert.equal(report.netProfit, 1000);
  assert.equal(report.reserveAmount, 100);
  assert.equal(report.distributableProfit, 900);
  assert.equal(report.totalEligibleShares, 10);
  assert.equal(report.profitPerShare, 90);
  assert.equal(report.rows[0].member.id, 2); // sorted by shares desc
  assert.equal(report.rows[0].dividendAmount, 720);
  assert.equal(report.rows[1].dividendAmount, 180);
});

test('friday cash closing snapshot matches net cash inflow/outflow', () => {
  const state: SamityState = {
    config: CFG,
    officers: [],
    members: [makeMember(1, 2)],
    entriesByMember: {
      [memberDocId(1)]: {
        '2026-11-27': {
          ...blankWeeklyEntry('2026-11-27'),
          paid: true,
          savings: 200,
          loanIn: 500,
          charge: 25,
          fine: 10,
          withdraw: 50,
        },
      },
    },
    cashEntries: [
      { id: 'e1', type: 'expense', title: 'খাতা', amount: 35, dateIso: '2026-11-27', collector: 'সভাপতি', note: '' },
    ],
    auditLogs: [],
  };
  const snap = computeFridayClosingSnapshot(state, '2026-11-27');
  // 200 + 500 + 25 + 10 - 50 - 35 = 650
  assert.equal(snap.expectedCash, 650);
  assert.equal(snap.paidCount, 1);
});

test('reconciliation audit catches negative savings, loan overpayment, zero paid entries, stale backup, and missing phones', () => {
  const state: SamityState = {
    config: CFG,
    officers: [],
    members: [makeMember(1, 2, ''), makeMember(2, 1, '01711223344')],
    entriesByMember: {
      [memberDocId(1)]: {
        '2026-11-20': { ...blankWeeklyEntry('2026-11-20'), paid: true, savings: 0, withdraw: 100, loanOut: 500, loanIn: 800 },
      },
    },
    cashEntries: [],
    auditLogs: [],
  };
  const tenDaysAgo = Date.now() - 10 * 24 * 60 * 60 * 1000;
  const backup = computeBackupHealth(tenDaysAgo, Date.now(), 7);
  assert.equal(backup.needsReminder, true);
  assert.equal(backup.daysSinceBackup, 10);

  const freshBackup = computeBackupHealth(Date.now(), Date.now(), 7);
  assert.equal(freshBackup.needsReminder, false);

  const alerts = computeReconciliationAlerts(state, '2026-11-27', tenDaysAgo, Date.now());
  const ids = alerts.map((a) => a.id);
  assert.ok(ids.includes('neg-sav-1'));
  assert.ok(ids.includes('overpay-loan-1'));
  assert.ok(ids.includes('zero-paid-1'));
  assert.ok(ids.includes('backup-reminder'));
  assert.ok(ids.includes('missing-phones'));
});
