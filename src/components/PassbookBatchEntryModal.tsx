import React, { useMemo, useState } from 'react';
import {
  X,
  Check,
  CheckCheck,
  RotateCcw,
  ChevronRight,
  BookOpen,
} from 'lucide-react';
import {
  MemberRecord,
  SamityState,
  WeeklyEntryRecord,
} from '../domain/types';
import {
  ALL_FRIDAYS,
  buildMemberPaidMap,
  buildPassbookDraftEntry,
  clampNonNeg,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  getSharePriceForWeek,
  getSharesForWeek,
  getVisibleFridayOptions,
  isPassbookDraftDirty,
  memberDocId,
  passbookDraftFromEntry,
  PassbookRowDraft,
  round2,
  toBnDigits,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';

const NUM_INPUT_CLS =
  'w-20 sm:w-[88px] h-8 px-2 text-right rounded-lg border text-xs font-semibold tabular-nums-bn [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30 focus:border-[#0f766e]';

export function PassbookBatchEntryModal({
  state,
  member,
  initialEndIso,
  collectorName,
  hasNextMember,
  nextMemberLabel,
  onBatchSaveEntries,
  onSelectNextMember,
  onNotify,
  onClose,
}: {
  state: SamityState;
  member: MemberRecord;
  initialEndIso: string;
  collectorName: string;
  hasNextMember: boolean;
  nextMemberLabel?: string;
  onBatchSaveEntries: (
    items: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => Promise<boolean>;
  onSelectNextMember?: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
  onClose: () => void;
}) {
  const memberEntries = useMemo(
    () => state.entriesByMember[memberDocId(member.id)] || {},
    [state.entriesByMember, member.id]
  );

  const memberStartIso =
    member.joinedIso && member.joinedIso > state.config.startIso
      ? member.joinedIso
      : state.config.startIso;

  // Show at least 7 weeks by default (or up to initialEndIso if later) so catching up 7+ weeks opens ready to type
  const defaultEndIso = useMemo(() => {
    const activeFromStart = ALL_FRIDAYS.filter((f) => f.iso >= memberStartIso);
    const seventhIso = activeFromStart[Math.min(6, Math.max(0, activeFromStart.length - 1))]?.iso || memberStartIso;
    if (initialEndIso && initialEndIso > seventhIso) return initialEndIso;
    return seventhIso;
  }, [memberStartIso, initialEndIso]);

  const [endIso, setEndIso] = useState(defaultEndIso);
  const [drafts, setDrafts] = useState<Record<string, PassbookRowDraft>>({});
  const [saving, setSaving] = useState(false);

  // Reset local drafts if user clicked "Save & Next Member"
  React.useEffect(() => {
    setDrafts({});
    setEndIso(defaultEndIso);
  }, [member.id, defaultEndIso]);

  const paidMap = useMemo(() => buildMemberPaidMap(memberEntries), [memberEntries]);

  const visibleFridays = useMemo(() => {
    const safeEnd = endIso >= memberStartIso ? endIso : memberStartIso;
    return ALL_FRIDAYS.filter((f) => f.iso >= memberStartIso && f.iso <= safeEnd);
  }, [memberStartIso, endIso]);

  const endOptions = useMemo(
    () => getVisibleFridayOptions(memberStartIso, endIso, 26),
    [memberStartIso, endIso]
  );

  const getDraft = (iso: string): PassbookRowDraft => {
    return drafts[iso] || passbookDraftFromEntry(memberEntries[iso]);
  };

  const updateField = (
    iso: string,
    patch: Partial<PassbookRowDraft>
  ) => {
    setDrafts((prev) => {
      const base = prev[iso] || passbookDraftFromEntry(memberEntries[iso]);
      return {
        ...prev,
        [iso]: { ...base, ...patch },
      };
    });
  };

  const handleTogglePaid = (iso: string, weeklyDue: number) => {
    const cur = getDraft(iso);
    const nextPaid = !cur.paid;
    if (nextPaid) {
      const curSav = clampNonNeg(cur.savings);
      updateField(iso, {
        paid: true,
        savings: curSav > 0 ? cur.savings : String(weeklyDue),
      });
    } else {
      const curSav = clampNonNeg(cur.savings);
      updateField(iso, {
        paid: false,
        savings: curSav === weeklyDue ? '' : cur.savings,
      });
    }
  };

  const handleFillAllUnpaid = () => {
    const next: Record<string, PassbookRowDraft> = { ...drafts };
    let filled = 0;
    for (const f of visibleFridays) {
      const existing = memberEntries[f.iso] || null;
      const isCovered = !existing?.paid && paidMap[f.iso] && paidMap[f.iso] !== 'self';
      if (isCovered) continue;
      const cur = next[f.iso] || passbookDraftFromEntry(existing);
      if (cur.paid && clampNonNeg(cur.savings) > 0) continue;
      const due = round2(getSharesForWeek(member, f.iso) * getSharePriceForWeek(state.config, f.iso));
      next[f.iso] = {
        ...cur,
        paid: true,
        savings: clampNonNeg(cur.savings) > 0 ? cur.savings : String(due),
      };
      filled++;
    }
    if (filled === 0) {
      onNotify('সব সপ্তাহ ইতিমধ্যেই পরিশোধিত আছে।', 'info');
      return;
    }
    setDrafts(next);
    onNotify(`${toBnDigits(filled)}টি বাকি সপ্তাহে নির্ধারিত সঞ্চয় বসানো হয়েছে — এখন দেখে সংরক্ষণ করুন।`, 'info');
  };

  const dirtyItems = useMemo(() => {
    const out: { iso: string; draft: PassbookRowDraft; existing: WeeklyEntryRecord | null }[] = [];
    for (const f of visibleFridays) {
      const draft = drafts[f.iso];
      if (!draft) continue;
      const existing = memberEntries[f.iso] || null;
      if (isPassbookDraftDirty(existing, draft)) {
        out.push({ iso: f.iso, draft, existing });
      }
    }
    return out;
  }, [visibleFridays, drafts, memberEntries]);

  const dirtyTotals = useMemo(() => {
    let savings = 0;
    let loanOut = 0;
    let loanIn = 0;
    let fine = 0;
    for (const item of dirtyItems) {
      savings += clampNonNeg(item.draft.savings);
      loanOut += clampNonNeg(item.draft.loanOut);
      loanIn += clampNonNeg(item.draft.loanIn);
      fine += clampNonNeg(item.draft.fine);
    }
    return {
      savings: round2(savings),
      loanOut: round2(loanOut),
      loanIn: round2(loanIn),
      fine: round2(fine),
    };
  }, [dirtyItems]);

  const handleSave = async (advanceToNext: boolean) => {
    if (dirtyItems.length === 0) {
      if (advanceToNext && onSelectNextMember) {
        onSelectNextMember();
      }
      return;
    }
    setSaving(true);
    try {
      const payload = dirtyItems.map(({ iso, draft, existing }) => ({
        member,
        entry: buildPassbookDraftEntry(existing, iso, draft, collectorName),
      }));
      const firstDate = formatIsoToBnDate(dirtyItems[0].iso);
      const lastDate = formatIsoToBnDate(dirtyItems[dirtyItems.length - 1].iso);
      const rangeLabel = dirtyItems.length === 1 ? firstDate : `${firstDate}–${lastDate}`;
      const ok = await onBatchSaveEntries(
        payload,
        'পাসবই অনুযায়ী একসাথে এন্ট্রি',
        `${member.name} (#${toBnDigits(member.code)}) — ${toBnDigits(payload.length)}টি সপ্তাহ (${rangeLabel}), সঞ্চয় ${formatBnMoney(dirtyTotals.savings)}`
      );
      if (!ok) return;
      onNotify(
        `${member.name}-এর ${toBnDigits(payload.length)}টি সপ্তাহের হিসাব একসাথে সংরক্ষিত হয়েছে।`
      );
      if (advanceToNext && onSelectNextMember) {
        setDrafts({});
        onSelectNextMember();
      } else {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const ledgerPage = getMemberLedgerPage(member);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="পাসবই অনুযায়ী একসাথে এন্ট্রি"
      className="fixed inset-0 z-[108] bg-black/50 flex items-center justify-center p-2 sm:p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="w-full max-w-6xl bg-white border border-[#dde3ec] rounded-2xl overflow-hidden max-h-[94vh] flex flex-col shadow-xl">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#0f2744] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2">
              <BookOpen className="w-4 h-4 text-[#bfd1e5] shrink-0" />
              <h3 className="text-base sm:text-lg font-bold truncate">
                {member.name} (#{toBnDigits(member.code)})
              </h3>
              {ledgerPage && (
                <span className="text-xs text-[#bfd1e5] tabular-nums-bn">
                  · খতিয়ান পৃ. {ledgerPage}
                </span>
              )}
            </div>
            <p className="text-xs text-[#bfd1e5] mt-0.5">
              একই পাতায় তারিখ অনুযায়ী সব সপ্তাহের সঞ্চয়, ঋণ, আদায় ও জরিমানা একসাথে বসিয়ে সংরক্ষণ করুন।
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="p-1.5 rounded-lg hover:bg-white/15 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Compact Toolbar */}
        <div className="px-4 sm:px-5 py-3 bg-[#f4f6f9] border-b border-[#dde3ec] flex flex-wrap items-end justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label htmlFor="pb-end-date" className="block text-[11px] font-semibold text-[#334155] mb-1">
                কোন শুক্রবার পর্যন্ত দেখাবেন?
              </label>
              <select
                id="pb-end-date"
                value={endIso}
                onChange={(e) => setEndIso(e.target.value)}
                className="h-9 px-3 rounded-xl border border-[#cbd5e1] bg-white text-xs sm:text-sm font-medium"
              >
                {endOptions.map((f) => (
                  <option key={f.iso} value={f.iso}>
                    সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleFillAllUnpaid}
              className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#0f766e] bg-[#eefaf8] text-xs font-semibold text-[#0f2744] hover:bg-[#d9f3ee] whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4 text-[#0f766e]" />
              <span>সব বাকিতে নির্ধারিত সঞ্চয় বসান</span>
            </button>

            {dirtyItems.length > 0 && (
              <button
                type="button"
                onClick={() => setDrafts({})}
                className="h-9 inline-flex items-center gap-1 px-3 rounded-xl border border-[#e7c5c2] bg-white text-xs font-semibold text-[#b91c1c] hover:bg-[#fef3f2] whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>রিসেট</span>
              </button>
            )}
          </div>

          <p className="text-[11px] text-[#586a7e] tabular-nums-bn">
            মোট <strong>{toBnDigits(visibleFridays.length)}টি</strong> সপ্তাহ
            {memberStartIso > state.config.startIso && (
              <span> · যোগদান {formatIsoToBnDate(memberStartIso)} থেকে</span>
            )}
          </p>
        </div>

        {/* Passbook Grid */}
        <div className="flex-1 overflow-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-[#f4f6f9] text-[#334155] border-b border-[#dde3ec]">
              <tr>
                <th className="py-2.5 px-2.5 text-left whitespace-nowrap sticky left-0 bg-[#f4f6f9] z-20 border-r border-[#e4ebe6]">
                  সপ্তাহ / তারিখ
                </th>
                <th className="py-2.5 px-2 text-center whitespace-nowrap">শেয়ার / নির্ধারিত</th>
                <th className="py-2.5 px-2 text-center whitespace-nowrap">আদায়</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">সঞ্চয় (৳)</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">উত্তোলন (৳)</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">নতুন ঋণ (৳)</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">ঋণ আদায় (৳)</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">চার্জ (৳)</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">জরিমানা (৳)</th>
                <th className="py-2.5 px-2.5 text-left whitespace-nowrap min-w-[140px]">মন্তব্য / নোট</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e8edf3]">
              {visibleFridays.map((f) => {
                const existing = memberEntries[f.iso] || null;
                const draft = getDraft(f.iso);
                const isDirty = drafts[f.iso] ? isPassbookDraftDirty(existing, draft) : false;
                const shares = getSharesForWeek(member, f.iso);
                const due = round2(shares * getSharePriceForWeek(state.config, f.iso));
                const coveredBy = !existing?.paid && paidMap[f.iso] && paidMap[f.iso] !== 'self' ? paidMap[f.iso] : null;
                const rowBg = isDirty ? 'bg-[#eefaf8]' : coveredBy ? 'bg-[#f8faf9]' : 'bg-white hover:bg-[#f8fafc]';
                const borderCls = isDirty ? 'border-[#0f766e] bg-white text-[#0f766e]' : 'border-[#cbd5e1] bg-white text-[#111e2e]';

                return (
                  <tr key={f.iso} className={rowBg}>
                    <td className={`py-2 px-2.5 whitespace-nowrap sticky left-0 z-10 border-r border-[#e4ebe6] ${rowBg}`}>
                      <div className="font-bold text-[#111e2e] tabular-nums-bn">
                        #{formatWeekBnSerial(f.iso, state.config.startIso)} · {f.bnDate}
                      </div>
                      {coveredBy && (
                        <div className="text-[10px] text-[#0f766e] font-medium">
                          {formatIsoToBnDate(coveredBy)} তারিখে কভার
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2 text-center whitespace-nowrap tabular-nums-bn text-[#4e6075]">
                      <div className="font-semibold text-[#111e2e]">{toBnDigits(shares)}টি</div>
                      <div className="text-[10px]">{formatBnMoney(due)}</div>
                    </td>
                    <td className="py-2 px-2 text-center">
                      <button
                        type="button"
                        aria-label={`${f.bnDate} আদায় টিক`}
                        aria-pressed={draft.paid}
                        onClick={() => handleTogglePaid(f.iso, due)}
                        className={`w-7 h-7 rounded-lg border-2 inline-flex items-center justify-center transition-colors ${
                          draft.paid
                            ? 'bg-[#0f766e] border-[#0f766e] text-white'
                            : 'bg-white border-[#9cb0a3] text-transparent hover:border-[#0f766e]'
                        }`}
                      >
                        <Check className="w-4 h-4 stroke-[3]" />
                      </button>
                    </td>
                    <td className="py-2 px-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={draft.savings}
                        placeholder="0"
                        aria-label={`${f.bnDate} সঞ্চয়`}
                        onChange={(e) => {
                          const val = e.target.value;
                          const num = clampNonNeg(val);
                          updateField(f.iso, {
                            savings: val,
                            paid: num > 0 ? true : draft.paid,
                          });
                        }}
                        className={`${NUM_INPUT_CLS} ${borderCls}`}
                      />
                    </td>
                    <td className="py-2 px-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={draft.withdraw}
                        placeholder="0"
                        aria-label={`${f.bnDate} উত্তোলন`}
                        onChange={(e) => updateField(f.iso, { withdraw: e.target.value })}
                        className={`${NUM_INPUT_CLS} ${borderCls}`}
                      />
                    </td>
                    <td className="py-2 px-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={draft.loanOut}
                        placeholder="0"
                        aria-label={`${f.bnDate} নতুন ঋণ`}
                        onChange={(e) => updateField(f.iso, { loanOut: e.target.value })}
                        className={`${NUM_INPUT_CLS} ${borderCls}`}
                      />
                    </td>
                    <td className="py-2 px-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={draft.loanIn}
                        placeholder="0"
                        aria-label={`${f.bnDate} ঋণ আদায়`}
                        onChange={(e) => updateField(f.iso, { loanIn: e.target.value })}
                        className={`${NUM_INPUT_CLS} ${borderCls}`}
                      />
                    </td>
                    <td className="py-2 px-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={draft.charge}
                        placeholder="0"
                        aria-label={`${f.bnDate} চার্জ`}
                        onChange={(e) => updateField(f.iso, { charge: e.target.value })}
                        className={`${NUM_INPUT_CLS} ${borderCls}`}
                      />
                    </td>
                    <td className="py-2 px-1.5 text-right">
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={draft.fine}
                        placeholder="0"
                        aria-label={`${f.bnDate} জরিমানা`}
                        onChange={(e) => updateField(f.iso, { fine: e.target.value })}
                        className={`${NUM_INPUT_CLS} ${borderCls}`}
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        maxLength={240}
                        value={draft.note}
                        placeholder="ঐচ্ছিক বিবরণ"
                        aria-label={`${f.bnDate} মন্তব্য`}
                        onChange={(e) => updateField(f.iso, { note: e.target.value })}
                        className={`w-full min-w-[140px] h-8 px-2 rounded-lg border text-xs focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30 focus:border-[#0f766e] ${borderCls}`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-5 py-3 bg-[#f4f6f9] border-t border-[#dde3ec] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs sm:text-sm text-[#111e2e] tabular-nums-bn">
            {dirtyItems.length === 0 ? (
              <span className="text-[#607387]">
                যেই সপ্তাহের তথ্য বসাতে চান সরাসরি সেই সারিতে লিখুন।
              </span>
            ) : (
              <span>
                পরিবর্তিত: <strong className="text-[#0f766e]">{toBnDigits(dirtyItems.length)} সপ্তাহ</strong>
                {dirtyTotals.savings > 0 && <> · সঞ্চয়: <strong className="text-[#0f766e]">{formatBnMoney(dirtyTotals.savings)}</strong></>}
                {dirtyTotals.loanOut > 0 && <> · ঋণ: <strong>{formatBnMoney(dirtyTotals.loanOut)}</strong></>}
                {dirtyTotals.loanIn > 0 && <> · ঋণ আদায়: <strong>{formatBnMoney(dirtyTotals.loanIn)}</strong></>}
                {dirtyTotals.fine > 0 && <> · জরিমানা: <strong>{formatBnMoney(dirtyTotals.fine)}</strong></>}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-3.5 h-9 rounded-xl border border-[#cbd5e1] bg-white text-xs font-semibold text-[#111e2e] hover:bg-[#edf1f6]"
            >
              বাতিল
            </button>
            <button
              type="button"
              disabled={saving || dirtyItems.length === 0}
              onClick={() => void handleSave(false)}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744] disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>
                {saving
                  ? 'সেভ হচ্ছে...'
                  : dirtyItems.length > 0
                    ? `সংরক্ষণ করুন (${toBnDigits(dirtyItems.length)} সপ্তাহ)`
                    : 'সংরক্ষণ করুন'}
              </span>
            </button>
            {hasNextMember && onSelectNextMember && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                title={nextMemberLabel ? `পরের সদস্য: ${nextMemberLabel}` : 'পরের সদস্য'}
                className="inline-flex items-center gap-1 px-3.5 h-9 rounded-xl border border-[#0f766e] bg-[#eefaf8] text-xs font-semibold text-[#0f2744] hover:bg-[#d9f3ee] disabled:opacity-50 whitespace-nowrap"
              >
                <span>{dirtyItems.length > 0 ? 'সংরক্ষণ ও পরের সদস্য' : 'পরের সদস্য'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
