import React, { useMemo } from 'react';
import {
  ClipboardCheck,
  UserPlus,
  FileSpreadsheet,
  Wallet,
  TrendingUp,
  AlertCircle,
  ArrowRight,
} from 'lucide-react';
import { SamityState } from '../domain/types';
import {
  computeCooperativeSummary,
  computeMemberWeekStatus,
  formatBnMoney,
  FRI_BY_ISO,
  memberDocId,
  toBnDigits,
} from '../domain/samityMath';
import { NavTab } from './AppShell';

export function DashboardView({
  state,
  selectedFridayIso,
  onNavigate,
  onQuickAddMember,
  onLoadOfficialMembers,
}: {
  state: SamityState;
  selectedFridayIso: string;
  onNavigate: (tab: NavTab) => void;
  onQuickAddMember: () => void;
  onLoadOfficialMembers?: () => void;
}) {
  const summary = useMemo(() => computeCooperativeSummary(state), [state]);
  const fridayInfo = FRI_BY_ISO[selectedFridayIso];

  const weekStats = useMemo(() => {
    const activeMembers = state.members.filter((m) => !m.inactive);
    let paidCount = 0;
    let unpaidCount = 0;
    let collectedSavings = 0;
    let collectedCharge = 0;
    let collectedFine = 0;
    let collectedLoanIn = 0;
    let totalFineDue = 0;
    let waivedCount = 0;

    for (const m of activeMembers) {
      const entries = state.entriesByMember[memberDocId(m.id)] || {};
      const st = computeMemberWeekStatus(m, entries, selectedFridayIso, state.config, selectedFridayIso);
      if (st.isPaid) {
        paidCount++;
        if (st.entry) {
          collectedSavings += st.entry.savings || 0;
          collectedCharge += st.entry.charge || 0;
          collectedFine += st.entry.fine || 0;
          collectedLoanIn += st.entry.loanIn || 0;
        }
      } else {
        unpaidCount++;
      }
      totalFineDue += st.netFine + st.totalPreviousFineDue;
      const hasAnyWaive =
        st.fineWaived ||
        st.waivedAmount > 0 ||
        st.unpaidPreviousWeeks.some((w) => w.fineWaived || w.waivedAmount > 0);
      if (hasAnyWaive) waivedCount++;
    }

    return {
      activeCount: activeMembers.length,
      inactiveCount: state.members.length - activeMembers.length,
      paidCount,
      unpaidCount,
      collectedSavings,
      collectedCharge,
      collectedFine,
      collectedLoanIn,
      weekTotalIn: collectedSavings + collectedCharge + collectedFine + collectedLoanIn,
      totalFineDue,
      waivedCount,
    };
  }, [state, selectedFridayIso]);

  const recentLogs = state.auditLogs.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#14211a]">ড্যাশবোর্ড</h2>
          <p className="text-sm text-[#4a5d52] mt-0.5">
            {fridayInfo ? `নির্বাচিত সপ্তাহ: #${fridayInfo.bnSerial} (${fridayInfo.bnDate})` : ''} · প্রতি শেয়ার {formatBnMoney(state.config.sharePrice)} · জরিমানা {formatBnMoney(state.config.finePerWeek)}/সপ্তাহ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onQuickAddMember}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#c8d4cc] bg-white text-sm font-semibold text-[#14211a] hover:bg-[#eef3ef] transition-colors whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4 text-[#0e5a36]" />
            <span>নতুন সদস্য</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('collection')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0e5a36] text-white text-sm font-semibold hover:bg-[#093d24] transition-colors whitespace-nowrap"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>সাপ্তাহিক আদায় শুরু</span>
          </button>
        </div>
      </div>

      {/* Primary Cash in Hand Banner */}
      <section className="bg-[#093d24] text-white rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[#cfe0d6] text-sm font-medium">
            <Wallet className="w-4 h-4" />
            <span>হাতে নগদ তহবিল (মোট ক্যাশ ব্যালেন্স)</span>
          </div>
          <p className="text-4xl font-bold tabular-nums-bn tracking-tight">
            {formatBnMoney(summary.cashInHand)}
          </p>
          <p className="text-xs text-[#cfe0d6] tabular-nums-bn">
            শেয়ার মূলধন {formatBnMoney(summary.shareCapital)} ({toBnDigits(summary.totalShares)}টি শেয়ার) · অন্যান্য আয় {formatBnMoney(summary.otherIncomeIn)} · মোট খরচ {formatBnMoney(summary.expenseOut)}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 lg:gap-7 border-t lg:border-t-0 lg:border-l border-white/15 pt-4 lg:pt-0 lg:pl-7">
          <div>
            <p className="text-xs text-[#cfe0d6]">সক্রিয় সদস্য</p>
            <p className="text-2xl font-bold tabular-nums-bn mt-0.5">{toBnDigits(weekStats.activeCount)} জন</p>
            <p className="text-[11px] text-[#b4ccbe] mt-0.5">নিষ্ক্রিয় {toBnDigits(weekStats.inactiveCount)} জন</p>
          </div>
          <div>
            <p className="text-xs text-[#cfe0d6]">এই শুক্রবার আদায়</p>
            <p className="text-2xl font-bold tabular-nums-bn mt-0.5">{toBnDigits(weekStats.paidCount)} / {toBnDigits(weekStats.activeCount)}</p>
            <p className="text-[11px] text-[#b4ccbe] mt-0.5">বাকি {toBnDigits(weekStats.unpaidCount)} জন</p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-xs text-[#cfe0d6]">চলমান বকেয়া জরিমানা</p>
            <p className="text-2xl font-bold tabular-nums-bn text-[#f7da7c] mt-0.5">{formatBnMoney(weekStats.totalFineDue)}</p>
            <p className="text-[11px] text-[#b4ccbe] mt-0.5">আংশিক/পূর্ণ মাফ {toBnDigits(weekStats.waivedCount)} জন</p>
          </div>
        </div>
      </section>

      {/* 4 Flat KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-[#dde5df] rounded-xl p-5">
          <p className="text-xs font-medium text-[#54665c]">নিট সঞ্চয় জমা</p>
          <p className="text-2xl font-bold text-[#14211a] tabular-nums-bn mt-1.5">
            {formatBnMoney(summary.netSavings)}
          </p>
          <p className="text-xs text-[#54665c] mt-1.5 tabular-nums-bn">
            মোট জমা {formatBnMoney(summary.savingsIn)} · উত্তোলন {formatBnMoney(summary.withdrawOut)}
          </p>
        </div>

        <div className="bg-white border border-[#dde5df] rounded-xl p-5">
          <p className="text-xs font-medium text-[#54665c]">মাঠে চলমান ঋণ</p>
          <p className="text-2xl font-bold text-[#14211a] tabular-nums-bn mt-1.5">
            {formatBnMoney(summary.loanBalance)}
          </p>
          <p className="text-xs text-[#54665c] mt-1.5 tabular-nums-bn">
            বিতরণ {formatBnMoney(summary.loanOut)} · ফেরত {formatBnMoney(summary.loanIn)}
          </p>
        </div>

        <div className="bg-white border border-[#dde5df] rounded-xl p-5">
          <p className="text-xs font-medium text-[#54665c]">মোট সার্ভিস চার্জ ও জরিমানা আদায়</p>
          <p className="text-2xl font-bold text-[#14211a] tabular-nums-bn mt-1.5">
            {formatBnMoney(summary.chargeIn + summary.fineIn)}
          </p>
          <p className="text-xs text-[#54665c] mt-1.5 tabular-nums-bn">
            চার্জ {formatBnMoney(summary.chargeIn)} · জরিমানা {formatBnMoney(summary.fineIn)}
          </p>
        </div>

        <div className="bg-white border border-[#dde5df] rounded-xl p-5">
          <p className="text-xs font-medium text-[#54665c]">নির্বাচিত শুক্রবারের মোট আয়</p>
          <p className="text-2xl font-bold text-[#0e5a36] tabular-nums-bn mt-1.5">
            {formatBnMoney(weekStats.weekTotalIn)}
          </p>
          <p className="text-xs text-[#54665c] mt-1.5 tabular-nums-bn">
            সঞ্চয় {formatBnMoney(weekStats.collectedSavings)} · ঋণ আদায় {formatBnMoney(weekStats.collectedLoanIn)}
          </p>
        </div>
      </section>

      {/* Two-column lower section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Selected Week Action Panel */}
        <section className="lg:col-span-5 bg-white border border-[#dde5df] rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#14211a]">কাজ শুরু করুন</h3>
              <TrendingUp className="w-4 h-4 text-[#0e5a36]" />
            </div>
            <p className="text-sm text-[#4a5d52] leading-relaxed">
              প্রতিটি সদস্যের সাপ্তাহিক আদায় আলাদাভাবে টিক দিন। কোনো সপ্তাহের জরিমানা মাফ করতে হলে সেই সদস্যের বকেয়া তালিকা খুলে কেবল নির্দিষ্ট সপ্তাহটিতে ক্লিক করুন।
            </p>
            <div className="divide-y divide-[#ebf0ec] border-t border-b border-[#ebf0ec]">
              <button
                type="button"
                onClick={() => onNavigate('collection')}
                className="w-full py-3 flex items-center justify-between text-sm font-semibold text-[#14211a] hover:text-[#0e5a36] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <ClipboardCheck className="w-4 h-4 text-[#0e5a36]" />
                  সাপ্তাহিক আদায় ও জরিমানা মাফ
                </span>
                <ArrowRight className="w-4 h-4 text-[#788a80]" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('members')}
                className="w-full py-3 flex items-center justify-between text-sm font-semibold text-[#14211a] hover:text-[#0e5a36] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <UserPlus className="w-4 h-4 text-[#0e5a36]" />
                  সদস্য যোগ, বাতিল ও শেয়ার পরিবর্তন
                </span>
                <ArrowRight className="w-4 h-4 text-[#788a80]" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('khotiyan')}
                className="w-full py-3 flex items-center justify-between text-sm font-semibold text-[#14211a] hover:text-[#0e5a36] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <FileSpreadsheet className="w-4 h-4 text-[#0e5a36]" />
                  পূর্ণ খতিয়ান ও প্রিন্ট কপি
                </span>
                <ArrowRight className="w-4 h-4 text-[#788a80]" />
              </button>
            </div>
          </div>

          {state.members.length === 0 && (
            <div className="p-3.5 rounded-lg bg-[#fcf5e0] border border-[#e6d194] text-[#5c4503] text-xs space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>এখনো কোনো সদস্য যুক্ত করা হয়নি। আপনি এক ক্লিকেই ২০/১১/২০২৬ থেকে শুরু হওয়া ১০২ জন সদস্য ও তাদের শেয়ার এবং খতিয়ান পৃষ্ঠা নম্বর লোড করতে পারেন।</span>
              </div>
              {onLoadOfficialMembers && (
                <button
                  type="button"
                  onClick={onLoadOfficialMembers}
                  className="px-3.5 py-2 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24] transition-colors whitespace-nowrap"
                >
                  ১০২ জন সদস্যের তালিকা লোড করুন (২০/১১/২০২৬)
                </button>
              )}
            </div>
          )}
        </section>

        {/* Recent Activity Log */}
        <section className="lg:col-span-7 bg-white border border-[#dde5df] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-base font-bold text-[#14211a]">সাম্প্রতিক কার্যবিবরণী</h3>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-semibold text-[#0e5a36] hover:underline whitespace-nowrap"
            >
              সব দেখুন
            </button>
          </div>

          {recentLogs.length === 0 ? (
            <p className="text-sm text-[#5d7065] py-8 text-center">
              এখনো কোনো কার্যবিবরণী নথিভুক্ত হয়নি।
            </p>
          ) : (
            <ul className="divide-y divide-[#ebf0ec]">
              {recentLogs.map((log) => (
                <li key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#14211a] truncate">
                      {log.action}
                      <span className="font-normal text-[#4a5d52]"> · {log.detail}</span>
                    </p>
                    <p className="text-xs text-[#64756a] mt-0.5">দায়িত্বপ্রাপ্ত: {log.who}</p>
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
