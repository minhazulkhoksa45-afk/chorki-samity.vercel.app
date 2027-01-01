import React, { useMemo, useState } from 'react';
import {
  ClipboardCheck,
  UserPlus,
  FileSpreadsheet,
  Wallet,
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Printer,
  CalendarDays,
  BarChart3,
  ShieldAlert,
  CheckCircle2,
  Lock,
  Landmark,
} from 'lucide-react';
import { SamityState } from '../domain/types';
import {
  computeBackupHealth,
  computeReconciliationAlerts,
} from '../domain/cooperativeExtras';
import {
  ALL_FRIDAYS,
  computeArrearsWatchlist,
  computeCooperativeSummary,
  computeMonthlyReport,
  computeWeeklyReport,
  csvCell,
  formatBnMoney,
  formatWeekBnSerial,
  FRI_BY_ISO,
  getVisibleFridayOptions,
  MONTH_LIST,
  toBnDigits,
} from '../domain/samityMath';
import { NavTab } from './AppShell';
import { NoticesReadPanel } from './NoticeBoardPanel';

type ReportTab = 'weekly' | 'monthly' | 'summary';

export function DashboardView({
  state,
  selectedFridayIso,
  lastBackupAtMs,
  onSelectFriday,
  onNavigate,
  onQuickAddMember,
  onLoadOfficialMembers,
  onNotify,
}: {
  state: SamityState;
  selectedFridayIso: string;
  lastBackupAtMs?: number | null;
  onSelectFriday: (iso: string) => void;
  onNavigate: (tab: NavTab) => void;
  onQuickAddMember: () => void;
  onLoadOfficialMembers?: () => void;
  onNotify?: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [reportTab, setReportTab] = useState<ReportTab>('weekly');
  const fridayInfo = FRI_BY_ISO[selectedFridayIso] || ALL_FRIDAYS[0];
  const [selectedMonth, setSelectedMonth] = useState(fridayInfo.monthKey);

  React.useEffect(() => {
    setSelectedMonth(fridayInfo.monthKey);
  }, [fridayInfo.monthKey]);

  const fridayOptions = useMemo(
    () => getVisibleFridayOptions(state.config.startIso, fridayInfo.iso),
    [state.config.startIso, fridayInfo.iso]
  );
  const summary = useMemo(() => computeCooperativeSummary(state), [state]);
  const weekly = useMemo(
    () => computeWeeklyReport(state, fridayInfo.iso, true),
    [state, fridayInfo.iso]
  );
  const monthly = useMemo(
    () => (reportTab === 'monthly' ? computeMonthlyReport(state, selectedMonth) : null),
    [reportTab, state, selectedMonth]
  );
  const watchlist = useMemo(
    () => computeArrearsWatchlist(state, fridayInfo.iso, 6),
    [state, fridayInfo.iso]
  );
  const alerts = useMemo(
    () => computeReconciliationAlerts(state, fridayInfo.iso, lastBackupAtMs),
    [state, fridayInfo.iso, lastBackupAtMs]
  );
  const backupHealth = useMemo(
    () => computeBackupHealth(lastBackupAtMs),
    [lastBackupAtMs]
  );
  const closingRecord = state.weekClosings?.[fridayInfo.iso] || null;
  const notices = state.notices || [];

  const activeFridays = useMemo(
    () => ALL_FRIDAYS.filter((f) => f.iso >= state.config.startIso),
    [state.config.startIso]
  );
  const activeMonths = useMemo(
    () => MONTH_LIST.filter((m) => m.key >= state.config.startIso.slice(0, 7)),
    [state.config.startIso]
  );

  const fridayIndex = useMemo(
    () => activeFridays.findIndex((f) => f.iso === fridayInfo.iso),
    [activeFridays, fridayInfo.iso]
  );
  const monthIndex = useMemo(
    () => activeMonths.findIndex((m) => m.key === selectedMonth),
    [activeMonths, selectedMonth]
  );

  const stepFriday = (delta: number) => {
    const nextIdx = fridayIndex + delta;
    if (nextIdx >= 0 && nextIdx < activeFridays.length) {
      onSelectFriday(activeFridays[nextIdx].iso);
    }
  };

  const stepMonth = (delta: number) => {
    const nextIdx = monthIndex + delta;
    if (nextIdx >= 0 && nextIdx < activeMonths.length) {
      const m = activeMonths[nextIdx];
      setSelectedMonth(m.key);
      const firstFri = activeFridays.find((f) => f.monthKey === m.key);
      if (firstFri) onSelectFriday(firstFri.iso);
    }
  };

  const exportMonthlyCsv = () => {
    const monthlyReport = monthly || computeMonthlyReport(state, selectedMonth);
    const headers = [
      'সপ্তাহ',
      'তারিখ',
      'আদায় সদস্য',
      'সক্রিয় সদস্য',
      'আদায় হার (%)',
      'সঞ্চয় জমা',
      'উত্তোলন',
      'নতুন ঋণ',
      'ঋণ আদায়',
      'সার্ভিস চার্জ',
      'জরিমানা আদায়',
      'জরিমানা মাফ',
      'নিট প্রবাহ',
    ];
    const lines = [headers.map(csvCell).join(',')];
    for (const w of monthlyReport.weeks) {
      lines.push(
        [
          w.bnSerial,
          w.bnDate,
          w.paidCount,
          w.activeCount,
          w.collectionPercent,
          w.savingsIn,
          w.withdrawOut,
          w.loanOut,
          w.loanIn,
          w.chargeIn,
          w.fineIn,
          w.fineWaived,
          w.netCashFlow,
        ]
          .map(csvCell)
          .join(',')
      );
    }
    lines.push(
      [
        'সর্বমোট',
        monthlyReport.monthLabel,
        '',
        monthlyReport.activeCount,
        monthlyReport.avgCollectionPercent,
        monthlyReport.savingsIn,
        monthlyReport.withdrawOut,
        monthlyReport.loanOut,
        monthlyReport.loanIn,
        monthlyReport.chargeIn,
        monthlyReport.fineIn,
        monthlyReport.fineWaived,
        monthlyReport.netCashFlow,
      ]
        .map(csvCell)
        .join(',')
    );
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chorki-monthly-report-${selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.(`${monthlyReport.monthLabel} মাসের রিপোর্ট CSV ডাউনলোড হয়েছে।`);
  };

  const exportWeeklyCsv = () => {
    const headers = [
      'সপ্তাহ',
      'তারিখ',
      'আদায় সদস্য',
      'বাকি সদস্য',
      'সঞ্চয় জমা',
      'উত্তোলন',
      'নতুন ঋণ',
      'ঋণ আদায়',
      'সার্ভিস চার্জ',
      'জরিমানা আদায়',
      'জরিমানা মাফ',
      'অন্যান্য আয়',
      'খরচ',
      'মোট আয়',
      'মোট ব্যয় ও বিতরণ',
      'নিট প্রবাহ',
    ];
    const lines = [
      headers.map(csvCell).join(','),
      [
        weekly.bnSerial,
        weekly.bnDate,
        weekly.paidCount,
        weekly.unpaidCount,
        weekly.savingsIn,
        weekly.withdrawOut,
        weekly.loanOut,
        weekly.loanIn,
        weekly.chargeIn,
        weekly.fineIn,
        weekly.fineWaived,
        weekly.otherIncomeIn,
        weekly.expenseOut,
        weekly.totalInflow,
        weekly.totalOutflow,
        weekly.netCashFlow,
      ]
        .map(csvCell)
        .join(','),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chorki-weekly-report-${weekly.iso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.(`সপ্তাহ #${weekly.bnSerial} রিপোর্ট CSV ডাউনলোড হয়েছে।`);
  };

  const recentLogs = state.auditLogs.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Page Title & Quick Actions */}
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h2 className="text-2xl font-bold text-[#111e2e]">ড্যাশবোর্ড ও রিপোর্ট</h2>
          <p className="text-sm text-[#4e6075] mt-0.5 tabular-nums-bn">
            প্রতি শেয়ার {formatBnMoney(state.config.sharePrice)} · জরিমানা {formatBnMoney(state.config.finePerWeek)}/সপ্তাহ · মোট {toBnDigits(summary.totalShares)}টি শেয়ার
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onQuickAddMember}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#cbd5e1] bg-white text-sm font-semibold text-[#111e2e] hover:bg-[#edf1f6] transition-colors whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4 text-[#0f766e]" />
            <span>নতুন সদস্য</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('collection')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744] transition-colors whitespace-nowrap"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>সাপ্তাহিক আদায় শুরু</span>
          </button>
        </div>
      </div>

      {/* Empty State One-Click Official Roster Loader */}
      {state.members.length === 0 && (
        <div className="p-4 rounded-xl bg-[#fef7e6] border border-[#f0d59a] text-[#78350f] text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>এখনো কোনো সদস্য যুক্ত নেই। এক ক্লিকেই ২০/১১/২০২৬ থেকে শুরু হওয়া ১০২ জন সদস্য ও তাদের শেয়ার এবং খতিয়ান পৃষ্ঠা নম্বর লোড করুন।</span>
          </div>
          {onLoadOfficialMembers && (
            <button
              type="button"
              onClick={onLoadOfficialMembers}
              className="px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744] transition-colors whitespace-nowrap shrink-0"
            >
              ১০২ জন সদস্য লোড করুন
            </button>
          )}
        </div>
      )}

      {/* Primary Cash in Hand Banner */}
      <section className="bg-[#0f2744] text-white rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 no-print">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[#bfd1e5] text-sm font-medium">
            <Wallet className="w-4 h-4" />
            <span>রেকর্ডকৃত নগদ তহবিল (আসল জমা-খরচ)</span>
          </div>
          <p className="text-4xl font-bold tabular-nums-bn tracking-tight">
            {formatBnMoney(summary.recordedCashBalance)}
          </p>
          <p className="text-xs text-[#bfd1e5] tabular-nums-bn">
            শেয়ার মূলধনসহ সম্ভাব্য মোট {formatBnMoney(summary.cashInHand)} (শেয়ার {formatBnMoney(summary.shareCapital)}) · নিট সঞ্চয় {formatBnMoney(summary.netSavings)} · চলমান ঋণ {formatBnMoney(summary.loanBalance)}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 lg:gap-7 border-t lg:border-t-0 lg:border-l border-white/15 pt-4 lg:pt-0 lg:pl-7">
          <div>
            <p className="text-xs text-[#bfd1e5]">সক্রিয় সদস্য</p>
            <p className="text-2xl font-bold tabular-nums-bn mt-0.5">{toBnDigits(weekly.activeCount)} জন</p>
            <p className="text-[11px] text-[#9ab3cf] mt-0.5">নিষ্ক্রিয় {toBnDigits(Math.max(0, state.members.length - weekly.activeCount))} জন</p>
          </div>
          <div>
            <p className="text-xs text-[#bfd1e5]">এই শুক্রবার আদায়</p>
            <p className="text-2xl font-bold tabular-nums-bn mt-0.5">{toBnDigits(weekly.paidCount)} / {toBnDigits(weekly.activeCount)}</p>
            <p className="text-[11px] text-[#9ab3cf] mt-0.5 flex items-center gap-1">
              {closingRecord?.locked && <Lock className="w-3 h-3 text-[#fcd34d]" />}
              <span>{closingRecord?.locked ? 'হিসাব লক করা' : `হার ${toBnDigits(weekly.collectionPercent)}% · বাকি ${toBnDigits(weekly.unpaidCount)} জন`}</span>
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-xs text-[#bfd1e5]">বকেয়া জরিমানা</p>
            <p className="text-2xl font-bold tabular-nums-bn text-[#fcd34d] mt-0.5">{formatBnMoney(weekly.totalFineDue)}</p>
            <p className="text-[11px] text-[#9ab3cf] mt-0.5">ব্যাকআপ: {backupHealth.daysSinceBackup === 0 ? 'আজই' : backupHealth.daysSinceBackup === null ? 'নেওয়া হয়নি' : `${toBnDigits(backupHealth.daysSinceBackup)} দিন আগে`}</p>
          </div>
        </div>
      </section>

      {/* Pinned Cooperative Notices */}
      {notices.length > 0 && (
        <div className="no-print">
          <NoticesReadPanel notices={notices} title="সাম্প্রতিক নোটিশ" maxItems={2} />
        </div>
      )}

      {/* Reconciliation Audit & Backup Reminder Strip */}
      <section className="bg-white border border-[#dde3ec] rounded-2xl p-4 sm:p-5 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {alerts.some((a) => a.severity === 'error' || a.severity === 'warning') ? (
              <ShieldAlert className="w-4 h-4 text-[#b45309] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#0f766e] shrink-0" />
            )}
            <h3 className="text-sm font-bold text-[#111e2e]">হিসাব যাচাই ও ব্যাকআপ অবস্থা</h3>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="inline-flex items-center gap-1 font-semibold text-[#0f766e] hover:underline whitespace-nowrap"
            >
              <Landmark className="w-3.5 h-3.5" />
              <span>ঋণ ও লভ্যাংশ</span>
            </button>
            <span className="text-[#cbd5e1]">·</span>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="font-semibold text-[#0f2744] hover:underline whitespace-nowrap"
            >
              ব্যাকআপ নিন
            </button>
          </div>
        </div>

        {alerts.length === 0 ? (
          <p className="text-xs text-[#0f766e] font-medium">
            সব হিসাব স্বাভাবিক আছে এবং সাম্প্রতিক ব্যাকআপ সংরক্ষিত রয়েছে।
          </p>
        ) : (
          <ul className="divide-y divide-[#e8edf3]">
            {alerts.slice(0, 5).map((item) => (
              <li key={item.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className={`text-xs font-bold ${
                    item.severity === 'error'
                      ? 'text-[#b91c1c]'
                      : item.severity === 'warning'
                        ? 'text-[#b45309]'
                        : 'text-[#0f2744]'
                  }`}>
                    {item.title}
                  </p>
                  <p className="text-xs text-[#586a7e] mt-0.5 tabular-nums-bn">{item.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(item.actionTab)}
                  className="px-2.5 py-1 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#edf1f6] text-[11px] font-semibold text-[#0f2744] whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  দেখুন
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ==================== WEEKLY / MONTHLY / SUMMARY REPORT CENTER ==================== */}
      <section className="bg-white border border-[#dde3ec] rounded-2xl overflow-hidden">
        {/* Printable Header */}
        <div className="hidden print-only text-center p-4 border-b border-[#dde3ec]">
          <h1 className="text-xl font-bold">{state.config.name}</h1>
          <p className="text-sm">{state.config.address} · স্থাপিত {state.config.established}</p>
          <p className="text-sm font-semibold mt-1">
            {reportTab === 'weekly'
              ? `সাপ্তাহিক রিপোর্ট — সপ্তাহ #${weekly.bnSerial} (${weekly.bnDate})`
              : reportTab === 'monthly' && monthly
                ? `মাসিক রিপোর্ট — ${monthly.monthLabel}`
                : 'সমিতির সর্বমোট আর্থিক সারসংক্ষেপ'}
          </p>
        </div>

        {/* Report Toolbar */}
        <div className="px-5 py-4 border-b border-[#e8edf3] flex flex-col xl:flex-row xl:items-center justify-between gap-3 no-print">
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1 bg-[#edf1f6] p-1 rounded-xl w-full sm:w-fit">
            <button
              type="button"
              onClick={() => setReportTab('weekly')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                reportTab === 'weekly' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
              }`}
            >
              <CalendarDays className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">সাপ্তাহিক</span>
              <span className="hidden sm:inline">সাপ্তাহিক রিপোর্ট</span>
            </button>
            <button
              type="button"
              onClick={() => setReportTab('monthly')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                reportTab === 'monthly' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">মাসিক</span>
              <span className="hidden sm:inline">মাসিক রিপোর্ট</span>
            </button>
            <button
              type="button"
              onClick={() => setReportTab('summary')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                reportTab === 'summary' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
              }`}
            >
              <Wallet className="w-4 h-4 shrink-0" />
              <span>সর্বমোট</span>
            </button>
          </div>

          {/* Date/Month Picker + Export */}
          <div className="flex flex-wrap items-center gap-2">
            {reportTab === 'weekly' && (
              <>
                <div className="inline-flex items-center border border-[#cbd5e1] rounded-lg bg-white overflow-hidden">
                  <button
                    type="button"
                    aria-label="আগের শুক্রবার"
                    disabled={fridayIndex <= 0}
                    onClick={() => stepFriday(-1)}
                    className="h-9 w-9 flex items-center justify-center hover:bg-[#f4f6f9] disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <select
                    aria-label="রিপোর্টের শুক্রবার নির্বাচন"
                    value={fridayInfo.iso}
                    onChange={(e) => onSelectFriday(e.target.value)}
                    className="h-9 px-2.5 text-xs sm:text-sm bg-white border-x border-[#e2e8f0] focus:outline-none"
                  >
                    {fridayOptions.map((f) => (
                      <option key={f.iso} value={f.iso}>
                        সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label="পরের শুক্রবার"
                    disabled={fridayIndex < 0 || fridayIndex >= activeFridays.length - 1}
                    onClick={() => stepFriday(1)}
                    className="h-9 w-9 flex items-center justify-center hover:bg-[#f4f6f9] disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={exportWeeklyCsv}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold hover:bg-[#f4f6f9] whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#0f766e]" />
                  <span>CSV</span>
                </button>
              </>
            )}

            {reportTab === 'monthly' && (
              <>
                <div className="inline-flex items-center border border-[#cbd5e1] rounded-lg bg-white overflow-hidden">
                  <button
                    type="button"
                    aria-label="আগের মাস"
                    disabled={monthIndex <= 0}
                    onClick={() => stepMonth(-1)}
                    className="h-9 w-9 flex items-center justify-center hover:bg-[#f4f6f9] disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <select
                    aria-label="রিপোর্টের মাস নির্বাচন"
                    value={selectedMonth}
                    onChange={(e) => {
                      setSelectedMonth(e.target.value);
                      const first = activeFridays.find((f) => f.monthKey === e.target.value);
                      if (first) onSelectFriday(first.iso);
                    }}
                    className="h-9 px-2.5 text-xs sm:text-sm bg-white border-x border-[#e2e8f0] focus:outline-none"
                  >
                    {activeMonths.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label="পরের মাস"
                    disabled={monthIndex >= activeMonths.length - 1}
                    onClick={() => stepMonth(1)}
                    className="h-9 w-9 flex items-center justify-center hover:bg-[#f4f6f9] disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={exportMonthlyCsv}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold hover:bg-[#f4f6f9] whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#0f766e]" />
                  <span>CSV</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744] whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>প্রিন্ট</span>
            </button>
          </div>
        </div>

        {/* WEEKLY REPORT BODY */}
        {reportTab === 'weekly' && (
          <div className="p-5 space-y-5">
            {/* Progress Strip */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-bold text-[#111e2e]">
                  সপ্তাহ #{weekly.bnSerial} ({weekly.bnDate}) — আদায় অগ্রগতি
                </span>
                <span className="font-semibold text-[#0f766e] tabular-nums-bn">
                  {toBnDigits(weekly.paidCount)} / {toBnDigits(weekly.activeCount)} জন ({toBnDigits(weekly.collectionPercent)}%)
                </span>
              </div>
              <div className="w-full h-2.5 bg-[#e2e8f0] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0f766e] transition-all duration-300"
                  style={{ width: `${Math.min(100, weekly.collectionPercent)}%` }}
                />
              </div>
              <p className="text-xs text-[#586a7e] tabular-nums-bn">
                প্রত্যাশিত সঞ্চয় {formatBnMoney(weekly.expectedSavings)} · আদায় হয়েছে {formatBnMoney(weekly.savingsIn)} · বাকি {toBnDigits(weekly.unpaidCount)} জন
              </p>
            </div>

            {/* Inflow / Outflow / Net Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#f0fdfa] border border-[#99ddd2] rounded-xl p-4 space-y-2">
                <p className="text-xs font-semibold text-[#0f766e]">মোট আয় (জমা)</p>
                <p className="text-2xl font-bold text-[#0f2744] tabular-nums-bn">{formatBnMoney(weekly.totalInflow)}</p>
                <div className="text-xs text-[#334155] space-y-1 pt-2 border-t border-[#cceee8] tabular-nums-bn">
                  <div className="flex justify-between"><span>সঞ্চয় জমা</span><span className="font-semibold">{formatBnMoney(weekly.savingsIn)}</span></div>
                  <div className="flex justify-between"><span>ঋণ আদায়</span><span className="font-semibold">{formatBnMoney(weekly.loanIn)}</span></div>
                  <div className="flex justify-between"><span>সার্ভিস চার্জ</span><span className="font-semibold">{formatBnMoney(weekly.chargeIn)}</span></div>
                  <div className="flex justify-between"><span>জরিমানা আদায়</span><span className="font-semibold">{formatBnMoney(weekly.fineIn)}</span></div>
                  <div className="flex justify-between"><span>অন্যান্য আয়</span><span className="font-semibold">{formatBnMoney(weekly.otherIncomeIn)}</span></div>
                </div>
              </div>

              <div className="bg-[#fef2f2] border border-[#f5c4c4] rounded-xl p-4 space-y-2">
                <p className="text-xs font-semibold text-[#b91c1c]">মোট ব্যয় ও ঋণ বিতরণ</p>
                <p className="text-2xl font-bold text-[#7f1d1d] tabular-nums-bn">{formatBnMoney(weekly.totalOutflow)}</p>
                <div className="text-xs text-[#4c2c2c] space-y-1 pt-2 border-t border-[#f8d4d4] tabular-nums-bn">
                  <div className="flex justify-between"><span>নতুন ঋণ প্রদান</span><span className="font-semibold">{formatBnMoney(weekly.loanOut)}</span></div>
                  <div className="flex justify-between"><span>সঞ্চয় উত্তোলন</span><span className="font-semibold">{formatBnMoney(weekly.withdrawOut)}</span></div>
                  <div className="flex justify-between"><span>অন্যান্য খরচ</span><span className="font-semibold">{formatBnMoney(weekly.expenseOut)}</span></div>
                  <div className="flex justify-between text-[#92400e] pt-1"><span>জরিমানা মাফ (হিসাববহির্ভূত)</span><span className="font-semibold">{formatBnMoney(weekly.fineWaived)}</span></div>
                </div>
              </div>

              <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-xl p-4 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-[#4e6075]">নিট সাপ্তাহিক ক্যাশ প্রবাহ</p>
                  <p className={`text-3xl font-bold tabular-nums-bn ${weekly.netCashFlow >= 0 ? 'text-[#0f766e]' : 'text-[#b91c1c]'}`}>
                    {formatBnMoney(weekly.netCashFlow)}
                  </p>
                  <p className="text-xs text-[#586a7e]">
                    {weekly.netCashFlow >= 0
                      ? 'এই সপ্তাহে ক্যাশে টাকা বৃদ্ধি পেয়েছে।'
                      : 'ঋণ বিতরণ বা উত্তোলনের কারণে এই সপ্তাহে ক্যাশ থেকে টাকা বেশি বের হয়েছে।'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('collection')}
                  className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744] transition-colors no-print"
                >
                  <span>এই সপ্তাহের আদায় ও এন্ট্রি খুলুন</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MONTHLY REPORT BODY */}
        {reportTab === 'monthly' && monthly && (
          <div className="p-5 space-y-5">
            {/* Monthly Headline KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#f0fdfa] border border-[#99ddd2] rounded-xl p-4">
                <p className="text-xs font-medium text-[#0f766e]">মাসের মোট আয়</p>
                <p className="text-xl sm:text-2xl font-bold text-[#0f2744] tabular-nums-bn mt-1">{formatBnMoney(monthly.totalInflow)}</p>
                <p className="text-[11px] text-[#4e6075] mt-1 tabular-nums-bn">সঞ্চয় {formatBnMoney(monthly.savingsIn)} · ঋণ আদায় {formatBnMoney(monthly.loanIn)}</p>
              </div>
              <div className="bg-[#fef2f2] border border-[#f5c4c4] rounded-xl p-4">
                <p className="text-xs font-medium text-[#b91c1c]">মাসের মোট ব্যয়/বিতরণ</p>
                <p className="text-xl sm:text-2xl font-bold text-[#7f1d1d] tabular-nums-bn mt-1">{formatBnMoney(monthly.totalOutflow)}</p>
                <p className="text-[11px] text-[#5b3232] mt-1 tabular-nums-bn">ঋণ {formatBnMoney(monthly.loanOut)} · খরচ {formatBnMoney(monthly.expenseOut)}</p>
              </div>
              <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-xl p-4">
                <p className="text-xs font-medium text-[#4e6075]">মাসিক নিট তহবিল প্রবাহ</p>
                <p className={`text-xl sm:text-2xl font-bold tabular-nums-bn mt-1 ${monthly.netCashFlow >= 0 ? 'text-[#0f766e]' : 'text-[#b91c1c]'}`}>
                  {formatBnMoney(monthly.netCashFlow)}
                </p>
                <p className="text-[11px] text-[#586a7e] mt-1 tabular-nums-bn">চার্জ+জরিমানা {formatBnMoney(monthly.chargeIn + monthly.fineIn)}</p>
              </div>
              <div className="bg-[#fef7e6] border border-[#f0d59a] rounded-xl p-4">
                <p className="text-xs font-medium text-[#78350f]">গড় আদায় হার ও মাফ</p>
                <p className="text-xl sm:text-2xl font-bold text-[#78350f] tabular-nums-bn mt-1">{toBnDigits(monthly.avgCollectionPercent)}%</p>
                <p className="text-[11px] text-[#854d0e] mt-1 tabular-nums-bn">জরিমানা মাফ {formatBnMoney(monthly.fineWaived)}</p>
              </div>
            </div>

            {/* Week-by-Week Breakdown Table */}
            <div className="overflow-x-auto border border-[#dde3ec] rounded-xl">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-[#f4f6f9] text-[#334155] text-xs border-b border-[#dde3ec]">
                    <th className="py-2.5 px-3 text-left whitespace-nowrap">শুক্রবার</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">আদায়</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">সঞ্চয়</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">উত্তোলন</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">নতুন ঋণ</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">ঋণ আদায়</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">চার্জ+জরিমানা</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">নিট</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {monthly.weeks.map((w) => (
                    <tr
                      key={w.iso}
                      onClick={() => {
                        onSelectFriday(w.iso);
                        onNavigate('collection');
                      }}
                      className="hover:bg-[#eefaf8] cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 font-semibold text-[#0f766e] whitespace-nowrap tabular-nums-bn">
                        #{w.bnSerial} · {w.bnDate}
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums-bn whitespace-nowrap">
                        {toBnDigits(w.paidCount)}/{toBnDigits(w.activeCount)} ({toBnDigits(w.collectionPercent)}%)
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{formatBnMoney(w.savingsIn)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{w.withdrawOut > 0 ? formatBnMoney(w.withdrawOut) : '—'}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{w.loanOut > 0 ? formatBnMoney(w.loanOut) : '—'}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{w.loanIn > 0 ? formatBnMoney(w.loanIn) : '—'}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{formatBnMoney(w.chargeIn + w.fineIn)}</td>
                      <td className={`py-2.5 px-3 text-right tabular-nums-bn font-semibold ${w.netCashFlow >= 0 ? 'text-[#0f766e]' : 'text-[#b91c1c]'}`}>
                        {formatBnMoney(w.netCashFlow)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#f4f6f9] border-t-2 border-[#cbd5e1] font-bold text-[#111e2e] tabular-nums-bn">
                    <td className="py-3 px-3 whitespace-nowrap">সর্বমোট ({monthly.monthLabel})</td>
                    <td className="py-3 px-3 text-center">গড় {toBnDigits(monthly.avgCollectionPercent)}%</td>
                    <td className="py-3 px-3 text-right">{formatBnMoney(monthly.savingsIn)}</td>
                    <td className="py-3 px-3 text-right">{formatBnMoney(monthly.withdrawOut)}</td>
                    <td className="py-3 px-3 text-right">{formatBnMoney(monthly.loanOut)}</td>
                    <td className="py-3 px-3 text-right">{formatBnMoney(monthly.loanIn)}</td>
                    <td className="py-3 px-3 text-right">{formatBnMoney(monthly.chargeIn + monthly.fineIn)}</td>
                    <td className={`py-3 px-3 text-right ${monthly.netCashFlow >= 0 ? 'text-[#0f766e]' : 'text-[#b91c1c]'}`}>
                      {formatBnMoney(monthly.netCashFlow)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="text-xs text-[#607387] tabular-nums-bn no-print">
              * মাসের অন্যান্য আয় ({formatBnMoney(monthly.otherIncomeIn)}) ও অন্যান্য খরচ ({formatBnMoney(monthly.expenseOut)}) ওপরের মোট হিসাবের সাথে যুক্ত আছে। যেকোনো শুক্রবারের সারিতে ক্লিক করলে ওই দিনের আদায় পেজ খুলবে।
            </p>
          </div>
        )}

        {/* ALL-TIME SUMMARY BODY */}
        {reportTab === 'summary' && (
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">নিট সঞ্চয় জমা</p>
              <p className="text-2xl font-bold text-[#0f766e] tabular-nums-bn mt-1.5">{formatBnMoney(summary.netSavings)}</p>
              <p className="text-xs text-[#586a7e] mt-1 tabular-nums-bn">জমা {formatBnMoney(summary.savingsIn)} · উত্তোলন {formatBnMoney(summary.withdrawOut)}</p>
            </div>
            <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">মাঠে চলমান ঋণ</p>
              <p className="text-2xl font-bold text-[#111e2e] tabular-nums-bn mt-1.5">{formatBnMoney(summary.loanBalance)}</p>
              <p className="text-xs text-[#586a7e] mt-1 tabular-nums-bn">বিতরণ {formatBnMoney(summary.loanOut)} · ফেরত {formatBnMoney(summary.loanIn)}</p>
            </div>
            <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">সার্ভিস চার্জ ও জরিমানা</p>
              <p className="text-2xl font-bold text-[#111e2e] tabular-nums-bn mt-1.5">{formatBnMoney(summary.chargeIn + summary.fineIn)}</p>
              <p className="text-xs text-[#586a7e] mt-1 tabular-nums-bn">চার্জ {formatBnMoney(summary.chargeIn)} · জরিমানা {formatBnMoney(summary.fineIn)}</p>
            </div>
            <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">অন্যান্য আয় ও খরচ</p>
              <p className="text-2xl font-bold text-[#111e2e] tabular-nums-bn mt-1.5">{formatBnMoney(summary.otherIncomeIn - summary.expenseOut)}</p>
              <p className="text-xs text-[#586a7e] mt-1 tabular-nums-bn">আয় {formatBnMoney(summary.otherIncomeIn)} · খরচ {formatBnMoney(summary.expenseOut)}</p>
            </div>
          </div>
        )}
      </section>

      {/* Lower Action Grid: Arrears Watchlist + Quick Links + Recent Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 no-print">
        {/* Arrears Watchlist */}
        <section className="lg:col-span-5 bg-white border border-[#dde3ec] rounded-xl p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#111e2e]">মনোযোগ দরকার (বকেয়া তালিকা)</h3>
            <button
              type="button"
              onClick={() => onNavigate('collection')}
              className="text-xs font-semibold text-[#0f766e] hover:underline whitespace-nowrap"
            >
              সব দেখুন
            </button>
          </div>

          {watchlist.length === 0 ? (
            <div className="py-6 text-center text-sm text-[#4e6075]">
              এই শুক্রবার পর্যন্ত কারো পূর্বের বকেয়া নেই।
            </div>
          ) : (
            <ul className="divide-y divide-[#e8edf3]">
              {watchlist.map((item) => (
                <li key={item.member.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111e2e] truncate">
                      <span className="text-[#0f766e] tabular-nums-bn mr-1">#{toBnDigits(item.member.code)}</span>
                      {item.member.name}
                    </p>
                    <p className="text-xs text-[#b91c1c] tabular-nums-bn">
                      {toBnDigits(item.missedWeeks)} সপ্তাহ বাকি · সঞ্চয় {formatBnMoney(item.savingsDue)} · জরিমানা {formatBnMoney(item.fineDue)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('collection')}
                    className="px-2.5 py-1.5 rounded-lg border border-[#cbd5e1] bg-[#f4f6f9] hover:bg-[#e2e8f0] text-xs font-semibold text-[#0f2744] shrink-0 whitespace-nowrap"
                  >
                    আদায়
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="pt-2 border-t border-[#e8edf3] grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('members')}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f4f6f9] text-xs font-semibold text-[#111e2e]"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#0f766e]" />
              <span>সদস্য ও পাসবই</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('khotiyan')}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f4f6f9] text-xs font-semibold text-[#111e2e]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#0f766e]" />
              <span>পূর্ণ খতিয়ান</span>
            </button>
          </div>
        </section>

        {/* Recent Activity Log */}
        <section className="lg:col-span-7 bg-white border border-[#dde3ec] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-base font-bold text-[#111e2e]">সাম্প্রতিক কার্যবিবরণী</h3>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-semibold text-[#0f766e] hover:underline whitespace-nowrap"
            >
              সব দেখুন
            </button>
          </div>

          {recentLogs.length === 0 ? (
            <p className="text-sm text-[#607387] py-8 text-center">
              এখনো কোনো কার্যবিবরণী নথিভুক্ত হয়নি।
            </p>
          ) : (
            <ul className="divide-y divide-[#e8edf3]">
              {recentLogs.map((log) => (
                <li key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111e2e] truncate">
                      {log.action}
                      <span className="font-normal text-[#4e6075]"> · {log.detail}</span>
                    </p>
                    <p className="text-xs text-[#64748b] mt-0.5">দায়িত্বপ্রাপ্ত: {log.who}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
