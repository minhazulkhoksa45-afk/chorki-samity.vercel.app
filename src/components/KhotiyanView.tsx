import React, { useMemo } from 'react';
import { Printer, Download } from 'lucide-react';
import { SamityState } from '../domain/types';
import {
  ALL_FRIDAYS,
  computeMemberLedger,
  csvCell,
  formatBnMoney,
  formatWeekBnSerial,
  FRI_BY_ISO,
  getSharesForWeek,
  getVisibleFridayOptions,
  memberDocId,
  round2,
  toBnDigits,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';

export function KhotiyanView({
  state,
  selectedFridayIso,
  onSelectFriday,
  onNotify,
}: {
  state: SamityState;
  selectedFridayIso: string;
  onSelectFriday: (iso: string) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const fridayInfo = FRI_BY_ISO[selectedFridayIso] || ALL_FRIDAYS[0];
  const fridayOptions = useMemo(
    () => getVisibleFridayOptions(state.config.startIso, selectedFridayIso),
    [state.config.startIso, selectedFridayIso]
  );

  const reportRows = useMemo(() => {
    return state.members
      .filter((m) => !m.inactive)
      .map((member) => {
        const entries = state.entriesByMember[memberDocId(member.id)] || {};
        const ledger = computeMemberLedger(member, entries, state.config, selectedFridayIso);
        const shares = getSharesForWeek(member, selectedFridayIso);
        const lastRow = ledger.rows[ledger.rows.length - 1];
        const weekRow = lastRow?.iso === selectedFridayIso ? lastRow : ledger.rows.find((r) => r.iso === selectedFridayIso);
        return {
          member,
          shares,
          weekSavings: weekRow?.savings || 0,
          weekLoanOut: weekRow?.loanOut || 0,
          weekLoanIn: weekRow?.loanIn || 0,
          weekCharge: weekRow?.charge || 0,
          weekFine: weekRow?.fine || 0,
          paid: !!(weekRow?.paid || weekRow?.coveredByIso),
          savingsTill: round2(ledger.totalSavings),
          loanTill: round2(ledger.loanBalance),
          chargeTill: round2(ledger.totalCharge),
          fineTill: round2(ledger.totalFine),
          waivedTill: round2(ledger.totalWaived),
        };
      });
  }, [state, selectedFridayIso]);

  const totals = useMemo(() => {
    return reportRows.reduce(
      (acc, r) => ({
        shares: acc.shares + r.shares,
        weekSavings: round2(acc.weekSavings + r.weekSavings),
        weekLoanOut: round2(acc.weekLoanOut + r.weekLoanOut),
        weekLoanIn: round2(acc.weekLoanIn + r.weekLoanIn),
        weekCharge: round2(acc.weekCharge + r.weekCharge),
        weekFine: round2(acc.weekFine + r.weekFine),
        savingsTill: round2(acc.savingsTill + r.savingsTill),
        loanTill: round2(acc.loanTill + r.loanTill),
        chargeTill: round2(acc.chargeTill + r.chargeTill),
        fineTill: round2(acc.fineTill + r.fineTill),
        waivedTill: round2(acc.waivedTill + r.waivedTill),
      }),
      {
        shares: 0,
        weekSavings: 0,
        weekLoanOut: 0,
        weekLoanIn: 0,
        weekCharge: 0,
        weekFine: 0,
        savingsTill: 0,
        loanTill: 0,
        chargeTill: 0,
        fineTill: 0,
        waivedTill: 0,
      }
    );
  }, [reportRows]);

  const exportCsv = () => {
    const headers = [
      'ক্রমিক',
      'সদস্যের নাম',
      'পৃষ্ঠা নং',
      'শেয়ার',
      'সপ্তাহের সঞ্চয়',
      'মোট সঞ্চয় জমা',
      'সপ্তাহের ঋণ প্রদান',
      'সপ্তাহের ঋণ আদায়',
      'বর্তমান ঋণ বাকি',
      'মোট সার্ভিস চার্জ',
      'মোট জরিমানা আদায়',
      'মোট জরিমানা মাফ',
      'অবস্থা',
    ];
    const lines = [headers.map(csvCell).join(',')];
    for (const r of reportRows) {
      lines.push(
        [
          r.member.code,
          r.member.name,
          getMemberLedgerPage(r.member),
          r.shares,
          r.weekSavings,
          r.savingsTill,
          r.weekLoanOut,
          r.weekLoanIn,
          r.loanTill,
          r.chargeTill,
          r.fineTill,
          r.waivedTill,
          r.paid ? 'আদায়' : 'বাকি',
        ]
          .map(csvCell)
          .join(',')
      );
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chorki-khotiyan-${selectedFridayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('খতিয়ান CSV ফাইল ডাউনলোড হয়েছে।');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h2 className="text-2xl font-bold text-[#14211a]">সমিতির পূর্ণ খতিয়ান</h2>
          <p className="text-sm text-[#4a5d52] mt-0.5">
            নির্বাচিত শুক্রবার পর্যন্ত সকল সক্রিয় সদস্যের সঞ্চয়, ঋণ, সার্ভিস চার্জ ও জরিমানার প্রিন্টযোগ্য রেজিস্টার।
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="খতিয়ানের তারিখ নির্বাচন"
            value={selectedFridayIso}
            onChange={(e) => onSelectFriday(e.target.value)}
            className="h-10 px-3 rounded-lg border border-[#c8d4cc] bg-white text-sm"
          >
            {fridayOptions.map((f) => (
              <option key={f.iso} value={f.iso}>
                সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold hover:bg-[#eef3ef] whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#0e5a36]" />
            <span>CSV ডাউনলোড</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24] whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>A4 প্রিন্ট করুন</span>
          </button>
        </div>
      </div>

      {/* Printable Header */}
      <div className="hidden print-only text-center mb-4">
        <h1 className="text-xl font-bold">{state.config.name}</h1>
        <p className="text-sm">{state.config.address} · স্থাপিত {state.config.established}</p>
        <p className="text-sm font-semibold mt-1">
          পূর্ণ খতিয়ান — সপ্তাহ #{formatWeekBnSerial(fridayInfo.iso, state.config.startIso)} ({fridayInfo.bnDate}) পর্যন্ত
        </p>
      </div>

      <section className="bg-white border border-[#dde5df] rounded-xl overflow-hidden print-table-wrap">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-[#093d24] text-white text-xs">
                <th className="py-3 px-2.5 text-left whitespace-nowrap">ক্রমিক</th>
                <th className="py-3 px-2.5 text-left whitespace-nowrap">সদস্যের নাম</th>
                <th className="py-3 px-2.5 text-center whitespace-nowrap">পৃষ্ঠা নং</th>
                <th className="py-3 px-2.5 text-center whitespace-nowrap">শেয়ার</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">এই সপ্তাহ সঞ্চয়</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">মোট সঞ্চয়</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">ঋণ বাকি</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">মোট চার্জ</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">মোট জরিমানা</th>
                <th className="py-3 px-2.5 text-right whitespace-nowrap">মাফকৃত</th>
                <th className="py-3 px-2.5 text-center whitespace-nowrap">অবস্থা</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ebf0ec]">
              {reportRows.map((r) => (
                <tr key={r.member.id} className="cv-auto-table-row hover:bg-[#f9fbfa]">
                  <td className="py-2.5 px-2.5 tabular-nums-bn font-semibold text-[#0e5a36]">
                    {toBnDigits(r.member.code)}
                  </td>
                  <td className="py-2.5 px-2.5 font-medium text-[#14211a] whitespace-nowrap">
                    {r.member.name}
                  </td>
                  <td className="py-2.5 px-2.5 text-center tabular-nums-bn text-[#54665c] whitespace-nowrap">
                    {getMemberLedgerPage(r.member) || '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-center tabular-nums-bn">{toBnDigits(r.shares)}</td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums-bn">
                    {r.weekSavings > 0 ? formatBnMoney(r.weekSavings) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums-bn font-semibold">
                    {formatBnMoney(r.savingsTill)}
                  </td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums-bn">
                    {r.loanTill > 0 ? formatBnMoney(r.loanTill) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums-bn">
                    {r.chargeTill > 0 ? formatBnMoney(r.chargeTill) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums-bn">
                    {r.fineTill > 0 ? formatBnMoney(r.fineTill) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums-bn text-[#8a6706]">
                    {r.waivedTill > 0 ? formatBnMoney(r.waivedTill) : '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-center text-xs font-semibold">
                    <span className={r.paid ? 'text-[#0e5a36]' : 'text-[#9e2a20]'}>
                      {r.paid ? 'আদায়' : 'বাকি'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-[#f4f7f5] font-bold text-[#14211a] border-t-2 border-[#c8d4cc] tabular-nums-bn">
                <td colSpan={3} className="py-3 px-2.5">সর্বমোট ({toBnDigits(reportRows.length)} জন)</td>
                <td className="py-3 px-2.5 text-center">{toBnDigits(totals.shares)}</td>
                <td className="py-3 px-2.5 text-right">{formatBnMoney(totals.weekSavings)}</td>
                <td className="py-3 px-2.5 text-right">{formatBnMoney(totals.savingsTill)}</td>
                <td className="py-3 px-2.5 text-right">{formatBnMoney(totals.loanTill)}</td>
                <td className="py-3 px-2.5 text-right">{formatBnMoney(totals.chargeTill)}</td>
                <td className="py-3 px-2.5 text-right">{formatBnMoney(totals.fineTill)}</td>
                <td className="py-3 px-2.5 text-right text-[#8a6706]">{formatBnMoney(totals.waivedTill)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
