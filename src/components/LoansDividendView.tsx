import React, { useMemo, useState } from 'react';
import {
  Landmark,
  PieChart,
  Search,
  Printer,
  Download,
  FileSpreadsheet,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
} from 'lucide-react';
import { MemberRecord, SamityState } from '../domain/types';
import {
  computeLoanPortfolio,
  computeProfitDividendReport,
  getAvailableReportYears,
} from '../domain/cooperativeExtras';
import {
  csvCell,
  formatBnMoney,
  formatIsoToBnDate,
  toBnDigits,
} from '../domain/samityMath';
import { ReceiptShareModal } from './ReceiptShareModal';

type HubTab = 'loans' | 'dividend';
type LoanFilter = 'active' | 'cleared' | 'all';

export function LoansDividendView({
  state,
  selectedFridayIso,
  onOpenMemberPassbook,
  onOpenKhotiyan,
  onNotify,
}: {
  state: SamityState;
  selectedFridayIso: string;
  onOpenMemberPassbook: (memberId: number) => void;
  onOpenKhotiyan: () => void;
  onNotify?: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [tab, setTab] = useState<HubTab>('loans');
  const [loanFilter, setLoanFilter] = useState<LoanFilter>('active');
  const [queryText, setQueryText] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [reservePercent, setReservePercent] = useState<number>(10);
  const [includeInactive, setIncludeInactive] = useState<boolean>(false);
  const [receiptTarget, setReceiptTarget] = useState<{ member: MemberRecord; mode: 'receipt' | 'reminder' } | null>(null);

  const portfolio = useMemo(
    () => computeLoanPortfolio(state, selectedFridayIso),
    [state, selectedFridayIso]
  );

  const years = useMemo(() => getAvailableReportYears(state), [state]);

  const dividend = useMemo(
    () => computeProfitDividendReport(state, yearFilter, reservePercent, includeInactive),
    [state, yearFilter, reservePercent, includeInactive]
  );

  const filteredLoans = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return portfolio.items.filter((item) => {
      if (loanFilter !== 'all' && item.status !== loanFilter) return false;
      if (!q) return true;
      return (
        item.member.name.toLowerCase().includes(q) ||
        item.member.code.includes(q) ||
        item.member.phone.includes(q)
      );
    });
  }, [portfolio.items, loanFilter, queryText]);

  const exportDividendCsv = () => {
    const headers = [
      'সদস্য নং',
      'নাম',
      'শেয়ার সংখ্যা',
      'অংশ (%)',
      'প্রাপ্য লভ্যাংশ',
      'মোট সঞ্চয় জমা',
      'বর্তমান ঋণ বাকি',
    ];
    const lines = [headers.map(csvCell).join(',')];
    for (const r of dividend.rows) {
      lines.push(
        [
          r.member.code,
          r.member.name,
          r.shares,
          r.sharePercent.toFixed(2),
          r.dividendAmount,
          r.totalSavings,
          r.loanBalance,
        ]
          .map(csvCell)
          .join(',')
      );
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chorki-dividend-${yearFilter}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('লভ্যাংশ বণ্টন তালিকা CSV ডাউনলোড হয়েছে।');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h2 className="text-2xl font-bold text-[#111e2e]">ঋণ ও লভ্যাংশ হিসাব</h2>
          <p className="text-sm text-[#4e6075] mt-0.5 tabular-nums-bn">
            সার্ভিস চার্জ {formatBnMoney(state.config.chargePerThousand)} / হাজার · তারিখ {formatIsoToBnDate(selectedFridayIso)}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenKhotiyan}
          className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#edf1f6] text-xs font-semibold text-[#0f2744] whitespace-nowrap"
        >
          <FileSpreadsheet className="w-4 h-4 text-[#0f766e]" />
          <span>পূর্ণ খতিয়ান খুলুন</span>
        </button>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#edf1f6] w-full sm:w-fit no-print">
        <button
          type="button"
          onClick={() => setTab('loans')}
          className={`flex-1 sm:flex-none min-w-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
            tab === 'loans' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
          }`}
        >
          <Landmark className="w-4 h-4 text-[#0f766e] shrink-0" />
          <span className="sm:hidden">ঋণ ও কিস্তি</span>
          <span className="hidden sm:inline">ঋণ তালিকা ও কিস্তি</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('dividend')}
          className={`flex-1 sm:flex-none min-w-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
            tab === 'dividend' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
          }`}
        >
          <PieChart className="w-4 h-4 text-[#0f766e] shrink-0" />
          <span className="sm:hidden">মুনাফা ও লভ্যাংশ</span>
          <span className="hidden sm:inline">মুনাফা ও লভ্যাংশ বণ্টন</span>
        </button>
      </div>

      {/* ==================== TAB 1: LOAN PORTFOLIO TRACKER ==================== */}
      {tab === 'loans' && (
        <div className="space-y-5">
          {/* Summary strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">মাঠে চলমান ঋণ</p>
              <p className="text-2xl font-bold text-[#0f2744] tabular-nums-bn mt-1">
                {formatBnMoney(portfolio.totalOutstanding)}
              </p>
              <p className="text-[11px] text-[#607387] mt-1 tabular-nums-bn">
                চলমান {toBnDigits(portfolio.activeCount)} জন · পরিশোধিত {toBnDigits(portfolio.clearedCount)} জন
              </p>
            </div>
            <div className="bg-white border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">মোট বিতরণ / ফেরত</p>
              <p className="text-2xl font-bold text-[#0f766e] tabular-nums-bn mt-1">
                {formatBnMoney(portfolio.totalRepaid)}
              </p>
              <p className="text-[11px] text-[#607387] mt-1 tabular-nums-bn">
                মোট বিতরণ {formatBnMoney(portfolio.totalDisbursed)}
              </p>
            </div>
            <div className="bg-white border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">সাপ্তাহিক প্রত্যাশিত চার্জ</p>
              <p className="text-2xl font-bold text-[#111e2e] tabular-nums-bn mt-1">
                {formatBnMoney(portfolio.expectedWeeklyCharge)}
              </p>
              <p className="text-[11px] text-[#607387] mt-1 tabular-nums-bn">
                এ পর্যন্ত আদায় {formatBnMoney(portfolio.totalChargeCollected)}
              </p>
            </div>
            <div className={`border rounded-xl p-4 ${portfolio.overdueAttentionCount > 0 ? 'bg-[#fef7e6] border-[#f0d59a]' : 'bg-white border-[#dde3ec]'}`}>
              <p className="text-xs font-medium text-[#78350f]">৪+ সপ্তাহ কিস্তি নেই</p>
              <p className="text-2xl font-bold text-[#b45309] tabular-nums-bn mt-1">
                {toBnDigits(portfolio.overdueAttentionCount)} জন
              </p>
              <p className="text-[11px] text-[#854d0e] mt-1">
                {portfolio.overdueAttentionCount > 0 ? 'তাগাদা দেওয়া প্রয়োজন' : 'সব ঋণের কিস্তি নিয়মিত'}
              </p>
            </div>
          </div>

          {/* Search & filter */}
          <div className="bg-white border border-[#dde3ec] rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#e8edf3] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  placeholder="নাম, নম্বর বা মোবাইল দিয়ে খুঁজুন..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
                />
              </div>

              <div className="flex items-center gap-1 bg-[#edf1f6] p-1 rounded-lg w-fit">
                {([
                  ['active', `চলমান (${toBnDigits(portfolio.activeCount)})`],
                  ['cleared', `পরিশোধিত (${toBnDigits(portfolio.clearedCount)})`],
                  ['all', `সব (${toBnDigits(portfolio.items.length)})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLoanFilter(key)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      loanFilter === key ? 'bg-white text-[#0f2744]' : 'text-[#4e6075]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredLoans.length === 0 ? (
              <div className="px-5 py-12 text-center space-y-2">
                <p className="text-sm font-semibold text-[#111e2e]">এই তালিকায় কোনো ঋণের হিসাব নেই</p>
                <p className="text-xs text-[#607387]">
                  সাপ্তাহিক আদায় বা সদস্য পাসবই থেকে নতুন ঋণ প্রদান করলে স্বয়ংক্রিয়ভাবে এখানে তালিকা তৈরি হবে।
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-[#f4f6f9] text-[#334155] text-xs font-semibold border-b border-[#dde3ec]">
                      <th className="py-2.5 px-4 text-left whitespace-nowrap">সদস্য</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">মোট ঋণ</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">পরিশোধিত</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">বাকি ঋণ</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">সাপ্তাহিক চার্জ</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">সর্বশেষ কিস্তি / অবস্থা</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap no-print">পদক্ষেপ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {filteredLoans.map((item) => {
                      const needsFollowUp = item.status === 'active' && item.weeksSinceLastActivity >= 4;
                      return (
                        <tr key={item.member.id} className="hover:bg-[#f8fafc] transition-colors">
                          <td className="py-3 px-4 min-w-[180px]">
                            <button
                              type="button"
                              onClick={() => onOpenMemberPassbook(item.member.id)}
                              className="text-left group"
                            >
                              <p className="font-semibold text-[#111e2e] group-hover:text-[#0f766e]">
                                <span className="text-[#0f766e] tabular-nums-bn mr-1">#{toBnDigits(item.member.code)}</span>
                                {item.member.name}
                              </p>
                              <p className="text-xs text-[#607387] tabular-nums-bn">
                                গ্রহণ: {item.firstLoanIso ? formatIsoToBnDate(item.firstLoanIso) : '—'}
                                {item.member.phone ? ` · ${toBnDigits(item.member.phone)}` : ''}
                              </p>
                            </button>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums-bn whitespace-nowrap">
                            {formatBnMoney(item.totalLoanOut)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums-bn whitespace-nowrap text-[#0f766e]">
                            {formatBnMoney(item.totalLoanIn)}
                            <span className="block text-[11px] text-[#607387]">{toBnDigits(item.repaidPercent)}%</span>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums-bn whitespace-nowrap font-bold text-[#0f2744]">
                            {formatBnMoney(item.loanBalance)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums-bn whitespace-nowrap">
                            {item.suggestedWeeklyCharge > 0 ? formatBnMoney(item.suggestedWeeklyCharge) : '—'}
                          </td>
                          <td className="py-3 px-3 text-xs whitespace-nowrap">
                            {item.status === 'cleared' ? (
                              <span className="inline-flex items-center gap-1 text-[#0f766e] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                পরিশোধিত
                              </span>
                            ) : needsFollowUp ? (
                              <span className="inline-flex items-center gap-1 text-[#b45309] font-semibold tabular-nums-bn">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {toBnDigits(item.weeksSinceLastActivity)} সপ্তাহ কিস্তি নেই
                              </span>
                            ) : (
                              <span className="text-[#4e6075] tabular-nums-bn">
                                {item.lastRepaymentIso
                                  ? `সর্বশেষ: ${formatIsoToBnDate(item.lastRepaymentIso)}`
                                  : 'এখনো কিস্তি শুরু হয়নি'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                            <div className="inline-flex items-center gap-1.5">
                              {item.status === 'active' && (
                                <button
                                  type="button"
                                  title="হোয়াটসঅ্যাপ / SMS রিমাইন্ডার"
                                  onClick={() => setReceiptTarget({ member: item.member, mode: 'reminder' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#dde3ec] bg-white hover:bg-[#eefaf8] text-xs font-semibold text-[#0f766e]"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">তাগাদা</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenMemberPassbook(item.member.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#edf1f6] text-xs font-semibold text-[#0f2744]"
                              >
                                <span>পাসবই</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: ANNUAL PROFIT & DIVIDEND CALCULATOR ==================== */}
      {tab === 'dividend' && (
        <div className="space-y-5">
          {/* Print header */}
          <div className="hidden print-only text-center pb-3 border-b border-[#dde3ec]">
            <h1 className="text-xl font-bold">{state.config.name}</h1>
            <p className="text-sm">{state.config.address} · বার্ষিক মুনাফা ও লভ্যাংশ বণ্টন তালিকা ({dividend.periodLabel})</p>
          </div>

          {/* Controls */}
          <section className="bg-white border border-[#dde3ec] rounded-2xl p-5 space-y-4 no-print">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <label htmlFor="div-year" className="block text-xs font-semibold text-[#334155] mb-1">
                    হিসাবের সময়কাল
                  </label>
                  <select
                    id="div-year"
                    value={yearFilter}
                    onChange={(e) => setYearFilter(e.target.value)}
                    className="h-9 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
                  >
                    <option value="all">শুরু থেকে আজ পর্যন্ত (সর্বমোট)</option>
                    {years.map((y) => (
                      <option key={y} value={y}>{toBnDigits(y)} সাল</option>
                    ))}
                  </select>
                </div>

                <div className="min-w-[200px]">
                  <label htmlFor="div-reserve" className="block text-xs font-semibold text-[#334155] mb-1 tabular-nums-bn">
                    রিজার্ভ তহবিলে সংরক্ষণ: {toBnDigits(reservePercent)}%
                  </label>
                  <input
                    id="div-reserve"
                    type="range"
                    min={0}
                    max={50}
                    step={5}
                    value={reservePercent}
                    onChange={(e) => setReservePercent(Number(e.target.value))}
                    className="w-full accent-[#0f766e]"
                  />
                </div>

                <label className="inline-flex items-center gap-2 h-9 text-xs font-medium text-[#334155] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeInactive}
                    onChange={(e) => setIncludeInactive(e.target.checked)}
                    className="rounded accent-[#0f766e]"
                  />
                  <span>নিষ্ক্রিয় সদস্যদের অন্তর্ভুক্ত করুন</span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={exportDividendCsv}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f4f6f9] text-xs font-semibold text-[#0f2744]"
                >
                  <Download className="w-3.5 h-3.5 text-[#0f766e]" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#0f766e] hover:bg-[#115e59] text-white text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>বণ্টন শিট প্রিন্ট</span>
                </button>
              </div>
            </div>
          </section>

          {/* Profit formula KPI grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">মোট মুনাফা আয়</p>
              <p className="text-2xl font-bold text-[#0f766e] tabular-nums-bn mt-1">{formatBnMoney(dividend.grossIncome)}</p>
              <p className="text-[11px] text-[#607387] mt-1 tabular-nums-bn">
                চার্জ {formatBnMoney(dividend.chargeIn)} · জরিমানা {formatBnMoney(dividend.fineIn)} · অন্যান্য {formatBnMoney(dividend.otherIncomeIn)}
              </p>
            </div>
            <div className="bg-white border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">নিট মুনাফা (খরচ বাদে)</p>
              <p className={`text-2xl font-bold tabular-nums-bn mt-1 ${dividend.netProfit >= 0 ? 'text-[#0f2744]' : 'text-[#b91c1c]'}`}>
                {formatBnMoney(dividend.netProfit)}
              </p>
              <p className="text-[11px] text-[#607387] mt-1 tabular-nums-bn">
                মোট খরচ {formatBnMoney(dividend.expenseOut)}
              </p>
            </div>
            <div className="bg-white border border-[#dde3ec] rounded-xl p-4">
              <p className="text-xs font-medium text-[#586a7e]">বণ্টনযোগ্য লভ্যাংশ</p>
              <p className="text-2xl font-bold text-[#0f766e] tabular-nums-bn mt-1">{formatBnMoney(dividend.distributableProfit)}</p>
              <p className="text-[11px] text-[#607387] mt-1 tabular-nums-bn">
                রিজার্ভ ({toBnDigits(dividend.reservePercent)}%) {formatBnMoney(dividend.reserveAmount)}
              </p>
            </div>
            <div className="bg-[#0f2744] text-white rounded-xl p-4">
              <p className="text-xs font-medium text-[#bfd1e5]">প্রতি শেয়ারে লভ্যাংশ</p>
              <p className="text-2xl font-bold text-[#fcd34d] tabular-nums-bn mt-1">{formatBnMoney(dividend.profitPerShare)}</p>
              <p className="text-[11px] text-[#9ab3cf] mt-1 tabular-nums-bn">
                মোট {toBnDigits(dividend.totalEligibleShares)}টি শেয়ারের ওপর
              </p>
            </div>
          </div>

          {/* Distribution table */}
          <div className="bg-white border border-[#dde3ec] rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#e8edf3] flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#111e2e]">শেয়ার অনুপাতে সদস্যভিত্তিক লভ্যাংশ ({dividend.periodLabel})</h3>
              <span className="text-xs text-[#607387] tabular-nums-bn">{toBnDigits(dividend.rows.length)} জন সদস্য</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-[#f4f6f9] text-[#334155] text-xs font-semibold border-b border-[#dde3ec]">
                    <th className="py-2.5 px-4 text-left whitespace-nowrap">সদস্য</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">শেয়ার</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">অংশ</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">প্রাপ্য লভ্যাংশ</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">মোট সঞ্চয়</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">বাকি ঋণ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {dividend.rows.map((row) => (
                    <tr key={row.member.id} className="hover:bg-[#f8fafc]">
                      <td className="py-2.5 px-4 font-semibold text-[#111e2e]">
                        <span className="text-[#0f766e] tabular-nums-bn mr-1">#{toBnDigits(row.member.code)}</span>
                        {row.member.name}
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums-bn">{toBnDigits(row.shares)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn text-[#4e6075]">
                        {toBnDigits(row.sharePercent.toFixed(2))}%
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn font-bold text-[#0f766e]">
                        {formatBnMoney(row.dividendAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{formatBnMoney(row.totalSavings)}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums-bn">
                        {row.loanBalance > 0 ? formatBnMoney(row.loanBalance) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {receiptTarget && (
        <ReceiptShareModal
          config={state.config}
          member={receiptTarget.member}
          entries={state.entriesByMember[`m${String(receiptTarget.member.id).padStart(3, '0')}`]}
          iso={selectedFridayIso}
          initialMode={receiptTarget.mode}
          onClose={() => setReceiptTarget(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
