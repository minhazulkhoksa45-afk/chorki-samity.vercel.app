import React, { useMemo, useState } from 'react';
import {
  X,
  Search,
  Minus,
  Plus,
  Trash2,
  RotateCcw,
  Check,
  AlertCircle,
} from 'lucide-react';
import {
  MemberRecord,
  SamityState,
  WeeklyEntryRecord,
} from '../domain/types';
import {
  blankWeeklyEntry,
  clampNonNeg,
  clampShares,
  computeShareChangeCatchUp,
  computeShareHistoryDeletePreview,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  getLatestShares,
  getSharesForWeek,
  getSharePriceForWeek,
  getSmartCatchUpFromIso,
  getVisibleFridayOptions,
  memberDocId,
  memberMatchesQuery,
  removeShareHistoryEntry,
  round2,
  sortShareHistory,
  toBnDigits,
  upsertShareHistory,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';
import { ConfirmOptions } from './ConfirmDialog';

type SimpleRule = 'with_arrears' | 'forward_only';

interface DraftChange {
  shares: number;
  customAmount?: string;
}

export function BulkShareManagerModal({
  state,
  initialFridayIso,
  collectorName,
  onBatchSaveShareChanges,
  onRequestConfirm,
  onNotify,
  onClose,
}: {
  state: SamityState;
  initialFridayIso: string;
  collectorName: string;
  onBatchSaveShareChanges: (
    memberUpdates: MemberRecord[],
    entryUpdates: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => Promise<boolean>;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
  onClose: () => void;
}) {
  const defaultDate =
    initialFridayIso && initialFridayIso >= state.config.startIso
      ? initialFridayIso
      : state.config.startIso;

  const [effectiveIso, setEffectiveIso] = useState(defaultDate);
  const [rule, setRule] = useState<SimpleRule>('with_arrears');
  const [query, setQuery] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, DraftChange>>({});
  const [saving, setSaving] = useState(false);

  const activeMembers = useMemo(
    () => state.members.filter((m) => !m.inactive).sort((a, b) => a.id - b.id),
    [state.members]
  );

  const sharePrice = getSharePriceForWeek(state.config, effectiveIso);
  const fridayOptions = useMemo(
    () => getVisibleFridayOptions(state.config.startIso, effectiveIso, 52),
    [state.config.startIso, effectiveIso]
  );

  const rows = useMemo(() => {
    return activeMembers.map((member) => {
      const sortedHist = sortShareHistory(member.shareHistory || []);
      const existingOnDate = sortedHist.find((h) => h.effectiveFrom === effectiveIso) || null;
      const priorHist = sortedHist.filter((h) => h.effectiveFrom < effectiveIso);
      const isBaselineDate = !existingOnDate ? false : priorHist.length === 0;
      const baseShares = existingOnDate
        ? priorHist.length > 0
          ? priorHist[priorHist.length - 1].shares
          : getSharesForWeek(member, effectiveIso)
        : getSharesForWeek(member, effectiveIso);
      const currentShares = getSharesForWeek(member, effectiveIso);
      const isRealChangeOnDate =
        !!existingOnDate && !isBaselineDate && existingOnDate.shares !== baseShares;

      const draft = drafts[member.id];
      const nextShares = draft
        ? clampShares(draft.shares, state.config.maxShares)
        : currentShares;
      const changed = draft !== undefined && nextShares !== currentShares;
      const increased = nextShares > baseShares;
      const memberEntries = state.entriesByMember[memberDocId(member.id)] || {};

      // Simple smart math: only compute arrears catch-up when increasing & rule is 'with_arrears'
      const fromIso = getSmartCatchUpFromIso(
        member,
        effectiveIso,
        state.config.startIso,
        effectiveIso
      );
      const calc =
        changed && increased && rule === 'with_arrears'
          ? computeShareChangeCatchUp(
              member,
              memberEntries,
              state.config,
              fromIso,
              effectiveIso,
              baseShares,
              nextShares
            )
          : null;

      const autoDue = calc ? calc.suggestedFullArrearsTotal : 0;
      const finalAmount =
        draft?.customAmount !== undefined && draft.customAmount.trim() !== ''
          ? clampNonNeg(draft.customAmount)
          : autoDue;

      return {
        member,
        sortedHist,
        existingOnDate,
        isRealChangeOnDate,
        baseShares,
        currentShares,
        nextShares,
        changed,
        increased,
        delta: nextShares - currentShares,
        calc,
        autoDue,
        finalAmount,
        customAmount: draft?.customAmount,
      };
    });
  }, [activeMembers, drafts, effectiveIso, rule, state.config, state.entriesByMember]);

  const visibleRows = useMemo(() => {
    return rows.filter((r) => {
      if (!memberMatchesQuery(r.member, query)) return false;
      if (onlyChanged && !r.changed) return false;
      return true;
    });
  }, [rows, query, onlyChanged]);

  const changedRows = useMemo(() => rows.filter((r) => r.changed), [rows]);
  const totalDeposit = useMemo(
    () => changedRows.reduce((sum, r) => sum + (r.calc ? r.finalAmount : 0), 0),
    [changedRows]
  );

  const updateRowShares = (memberId: number, currentShares: number, nextRaw: number) => {
    const safe = clampShares(nextRaw, state.config.maxShares);
    setDrafts((prev) => {
      if (safe === currentShares) {
        const next = { ...prev };
        delete next[memberId];
        return next;
      }
      return {
        ...prev,
        [memberId]: { shares: safe, customAmount: undefined },
      };
    });
  };

  const updateRowAmount = (memberId: number, currentShares: number, value: string) => {
    setDrafts((prev) => {
      const existing = prev[memberId];
      return {
        ...prev,
        [memberId]: {
          shares: existing ? existing.shares : currentShares,
          customAmount: value,
        },
      };
    });
  };

  const handleUndoExisting = (row: (typeof rows)[number]) => {
    if (!row.existingOnDate) return;
    if (row.sortedHist.length <= 1) {
      onNotify('এটি শুরুর শেয়ার — মুছা যাবে না, চাইলে সংখ্যা বদলে সেভ করুন।', 'info');
      return;
    }
    const memberEntries = state.entriesByMember[memberDocId(row.member.id)] || {};
    const impact = computeShareHistoryDeletePreview(
      row.member,
      memberEntries,
      state.config,
      effectiveIso
    );
    const revertBoth = impact.hasEntryOnDate && impact.looksLikeShareAdjustment && !!impact.revertedEntry;

    onRequestConfirm({
      title: `${row.member.name}-এর শেয়ার পরিবর্তন বাতিল করবেন?`,
      description: revertBoth
        ? `${formatIsoToBnDate(effectiveIso)} তারিখের "${toBnDigits(row.existingOnDate.shares)}টি শেয়ার" এবং ওই দিনের জমা (${formatBnMoney(impact.entrySavings)}) দুটোই আগের অবস্থায় (${formatBnMoney(impact.revertedDue)}) ফিরে যাবে।`
        : `${formatIsoToBnDate(effectiveIso)} তারিখের "${toBnDigits(row.existingOnDate.shares)}টি শেয়ার" পরিবর্তনটি মুছে ফেলা হবে।`,
      confirmLabel: 'হ্যাঁ, বাতিল করুন',
      danger: true,
      onConfirm: async () => {
        let nextHist;
        try {
          nextHist = removeShareHistoryEntry(row.member, effectiveIso);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'মুছতে সমস্যা হয়েছে।', 'err');
          return;
        }
        const updatedMember: MemberRecord = {
          ...row.member,
          shareHistory: nextHist,
          currentShares: getLatestShares(nextHist, row.member.currentShares),
        };
        const entryUpdates =
          revertBoth && impact.revertedEntry
            ? [{ member: updatedMember, entry: impact.revertedEntry }]
            : [];
        const ok = await onBatchSaveShareChanges(
          [updatedMember],
          entryUpdates,
          'শেয়ার পরিবর্তন বাতিল',
          `${row.member.name} — ${formatIsoToBnDate(effectiveIso)}`
        );
        if (!ok) return;
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[row.member.id];
          return next;
        });
        onNotify(`${row.member.name}-এর শেয়ার পরিবর্তন বাতিল হয়েছে।`);
      },
    });
  };

  const handleSaveAll = async () => {
    if (changedRows.length === 0) return;
    setSaving(true);
    try {
      const memberUpdates: MemberRecord[] = [];
      const entryUpdates: { member: MemberRecord; entry: WeeklyEntryRecord }[] = [];

      for (const row of changedRows) {
        const noteText =
          row.nextShares > row.baseShares
            ? `শেয়ার বৃদ্ধি (${toBnDigits(row.baseShares)}→${toBnDigits(row.nextShares)})`
            : `শেয়ার পরিবর্তন (${toBnDigits(row.baseShares)}→${toBnDigits(row.nextShares)})`;

        const nextHist = upsertShareHistory(
          row.member,
          effectiveIso,
          row.nextShares,
          noteText,
          state.config.maxShares
        );
        const updatedMember: MemberRecord = {
          ...row.member,
          shareHistory: nextHist,
          currentShares: getLatestShares(nextHist, row.nextShares),
        };
        memberUpdates.push(updatedMember);

        if (row.calc && row.finalAmount > 0) {
          const memberEntries = state.entriesByMember[memberDocId(row.member.id)] || {};
          const prevEntry = memberEntries[effectiveIso] || blankWeeklyEntry(effectiveIso);
          const mergedCovers = Array.from(
            new Set([...(prevEntry.covers || []), ...row.calc.unpaidPastIsos])
          ).slice(0, 60);

          const entryNote =
            row.calc.unpaidPastWeeksCount > 0
              ? `শেয়ার ${toBnDigits(row.baseShares)}→${toBnDigits(row.nextShares)}: ${toBnDigits(row.calc.unpaidPastWeeksCount)} বকেয়াসহ জমা`
              : `শেয়ার ${toBnDigits(row.baseShares)}→${toBnDigits(row.nextShares)}: পূর্বের পার্থক্যসহ জমা`;

          entryUpdates.push({
            member: updatedMember,
            entry: {
              ...prevEntry,
              iso: effectiveIso,
              savings: round2(row.finalAmount),
              paid: true,
              covers: mergedCovers,
              collector: collectorName,
              note: entryNote,
            },
          });
        }
      }

      const ok = await onBatchSaveShareChanges(
        memberUpdates,
        entryUpdates,
        'একসাথে শেয়ার পরিবর্তন',
        `${formatIsoToBnDate(effectiveIso)} — ${toBnDigits(memberUpdates.length)} জন সদস্য${totalDeposit > 0 ? `, মোট জমা ${formatBnMoney(totalDeposit)}` : ''}`
      );
      if (!ok) return;
      onNotify(
        `${toBnDigits(memberUpdates.length)} জন সদস্যের শেয়ার${entryUpdates.length > 0 ? ` ও জমা (${formatBnMoney(totalDeposit)})` : ''} সংরক্ষিত হয়েছে।`
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="শেয়ার পরিবর্তন"
      className="fixed inset-0 z-[105] bg-black/50 flex items-center justify-center p-2 sm:p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-white border border-[#dde3ec] rounded-2xl overflow-hidden max-h-[92vh] flex flex-col shadow-xl">
        {/* Clean Header */}
        <div className="px-5 py-4 bg-[#0f2744] text-white flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-lg font-bold">শেয়ার বাড়ানো / কমানো</h3>
            <p className="text-xs text-[#bfd1e5] mt-0.5">
              একই পর্দায় এক বা একাধিক সদস্যের শেয়ার বদলে <strong>সংরক্ষণ করুন</strong> চাপুন।
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="বন্ধ করুন"
            className="p-1.5 rounded-lg hover:bg-white/15"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Minimal 2-control bar */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#f4f6f9] border-b border-[#dde3ec] space-y-3 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                কোন শুক্রবার থেকে বদলাবে?
              </label>
              <select
                value={effectiveIso}
                onChange={(e) => {
                  setEffectiveIso(e.target.value);
                  setDrafts({});
                }}
                className="w-full h-10 px-3 rounded-xl border border-[#cbd5e1] bg-white text-sm font-medium"
              >
                {fridayOptions.map((f) => (
                  <option key={f.iso} value={f.iso}>
                    সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                হিসাব কীভাবে হবে?
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#e6ede8]">
                <button
                  type="button"
                  onClick={() => setRule('with_arrears')}
                  className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                    rule === 'with_arrears'
                      ? 'bg-white text-[#0f2744] shadow-sm'
                      : 'text-[#4e6075] hover:text-[#111e2e]'
                  }`}
                >
                  বকেয়া সহ সমন্বয়
                </button>
                <button
                  type="button"
                  onClick={() => setRule('forward_only')}
                  className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                    rule === 'forward_only'
                      ? 'bg-white text-[#0f2744] shadow-sm'
                      : 'text-[#4e6075] hover:text-[#111e2e]'
                  }`}
                >
                  শুধু আজ থেকে
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="নাম বা নম্বর দিয়ে খুঁজুন..."
                className="w-full h-9 pl-9 pr-8 rounded-xl border border-[#cbd5e1] bg-white text-sm"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="মুছুন"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setOnlyChanged((v) => !v)}
              className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap ${
                onlyChanged
                  ? 'bg-[#0f766e] text-white border-[#0f766e]'
                  : 'bg-white text-[#334155] border-[#cbd5e1] hover:bg-[#edf1f6]'
              }`}
            >
              পরিবর্তিত ({toBnDigits(changedRows.length)})
            </button>

            {changedRows.length > 0 && (
              <button
                type="button"
                onClick={() => setDrafts({})}
                className="h-9 inline-flex items-center gap-1 px-3 rounded-xl border border-[#e7c5c2] bg-white text-xs font-semibold text-[#b91c1c] hover:bg-[#fef3f2]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>সব রিসেট</span>
              </button>
            )}
          </div>
        </div>

        {/* Clean Spacious Member Rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#e8edf3]">
          {visibleRows.map((row) => {
            const { member } = row;
            const pageNo = getMemberLedgerPage(member);
            return (
              <div
                key={member.id}
                className={`px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  row.changed
                    ? row.delta > 0
                      ? 'bg-[#eefaf8]'
                      : 'bg-[#fef7e6]'
                    : 'hover:bg-[#f8fafc]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-xs font-bold text-[#0f766e] tabular-nums-bn">
                      #{toBnDigits(member.code)}
                    </span>
                    <span className="text-[15px] font-bold text-[#111e2e]">{member.name}</span>
                    {pageNo && (
                      <span className="text-[11px] text-[#64748b] tabular-nums-bn">
                        · পৃ. {pageNo}
                      </span>
                    )}
                  </div>

                  {row.changed && row.calc ? (
                    <p className="text-xs text-[#0f766e] font-medium mt-0.5 tabular-nums-bn">
                      আগের জমা {formatBnMoney(row.calc.alreadyPaidPastSavings)} · আজকের প্রাপ্য{' '}
                      <strong>{formatBnMoney(row.autoDue)}</strong>
                      {row.calc.unpaidPastWeeksCount > 0 && (
                        <span className="inline-flex items-center gap-1 ml-2 text-[#8a5700]">
                          <AlertCircle className="w-3 h-3" />
                          {toBnDigits(row.calc.unpaidPastWeeksCount)} সপ্তাহ বকেয়াসহ
                        </span>
                      )}
                    </p>
                  ) : row.changed ? (
                    <p className="text-xs text-[#4e6075] mt-0.5 tabular-nums-bn">
                      নতুন সাপ্তাহিক জমা হবে {formatBnMoney(row.nextShares * sharePrice)}/সপ্তাহ
                    </p>
                  ) : row.isRealChangeOnDate && row.existingOnDate ? (
                    <p className="text-xs text-[#0f766e] mt-0.5 tabular-nums-bn">
                      এই তারিখে বদলানো আছে ({toBnDigits(row.baseShares)}→{toBnDigits(row.existingOnDate.shares)}টি)
                    </p>
                  ) : (
                    <p className="text-xs text-[#607387] mt-0.5 tabular-nums-bn">
                      এখন {toBnDigits(row.currentShares)}টি শেয়ার · {formatBnMoney(row.currentShares * sharePrice)}/সপ্তাহ
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {/* Simple - [N] + control */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`${member.name} শেয়ার কমান`}
                      onClick={() => updateRowShares(member.id, row.currentShares, row.nextShares - 1)}
                      className="w-8 h-8 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f4f6f9] inline-flex items-center justify-center"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={state.config.maxShares}
                      value={row.nextShares}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) updateRowShares(member.id, row.currentShares, n);
                      }}
                      aria-label={`${member.name} শেয়ার সংখ্যা`}
                      className={`w-12 h-8 text-center rounded-lg border text-sm font-bold tabular-nums-bn [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                        row.changed
                          ? 'border-[#0f766e] bg-white text-[#0f766e]'
                          : 'border-[#cbd5e1] bg-white text-[#111e2e]'
                      }`}
                    />
                    <button
                      type="button"
                      aria-label={`${member.name} শেয়ার বাড়ান`}
                      onClick={() => updateRowShares(member.id, row.currentShares, row.nextShares + 1)}
                      className="w-8 h-8 rounded-lg bg-[#0f766e] text-white hover:bg-[#0f2744] inline-flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Deposit box shown ONLY when increased with arrears rule */}
                  {row.changed && row.calc && (
                    <div className="flex items-center gap-1">
                      <span className="text-xs font-semibold text-[#334155]">৳</span>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={row.customAmount !== undefined ? row.customAmount : String(row.autoDue)}
                        onChange={(e) => updateRowAmount(member.id, row.currentShares, e.target.value)}
                        aria-label={`${member.name} জমা টাকা`}
                        className="w-24 h-8 px-2.5 text-right rounded-lg border border-[#0f766e] bg-white text-sm font-bold text-[#0f766e] tabular-nums-bn [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                    </div>
                  )}

                  {/* Quick Undo if already changed on this date */}
                  {row.isRealChangeOnDate && row.existingOnDate && row.sortedHist.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleUndoExisting(row)}
                      title="এই তারিখের পরিবর্তন বাতিল করুন"
                      className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-[#e7c5c2] bg-white text-xs font-semibold text-[#b91c1c] hover:bg-[#fef3f2]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>মুছুন</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {visibleRows.length === 0 && (
            <p className="py-12 text-center text-sm text-[#607387]">
              কোনো সদস্য পাওয়া যায়নি।
            </p>
          )}
        </div>

        {/* Simple Sticky Footer */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#f4f6f9] border-t border-[#dde3ec] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-xs sm:text-sm text-[#111e2e] tabular-nums-bn">
            {changedRows.length === 0 ? (
              <span className="text-[#607387]">
                যার শেয়ার বদলাতে চান তার পাশে <strong>+</strong> বা <strong>-</strong> চাপুন।
              </span>
            ) : (
              <>
                বদলানো হয়েছে: <strong className="text-[#0f766e]">{toBnDigits(changedRows.length)} জন</strong>
                {rule === 'with_arrears' && totalDeposit > 0 && (
                  <>
                    {' '}· মোট জমা: <strong className="text-[#0f766e]">{formatBnMoney(totalDeposit)}</strong>
                  </>
                )}
              </>
            )}
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 h-10 rounded-xl border border-[#cbd5e1] bg-white text-xs sm:text-sm font-semibold text-[#111e2e] hover:bg-[#edf1f6]"
            >
              বন্ধ
            </button>
            <button
              type="button"
              disabled={saving || changedRows.length === 0}
              onClick={handleSaveAll}
              className="inline-flex items-center gap-1.5 px-5 h-10 rounded-xl bg-[#0f766e] text-white text-xs sm:text-sm font-semibold hover:bg-[#0f2744] disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>
                {saving
                  ? 'সেভ হচ্ছে...'
                  : changedRows.length > 0
                    ? `সংরক্ষণ করুন (${toBnDigits(changedRows.length)} জন)`
                    : 'সংরক্ষণ করুন'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
