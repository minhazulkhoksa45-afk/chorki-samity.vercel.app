import React, { useMemo } from 'react';
import { LogOut, Printer, ArrowLeft, Lock } from 'lucide-react';
import { NoticeRecord, MemberRecord, SamityConfig, WeeklyEntryRecord } from '../domain/types';
import {
  computeMemberLedger,
  formatBnMoney,
  formatIsoToBnDate,
  getLatestShares,
  sortShareHistory,
  toBnDigits,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';
import { PWAInstallButton } from './PWAInstallButton';
import { NoticesReadPanel } from './NoticeBoardPanel';

export function MemberPortalView({
  config,
  member,
  entries,
  notices = [],
  isDemoPreview,
  onExit,
}: {
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
  notices?: NoticeRecord[];
  isDemoPreview?: boolean;
  onExit: () => void;
}) {
  const ledger = useMemo(
    () => computeMemberLedger(member, entries, config),
    [member, entries, config]
  );

  const visibleRows = useMemo(() => {
    let maxIso = config.startIso;
    for (const r of ledger.rows) {
      if ((r.hasEntry || r.coveredByIso) && r.iso > maxIso) maxIso = r.iso;
    }
    return ledger.rows.filter(
      (r) => (r.iso >= (member.joinedIso || config.startIso) && r.iso <= maxIso) || !!r.coveredByIso
    );
  }, [ledger.rows, config.startIso, member.joinedIso]);

  const sortedHistory = useMemo(
    () => sortShareHistory(member.shareHistory || []),
    [member.shareHistory]
  );

  const currentShares = getLatestShares(member.shareHistory, member.currentShares);

  return (
    <div className="min-h-screen bg-[#f4f6f9]">
      <header className="bg-[#0f2744] text-white px-4 sm:px-6 py-4 no-print">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/chorki-logo.png"
              alt={config.name}
              width={40}
              height={40}
              decoding="async"
              className="w-10 h-10 rounded-lg object-cover bg-white shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{config.name}</h1>
              <p className="text-xs text-[#bfd1e5] flex items-center gap-1.5 truncate">
                <Lock className="w-3 h-3 shrink-0" />
                <span>গ্রাহকের ব্যক্তিগত পাসবই (শুধু দেখার জন্য)</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="portal" />
            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>প্রিন্ট</span>
            </button>
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white text-[#0f2744] hover:bg-[#edf1f6] text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {isDemoPreview ? <ArrowLeft className="w-4 h-4" /> : <LogOut className="w-4 h-4" />}
              <span>{isDemoPreview ? 'পরিচালক ভিউয়ে ফিরুন' : 'সাইন-আউট'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {isDemoPreview && (
          <div className="bg-[#fef7e6] border border-[#f0d59a] rounded-xl px-4 py-2.5 text-xs text-[#78350f] no-print">
            এটি গ্রাহক পাসবইয়ের নমুনা প্রিভিউ (সদস্য #{toBnDigits(member.code)} — {member.name})। বাস্তবে কোনো সদস্য গুগল দিয়ে লগইন করলে কেবল তার নিজের হিসাবই দেখতে পাবেন।
          </div>
        )}

        {notices.length > 0 && (
          <NoticesReadPanel notices={notices} title="সমিতির জরুরি নোটিশ" maxItems={5} />
        )}

        {/* Member Identity Banner */}
        <section className="bg-white border border-[#dde3ec] rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#b45309]">
                সদস্য নং #{toBnDigits(member.code)}
                {getMemberLedgerPage(member) ? ` · খতিয়ান পৃষ্ঠা ${getMemberLedgerPage(member)}` : ''}
                {' '}· যোগদান {formatIsoToBnDate(member.joinedIso)}
              </p>
              <h2 className="text-2xl font-bold text-[#111e2e]">{member.name}</h2>
              <p className="text-sm text-[#4e6075]">
                পিতা/স্বামী: {member.guardian || '—'} · মোবাইল: {member.phone ? toBnDigits(member.phone) : '—'}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-[#586a7e]">সর্বশেষ নির্ধারিত শেয়ার</p>
              <p className="text-xl font-bold text-[#0f766e] tabular-nums-bn">
                {toBnDigits(currentShares)}টি ({formatBnMoney(currentShares * config.sharePrice)}/সপ্তাহ)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-5 mt-5 border-t border-[#e8edf3]">
            <div>
              <p className="text-xs text-[#586a7e]">মোট সঞ্চয় জমা</p>
              <p className="text-xl font-bold text-[#0f766e] tabular-nums-bn mt-1">
                {formatBnMoney(ledger.totalSavings)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#586a7e]">বর্তমান ঋণ বাকি</p>
              <p className="text-xl font-bold text-[#111e2e] tabular-nums-bn mt-1">
                {formatBnMoney(ledger.loanBalance)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#586a7e]">মোট সার্ভিস চার্জ</p>
              <p className="text-xl font-bold text-[#111e2e] tabular-nums-bn mt-1">
                {formatBnMoney(ledger.totalCharge)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#586a7e]">জরিমানা আদায় / মাফ</p>
              <p className="text-xl font-bold text-[#111e2e] tabular-nums-bn mt-1">
                {formatBnMoney(ledger.totalFine)}
                <span className="text-xs font-normal text-[#586a7e] block">
                  মাফ: {formatBnMoney(ledger.totalWaived)}
                </span>
              </p>
            </div>
          </div>
        </section>

        {/* Share History */}
        <section className="bg-white border border-[#dde3ec] rounded-xl p-5">
          <h3 className="text-base font-bold text-[#111e2e] mb-3">শেয়ার পরিবর্তনের ইতিহাস</h3>
          <ul className="divide-y divide-[#e8edf3]">
            {sortedHistory.map((h) => (
              <li key={h.effectiveFrom} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-[#111e2e] tabular-nums-bn">
                  {formatIsoToBnDate(h.effectiveFrom)} থেকে {toBnDigits(h.shares)}টি শেয়ার ({formatBnMoney(h.shares * config.sharePrice)}/সপ্তাহ)
                </span>
                <span className="text-xs text-[#586a7e]">{h.note || '—'}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Weekly Passbook Table */}
        <section className="bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#dde3ec] flex items-center justify-between">
            <h3 className="text-base font-bold text-[#111e2e]">সাপ্তাহিক লেনদেনের বিবরণ</h3>
            <span className="text-xs text-[#586a7e] tabular-nums-bn">
              মোট পরিশোধিত সপ্তাহ: {toBnDigits(ledger.paidWeeksCount)}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f4f6f9] text-[#334155] text-xs font-semibold border-b border-[#dde3ec]">
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">সপ্তাহ</th>
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">তারিখ</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">শেয়ার</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">সঞ্চয়</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ঋণ</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ঋণ আদায়</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">চার্জ</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">জরিমানা</th>
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">অবস্থা ও নোট</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf3]">
                {visibleRows.map((row) => (
                  <tr key={row.iso} className="hover:bg-[#f8fafc]">
                    <td className="py-2.5 px-3 tabular-nums-bn font-medium">#{row.bnSerial}</td>
                    <td className="py-2.5 px-3 tabular-nums-bn whitespace-nowrap">{row.bnDate}</td>
                    <td className="py-2.5 px-3 text-center tabular-nums-bn">{toBnDigits(row.sharesOnWeek)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.savings > 0 ? formatBnMoney(row.savings) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.loanOut > 0 ? formatBnMoney(row.loanOut) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.loanIn > 0 ? formatBnMoney(row.loanIn) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.charge > 0 ? formatBnMoney(row.charge) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">
                      {row.fine > 0 ? formatBnMoney(row.fine) : row.waivedAmount > 0 ? `মাফ ${formatBnMoney(row.waivedAmount)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[#4e6075]">
                      {row.paid
                        ? 'আদায় হয়েছে'
                        : row.coveredByIso
                          ? `${formatIsoToBnDate(row.coveredByIso)} তারিখে পরিশোধিত`
                          : row.fineWaived
                            ? `জরিমানা মাফ${row.waiveNote ? ` (${row.waiveNote})` : ''}`
                            : row.waivedAmount > 0
                              ? `আংশিক মাফ${row.waiveNote ? ` (${row.waiveNote})` : ''}`
                              : 'অপরিশোধিত'}
                      {row.note ? ` · ${row.note}` : ''}
                    </td>
                  </tr>
                ))}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-[#607387]">
                      এখনো কোনো লেনদেনের তথ্য নেই।
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
