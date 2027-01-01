import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Edit3,
  Search,
  Undo2,
  CheckCheck,
  X,
  RotateCcw,
  Layers,
  Lock,
  MessageCircle,
} from 'lucide-react';
import {
  MemberRecord,
  MemberWeekStatus,
  SamityConfig,
  SamityState,
  UnpaidWeekBreakdown,
  WeekClosingRecord,
  WeeklyEntryRecord,
} from '../domain/types';
import { computeFridayClosingSnapshot } from '../domain/cooperativeExtras';
import {
  ALL_FRIDAYS,
  blankWeeklyEntry,
  buildIndividualFineWaiveEntry,
  buildSingleTickEntry,
  buildSingleUntickEntry,
  clampNonNeg,
  computeMemberWeekStatus,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  FRI_BY_ISO,
  isMemberActiveForWeek,
  memberDocId,
  memberMatchesQuery,
  MONTH_LIST,
  round2,
  toBnDigits,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';
import { ConfirmOptions } from './ConfirmDialog';
import { BulkShareManagerModal } from './BulkShareManagerModal';
import { ReceiptShareModal } from './ReceiptShareModal';
import { WeekClosingModal } from './WeekClosingModal';

type CollectionFilter = 'all' | 'unpaid' | 'paid' | 'arrears';

interface WaiverModalState {
  member: MemberRecord;
  weekIso: string;
  weekLabel: string;
  baseFine: number;
  existingEntry: WeeklyEntryRecord | null;
  arrearsFinePaid?: number;
}

interface EntryModalState {
  member: MemberRecord;
  iso: string;
  status: MemberWeekStatus;
}

export function CollectionView({
  state,
  selectedFridayIso,
  isAdmin = true,
  onSelectFriday,
  collectorName,
  onSaveEntry,
  onDeleteEntry,
  onBatchSaveEntries,
  onBatchSaveShareChanges,
  onSaveWeekClosing,
  onSaveConfig,
  onRequestConfirm,
  onNotify,
}: {
  state: SamityState;
  selectedFridayIso: string;
  isAdmin?: boolean;
  onSelectFriday: (iso: string) => void;
  collectorName: string;
  onSaveEntry: (member: MemberRecord, entry: WeeklyEntryRecord, auditAction: string, auditDetail: string) => Promise<boolean>;
  onDeleteEntry: (member: MemberRecord, iso: string) => Promise<boolean>;
  onBatchSaveEntries: (
    items: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => Promise<boolean>;
  onBatchSaveShareChanges: (
    memberUpdates: MemberRecord[],
    entryUpdates: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => Promise<boolean>;
  onSaveWeekClosing?: (closing: WeekClosingRecord, isUpdate: boolean) => Promise<boolean>;
  onSaveConfig?: (config: SamityConfig) => Promise<boolean>;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const fridayInfo = FRI_BY_ISO[selectedFridayIso] || ALL_FRIDAYS[0];
  const existingClosing = state.weekClosings?.[selectedFridayIso] || null;
  const isWeekLocked = !!existingClosing?.locked;
  const isWeekLockedForMe = isWeekLocked;
  const [selectedMonth, setSelectedMonth] = useState(fridayInfo.monthKey);

  React.useEffect(() => {
    setSelectedMonth(fridayInfo.monthKey);
  }, [fridayInfo.monthKey]);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<CollectionFilter>('all');
  const [expandedMemberId, setExpandedMemberId] = useState<number | null>(null);
  const [selectedArrearsByMember, setSelectedArrearsByMember] = useState<Record<number, string[]>>({});
  const [waiverModal, setWaiverModal] = useState<WaiverModalState | null>(null);
  const [waiverAmountInput, setWaiverAmountInput] = useState('');
  const [waiverNoteInput, setWaiverNoteInput] = useState('');
  const [entryModal, setEntryModal] = useState<EntryModalState | null>(null);
  const [entryForm, setEntryForm] = useState({
    paid: true,
    savings: '',
    withdraw: '',
    loanOut: '',
    loanIn: '',
    charge: '',
    fine: '',
    note: '',
  });
  const [busyId, setBusyId] = useState<number | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<{
    label: string;
    items: { member: MemberRecord; entry: WeeklyEntryRecord }[];
  } | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showClosingModal, setShowClosingModal] = useState(false);
  const [receiptTarget, setReceiptTarget] = useState<{ member: MemberRecord; mode: 'receipt' | 'reminder' } | null>(null);

  const activeFridays = useMemo(
    () => ALL_FRIDAYS.filter((f) => f.iso >= state.config.startIso),
    [state.config.startIso]
  );
  const activeMonths = useMemo(
    () => MONTH_LIST.filter((m) => m.key >= state.config.startIso.slice(0, 7)),
    [state.config.startIso]
  );
  const currentWeekBnSerial = formatWeekBnSerial(fridayInfo.iso, state.config.startIso);

  const monthFridays = useMemo(
    () => activeFridays.filter((f) => f.monthKey === selectedMonth),
    [activeFridays, selectedMonth]
  );

  const handleMonthChange = (newMonth: string) => {
    setSelectedMonth(newMonth);
    const first = activeFridays.find((f) => f.monthKey === newMonth);
    if (first) onSelectFriday(first.iso);
  };

  const activeMembers = useMemo(
    () => state.members.filter((m) => !m.inactive),
    [state.members]
  );

  const rows = useMemo(() => {
    const out: { member: MemberRecord; entries: Record<string, WeeklyEntryRecord>; status: MemberWeekStatus }[] = [];
    for (const member of activeMembers) {
      const entries = state.entriesByMember[memberDocId(member.id)] || {};
      const hasEntryOnWeek = !!entries[selectedFridayIso];
      if (!isMemberActiveForWeek(member, selectedFridayIso, state.config.startIso) && !hasEntryOnWeek) {
        continue;
      }
      const status = computeMemberWeekStatus(
        member,
        entries,
        selectedFridayIso,
        state.config,
        selectedFridayIso
      );
      out.push({ member, entries, status });
    }
    return out;
  }, [activeMembers, state.entriesByMember, selectedFridayIso, state.config]);

  const filteredRows = useMemo(() => {
    return rows.filter(({ member, status }) => {
      if (!memberMatchesQuery(member, deferredQuery)) return false;
      if (filter === 'paid') return status.isPaid;
      if (filter === 'unpaid') return !status.isPaid;
      if (filter === 'arrears') return status.unpaidPreviousWeeks.length > 0;
      return true;
    });
  }, [rows, deferredQuery, filter]);

  const summary = useMemo(() => {
    let paid = 0;
    let totalSavings = 0;
    let totalWithdraw = 0;
    let totalLoanOut = 0;
    let totalLoanIn = 0;
    let totalCharge = 0;
    let totalFine = 0;
    let withArrears = 0;
    for (const r of rows) {
      if (r.status.entry) {
        totalSavings += r.status.entry.savings || 0;
        totalWithdraw += r.status.entry.withdraw || 0;
        totalLoanOut += r.status.entry.loanOut || 0;
        totalLoanIn += r.status.entry.loanIn || 0;
        totalCharge += r.status.entry.charge || 0;
        totalFine += r.status.entry.fine || 0;
      }
      if (r.status.isPaid) paid++;
      if (r.status.unpaidPreviousWeeks.length > 0) withArrears++;
    }
    const totalIn = round2(totalSavings + totalLoanIn + totalCharge + totalFine);
    const totalOut = round2(totalLoanOut + totalWithdraw);
    return {
      total: rows.length,
      paid,
      unpaid: rows.length - paid,
      withArrears,
      totalSavings: round2(totalSavings),
      totalLoanOut: round2(totalLoanOut),
      totalLoanIn: round2(totalLoanIn),
      totalIn,
      totalOut,
      net: round2(totalIn - totalOut),
    };
  }, [rows]);

  const currentFridayIndex = useMemo(
    () => activeFridays.findIndex((f) => f.iso === selectedFridayIso),
    [activeFridays, selectedFridayIso]
  );

  const stepFriday = (delta: number) => {
    const next = activeFridays[currentFridayIndex + delta];
    if (next) onSelectFriday(next.iso);
  };

  const tryAutoLockAfterSave = async (
    updatedItems: { member: MemberRecord; entry: WeeklyEntryRecord }[]
  ) => {
    if (!state.config.autoLockOnComplete || !onSaveWeekClosing || existingClosing?.locked) return;
    if (rows.length === 0) return;
    const updatedMap = new Map<number, WeeklyEntryRecord>(
      updatedItems.map((it) => [it.member.id, it.entry])
    );
    const allNowPaid = rows.every((r) => {
      const nextEntry = updatedMap.get(r.member.id);
      if (nextEntry) return !!nextEntry.paid;
      return r.status.isPaid;
    });
    if (!allNowPaid) return;

    const nextEntriesByMember: SamityState['entriesByMember'] = { ...state.entriesByMember };
    for (const it of updatedItems) {
      const mid = memberDocId(it.member.id);
      nextEntriesByMember[mid] = {
        ...(nextEntriesByMember[mid] || {}),
        [it.entry.iso]: it.entry,
      };
    }
    const snap = computeFridayClosingSnapshot(
      { ...state, entriesByMember: nextEntriesByMember },
      selectedFridayIso
    );
    await onSaveWeekClosing(
      {
        iso: selectedFridayIso,
        expectedCash: snap.expectedCash,
        countedCash: snap.expectedCash,
        diff: 0,
        note: 'সবার আদায় সম্পন্ন হওয়ায় অটো-লক হয়েছে',
        locked: true,
        closedBy: `${collectorName} (অটো-লক)`,
        closedAtMs: existingClosing?.closedAtMs || Date.now(),
      },
      !!existingClosing
    );
  };

  // CRITICAL: Single-member single-Friday tick (NEVER touches other members or prior weeks!)
  const handleToggleSingleTick = async (member: MemberRecord, status: MemberWeekStatus) => {
    if (isWeekLockedForMe) {
      onNotify(
        isAdmin
          ? 'এই শুক্রবারের হিসাব লক করা আছে। পরিবর্তনের জন্য আগে উপরের "বিস্তারিত / আনলক" থেকে আনলক করুন।'
          : 'এই শুক্রবারের হিসাব লক করা আছে। পরিবর্তনের জন্য প্রধান অ্যাডমিনকে আনলক করতে বলুন।',
        'info'
      );
      return;
    }
    if (status.coveredByIso) {
      onNotify(
        `এই সপ্তাহটি ${formatIsoToBnDate(status.coveredByIso)} তারিখের আদায়ে পরিশোধিত হয়েছে। পরিবর্তন করতে ওই তারিখটি খুলুন।`,
        'info'
      );
      return;
    }

    const entries = state.entriesByMember[memberDocId(member.id)] || {};
    const explicitlySelectedArrears = selectedArrearsByMember[member.id] || [];
    setBusyId(member.id);
    try {
      if (status.isPaidSelf) {
        const next = buildSingleUntickEntry(status.entry, selectedFridayIso, collectorName);
        const ok = await onSaveEntry(
          member,
          next,
          'আদায় বাতিল',
          `${member.name} — ${fridayInfo.bnDate} তারিখের টিক বাতিল`
        );
        if (ok) {
          onNotify(`${member.name}-এর শুধুমাত্র ${fridayInfo.bnDate} তারিখের আদায় বাতিল হয়েছে।`);
        }
      } else {
        const next = buildSingleTickEntry(
          member,
          entries,
          selectedFridayIso,
          state.config,
          collectorName,
          explicitlySelectedArrears
        );
        const extraLabel =
          status.isJoiningWeek && (status.preJoiningWeeksCount || 0) > 0 && explicitlySelectedArrears.length === 0
            ? ` (যোগদান বকেয়া ${toBnDigits(status.preJoiningWeeksCount || 0)} সপ্তাহ, জরিমানা ব্যতিত সহ)`
            : next.covers.length > 0
              ? ` (সাথে নির্বাচিত ${toBnDigits(next.covers.length)}টি বকেয়া সপ্তাহ)`
              : ' (শুধুমাত্র এই সপ্তাহ)';
        const ok = await onSaveEntry(
          member,
          next,
          'সাপ্তাহিক আদায়',
          `${member.name} — ${fridayInfo.bnDate}: সঞ্চয় ${formatBnMoney(next.savings)}${extraLabel}`
        );
        if (ok) {
          setSelectedArrearsByMember((prev) => ({ ...prev, [member.id]: [] }));
          onNotify(`${member.name}-এর আদায় সংরক্ষিত হয়েছে${extraLabel}`);
          await tryAutoLockAfterSave([{ member, entry: next }]);
        }
      }
    } finally {
      setBusyId(null);
    }
  };

  const toggleArrearSelection = (memberId: number, iso: string) => {
    setSelectedArrearsByMember((prev) => {
      const current = prev[memberId] || [];
      const exists = current.includes(iso);
      return {
        ...prev,
        [memberId]: exists ? current.filter((d) => d !== iso) : [...current, iso],
      };
    });
  };

  const openWaiverModal = (
    member: MemberRecord,
    weekIso: string,
    weekLabel: string,
    baseFine: number,
    existingEntry: WeeklyEntryRecord | null,
    arrearsFinePaid?: number
  ) => {
    if (isWeekLockedForMe) {
      onNotify('এই শুক্রবারের হিসাব লক করা আছে। জরিমানা মাফ পরিবর্তনের জন্য আগে সপ্তাহ আনলক করুন।', 'info');
      return;
    }
    setWaiverModal({ member, weekIso, weekLabel, baseFine, existingEntry, arrearsFinePaid });
    const existingWaive = existingEntry?.fineWaived
      ? baseFine
      : existingEntry?.waivedAmount || 0;
    setWaiverAmountInput(String(existingWaive > 0 ? existingWaive : baseFine));
    setWaiverNoteInput(existingEntry?.waiveNote || '');
  };

  const submitWaiver = async (overrideAmount?: number) => {
    if (!waiverModal) return;
    if (state.weekClosings?.[waiverModal.weekIso]?.locked) {
      onNotify('এই সপ্তাহের হিসাব লক করা আছে। পরিবর্তনের জন্য আগে আনলক করুন।', 'info');
      return;
    }
    const { member, weekIso, weekLabel, baseFine, existingEntry, arrearsFinePaid } = waiverModal;
    const amount = overrideAmount !== undefined ? overrideAmount : clampNonNeg(waiverAmountInput);
    const clamped = Math.min(baseFine, amount);
    const note = overrideAmount === 0 ? '' : waiverNoteInput.trim();
    const updated = buildIndividualFineWaiveEntry(
      existingEntry,
      weekIso,
      baseFine,
      clamped,
      note,
      collectorName,
      arrearsFinePaid
    );
    const actionLabel =
      clamped === 0
        ? 'জরিমানা পুনর্বহাল'
        : clamped >= baseFine
          ? 'সম্পূর্ণ জরিমানা মাফ'
          : 'আংশিক জরিমানা মাফ';
    const ok = await onSaveEntry(
      member,
      updated,
      actionLabel,
      `${member.name} — ${weekLabel}: মাফ ${formatBnMoney(clamped)}${note ? ` (${note})` : ''}`
    );
    if (!ok) return;
    setWaiverModal(null);
    onNotify(`${member.name}-এর ${weekLabel} সপ্তাহের ${actionLabel} সংরক্ষিত হয়েছে।`);
  };

  const openEntryModal = (member: MemberRecord, status: MemberWeekStatus) => {
    if (isWeekLockedForMe) {
      onNotify('এই শুক্রবারের হিসাব লক করা আছে। পরিবর্তনের জন্য প্রধান অ্যাডমিনকে আনলক করতে বলুন।', 'info');
      return;
    }
    const e = status.entry;
    setEntryModal({ member, iso: selectedFridayIso, status });
    // New entries start unchecked and at 0 so opening to record a loan never silently marks savings paid
    setEntryForm({
      paid: e ? e.paid : false,
      savings: String(e ? e.savings : 0),
      withdraw: String(e?.withdraw || 0),
      loanOut: String(e?.loanOut || 0),
      loanIn: String(e?.loanIn || 0),
      charge: String(e ? e.charge : 0),
      fine: String(e ? e.fine : 0),
      note: e?.note || '',
    });
  };

  const submitEntryModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryModal) return;
    const { member, status } = entryModal;
    const prev = status.entry || blankWeeklyEntry(selectedFridayIso);
    const updated: WeeklyEntryRecord = {
      ...prev,
      iso: selectedFridayIso,
      paid: entryForm.paid,
      savings: clampNonNeg(entryForm.savings),
      withdraw: clampNonNeg(entryForm.withdraw),
      loanOut: clampNonNeg(entryForm.loanOut),
      loanIn: clampNonNeg(entryForm.loanIn),
      charge: clampNonNeg(entryForm.charge),
      fine: clampNonNeg(entryForm.fine),
      note: entryForm.note.trim().slice(0, 240),
      collector: collectorName,
    };
    const ok = await onSaveEntry(
      member,
      updated,
      'বিস্তারিত এন্ট্রি',
      `${member.name} — ${fridayInfo.bnDate} (সঞ্চয় ${formatBnMoney(updated.savings)}, ঋণ ${formatBnMoney(updated.loanOut)}, আদায় ${formatBnMoney(updated.loanIn)})`
    );
    if (!ok) return;
    setEntryModal(null);
    onNotify(`${member.name}-এর বিস্তারিত হিসাব সংরক্ষিত হয়েছে।`);
  };

  const handleBulkMarkPaid = () => {
    if (isWeekLockedForMe) {
      onNotify('এই শুক্রবারের হিসাব লক করা আছে। পরিবর্তনের জন্য প্রধান অ্যাডমিনকে আনলক করতে বলুন।', 'info');
      return;
    }
    const targets = rows.filter((r) => !r.status.isPaid);
    if (targets.length === 0) {
      onNotify('এই শুক্রবারে সবার আদায় ইতিমধ্যেই সম্পন্ন হয়েছে।', 'info');
      return;
    }

    onRequestConfirm({
      title: 'একসাথে সবাইকে আদায় দেখাবেন?',
      description: `আপনি কি শুধুমাত্র ${fridayInfo.bnDate} (#${currentWeekBnSerial}) তারিখে বাকি ${toBnDigits(targets.length)} জন সদস্যের এই সপ্তাহের নির্ধারিত সঞ্চয় পরিশোধিত হিসেবে চিহ্নিত করতে চান?\n\nপূর্বের কোনো বকেয়া সপ্তাহ এতে স্বয়ংক্রিয়ভাবে পরিশোধিত হবে না।`,
      confirmLabel: `হ্যাঁ, ${toBnDigits(targets.length)} জন আদায় দেখান`,
      onConfirm: async () => {
        const snapshot = targets.map((t) => ({
          member: t.member,
          entry: t.status.entry ? { ...t.status.entry } : blankWeeklyEntry(selectedFridayIso),
        }));
        const nextItems = targets.map((t) => ({
          member: t.member,
          entry: buildSingleTickEntry(
            t.member,
            t.entries,
            selectedFridayIso,
            state.config,
            collectorName,
            []
          ),
        }));
        const ok = await onBatchSaveEntries(
          nextItems,
          'বাল্ক সাপ্তাহিক আদায়',
          `${fridayInfo.bnDate} — ${toBnDigits(nextItems.length)} জন সদস্যের শুধুমাত্র এই সপ্তাহ আদায়`
        );
        if (!ok) return;
        setUndoSnapshot({ label: `${fridayInfo.bnDate} বাল্ক আদায়`, items: snapshot });
        onNotify(`${toBnDigits(nextItems.length)} জন সদস্যের আদায় সংরক্ষিত হয়েছে।`);
        await tryAutoLockAfterSave(nextItems);
      },
    });
  };

  const handleUndoBulk = async () => {
    if (!undoSnapshot) return;
    if (isWeekLockedForMe) {
      onNotify('এই শুক্রবারের হিসাব লক করা আছে। পূর্বাবস্থায় ফেরাতে আগে সপ্তাহ আনলক করুন।', 'info');
      return;
    }
    const snap = undoSnapshot;
    const ok = await onBatchSaveEntries(
      snap.items,
      'বাল্ক আদায় পূর্বাবস্থায় ফেরত',
      `${snap.label} — ${toBnDigits(snap.items.length)} জন সদস্যের পরিবর্তন বাতিল`
    );
    if (!ok) return;
    setUndoSnapshot(null);
    onNotify('সর্বশেষ বাল্ক আদায় পূর্বাবস্থায় ফেরত আনা হয়েছে।');
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#111e2e]">সাপ্তাহিক আদায়</h2>
          <p className="text-sm text-[#4e6075] mt-0.5">
            টিক দিলেই শুধু এই শুক্রবারের আদায় হবে। শেয়ার বদলাতে পাশের বাটন চাপুন।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowClosingModal(true)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
              existingClosing?.locked
                ? 'border-[#f0d59a] bg-[#fef7e6] text-[#78350f] hover:bg-[#faeac4]'
                : 'border-[#cbd5e1] bg-white text-[#0f2744] hover:bg-[#edf1f6]'
            }`}
          >
            <Lock className="w-3.5 h-3.5 text-[#b45309]" />
            <span>{existingClosing?.locked ? 'সপ্তাহ লক করা' : 'ক্যাশ ক্লোজিং'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0f766e] bg-[#eefaf8] text-xs font-semibold text-[#0f2744] hover:bg-[#d9f3ee] transition-colors whitespace-nowrap"
          >
            <Layers className="w-4 h-4 text-[#0f766e]" />
            <span>শেয়ার বদল</span>
          </button>
          <button
            type="button"
            disabled={isWeekLockedForMe}
            onClick={handleBulkMarkPaid}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold text-[#111e2e] hover:bg-[#edf1f6] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4 text-[#0f766e]" />
            <span>বাকি সবাই আদায়</span>
          </button>
        </div>
      </div>

      {existingClosing?.locked && (
        <div className="bg-[#fef7e6] border border-[#f0d59a] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#78350f]">
          <span className="inline-flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#b45309] shrink-0" />
            <span>
              <strong>সপ্তাহ লক করা:</strong> ক্লোজ করেছেন {existingClosing.closedBy || 'পরিচালক'} · হাতে গোনা নগদ {formatBnMoney(existingClosing.countedCash)} (পার্থক্য {existingClosing.diff > 0 ? '+' : ''}{formatBnMoney(existingClosing.diff)})।
            </span>
          </span>
          <button
            type="button"
            onClick={() => setShowClosingModal(true)}
            className="font-semibold underline hover:text-[#3d2d00] whitespace-nowrap"
          >
            {isAdmin ? 'বিস্তারিত / আনলক' : 'বিস্তারিত দেখুন'}
          </button>
        </div>
      )}

      {/* Undo Strip */}
      {undoSnapshot && (
        <div className="bg-[#fef7e6] border border-[#f0d59a] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm text-[#78350f]">
          <span>{undoSnapshot.label} সম্পন্ন হয়েছে। ভুলবশত হলে আগের অবস্থায় ফিরিয়ে আনুন।</span>
          <button
            type="button"
            onClick={handleUndoBulk}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#78350f] text-white text-xs font-semibold hover:bg-[#3d2d00] whitespace-nowrap"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>পূর্বাবস্থায় ফেরান</span>
          </button>
        </div>
      )}

      {/* Filter & Week Picker Card */}
      <section className="bg-white border border-[#dde3ec] rounded-xl p-4 space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <label htmlFor="coll-month" className="block text-xs font-semibold text-[#334155] mb-1">
              মাস নির্বাচন
            </label>
            <select
              id="coll-month"
              value={selectedMonth}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
            >
              {activeMonths.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-4">
            <label htmlFor="coll-friday" className="block text-xs font-semibold text-[#334155] mb-1">
              শুক্রবার নির্বাচন
            </label>
            <div className="flex items-center border border-[#cbd5e1] rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                aria-label="আগের শুক্রবার"
                disabled={currentFridayIndex <= 0}
                onClick={() => stepFriday(-1)}
                className="h-10 w-9 flex items-center justify-center hover:bg-[#f4f6f9] disabled:opacity-40 shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <select
                id="coll-friday"
                value={selectedFridayIso}
                onChange={(e) => onSelectFriday(e.target.value)}
                className="flex-1 min-w-0 h-10 px-2 bg-white border-x border-[#e2e8f0] text-sm text-[#111e2e] focus:outline-none"
              >
                {monthFridays.map((f) => (
                  <option key={f.iso} value={f.iso}>
                    সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="পরের শুক্রবার"
                disabled={currentFridayIndex < 0 || currentFridayIndex >= activeFridays.length - 1}
                onClick={() => stepFriday(1)}
                className="h-10 w-9 flex items-center justify-center hover:bg-[#f4f6f9] disabled:opacity-40 shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="sm:col-span-2 lg:col-span-5">
            <label htmlFor="coll-search" className="block text-xs font-semibold text-[#334155] mb-1">
              সদস্য খুঁজুন
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="coll-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="নাম, কোড বা মোবাইল নম্বর লিখুন..."
                className="w-full h-10 pl-9 pr-9 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
              />
              {query && (
                <button
                  type="button"
                  aria-label="অনুসন্ধান মুছুন"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748b] hover:text-[#111e2e]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Summary & Segmented Filters */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 pt-3 border-t border-[#e8edf3]">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `সবাই (${toBnDigits(summary.total)})` },
                { id: 'unpaid', label: `বাকি (${toBnDigits(summary.unpaid)})` },
                { id: 'paid', label: `আদায় (${toBnDigits(summary.paid)})` },
                { id: 'arrears', label: `বকেয়া আছে (${toBnDigits(summary.withArrears)})` },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilter(btn.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums-bn text-center ${
                  filter === btn.id
                    ? 'bg-[#0f766e] text-white'
                    : 'bg-[#f4f6f9] text-[#334155] hover:bg-[#e2e8f0]'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <p className="text-xs font-semibold text-[#111e2e] tabular-nums-bn">
            আদায়: <span className="text-[#0f766e]">{formatBnMoney(summary.totalIn)}</span>
            {summary.totalOut > 0 && (
              <>
                {' '}· বিতরণ/উত্তোলন: <span className="text-[#b91c1c]">{formatBnMoney(summary.totalOut)}</span>
                {' '}· নিট: <span className={summary.net >= 0 ? 'text-[#0f766e]' : 'text-[#b91c1c]'}>{formatBnMoney(summary.net)}</span>
              </>
            )}
          </p>
        </div>
      </section>

      {/* Member Collection List */}
      <section className="bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="py-12 px-4 text-center text-sm text-[#607387]">
            কোনো সদস্য পাওয়া যায়নি। ফিল্টার বা অনুসন্ধান শব্দ পরিবর্তন করে দেখুন।
          </div>
        ) : (
          <ul className="divide-y divide-[#e8edf3]">
            {filteredRows.map(({ member, entries, status }) => {
              const isExpanded = expandedMemberId === member.id;
              const selectedArrears = selectedArrearsByMember[member.id] || [];
              const autoPreJoiningIsos =
                status.isJoiningWeek && !status.isPaid
                  ? status.unpaidPreviousWeeks.filter((w) => w.isPreJoining).map((w) => w.iso)
                  : [];
              const effectiveSelectedArrears = Array.from(
                new Set([...selectedArrears, ...autoPreJoiningIsos])
              );
              const extraSavings = status.unpaidPreviousWeeks
                .filter((w) => effectiveSelectedArrears.includes(w.iso))
                .reduce((s, w) => s + w.savingsDue, 0);
              const extraFine = status.unpaidPreviousWeeks
                .filter((w) => effectiveSelectedArrears.includes(w.iso))
                .reduce((s, w) => s + w.netFine, 0);
              const totalToCollectNow = round2(status.weeklyDue + status.suggestedCharge + status.netFine + extraSavings + extraFine);

              return (
                <li key={member.id} className="cv-auto-row transition-colors">
                  <div className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    {/* Left: Checkbox + Member Info */}
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={busyId === member.id || isWeekLocked}
                        title={isWeekLocked ? 'সপ্তাহ লক করা আছে — পরিবর্তনের জন্য আগে আনলক করুন' : undefined}
                        aria-label={`${member.name} — ${fridayInfo.bnDate} আদায় ${status.isPaid ? 'বাতিল করুন' : 'নিশ্চিত করুন'}`}
                        aria-pressed={status.isPaid}
                        onClick={() => handleToggleSingleTick(member, status)}
                        className={`mt-0.5 w-7 h-7 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors disabled:opacity-55 disabled:cursor-not-allowed ${
                          status.isPaid
                            ? 'bg-[#0f766e] border-[#0f766e] text-white'
                            : 'bg-white border-[#9cb0a3] text-transparent hover:border-[#0f766e]'
                        }`}
                      >
                        <Check className="w-4 h-4 stroke-[3]" />
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-xs font-bold text-[#0f766e] tabular-nums-bn">
                            #{toBnDigits(member.code)}
                          </span>
                          <span className="text-[15px] font-bold text-[#111e2e]">
                            {member.name}
                          </span>
                          {getMemberLedgerPage(member) && (
                            <span className="text-xs text-[#64748b] tabular-nums-bn">
                              · পৃষ্ঠা {getMemberLedgerPage(member)}
                            </span>
                          )}
                          {status.isJoiningWeek && !status.isPaid && (
                            <span className="text-xs font-semibold text-[#8a5700]">
                              · নতুন যোগদান
                            </span>
                          )}
                          {status.isPaidSelf && (
                            <span className="text-xs font-semibold text-[#0f766e]">
                              · আদায় হয়েছে
                            </span>
                          )}
                          {status.coveredByIso && (
                            <span className="text-xs font-medium text-[#586a7e]">
                              · {formatIsoToBnDate(status.coveredByIso)} তারিখে পরিশোধিত
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-[#586a7e] mt-0.5 tabular-nums-bn">
                          এই সপ্তাহ: {toBnDigits(status.sharesOnWeek)} শেয়ার ({formatBnMoney(status.weeklyDue)})
                          {status.suggestedCharge > 0 ? ` · চার্জ ${formatBnMoney(status.suggestedCharge)}` : ''}
                          {status.entry?.loanIn ? ` · ঋণ আদায় ${formatBnMoney(status.entry.loanIn)}` : ''}
                          {status.entry?.loanOut ? ` · নতুন ঋণ ${formatBnMoney(status.entry.loanOut)}` : ''}
                          {(status.preJoiningWeeksCount || 0) > 0 && !status.isPaid ? (
                            <span className="text-[#0f766e] font-semibold">
                              {' '}· যোগদান বকেয়া: {toBnDigits(status.preJoiningWeeksCount || 0)} সপ্তাহ ({formatBnMoney(status.preJoiningSavingsDue || 0)}, জরিমানা ৳০)
                            </span>
                          ) : ''}
                          {status.unpaidPreviousWeeks.some((w) => !w.isPreJoining) ? (
                            <span className="text-[#b91c1c] font-semibold">
                              {' '}· পূর্বের বকেয়া: {toBnDigits(status.unpaidPreviousWeeks.filter((w) => !w.isPreJoining).length)} সপ্তাহ (সঞ্চয় {formatBnMoney(status.unpaidPreviousWeeks.filter((w) => !w.isPreJoining).reduce((s, w) => s + w.savingsDue, 0))}, জরিমানা {formatBnMoney(status.totalPreviousFineDue)})
                            </span>
                          ) : ''}
                        </p>

                        {status.entry?.fineWaived && (
                          <p className="text-xs text-[#92400e] mt-0.5">
                            এই সপ্তাহের জরিমানা সম্পূর্ণ মাফ{status.entry.waiveNote ? ` — ${status.entry.waiveNote}` : ''}
                          </p>
                        )}
                        {!status.entry?.fineWaived && (status.entry?.waivedAmount || 0) > 0 && (
                          <p className="text-xs text-[#92400e] mt-0.5 tabular-nums-bn">
                            এই সপ্তাহে আংশিক মাফ: {formatBnMoney(status.entry!.waivedAmount)}{status.entry?.waiveNote ? ` — ${status.entry.waiveNote}` : ''}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Right: Amount & Actions */}
                    <div className="flex flex-wrap items-center gap-2 pl-10 lg:pl-0 shrink-0">
                      <div className="text-right mr-2">
                        <p className="text-sm font-bold text-[#111e2e] tabular-nums-bn">
                          {status.isPaidSelf
                            ? formatBnMoney(
                                (status.entry?.savings || 0) +
                                  (status.entry?.loanIn || 0) +
                                  (status.entry?.charge || 0) +
                                  (status.entry?.fine || 0)
                              )
                            : formatBnMoney(totalToCollectNow)}
                        </p>
                        <p className="text-[11px] text-[#64748b]">
                          {status.isPaidSelf
                            ? 'মোট আদায়'
                            : autoPreJoiningIsos.length > 0 && selectedArrears.length === 0
                              ? 'যোগদান বকেয়া সহ'
                              : selectedArrears.length > 0
                                ? `এই + ${toBnDigits(effectiveSelectedArrears.length)} বকেয়া`
                                : 'শুধু এই সপ্তাহ'}
                        </p>
                      </div>

                      {status.unpaidPreviousWeeks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedMemberId(isExpanded ? null : member.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                            isExpanded
                              ? 'bg-[#fef7e6] border-[#d9b859] text-[#78350f]'
                              : 'bg-white border-[#e2c2bd] text-[#b91c1c] hover:bg-[#fef3f2]'
                          }`}
                        >
                          <span>বকেয়া ও মাফ ({toBnDigits(status.unpaidPreviousWeeks.length)})</span>
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      )}

                      {status.baseFine > 0 && !status.coveredByIso && (
                        <button
                          type="button"
                          disabled={isWeekLocked}
                          onClick={() =>
                            openWaiverModal(
                              member,
                              selectedFridayIso,
                              fridayInfo.bnDate,
                              status.baseFine,
                              status.entry,
                              status.arrearsFinePaid
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold text-[#92400e] hover:bg-[#fef7e6] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                        >
                          {status.fineWaived || status.waivedAmount > 0 ? 'মাফ সংশোধন' : 'জরিমানা মাফ'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setReceiptTarget({
                            member,
                            mode: status.isPaidSelf ? 'receipt' : 'reminder',
                          })
                        }
                        title={status.isPaidSelf ? 'রসিদ পাঠান (WhatsApp / SMS)' : 'বকেয়া রিমাইন্ডার পাঠান'}
                        aria-label={`${member.name} ${status.isPaidSelf ? 'রসিদ' : 'রিমাইন্ডার'}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#dde3ec] bg-white text-xs font-semibold text-[#0f766e] hover:bg-[#eefaf8] transition-colors whitespace-nowrap"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{status.isPaidSelf ? 'রসিদ' : 'তাগাদা'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isWeekLockedForMe}
                        onClick={() => openEntryModal(member, status)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#cbd5e1] bg-[#f4f6f9] text-xs font-semibold text-[#111e2e] hover:bg-[#e2e8f0] disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>এন্ট্রি</span>
                      </button>
                    </div>
                  </div>

                  {/* Expandable Per-Week Arrears & Individual Fine Waiver Panel */}
                  {isExpanded && status.unpaidPreviousWeeks.length > 0 && (
                    <div className="bg-[#f8faf9] border-t border-[#dde3ec] px-4 sm:px-6 py-3.5 space-y-2.5">
                      <p className="text-xs font-semibold text-[#334155]">
                        {member.name}-এর পূর্বের বকেয়া সপ্তাহসমূহ — প্রতিটি সপ্তাহের জরিমানা আলাদাভাবে মাফ করুন অথবা টিক দিয়ে একসাথে আদায় করুন:
                      </p>

                      <div className="divide-y divide-[#e2e8f0] border-t border-b border-[#e2e8f0]">
                        {status.unpaidPreviousWeeks.map((w: UnpaidWeekBreakdown) => {
                          const isAutoJoining = status.isJoiningWeek && !!w.isPreJoining && !status.isPaid;
                          const checked = isAutoJoining || selectedArrears.includes(w.iso);
                          const existingPrevEntry = entries[w.iso] || null;
                          return (
                            <div
                              key={w.iso}
                              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <label className={`flex items-start gap-2.5 min-w-0 ${isAutoJoining ? 'cursor-default' : 'cursor-pointer'}`}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={isAutoJoining || isWeekLocked}
                                    onChange={() => toggleArrearSelection(member.id, w.iso)}
                                    className="mt-1 w-4 h-4 accent-[#0f766e] rounded shrink-0 disabled:opacity-60"
                                  />
                                  <span className="text-xs text-[#111e2e] tabular-nums-bn leading-relaxed">
                                    <strong>সপ্তাহ #{w.bnSerial} ({w.bnDate})</strong> · {toBnDigits(w.sharesOnWeek)} শেয়ার · সঞ্চয় {formatBnMoney(w.savingsDue)} · জরিমানা{' '}
                                    {w.isPreJoining ? (
                                      <strong className="text-[#0f766e]">৳০ (জরিমানা ব্যতিত · যোগদানের আগে)</strong>
                                    ) : (
                                      <strong className={w.netFine > 0 ? 'text-[#b91c1c]' : 'text-[#0f766e]'}>
                                        {w.fineWaived
                                          ? 'সম্পূর্ণ মাফ'
                                          : w.waivedAmount > 0
                                            ? `${formatBnMoney(w.netFine)} (মাফ ${formatBnMoney(w.waivedAmount)})`
                                            : formatBnMoney(w.netFine)}
                                      </strong>
                                    )}
                                    {w.waiveNote && (
                                      <span className="text-[#607387] block">কারণ: {w.waiveNote}</span>
                                    )}
                                  </span>
                                </label>

                                {!w.isPreJoining && (
                                  <button
                                    type="button"
                                    disabled={!!state.weekClosings?.[w.iso]?.locked}
                                    onClick={() =>
                                      openWaiverModal(
                                        member,
                                        w.iso,
                                        `#${w.bnSerial} (${w.bnDate})`,
                                        w.baseFine,
                                        existingPrevEntry
                                      )
                                    }
                                    className="self-start sm:self-center px-3 py-1 rounded-lg border border-[#d6c289] bg-[#fef7e6] text-xs font-semibold text-[#78350f] hover:bg-[#f6e8bd] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                                  >
                                    {w.fineWaived || w.waivedAmount > 0 ? 'মাফ পরিবর্তন' : 'এই সপ্তাহের জরিমানা মাফ'}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {selectedArrears.length > 0 && !status.isPaidSelf && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-xs text-[#334155] tabular-nums-bn">
                              নির্বাচিত {toBnDigits(selectedArrears.length)}টি বকেয়া + এই সপ্তাহ মোট: <strong>{formatBnMoney(totalToCollectNow)}</strong>
                            </span>
                            <button
                              type="button"
                              disabled={isWeekLocked}
                              onClick={() => handleToggleSingleTick(member, status)}
                              className="px-3.5 py-1.5 rounded-lg bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                            >
                              নির্বাচিত সপ্তাহসহ আদায় করুন
                            </button>
                          </div>
                        )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Individual Fine Waiver Modal */}
      {waiverModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[105] bg-black/50 flex items-center justify-center p-4 no-print"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWaiverModal(null);
          }}
        >
          <div className="w-full max-w-md bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#dde3ec]">
              <h3 className="text-lg font-bold text-[#111e2e]">আলাদা জরিমানা মাফ</h3>
              <button
                type="button"
                onClick={() => setWaiverModal(null)}
                aria-label="বন্ধ করুন"
                className="p-1 rounded hover:bg-[#f4f6f9]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="text-sm text-[#334155] leading-relaxed">
                <p><strong>সদস্য:</strong> {waiverModal.member.name}</p>
                <p className="tabular-nums-bn">
                  <strong>সপ্তাহ:</strong> {waiverModal.weekLabel} · নির্ধারিত জরিমানা {formatBnMoney(waiverModal.baseFine)}
                </p>
                <p className="text-xs text-[#64748b] mt-1">
                  এই পরিবর্তন শুধুমাত্র এই একটি সপ্তাহের জরিমানার ওপর প্রযোজ্য হবে।
                </p>
              </div>

              <div>
                <label htmlFor="waive-amount" className="block text-xs font-semibold text-[#334155] mb-1">
                  মাফের পরিমাণ (টাকা — সর্বোচ্চ {formatBnMoney(waiverModal.baseFine)})
                </label>
                <input
                  id="waive-amount"
                  type="number"
                  min={0}
                  max={waiverModal.baseFine}
                  step="0.5"
                  value={waiverAmountInput}
                  onChange={(e) => setWaiverAmountInput(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                />
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={() => setWaiverAmountInput(String(waiverModal.baseFine))}
                    className="px-2.5 py-1 rounded border border-[#cbd5e1] bg-[#f4f6f9] text-xs font-medium hover:bg-[#e2e8f0]"
                  >
                    সম্পূর্ণ মাফ ({formatBnMoney(waiverModal.baseFine)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaiverAmountInput(String(round2(waiverModal.baseFine / 2)))}
                    className="px-2.5 py-1 rounded border border-[#cbd5e1] bg-[#f4f6f9] text-xs font-medium hover:bg-[#e2e8f0]"
                  >
                    অর্ধেক ({formatBnMoney(round2(waiverModal.baseFine / 2))})
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="waive-note" className="block text-xs font-semibold text-[#334155] mb-1">
                  মাফের কারণ (ঐচ্ছিক)
                </label>
                <input
                  id="waive-note"
                  type="text"
                  maxLength={200}
                  value={waiverNoteInput}
                  onChange={(e) => setWaiverNoteInput(e.target.value)}
                  placeholder="যেমন: অসুস্থতা, পারিবারিক সমস্যা, কমিটির সিদ্ধান্ত"
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-[#f4f6f9] border-t border-[#dde3ec]">
              <button
                type="button"
                onClick={() => submitWaiver(0)}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-semibold text-[#b91c1c] hover:bg-[#fef3f2]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>জরিমানা পুনর্বহাল</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setWaiverModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={() => submitWaiver()}
                  className="px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744]"
                >
                  সংরক্ষণ করুন
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Weekly Entry Modal (Loans, Repayments, Withdrawals) */}
      {entryModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[105] bg-black/50 flex items-center justify-center p-4 no-print"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEntryModal(null);
          }}
        >
          <form
            onSubmit={submitEntryModal}
            className="w-full max-w-lg bg-white border border-[#dde3ec] rounded-xl overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#dde3ec]">
              <div>
                <h3 className="text-lg font-bold text-[#111e2e]">{entryModal.member.name}</h3>
                <p className="text-xs text-[#586a7e]">
                  সপ্তাহ #{currentWeekBnSerial} ({fridayInfo.bnDate}) · {toBnDigits(entryModal.status.sharesOnWeek)} শেয়ার
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEntryModal(null)}
                aria-label="বন্ধ করুন"
                className="p-1 rounded hover:bg-[#f4f6f9]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Expected weekly savings helper & live catch-up/difference indicator */}
              {(() => {
                const enteredSavings = clampNonNeg(entryForm.savings);
                const expectedSavings = entryModal.status.weeklyDue;
                const diff = round2(enteredSavings - expectedSavings);
                return (
                  <div className="bg-[#f4f6f9] border border-[#dde3ec] rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5 text-[#334155]">
                      <p>
                        নির্ধারিত সঞ্চয়:{' '}
                        <strong className="text-[#111e2e] tabular-nums-bn">{formatBnMoney(expectedSavings)}</strong>{' '}
                        ({toBnDigits(entryModal.status.sharesOnWeek)} শেয়ার)
                      </p>
                      {enteredSavings > 0 && diff !== 0 && (
                        <p className={diff > 0 ? 'text-[#0f766e] font-semibold' : 'text-[#b91c1c] font-semibold'}>
                          {diff > 0
                            ? `+${formatBnMoney(diff)} অতিরিক্ত জমা (যেমন: শেয়ার সমন্বয় / অগ্রিম)`
                            : `${formatBnMoney(Math.abs(diff))} কম জমা`}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setEntryForm((f) => ({
                          ...f,
                          paid: true,
                          savings: String(expectedSavings),
                        }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[#b9d9c6] bg-white text-[11px] font-semibold text-[#0f766e] hover:bg-[#eef6f1] whitespace-nowrap"
                    >
                      নির্ধারিত অঙ্ক বসান
                    </button>
                  </div>
                );
              })()}

              <label className="flex items-center gap-2.5 text-sm font-semibold text-[#111e2e]">
                <input
                  type="checkbox"
                  checked={entryForm.paid}
                  onChange={(e) => setEntryForm((f) => ({ ...f, paid: e.target.checked }))}
                  className="w-4 h-4 accent-[#0f766e]"
                />
                <span>এই সপ্তাহ পরিশোধিত হিসেবে চিহ্নিত করুন</span>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">সঞ্চয় জমা (৳)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={entryForm.savings}
                    onChange={(e) => setEntryForm((f) => ({ ...f, savings: e.target.value }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">সঞ্চয় উত্তোলন (৳)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={entryForm.withdraw}
                    onChange={(e) => setEntryForm((f) => ({ ...f, withdraw: e.target.value }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">নতুন ঋণ প্রদান (৳)</label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={entryForm.loanOut}
                    onChange={(e) => setEntryForm((f) => ({ ...f, loanOut: e.target.value }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">ঋণ আদায় / ফেরত (৳)</label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={entryForm.loanIn}
                    onChange={(e) => setEntryForm((f) => ({ ...f, loanIn: e.target.value }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">সার্ভিস চার্জ (৳)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={entryForm.charge}
                    onChange={(e) => setEntryForm((f) => ({ ...f, charge: e.target.value }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">জরিমানা আদায় (৳)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={entryForm.fine}
                    onChange={(e) => setEntryForm((f) => ({ ...f, fine: e.target.value }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">মন্তব্য / নোট</label>
                <input
                  type="text"
                  maxLength={240}
                  value={entryForm.note}
                  onChange={(e) => setEntryForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="প্রয়োজনীয় বিবরণ লিখুন"
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-[#f4f6f9] border-t border-[#dde3ec]">
              {entryModal.status.entry ? (
                <button
                  type="button"
                  onClick={async () => {
                    const m = entryModal.member;
                    const ok = await onDeleteEntry(m, selectedFridayIso);
                    if (ok) setEntryModal(null);
                  }}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-[#b91c1c] hover:bg-[#fef3f2]"
                >
                  এন্ট্রি মুছুন
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEntryModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#0f766e] text-white text-xs font-semibold hover:bg-[#0f2744]"
                >
                  সংরক্ষণ করুন
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {showShareModal && (
        <BulkShareManagerModal
          state={state}
          initialFridayIso={selectedFridayIso}
          collectorName={collectorName}
          onBatchSaveShareChanges={onBatchSaveShareChanges}
          onRequestConfirm={onRequestConfirm}
          onNotify={onNotify}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {showClosingModal && onSaveWeekClosing && (
        <WeekClosingModal
          state={state}
          iso={selectedFridayIso}
          existingClosing={existingClosing}
          isAdmin={isAdmin}
          collectorName={collectorName}
          onSaveClosing={onSaveWeekClosing}
          onToggleAutoLock={
            onSaveConfig
              ? async (next) => {
                  const ok = await onSaveConfig({ ...state.config, autoLockOnComplete: next });
                  if (ok) {
                    onNotify(
                      next
                        ? 'অটো-লক চালু হয়েছে: সবার আদায় শেষ হলেই সপ্তাহ লক হয়ে যাবে।'
                        : 'অটো-লক বন্ধ করা হয়েছে।'
                    );
                  }
                  return ok;
                }
              : undefined
          }
          onClose={() => setShowClosingModal(false)}
        />
      )}

      {receiptTarget && (
        <ReceiptShareModal
          config={state.config}
          member={receiptTarget.member}
          entries={state.entriesByMember[memberDocId(receiptTarget.member.id)]}
          iso={selectedFridayIso}
          initialMode={receiptTarget.mode}
          onClose={() => setReceiptTarget(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
