import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  UserPlus,
  Search,
  BookOpen,
  Edit3,
  Trash2,
  UserCheck,
  UserX,
  ArrowLeft,
  Printer,
  Plus,
  X,
  Upload,
  Layers,
  Minus,
  AlertCircle,
  ClipboardList,
} from 'lucide-react';
import {
  DEFAULT_SAMITY_ADDRESS,
  MemberRecord,
  SamityConfig,
  SamityState,
  ShareHistoryEntry,
  WeeklyEntryRecord,
} from '../domain/types';
import {
  ALL_FRIDAYS,
  blankWeeklyEntry,
  clampNonNeg,
  clampShares,
  computeMemberBalances,
  computeMemberLedger,
  computeShareChangeCatchUp,
  computeShareHistoryDeletePreview,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  fromBnDigits,
  getLatestShares,
  getSharesForWeek,
  getSharePriceForWeek,
  getSmartCatchUpFromIso,
  getVisibleFridayOptions,
  isValidEmail,
  memberDocId,
  memberMatchesQuery,
  removeShareHistoryEntry,
  round2,
  sortShareHistory,
  toBnDigits,
  todayIso,
  updateShareHistoryEntry,
  upsertShareHistory,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';
import { ConfirmOptions } from './ConfirmDialog';
import { BulkShareManagerModal } from './BulkShareManagerModal';
import { PassbookBatchEntryModal } from './PassbookBatchEntryModal';

type MemberFilter = 'active' | 'inactive' | 'all';

export function MembersView({
  state,
  isAdmin,
  selectedFridayIso,
  collectorName,
  initialAddModalOpen,
  onClearInitialAddModal,
  onSaveMember,
  onDeleteMember,
  onBulkAddMembers,
  onBatchSaveShareChanges,
  onBatchSaveEntries,
  onSaveEntry,
  onRequestConfirm,
  onNotify,
}: {
  state: SamityState;
  isAdmin: boolean;
  selectedFridayIso: string;
  collectorName: string;
  initialAddModalOpen: boolean;
  onClearInitialAddModal: () => void;
  onSaveMember: (member: MemberRecord, isUpdate: boolean, prevLinkedEmail: string, auditAction: string, auditDetail: string) => Promise<boolean>;
  onDeleteMember: (member: MemberRecord) => Promise<boolean>;
  onBulkAddMembers: (members: MemberRecord[]) => Promise<boolean>;
  onBatchSaveShareChanges: (
    memberUpdates: MemberRecord[],
    entryUpdates: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => Promise<boolean>;
  onBatchSaveEntries: (
    items: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => Promise<boolean>;
  onSaveEntry: (member: MemberRecord, entry: WeeklyEntryRecord, auditAction: string, auditDetail: string) => Promise<boolean>;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<MemberFilter>('active');
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem('chorki_selected_member_v1');
      if (saved) {
        const n = Number(saved);
        if (Number.isInteger(n) && n > 0) return n;
      }
    } catch {
      // Ignore storage read errors
    }
    return null;
  });
  React.useEffect(() => {
    try {
      if (selectedMemberId) {
        localStorage.setItem('chorki_selected_member_v1', String(selectedMemberId));
      } else {
        localStorage.removeItem('chorki_selected_member_v1');
      }
    } catch {
      // Ignore storage write errors
    }
  }, [selectedMemberId]);
  const [editingMember, setEditingMember] = useState<MemberRecord | null>(null);
  const [showAddModal, setShowAddModal] = useState(initialAddModalOpen);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [showBulkShareModal, setShowBulkShareModal] = useState(false);
  const [showBatchEntryModal, setShowBatchEntryModal] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [pendingShareDelete, setPendingShareDelete] = useState<{
    member: MemberRecord;
    target: ShareHistoryEntry;
    entrySavings: number;
    revertedDue: number;
    coversCount: number;
    revertedEntry: WeeklyEntryRecord;
  } | null>(null);

  // Quick weekly entry edit modal directly inside passbook
  const [passbookEditIso, setPassbookEditIso] = useState<string | null>(null);
  const [passbookEditForm, setPassbookEditForm] = useState({
    paid: false,
    savings: '0',
    withdraw: '0',
    loanOut: '0',
    loanIn: '0',
    charge: '0',
    fine: '0',
    note: '',
  });

  // Share change & catch-up form inside passbook
  const [editingHistoryIso, setEditingHistoryIso] = useState<string | null>(null);
  const [shareChangeDate, setShareChangeDate] = useState(selectedFridayIso || state.config.startIso);
  const [shareChangeCount, setShareChangeCount] = useState('2');
  const [shareChangeNote, setShareChangeNote] = useState('');
  const [recordCatchUp, setRecordCatchUp] = useState(true);
  const [catchUpFromIso, setCatchUpFromIso] = useState(state.config.startIso);
  const [catchUpPayIso, setCatchUpPayIso] = useState(selectedFridayIso || state.config.startIso);
  const [catchUpAmountOverride, setCatchUpAmountOverride] = useState<string>('');
  const [catchUpMode, setCatchUpMode] = useState<'replace' | 'add'>('replace');
  const [catchUpCoverUnpaid, setCatchUpCoverUnpaid] = useState(true);
  const [catchUpNoteOverride, setCatchUpNoteOverride] = useState<string>('');

  const [form, setForm] = useState({
    name: '',
    guardian: '',
    phone: '',
    address: DEFAULT_SAMITY_ADDRESS,
    linkedEmail: '',
    ledgerPage: '',
    joinedIso: state.config.startIso,
    shares: '2',
  });

  // Sync external quick-add trigger
  React.useEffect(() => {
    if (initialAddModalOpen) {
      openAdd();
      onClearInitialAddModal();
    }
  }, [initialAddModalOpen]);

  const openAdd = () => {
    setEditingMember(null);
    setForm({
      name: '',
      guardian: '',
      phone: '',
      address: state.config.address || DEFAULT_SAMITY_ADDRESS,
      linkedEmail: '',
      ledgerPage: '',
      joinedIso: state.config.startIso,
      shares: '2',
    });
    setShowAddModal(true);
  };

  const openEdit = (m: MemberRecord) => {
    setEditingMember(m);
    setForm({
      name: m.name,
      guardian: m.guardian,
      phone: m.phone,
      address: m.address || state.config.address,
      linkedEmail: m.linkedEmail || '',
      ledgerPage: m.ledgerPage || getMemberLedgerPage(m) || '',
      joinedIso: m.joinedIso || state.config.startIso,
      shares: String(getLatestShares(m.shareHistory, m.currentShares)),
    });
    setShowAddModal(true);
  };

  const filteredMembers = useMemo(() => {
    return state.members.filter((m) => {
      if (filter === 'active' && m.inactive) return false;
      if (filter === 'inactive' && !m.inactive) return false;
      return memberMatchesQuery(m, deferredQuery);
    });
  }, [state.members, filter, deferredQuery]);

  const selectedMember = useMemo(
    () => state.members.find((m) => m.id === selectedMemberId) || null,
    [state.members, selectedMemberId]
  );

  const selectedLedger = useMemo(() => {
    if (!selectedMember) return null;
    const entries = state.entriesByMember[memberDocId(selectedMember.id)] || {};
    return computeMemberLedger(selectedMember, entries, state.config);
  }, [selectedMember, state.entriesByMember, state.config]);

  // Reset share-change form defaults cleanly whenever opening a different member's passbook
  React.useEffect(() => {
    if (!selectedMember) {
      setEditingHistoryIso(null);
      return;
    }
    const defaultDate =
      selectedFridayIso && selectedFridayIso >= state.config.startIso
        ? selectedFridayIso
        : state.config.startIso;
    const latest = getLatestShares(selectedMember.shareHistory, selectedMember.currentShares);
    setEditingHistoryIso(null);
    setShareChangeDate(defaultDate);
    setShareChangeCount(String(latest));
    setShareChangeNote('');
    setRecordCatchUp(true);
    setCatchUpCoverUnpaid(true);
    setCatchUpFromIso(
      getSmartCatchUpFromIso(selectedMember, defaultDate, state.config.startIso, null)
    );
    setCatchUpPayIso(defaultDate);
    setCatchUpAmountOverride('');
    setCatchUpMode('replace');
    setCatchUpNoteOverride('');
  }, [selectedMemberId, state.config.startIso]);

  const ledgersByMemberId = useMemo(() => {
    const map: Record<number, { totalSavings: number; loanBalance: number }> = {};
    for (const m of state.members) {
      map[m.id] = computeMemberBalances(state.entriesByMember[memberDocId(m.id)]);
    }
    return map;
  }, [state.members, state.entriesByMember]);

  const submitMemberForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.name.trim();
    if (!cleanName) {
      onNotify('অনুগ্রহ করে সদস্যের নাম লিখুন।', 'err');
      return;
    }
    const cleanEmail = form.linkedEmail.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      onNotify('অনুগ্রহ করে একটি সঠিক গুগল ইমেইল লিখুন।', 'err');
      return;
    }
    if (cleanEmail) {
      const duplicate = state.members.find(
        (m) => m.id !== editingMember?.id && (m.linkedEmail || '').trim().toLowerCase() === cleanEmail
      );
      if (duplicate) {
        onNotify(`এই ইমেইলটি ইতিমধ্যেই "${duplicate.name}" (#${toBnDigits(duplicate.code)})-এর সাথে যুক্ত আছে।`, 'err');
        return;
      }
    }
    const safeShares = clampShares(form.shares, state.config.maxShares);

    const cleanLedgerPage = form.ledgerPage.trim().slice(0, 40);
    if (editingMember) {
      const updated: MemberRecord = {
        ...editingMember,
        name: cleanName,
        guardian: form.guardian.trim(),
        phone: fromBnDigits(form.phone.trim()),
        address: form.address.trim() || state.config.address,
        linkedEmail: cleanEmail,
        ...(cleanLedgerPage ? { ledgerPage: cleanLedgerPage } : {}),
        joinedIso: form.joinedIso,
      };
      if (!cleanLedgerPage) delete updated.ledgerPage;
      const ok = await onSaveMember(
        updated,
        true,
        editingMember.linkedEmail || '',
        'সদস্য তথ্য হালনাগাদ',
        `${updated.name} (#${toBnDigits(updated.code)})`
      );
      if (!ok) return;
      setShowAddModal(false);
      onNotify(`${updated.name}-এর তথ্য হালনাগাদ হয়েছে।`);
    } else {
      const maxId = state.members.reduce((mx, m) => Math.max(mx, m.id), 0);
      const newId = maxId + 1;
      const newMember: MemberRecord = {
        id: newId,
        code: String(newId).padStart(2, '0'),
        name: cleanName,
        guardian: form.guardian.trim(),
        phone: fromBnDigits(form.phone.trim()),
        address: form.address.trim() || state.config.address,
        linkedEmail: cleanEmail,
        ...(cleanLedgerPage ? { ledgerPage: cleanLedgerPage } : {}),
        joinedIso: form.joinedIso,
        currentShares: safeShares,
        shareHistory: [
          {
            effectiveFrom: form.joinedIso,
            shares: safeShares,
            note: cleanLedgerPage ? `খতিয়ান পৃষ্ঠা ${cleanLedgerPage} · প্রাথমিক শেয়ার` : 'প্রাথমিক শেয়ার',
          },
        ],
        inactive: false,
      };
      const ok = await onSaveMember(
        newMember,
        false,
        '',
        'নতুন সদস্য যোগ',
        `${newMember.name} (#${toBnDigits(newMember.code)}) · ${toBnDigits(safeShares)} শেয়ার`
      );
      if (!ok) return;
      setShowAddModal(false);
      onNotify(`${newMember.name} সফলভাবে যুক্ত হয়েছেন।`);
    }
  };

  const handleToggleInactive = (member: MemberRecord) => {
    const nextInactive = !member.inactive;
    onRequestConfirm({
      title: nextInactive ? 'সদস্য নিষ্ক্রিয় করবেন?' : 'সদস্য পুনরায় সক্রিয় করবেন?',
      description: nextInactive
        ? `${member.name}-কে নিষ্ক্রিয় করলে তার পুরনো হিসাব নিরাপদ থাকবে, তবে নতুন সাপ্তাহিক আদায় তালিকায় তার নাম দেখাবে না।`
        : `${member.name}-কে পুনরায় সক্রিয় করলে তিনি আবার সাপ্তাহিক আদায় তালিকায় যুক্ত হবেন।`,
      confirmLabel: nextInactive ? 'নিষ্ক্রিয় করুন' : 'সক্রিয় করুন',
      danger: nextInactive,
      onConfirm: async () => {
        const ok = await onSaveMember(
          { ...member, inactive: nextInactive },
          true,
          member.linkedEmail || '',
          nextInactive ? 'সদস্য নিষ্ক্রিয়' : 'সদস্য সক্রিয়',
          `${member.name} (#${toBnDigits(member.code)})`
        );
        if (!ok) return;
        onNotify(
          nextInactive
            ? `${member.name} নিষ্ক্রিয় করা হয়েছে।`
            : `${member.name} পুনরায় সক্রিয় করা হয়েছে।`
        );
      },
    });
  };

  const handleDeleteMember = (member: MemberRecord) => {
    onRequestConfirm({
      title: 'সদস্য স্থায়ীভাবে মুছবেন?',
      description: `সতর্কতা: ${member.name}-কে স্থায়ীভাবে মুছলে তার সকল সাপ্তাহিক লেনদেনের ইতিহাসও মুছে যাবে। শুধু সদস্য বাদ দিতে চাইলে "নিষ্ক্রিয়" ব্যবহার করুন।`,
      confirmLabel: 'স্থায়ীভাবে মুছুন',
      danger: true,
      onConfirm: async () => {
        const ok = await onDeleteMember(member);
        if (!ok) return;
        if (selectedMemberId === member.id) setSelectedMemberId(null);
        onNotify(`${member.name}-কে তালিকা থেকে মুছে ফেলা হয়েছে।`);
      },
    });
  };

  const startEditShareHistory = (h: ShareHistoryEntry) => {
    setEditingHistoryIso(h.effectiveFrom);
    setShareChangeDate(h.effectiveFrom);
    setShareChangeCount(String(h.shares));
    // Strip ledger-page prefix in the editable input so user edits the reason cleanly
    const cleanNote = /খতিয়ান পৃষ্ঠা/.test(h.note || '') && h.note.includes('·')
      ? h.note.split('·').slice(1).join('·').trim()
      : h.note || '';
    setShareChangeNote(cleanNote);
    setRecordCatchUp(false);
    setCatchUpAmountOverride('');
    setCatchUpNoteOverride('');
  };

  const cancelEditShareHistory = () => {
    if (!selectedMember) return;
    const defaultDate =
      selectedFridayIso && selectedFridayIso >= state.config.startIso
        ? selectedFridayIso
        : state.config.startIso;
    setEditingHistoryIso(null);
    setShareChangeDate(defaultDate);
    setShareChangeCount(String(getLatestShares(selectedMember.shareHistory, selectedMember.currentShares)));
    setShareChangeNote('');
    setRecordCatchUp(true);
    setCatchUpCoverUnpaid(true);
    setCatchUpFromIso(
      getSmartCatchUpFromIso(selectedMember, defaultDate, state.config.startIso, null)
    );
    setCatchUpPayIso(defaultDate);
    setCatchUpAmountOverride('');
    setCatchUpNoteOverride('');
  };

  const executeShareHistoryDelete = async (
    member: MemberRecord,
    target: ShareHistoryEntry,
    alsoRevertEntry: WeeklyEntryRecord | null
  ) => {
    let updatedHistory: ShareHistoryEntry[];
    try {
      updatedHistory = removeShareHistoryEntry(member, target.effectiveFrom);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'মুছতে সমস্যা হয়েছে।', 'err');
      return;
    }
    const nextLatest = getLatestShares(updatedHistory, member.currentShares);
    const updatedMember: MemberRecord = {
      ...member,
      shareHistory: updatedHistory,
      currentShares: nextLatest,
    };
    const entryUpdates = alsoRevertEntry
      ? [{ member: updatedMember, entry: alsoRevertEntry }]
      : [];
    const ok = await onBatchSaveShareChanges(
      [updatedMember],
      entryUpdates,
      'শেয়ার ইতিহাস মুছা',
      `${member.name} — ${formatIsoToBnDate(target.effectiveFrom)} (${toBnDigits(target.shares)} শেয়ার)${alsoRevertEntry ? ' ও সমন্বয় জমা পূর্বাবস্থায় ফেরানো হয়েছে' : ''}`
    );
    if (!ok) return;
    if (editingHistoryIso === target.effectiveFrom) {
      cancelEditShareHistory();
    }
    setPendingShareDelete(null);
    onNotify(
      alsoRevertEntry
        ? `${formatIsoToBnDate(target.effectiveFrom)} তারিখের শেয়ার রেকর্ড ও ওই দিনের জমা দুটোই পূর্বাবস্থায় ফেরানো হয়েছে।`
        : `${formatIsoToBnDate(target.effectiveFrom)} তারিখের শেয়ার রেকর্ডটি মুছে ফেলা হয়েছে।`
    );
  };

  const handleDeleteShareHistory = (member: MemberRecord, target: ShareHistoryEntry) => {
    const sorted = sortShareHistory(member.shareHistory || []);
    if (sorted.length <= 1) {
      onNotify('অন্তত একটি প্রাথমিক শেয়ার এন্ট্রি অবশ্যই থাকতে হবে। চাইলে "সম্পাদনা" করে পরিবর্তন করুন।', 'info');
      return;
    }
    const memberEntries = state.entriesByMember[memberDocId(member.id)] || {};
    const impact = computeShareHistoryDeletePreview(
      member,
      memberEntries,
      state.config,
      target.effectiveFrom
    );
    if (impact.hasEntryOnDate && impact.looksLikeShareAdjustment && impact.revertedEntry) {
      setPendingShareDelete({
        member,
        target,
        entrySavings: impact.entrySavings,
        revertedDue: impact.revertedDue,
        coversCount: impact.coversCount,
        revertedEntry: impact.revertedEntry,
      });
      return;
    }
    onRequestConfirm({
      title: 'ভুল শেয়ার পরিবর্তনটি মুছবেন?',
      description: `${member.name}-এর ${formatIsoToBnDate(target.effectiveFrom)} তারিখের "${toBnDigits(target.shares)}টি শেয়ার" রেকর্ডটি মুছে ফেলা হবে। এতে ওই তারিখের পরবর্তী সপ্তাহগুলোর নির্ধারিত সঞ্চয় আগের শেয়ার সংখ্যা অনুযায়ী হিসাব হবে।`,
      confirmLabel: 'হ্যাঁ, মুছুন',
      danger: true,
      onConfirm: async () => {
        await executeShareHistoryDelete(member, target, null);
      },
    });
  };

  const handleSaveShareChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember) return;
    const newShares = clampShares(shareChangeCount, state.config.maxShares);
    const memberEntries = state.entriesByMember[memberDocId(selectedMember.id)] || {};
    const prevSharesForCatchUp = (() => {
      const sorted = sortShareHistory(selectedMember.shareHistory || []).filter(
        (h) => h.effectiveFrom !== editingHistoryIso && h.effectiveFrom < shareChangeDate
      );
      if (sorted.length > 0) return sorted[sorted.length - 1].shares;
      return getSharesForWeek(selectedMember, shareChangeDate);
    })();

    const updatedHistory = editingHistoryIso
      ? updateShareHistoryEntry(
          selectedMember,
          editingHistoryIso,
          shareChangeDate,
          newShares,
          shareChangeNote.trim() || 'শেয়ার পরিবর্তন',
          state.config.maxShares
        )
      : upsertShareHistory(
          selectedMember,
          shareChangeDate,
          newShares,
          shareChangeNote.trim() || 'শেয়ার পরিবর্তন',
          state.config.maxShares
        );

    const updatedMember: MemberRecord = {
      ...selectedMember,
      shareHistory: updatedHistory,
      currentShares: getLatestShares(updatedHistory, newShares),
    };

    const actionTitle = editingHistoryIso ? 'শেয়ার ইতিহাস সংশোধন' : 'শেয়ার পরিবর্তন';
    const entryUpdates: { member: MemberRecord; entry: WeeklyEntryRecord }[] = [];
    let savedAmountForToast = 0;

    // Atomic: bundle shareHistory change AND catch-up savings entry in ONE batch write
    if (recordCatchUp && newShares > prevSharesForCatchUp) {
      const calc = computeShareChangeCatchUp(
        updatedMember,
        memberEntries,
        state.config,
        catchUpFromIso,
        catchUpPayIso,
        prevSharesForCatchUp,
        newShares
      );
      const useFullArrears = catchUpCoverUnpaid && calc.unpaidPastWeeksCount > 0;
      const defaultSuggested = useFullArrears
        ? calc.suggestedFullArrearsTotal
        : calc.suggestedTotalWithNewRate;
      const rawOverride = catchUpAmountOverride.trim();
      const chosenAmount =
        rawOverride !== '' ? clampNonNeg(rawOverride) : defaultSuggested;
      const prevEntry = memberEntries[catchUpPayIso] || blankWeeklyEntry(catchUpPayIso);
      const nextSavings =
        catchUpMode === 'add' && prevEntry.savings > 0
          ? round2(prevEntry.savings + chosenAmount)
          : chosenAmount;
      savedAmountForToast = nextSavings;

      const mergedCovers = useFullArrears
        ? Array.from(new Set([...(prevEntry.covers || []), ...calc.unpaidPastIsos])).slice(0, 60)
        : prevEntry.covers || [];

      const defaultNote = useFullArrears
        ? `শেয়ার ${toBnDigits(prevSharesForCatchUp)}→${toBnDigits(newShares)} (+${toBnDigits(calc.extraShares)}): পূর্বের ${toBnDigits(calc.unpaidPastWeeksCount)} বকেয়াসহ সমন্বয় ${formatBnMoney(calc.pastShortfallTotal)} + ${formatIsoToBnDate(catchUpPayIso)} সঞ্চয়`
        : calc.pastWeeksCount > 0
          ? `শেয়ার ${toBnDigits(prevSharesForCatchUp)}→${toBnDigits(newShares)} (+${toBnDigits(calc.extraShares)}): পূর্বের ${toBnDigits(calc.pastWeeksCount)} সপ্তাহের পার্থক্য ${formatBnMoney(calc.catchUpTotal)} + ${formatIsoToBnDate(catchUpPayIso)} সঞ্চয়`
          : `শেয়ার ${toBnDigits(prevSharesForCatchUp)}→${toBnDigits(newShares)} (+${toBnDigits(calc.extraShares)})`;
      const finalNote = (catchUpNoteOverride.trim() || defaultNote).slice(0, 240);
      const mergedNote =
        catchUpMode === 'add' && prevEntry.note
          ? `${prevEntry.note} | ${finalNote}`.slice(0, 240)
          : finalNote;

      entryUpdates.push({
        member: updatedMember,
        entry: {
          ...prevEntry,
          iso: catchUpPayIso,
          savings: nextSavings,
          paid: true,
          covers: mergedCovers,
          collector: collectorName,
          note: mergedNote,
        },
      });
    }

    const savedOk = await onBatchSaveShareChanges(
      [updatedMember],
      entryUpdates,
      actionTitle,
      entryUpdates.length > 0
        ? `${selectedMember.name} — ${formatIsoToBnDate(shareChangeDate)} থেকে ${toBnDigits(newShares)}টি শেয়ার ও ${formatIsoToBnDate(catchUpPayIso)}: ${formatBnMoney(savedAmountForToast)}`
        : `${selectedMember.name} — ${formatIsoToBnDate(shareChangeDate)} থেকে ${toBnDigits(newShares)}টি শেয়ার`
    );
    if (!savedOk) return;

    setEditingHistoryIso(null);
    setShareChangeNote('');
    if (entryUpdates.length > 0) {
      setRecordCatchUp(false);
      setCatchUpAmountOverride('');
      setCatchUpNoteOverride('');
      onNotify(
        `${formatIsoToBnDate(shareChangeDate)} থেকে ${toBnDigits(newShares)}টি শেয়ার ও ${formatIsoToBnDate(catchUpPayIso)} তারিখে ${formatBnMoney(savedAmountForToast)} জমা একসাথে সংরক্ষিত হয়েছে।`
      );
      return;
    }

    onNotify(
      editingHistoryIso
        ? `${formatIsoToBnDate(shareChangeDate)} তারিখের শেয়ার তথ্য সংশোধিত হয়েছে।`
        : `${formatIsoToBnDate(shareChangeDate)} থেকে ${toBnDigits(newShares)}টি শেয়ার কার্যকর হবে। পুরনো সপ্তাহের হিসাব অপরিবর্তিত থাকবে।`
    );
  };

  const handleBulkPasteImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      onNotify('অনুগ্রহ করে কমপক্ষে একজন সদস্যের নাম লিখুন।', 'err');
      return;
    }
    let nextId = state.members.reduce((mx, m) => Math.max(mx, m.id), 0) + 1;
    const created: MemberRecord[] = [];
    for (const line of lines) {
      const parts = line.split(/[,\t|]/).map((p) => p.trim());
      const name = parts[0];
      if (!name) continue;
      const guardian = parts[1] || '';
      const phone = fromBnDigits(parts[2] || '');
      const shares = clampShares(parts[3] || 1, state.config.maxShares);
      created.push({
        id: nextId,
        code: String(nextId).padStart(2, '0'),
        name: name.slice(0, 120),
        guardian: guardian.slice(0, 120),
        phone: phone.slice(0, 30),
        address: state.config.address || DEFAULT_SAMITY_ADDRESS,
        linkedEmail: '',
        joinedIso: state.config.startIso,
        currentShares: shares,
        shareHistory: [
          { effectiveFrom: state.config.startIso, shares, note: 'প্রাথমিক শেয়ার' },
        ],
        inactive: false,
      });
      nextId++;
    }
    if (created.length === 0) return;
    const ok = await onBulkAddMembers(created);
    if (!ok) return;
    setBulkText('');
    setShowBulkModal(false);
    onNotify(`${toBnDigits(created.length)} জন নতুন সদস্য যুক্ত হয়েছেন।`);
  };

  // Passbook Detail Sub-View
  if (selectedMember && selectedLedger) {
    const sortedHistory = sortShareHistory(selectedMember.shareHistory || []);
    let maxIso = state.config.startIso;
    for (const r of selectedLedger.rows) {
      if ((r.hasEntry || r.coveredByIso) && r.iso > maxIso) maxIso = r.iso;
    }
    for (const h of sortedHistory) {
      if (h.effectiveFrom > maxIso) maxIso = h.effectiveFrom;
    }
    const activeRows = selectedLedger.rows.filter(
      (r) =>
        (r.iso >= (selectedMember.joinedIso || state.config.startIso) && r.iso <= maxIso) ||
        !!r.coveredByIso
    );
    const memberEntries = state.entriesByMember[memberDocId(selectedMember.id)] || {};
    const changeMap: Record<string, { prevShares: number; nextShares: number }> = {};
    sortedHistory.forEach((h, i) => {
      if (i > 0) {
        changeMap[h.effectiveFrom] = { prevShares: sortedHistory[i - 1].shares, nextShares: h.shares };
      }
    });

    const parsedNextShares = clampShares(shareChangeCount, state.config.maxShares);
    const prevSharesBeforeDate = (() => {
      const prior = sortedHistory.filter(
        (h) => h.effectiveFrom !== editingHistoryIso && h.effectiveFrom < shareChangeDate
      );
      if (prior.length > 0) return prior[prior.length - 1].shares;
      return getSharesForWeek(selectedMember, shareChangeDate);
    })();
    const isSameAlreadySaved =
      !editingHistoryIso &&
      sortedHistory.some(
        (h) => h.effectiveFrom === shareChangeDate && h.shares === parsedNextShares
      );
    const isShareIncrease = !isSameAlreadySaved && parsedNextShares > prevSharesBeforeDate;
    const catchUpCalc = isShareIncrease
      ? computeShareChangeCatchUp(
          selectedMember,
          memberEntries,
          state.config,
          catchUpFromIso,
          catchUpPayIso,
          prevSharesBeforeDate,
          parsedNextShares
        )
      : null;

    const totalExpectedSavings = round2(activeRows.reduce((s, r) => s + r.weeklyDue, 0));
    const totalRecordedSavings = round2(activeRows.reduce((s, r) => s + r.savings, 0));
    const savingsVariance = round2(totalRecordedSavings - totalExpectedSavings);

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <button
            type="button"
            onClick={() => setSelectedMemberId(null)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c8d4cc] bg-white text-sm font-semibold text-[#14211a] hover:bg-[#eef3ef]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>সদস্য তালিকায় ফিরুন</span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBatchEntryModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0e5a36] bg-[#eef7f1] text-xs font-semibold text-[#093d24] hover:bg-[#dfeee5]"
            >
              <ClipboardList className="w-3.5 h-3.5 text-[#0e5a36]" />
              <span>একসাথে পাসবই এন্ট্রি</span>
            </button>
            <button
              type="button"
              onClick={() => openEdit(selectedMember)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>তথ্য সম্পাদনা</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24]"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>পাসবই প্রিন্ট</span>
            </button>
          </div>
        </div>

        {/* Passbook Summary */}
        <section className="bg-white border border-[#dde5df] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-[#a17a0a]">
                সদস্য নং #{toBnDigits(selectedMember.code)}
                {getMemberLedgerPage(selectedMember) ? ` · খতিয়ান পৃষ্ঠা ${getMemberLedgerPage(selectedMember)}` : ''}
                {' '}· যোগদান {formatIsoToBnDate(selectedMember.joinedIso)}
                {selectedMember.inactive ? ' · নিষ্ক্রিয়' : ''}
              </p>
              <h2 className="text-2xl font-bold text-[#14211a] mt-0.5">{selectedMember.name}</h2>
              <p className="text-sm text-[#4a5d52]">
                পিতা/স্বামী: {selectedMember.guardian || '—'} · মোবাইল: {selectedMember.phone ? toBnDigits(selectedMember.phone) : '—'}
                {selectedMember.linkedEmail ? ` · গ্রাহক লগইন: ${selectedMember.linkedEmail}` : ''}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-[#54665c]">সর্বশেষ শেয়ার</p>
              <p className="text-xl font-bold text-[#0e5a36] tabular-nums-bn">
                {toBnDigits(getLatestShares(selectedMember.shareHistory, selectedMember.currentShares))}টি শেয়ার
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-[#ebf0ec]">
            <div>
              <p className="text-xs text-[#54665c]">নিট সঞ্চয় জমা</p>
              <p className="text-lg font-bold text-[#0e5a36] tabular-nums-bn mt-0.5">{formatBnMoney(selectedLedger.totalSavings)}</p>
            </div>
            <div>
              <p className="text-xs text-[#54665c]">ঋণ বাকি</p>
              <p className="text-lg font-bold text-[#14211a] tabular-nums-bn mt-0.5">{formatBnMoney(selectedLedger.loanBalance)}</p>
            </div>
            <div>
              <p className="text-xs text-[#54665c]">মোট চার্জ</p>
              <p className="text-lg font-bold text-[#14211a] tabular-nums-bn mt-0.5">{formatBnMoney(selectedLedger.totalCharge)}</p>
            </div>
            <div>
              <p className="text-xs text-[#54665c]">জরিমানা আদায় / মাফ</p>
              <p className="text-lg font-bold text-[#14211a] tabular-nums-bn mt-0.5">
                {formatBnMoney(selectedLedger.totalFine)} / {formatBnMoney(selectedLedger.totalWaived)}
              </p>
            </div>
          </div>
        </section>

        {/* Effective-Dated Share History Manager */}
        <section className="bg-white border border-[#dde5df] rounded-xl p-5 space-y-4 no-print">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#14211a]">শেয়ার পরিবর্তন</h3>
              <p className="text-xs text-[#4a5d52] mt-0.5">
                ভুল হলে <strong>সম্পাদনা</strong> বা <strong>মুছুন</strong> করুন। শেয়ার বাড়ালে বকেয়া সহ একসাথে হিসাব হবে।
              </p>
            </div>
          </div>

          <ul className="divide-y divide-[#ebf0ec] border-t border-b border-[#ebf0ec]">
            {sortedHistory.map((h, idx) => {
              const prev = idx > 0 ? sortedHistory[idx - 1] : null;
              const diff = prev ? h.shares - prev.shares : 0;
              const weekPrice = getSharePriceForWeek(state.config, h.effectiveFrom);
              const isEditingThis = editingHistoryIso === h.effectiveFrom;
              return (
                <li
                  key={h.effectiveFrom}
                  className={`py-2.5 px-2 -mx-2 rounded-lg flex flex-wrap items-center justify-between gap-2 text-sm ${
                    isEditingThis ? 'bg-[#eef6f1]' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-[#14211a] tabular-nums-bn">
                        {formatIsoToBnDate(h.effectiveFrom)} (সপ্তাহ #{formatWeekBnSerial(h.effectiveFrom, state.config.startIso)}) থেকে {toBnDigits(h.shares)}টি শেয়ার
                      </span>
                      <span className="text-xs text-[#4a5d52] tabular-nums-bn">
                        · {formatBnMoney(h.shares * weekPrice)}/সপ্তাহ
                      </span>
                      {idx === 0 ? (
                        <span className="text-[11px] font-semibold text-[#4a5d52]">(প্রাথমিক)</span>
                      ) : diff !== 0 ? (
                        <span
                          className={`text-[11px] font-semibold ${
                            diff > 0 ? 'text-[#0e5a36]' : 'text-[#9e2a20]'
                          }`}
                        >
                          ({diff > 0 ? `+${toBnDigits(diff)}` : toBnDigits(diff)} শেয়ার)
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-[#54665c] mt-0.5">{h.note || '—'}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditShareHistory(h)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold text-[#14211a] hover:bg-[#f4f7f5]"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#0e5a36]" />
                      <span>সম্পাদনা</span>
                    </button>
                    <button
                      type="button"
                      disabled={sortedHistory.length <= 1}
                      onClick={() => handleDeleteShareHistory(selectedMember, h)}
                      title={
                        sortedHistory.length <= 1
                          ? 'প্রাথমিক শেয়ার এন্ট্রি মুছা যাবে না — সম্পাদনা করুন'
                          : 'ভুল শেয়ার এন্ট্রি মুছুন'
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#e7c5c2] bg-white text-xs font-semibold text-[#9e2a20] hover:bg-[#fef3f2] disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>মুছুন</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <form onSubmit={handleSaveShareChange} className="space-y-4 pt-1">
            {editingHistoryIso && (
              <div className="bg-[#eef6f1] border border-[#b9d9c6] rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#093d24]">
                <span>
                  <strong>সম্পাদনা করছেন:</strong> {formatIsoToBnDate(editingHistoryIso)} তারিখের শেয়ার রেকর্ড
                </span>
                <button
                  type="button"
                  onClick={cancelEditShareHistory}
                  className="font-semibold underline hover:text-[#0e5a36]"
                >
                  বাতিল
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label htmlFor="share-from" className="block text-xs font-semibold text-[#35483d] mb-1">
                  কোন শুক্রবার থেকে বদলাবে?
                </label>
                <select
                  id="share-from"
                  value={shareChangeDate}
                  onChange={(e) => {
                    const nextIso = e.target.value;
                    setShareChangeDate(nextIso);
                    if (!editingHistoryIso) {
                      setCatchUpPayIso(nextIso);
                      setCatchUpFromIso(
                        getSmartCatchUpFromIso(selectedMember, nextIso, state.config.startIso, editingHistoryIso)
                      );
                      setCatchUpAmountOverride('');
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-[#c8d4cc] bg-white text-sm font-medium"
                >
                  {getVisibleFridayOptions(state.config.startIso, shareChangeDate, 52).map((f) => (
                    <option key={f.iso} value={f.iso}>
                      সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="share-count" className="block text-xs font-semibold text-[#35483d] mb-1">
                  নতুন শেয়ার সংখ্যা
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="শেয়ার কমান"
                    onClick={() => {
                      const cur = clampShares(shareChangeCount, state.config.maxShares);
                      setShareChangeCount(String(Math.max(1, cur - 1)));
                      setCatchUpAmountOverride('');
                    }}
                    className="w-10 h-10 rounded-xl border border-[#c8d4cc] bg-white hover:bg-[#f4f7f5] inline-flex items-center justify-center shrink-0"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    id="share-count"
                    type="number"
                    min={1}
                    max={state.config.maxShares}
                    value={shareChangeCount}
                    onChange={(e) => {
                      setShareChangeCount(e.target.value);
                      setCatchUpAmountOverride('');
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-[#c8d4cc] text-center text-base font-bold text-[#0e5a36] tabular-nums-bn"
                  />
                  <button
                    type="button"
                    aria-label="শেয়ার বাড়ান"
                    onClick={() => {
                      const cur = clampShares(shareChangeCount, state.config.maxShares);
                      setShareChangeCount(String(Math.min(state.config.maxShares, cur + 1)));
                      setCatchUpAmountOverride('');
                    }}
                    className="w-10 h-10 rounded-xl bg-[#0e5a36] text-white hover:bg-[#093d24] inline-flex items-center justify-center shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="sm:col-span-3">
                <button
                  type="submit"
                  className="w-full h-10 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-[#0e5a36] text-white text-sm font-semibold hover:bg-[#093d24] whitespace-nowrap"
                >
                  {editingHistoryIso ? <Edit3 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>{editingHistoryIso ? 'আপডেট' : 'সংরক্ষণ করুন'}</span>
                </button>
              </div>
            </div>

            {/* Ultra-Simple 2-Choice Mode when increasing shares */}
            {isShareIncrease && catchUpCalc && (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRecordCatchUp(true);
                      setCatchUpCoverUnpaid(true);
                      setCatchUpMode('replace');
                      setCatchUpPayIso(shareChangeDate);
                      setCatchUpFromIso(
                        getSmartCatchUpFromIso(selectedMember, shareChangeDate, state.config.startIso, editingHistoryIso)
                      );
                      setCatchUpAmountOverride('');
                    }}
                    className={`text-left p-3.5 rounded-xl border transition-colors ${
                      recordCatchUp
                        ? 'bg-[#eef7f1] border-[#0e5a36] text-[#093d24]'
                        : 'bg-white border-[#dde5df] text-[#35483d] hover:bg-[#f7faf8]'
                    }`}
                  >
                    <p className="text-sm font-bold">বকেয়া সহ সমন্বয়</p>
                    <p className="text-xs mt-0.5 tabular-nums-bn text-[#4a5d52]">
                      আগের জমা {formatBnMoney(catchUpCalc.alreadyPaidPastSavings)} · আজ দেবেন{' '}
                      <strong className="text-[#0e5a36]">{formatBnMoney(catchUpCalc.suggestedFullArrearsTotal)}</strong>
                    </p>
                    {catchUpCalc.unpaidPastWeeksCount > 0 && (
                      <p className="text-[11px] text-[#8a5700] mt-1 inline-flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{toBnDigits(catchUpCalc.unpaidPastWeeksCount)} সপ্তাহ বকেয়া অটো ক্লিয়ার হবে</span>
                      </p>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRecordCatchUp(false);
                      setCatchUpAmountOverride('');
                    }}
                    className={`text-left p-3.5 rounded-xl border transition-colors ${
                      !recordCatchUp
                        ? 'bg-[#eef7f1] border-[#0e5a36] text-[#093d24]'
                        : 'bg-white border-[#dde5df] text-[#35483d] hover:bg-[#f7faf8]'
                    }`}
                  >
                    <p className="text-sm font-bold">শুধু আজ থেকে নতুন হার</p>
                    <p className="text-xs mt-0.5 tabular-nums-bn text-[#4a5d52]">
                      আগের সপ্তাহগুলো আগের মতোই থাকবে · এখন থেকে {formatBnMoney(catchUpCalc.paymentWeekNewDue)}/সপ্তাহ
                    </p>
                  </button>
                </div>

                {recordCatchUp && (
                  <div className="bg-[#f7faf8] border border-[#d5dfd8] rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="block text-xs font-semibold text-[#35483d] mb-1">
                        আজ কত টাকা জমা নিলেন (৳)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={
                          catchUpAmountOverride !== ''
                            ? catchUpAmountOverride
                            : String(catchUpCalc.suggestedFullArrearsTotal)
                        }
                        onChange={(e) => setCatchUpAmountOverride(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-[#0e5a36] bg-white text-base font-bold text-[#0e5a36] tabular-nums-bn"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#35483d] mb-1">
                        নোট (ঐচ্ছিক)
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={shareChangeNote}
                        onChange={(e) => setShareChangeNote(e.target.value)}
                        placeholder="যেমন: সদস্যের অনুরোধে"
                        className="w-full h-10 px-3 rounded-xl border border-[#c8d4cc] bg-white text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </form>
        </section>

        {/* Weekly Ledger */}
        <section className="bg-white border border-[#dde5df] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#dde5df] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-base font-bold text-[#14211a]">সাপ্তাহিক পাসবই তালিকা</h3>
              <button
                type="button"
                onClick={() => setShowBatchEntryModal(true)}
                className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#0e5a36] bg-[#eef7f1] text-[11px] font-semibold text-[#093d24] hover:bg-[#dfeee5]"
              >
                <ClipboardList className="w-3.5 h-3.5 text-[#0e5a36]" />
                <span>সব সপ্তাহ একসাথে এন্ট্রি</span>
              </button>
            </div>
            <p className="text-xs text-[#4a5d52] tabular-nums-bn">
              নির্ধারিত মোট: <strong>{formatBnMoney(totalExpectedSavings)}</strong> · জমা মোট:{' '}
              <strong className="text-[#0e5a36]">{formatBnMoney(totalRecordedSavings)}</strong>
              {savingsVariance !== 0 && (
                <span className={savingsVariance > 0 ? ' text-[#0e5a36]' : ' text-[#9e2a20]'}>
                  {' '}
                  · ({savingsVariance > 0 ? `অতিরিক্ত ${formatBnMoney(savingsVariance)}` : `বাকি ${formatBnMoney(Math.abs(savingsVariance))}`})
                </span>
              )}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#f4f7f5] text-xs font-semibold text-[#35483d] border-b border-[#dde5df]">
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">সপ্তাহ</th>
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">তারিখ</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">শেয়ার</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">নির্ধারিত</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">সঞ্চয়</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ঋণ</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">ঋণ আদায়</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">জরিমানা</th>
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">অবস্থা / বিবরণ</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap no-print">সম্পাদনা</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ebf0ec]">
                {activeRows.map((row) => {
                  const changeInfo = changeMap[row.iso];
                  const isExtraDeposit = row.savings > row.weeklyDue && row.weeklyDue > 0;
                  return (
                    <tr key={row.iso} className="hover:bg-[#f9fbfa]">
                      <td className="py-2.5 px-3 tabular-nums-bn">#{row.bnSerial}</td>
                      <td className="py-2.5 px-3 tabular-nums-bn whitespace-nowrap">{row.bnDate}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums-bn whitespace-nowrap">
                        <span>{toBnDigits(row.sharesOnWeek)}</span>
                        {changeInfo && changeInfo.prevShares !== changeInfo.nextShares && (
                          <span className="block text-[10px] font-semibold text-[#0e5a36]">
                            {toBnDigits(changeInfo.prevShares)}→{toBnDigits(changeInfo.nextShares)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{formatBnMoney(row.weeklyDue)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">
                        {row.savings > 0 ? (
                          <span className={isExtraDeposit ? 'font-bold text-[#0e5a36]' : ''}>
                            {formatBnMoney(row.savings)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.loanOut > 0 ? formatBnMoney(row.loanOut) : '—'}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.loanIn > 0 ? formatBnMoney(row.loanIn) : '—'}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums-bn">
                        {row.fine > 0 ? formatBnMoney(row.fine) : row.waivedAmount > 0 ? `মাফ ${formatBnMoney(row.waivedAmount)}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-[#4a5d52]">
                        <div>
                          {row.paid ? 'আদায়' : row.coveredByIso ? `${formatIsoToBnDate(row.coveredByIso)} তারিখে` : row.fineWaived ? 'মাফকৃত' : 'বাকি'}
                        </div>
                        {row.note && (
                          <div className="text-[11px] text-[#5d7065] max-w-[240px] truncate" title={row.note}>
                            {row.note}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right no-print">
                        <button
                          type="button"
                          onClick={() => {
                            const existing = memberEntries[row.iso] || null;
                            setPassbookEditIso(row.iso);
                            setPassbookEditForm({
                              paid: existing ? existing.paid : false,
                              savings: String(existing ? existing.savings : 0),
                              withdraw: String(existing?.withdraw || 0),
                              loanOut: String(existing?.loanOut || 0),
                              loanIn: String(existing?.loanIn || 0),
                              charge: String(existing?.charge || 0),
                              fine: String(existing?.fine || 0),
                              note: existing?.note || '',
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#c8d4cc] bg-white text-[11px] font-semibold text-[#0e5a36] hover:bg-[#eef6f1] whitespace-nowrap"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>এন্ট্রি</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Direct weekly entry edit modal inside passbook */}
        {passbookEditIso && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[106] bg-black/50 flex items-center justify-center p-4 no-print"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPassbookEditIso(null);
            }}
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const prev = memberEntries[passbookEditIso] || blankWeeklyEntry(passbookEditIso);
                const updated: WeeklyEntryRecord = {
                  ...prev,
                  iso: passbookEditIso,
                  paid: passbookEditForm.paid,
                  savings: clampNonNeg(passbookEditForm.savings),
                  withdraw: clampNonNeg(passbookEditForm.withdraw),
                  loanOut: clampNonNeg(passbookEditForm.loanOut),
                  loanIn: clampNonNeg(passbookEditForm.loanIn),
                  charge: clampNonNeg(passbookEditForm.charge),
                  fine: clampNonNeg(passbookEditForm.fine),
                  note: passbookEditForm.note.trim().slice(0, 240),
                  collector: collectorName,
                };
                const ok = await onSaveEntry(
                  selectedMember,
                  updated,
                  'পাসবই এন্ট্রি সংশোধন',
                  `${selectedMember.name} — ${formatIsoToBnDate(passbookEditIso)}: সঞ্চয় ${formatBnMoney(updated.savings)}`
                );
                if (!ok) return;
                setPassbookEditIso(null);
                onNotify(`${formatIsoToBnDate(passbookEditIso)} তারিখের হিসাব সংরক্ষিত হয়েছে।`);
              }}
              className="w-full max-w-lg bg-white border border-[#dde5df] rounded-xl overflow-hidden max-h-[90vh] flex flex-col"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-[#dde5df]">
                <div>
                  <h3 className="text-lg font-bold text-[#14211a]">{selectedMember.name}</h3>
                  <p className="text-xs text-[#54665c]">
                    সপ্তাহ #{formatWeekBnSerial(passbookEditIso, state.config.startIso)} ({formatIsoToBnDate(passbookEditIso)}) · নির্ধারিত {formatBnMoney(getSharesForWeek(selectedMember, passbookEditIso) * getSharePriceForWeek(state.config, passbookEditIso))}
                  </p>
                </div>
                <button type="button" onClick={() => setPassbookEditIso(null)} aria-label="বন্ধ করুন" className="p-1 rounded hover:bg-[#f4f7f5]">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-3.5 overflow-y-auto">
                <div className="flex items-center justify-between gap-2 bg-[#f4f7f5] border border-[#dde5df] rounded-lg px-3 py-2 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-[#14211a]">
                    <input
                      type="checkbox"
                      checked={passbookEditForm.paid}
                      onChange={(e) => setPassbookEditForm((f) => ({ ...f, paid: e.target.checked }))}
                      className="w-4 h-4 accent-[#0e5a36]"
                    />
                    <span>পরিশোধিত</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const due = getSharesForWeek(selectedMember, passbookEditIso) * getSharePriceForWeek(state.config, passbookEditIso);
                      setPassbookEditForm((f) => ({ ...f, paid: true, savings: String(due) }));
                    }}
                    className="px-2.5 py-1 rounded border border-[#b9d9c6] bg-white text-[11px] font-semibold text-[#0e5a36]"
                  >
                    নির্ধারিত অঙ্ক বসান
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#35483d] mb-1">সঞ্চয় জমা (৳)</label>
                    <input type="number" min={0} step="0.5" value={passbookEditForm.savings} onChange={(e) => setPassbookEditForm((f) => ({ ...f, savings: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#35483d] mb-1">উত্তোলন (৳)</label>
                    <input type="number" min={0} step="0.5" value={passbookEditForm.withdraw} onChange={(e) => setPassbookEditForm((f) => ({ ...f, withdraw: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#35483d] mb-1">নতুন ঋণ (৳)</label>
                    <input type="number" min={0} step="1" value={passbookEditForm.loanOut} onChange={(e) => setPassbookEditForm((f) => ({ ...f, loanOut: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#35483d] mb-1">ঋণ আদায় (৳)</label>
                    <input type="number" min={0} step="1" value={passbookEditForm.loanIn} onChange={(e) => setPassbookEditForm((f) => ({ ...f, loanIn: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#35483d] mb-1">সার্ভিস চার্জ (৳)</label>
                    <input type="number" min={0} step="0.5" value={passbookEditForm.charge} onChange={(e) => setPassbookEditForm((f) => ({ ...f, charge: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#35483d] mb-1">জরিমানা (৳)</label>
                    <input type="number" min={0} step="0.5" value={passbookEditForm.fine} onChange={(e) => setPassbookEditForm((f) => ({ ...f, fine: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#35483d] mb-1">মন্তব্য / নোট</label>
                  <input type="text" maxLength={240} value={passbookEditForm.note} onChange={(e) => setPassbookEditForm((f) => ({ ...f, note: e.target.value }))} className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm" />
                </div>
              </div>
              <div className="flex justify-end gap-2 px-5 py-3.5 bg-[#f4f7f5] border-t border-[#dde5df]">
                <button type="button" onClick={() => setPassbookEditIso(null)} className="px-3.5 py-2 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold">
                  বাতিল
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24]">
                  সংরক্ষণ করুন
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Share edit modal if triggered inside passbook */}
        {showAddModal && (
          <MemberFormModal
            editing={!!editingMember}
            form={form}
            maxShares={state.config.maxShares}
            startIso={state.config.startIso}
            config={state.config}
            onChange={setForm}
            onSubmit={submitMemberForm}
            onClose={() => setShowAddModal(false)}
          />
        )}
        {showBatchEntryModal && (() => {
          const orderedActive = state.members
            .filter((m) => !m.inactive)
            .sort((a, b) => a.id - b.id);
          const curIdx = orderedActive.findIndex((m) => m.id === selectedMember.id);
          const nextMember = curIdx >= 0 && curIdx < orderedActive.length - 1 ? orderedActive[curIdx + 1] : null;
          return (
            <PassbookBatchEntryModal
              state={state}
              member={selectedMember}
              initialEndIso={selectedFridayIso}
              collectorName={collectorName}
              hasNextMember={!!nextMember}
              nextMemberLabel={nextMember ? `#${toBnDigits(nextMember.code)} ${nextMember.name}` : undefined}
              onBatchSaveEntries={onBatchSaveEntries}
              onSelectNextMember={nextMember ? () => setSelectedMemberId(nextMember.id) : undefined}
              onNotify={onNotify}
              onClose={() => setShowBatchEntryModal(false)}
            />
          );
        })()}
        {/* Smart Delete Share History Dialog when linked entry exists */}
        {pendingShareDelete && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="শেয়ার রেকর্ড ও সমন্বয় জমা মুছুন"
            className="fixed inset-0 z-[110] bg-black/50 flex items-center justify-center p-4 no-print"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPendingShareDelete(null);
            }}
          >
            <div className="w-full max-w-md bg-white border border-[#dde5df] rounded-2xl p-5 space-y-4 shadow-xl">
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-[#912018]">
                  ভুল শেয়ার পরিবর্তন ও সমন্বয় জমা পাওয়া গেছে
                </h3>
                <p className="text-sm text-[#35483d] leading-relaxed">
                  <strong>{pendingShareDelete.member.name}</strong>-এর{' '}
                  <strong>{formatIsoToBnDate(pendingShareDelete.target.effectiveFrom)}</strong> তারিখের{' '}
                  <strong>{toBnDigits(pendingShareDelete.target.shares)}টি শেয়ার</strong> রেকর্ডটি মুছলে ওই দিনের জমা এন্ট্রিও ({formatBnMoney(pendingShareDelete.entrySavings)}) মিলছে না।
                  {pendingShareDelete.coversCount > 0 && (
                    <span> এতে {toBnDigits(pendingShareDelete.coversCount)}টি পূর্বের বকেয়া কভার করা আছে।</span>
                  )}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void executeShareHistoryDelete(
                      pendingShareDelete.member,
                      pendingShareDelete.target,
                      pendingShareDelete.revertedEntry
                    )
                  }
                  className="w-full py-2.5 px-4 rounded-xl bg-[#b42318] hover:bg-[#912018] text-white text-xs sm:text-sm font-semibold transition-colors"
                >
                  শেয়ার মুছুন + জমা {formatBnMoney(pendingShareDelete.revertedDue)}-এ ফেরত নিন
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void executeShareHistoryDelete(
                      pendingShareDelete.member,
                      pendingShareDelete.target,
                      null
                    )
                  }
                  className="w-full py-2.5 px-4 rounded-xl border border-[#c8d4cc] bg-white hover:bg-[#f4f7f5] text-[#14211a] text-xs sm:text-sm font-semibold transition-colors"
                >
                  শুধু শেয়ার রেকর্ড মুছুন (জমা ঠিক রাখুন)
                </button>
                <button
                  type="button"
                  onClick={() => setPendingShareDelete(null)}
                  className="w-full py-2 px-4 rounded-xl text-xs font-semibold text-[#54665c] hover:bg-[#f4f7f5]"
                >
                  বাতিল
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#14211a]">সদস্য ও পাসবই</h2>
          <p className="text-sm text-[#4a5d52] mt-0.5">
            সদস্য তালিকা, পাসবই এবং শেয়ার পরিবর্তন এক জায়গা থেকেই সহজে পরিচালনা করুন।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBulkShareModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0e5a36] bg-[#eef7f1] text-xs font-semibold text-[#093d24] hover:bg-[#dfeee5] whitespace-nowrap"
          >
            <Layers className="w-4 h-4 text-[#0e5a36]" />
            <span>একসাথে শেয়ার পরিবর্তন</span>
          </button>
          <button
            type="button"
            onClick={() => setShowBulkModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold text-[#14211a] hover:bg-[#eef3ef] whitespace-nowrap"
          >
            <Upload className="w-4 h-4 text-[#0e5a36]" />
            <span>একসাথে তালিকা যোগ</span>
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24] whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            <span>নতুন সদস্য যোগ</span>
          </button>
        </div>
      </div>

      {/* Search & Filter */}
      <section className="bg-white border border-[#dde5df] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64756a] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="নাম, কোড, মোবাইল বা ইমেইল দিয়ে খুঁজুন..."
            className="w-full h-10 pl-9 pr-9 rounded-lg border border-[#c8d4cc] text-sm"
          />
          {query && (
            <button
              type="button"
              aria-label="অনুসন্ধান মুছুন"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64756a] hover:text-[#14211a]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'active', label: `সক্রিয় (${toBnDigits(state.members.filter((m) => !m.inactive).length)})` },
              { id: 'inactive', label: `নিষ্ক্রিয় (${toBnDigits(state.members.filter((m) => m.inactive).length)})` },
              { id: 'all', label: `সবাই (${toBnDigits(state.members.length)})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums-bn ${
                filter === f.id
                  ? 'bg-[#0e5a36] text-white'
                  : 'bg-[#f4f7f5] text-[#35483d] hover:bg-[#e5ede7]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </section>

      {/* Member Directory List */}
      <section className="bg-white border border-[#dde5df] rounded-xl overflow-hidden">
        {filteredMembers.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#5d7065]">
            এই তালিকায় কোনো সদস্য নেই।
          </div>
        ) : (
          <ul className="divide-y divide-[#ebf0ec]">
            {filteredMembers.map((member) => {
              const sortedHist = sortShareHistory(member.shareHistory || []);
              const activeRefIso = todayIso();
              const upcomingChange = sortedHist.find((h) => h.effectiveFrom > activeRefIso);
              const currentEffectiveShares = sortedHist.reduce(
                (acc, h) => (h.effectiveFrom <= activeRefIso ? h.shares : acc),
                member.currentShares
              );
              const pageNo = getMemberLedgerPage(member);
              const ledgerSummary = ledgersByMemberId[member.id] || { totalSavings: 0, loanBalance: 0 };

              return (
                <li
                  key={member.id}
                  className="cv-auto-row px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[#f9fbfa]"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-xs font-bold text-[#0e5a36] tabular-nums-bn">
                        #{toBnDigits(member.code)}
                      </span>
                      <span className={`text-[15px] font-bold ${member.inactive ? 'text-[#728279]' : 'text-[#14211a]'}`}>
                        {member.name}
                      </span>
                      {pageNo && (
                        <span className="text-xs text-[#64756a] tabular-nums-bn">
                          · পৃষ্ঠা {pageNo}
                        </span>
                      )}
                      {member.inactive && (
                        <span className="text-xs font-medium text-[#9e2a20]">· নিষ্ক্রিয়</span>
                      )}
                      {upcomingChange && (
                        <span className="text-xs font-medium text-[#8a6706] tabular-nums-bn">
                          · {formatIsoToBnDate(upcomingChange.effectiveFrom)} থেকে {toBnDigits(upcomingChange.shares)} শেয়ার
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#54665c] tabular-nums-bn">
                      পিতা/স্বামী: {member.guardian || '—'} · মোবাইল: {member.phone ? toBnDigits(member.phone) : '—'} · {toBnDigits(currentEffectiveShares)} শেয়ার · সঞ্চয় {formatBnMoney(ledgerSummary.totalSavings)} · ঋণ বাকি {formatBnMoney(ledgerSummary.loanBalance)}
                    </p>
                    {member.linkedEmail && (
                      <p className="text-[11px] text-[#0e5a36]">গ্রাহক পাসবই ইমেইল: {member.linkedEmail}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedMemberId(member.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24] whitespace-nowrap"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>পাসবই ও শেয়ার</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(member)}
                      aria-label={`${member.name} সম্পাদনা`}
                      className="p-2 rounded-lg border border-[#c8d4cc] bg-white text-[#14211a] hover:bg-[#eef3ef]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleInactive(member)}
                      aria-label={member.inactive ? `${member.name} সক্রিয় করুন` : `${member.name} নিষ্ক্রিয় করুন`}
                      className={`p-2 rounded-lg border border-[#c8d4cc] bg-white ${
                        member.inactive ? 'text-[#0e5a36] hover:bg-[#eef6f1]' : 'text-[#8a6706] hover:bg-[#fcf5e0]'
                      }`}
                    >
                      {member.inactive ? <UserCheck className="w-3.5 h-3.5" /> : <UserX className="w-3.5 h-3.5" />}
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMember(member)}
                        aria-label={`${member.name} স্থায়ীভাবে মুছুন`}
                        className="p-2 rounded-lg border border-[#e5c2be] bg-white text-[#b42318] hover:bg-[#fef3f2]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {showAddModal && (
        <MemberFormModal
          editing={!!editingMember}
          form={form}
          maxShares={state.config.maxShares}
          startIso={state.config.startIso}
          config={state.config}
          onChange={setForm}
          onSubmit={submitMemberForm}
          onClose={() => setShowAddModal(false)}
        />
      )}

      {/* Bulk Paste Modal */}
      {showBulkModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[105] bg-black/50 flex items-center justify-center p-4 no-print"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowBulkModal(false);
          }}
        >
          <form
            onSubmit={handleBulkPasteImport}
            className="w-full max-w-lg bg-white border border-[#dde5df] rounded-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#dde5df]">
              <h3 className="text-lg font-bold text-[#14211a]">একসাথে একাধিক সদস্য যোগ</h3>
              <button type="button" onClick={() => setShowBulkModal(false)} aria-label="বন্ধ করুন" className="p-1 rounded hover:bg-[#f4f7f5]">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-[#4a5d52] leading-relaxed">
                প্রতি লাইনে একজন করে কমা (,) দিয়ে লিখুন:<br />
                <strong>নাম, পিতা/স্বামী, মোবাইল, শেয়ার</strong>
              </p>
              <textarea
                rows={7}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'মোঃ আলমগীর হোসেন, মোঃ ইউসুফ, 01711000001, 2\nমোছাঃ সালমা খাতুন, মোঃ রহিম, 01711000002, 3'}
                className="w-full p-3 rounded-lg border border-[#c8d4cc] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 bg-[#f4f7f5] border-t border-[#dde5df]">
              <button type="button" onClick={() => setShowBulkModal(false)} className="px-4 py-2 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold">
                বাতিল
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24]">
                তালিকা যুক্ত করুন
              </button>
            </div>
          </form>
        </div>
      )}

      {showBulkShareModal && (
        <BulkShareManagerModal
          state={state}
          initialFridayIso={selectedFridayIso}
          collectorName={collectorName}
          onBatchSaveShareChanges={onBatchSaveShareChanges}
          onRequestConfirm={onRequestConfirm}
          onNotify={onNotify}
          onClose={() => setShowBulkShareModal(false)}
        />
      )}
    </div>
  );
}

function MemberFormModal({
  editing,
  form,
  maxShares,
  startIso,
  config,
  onChange,
  onSubmit,
  onClose,
}: {
  editing: boolean;
  form: {
    name: string;
    guardian: string;
    phone: string;
    address: string;
    linkedEmail: string;
    ledgerPage: string;
    joinedIso: string;
    shares: string;
  };
  maxShares: number;
  startIso: string;
  config: SamityConfig;
  onChange: (next: any) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const preJoiningPreview = useMemo(() => {
    if (editing || !form.joinedIso || form.joinedIso <= startIso) return null;
    const shares = clampShares(form.shares, maxShares);
    const pastFridays = ALL_FRIDAYS.filter((f) => f.iso >= startIso && f.iso < form.joinedIso);
    if (pastFridays.length === 0) return null;
    const arrearsSavings = round2(
      pastFridays.reduce((sum, f) => sum + shares * getSharePriceForWeek(config, f.iso), 0)
    );
    const joinWeekDue = round2(shares * getSharePriceForWeek(config, form.joinedIso));
    return {
      weeksCount: pastFridays.length,
      arrearsSavings,
      joinWeekDue,
      totalFirstDay: round2(arrearsSavings + joinWeekDue),
    };
  }, [editing, form.joinedIso, form.shares, maxShares, startIso, config]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[105] bg-black/50 flex items-center justify-center p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-lg bg-white border border-[#dde5df] rounded-xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#dde5df]">
          <h3 className="text-lg font-bold text-[#14211a]">
            {editing ? 'সদস্যের তথ্য সম্পাদনা' : 'নতুন সদস্য যোগ করুন'}
          </h3>
          <button type="button" onClick={onClose} aria-label="বন্ধ করুন" className="p-1 rounded hover:bg-[#f4f7f5]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto">
          <div>
            <label className="block text-xs font-semibold text-[#35483d] mb-1">সদস্যের পূর্ণ নাম *</label>
            <input
              type="text"
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => onChange({ ...form, name: e.target.value })}
              placeholder="যেমন: মোঃ আব্দুর রহিম"
              className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#35483d] mb-1">পিতা / স্বামীর নাম</label>
              <input
                type="text"
                maxLength={120}
                value={form.guardian}
                onChange={(e) => onChange({ ...form, guardian: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#35483d] mb-1">মোবাইল নম্বর</label>
              <input
                type="text"
                maxLength={30}
                value={form.phone}
                onChange={(e) => onChange({ ...form, phone: e.target.value })}
                placeholder="017XXXXXXXX"
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#35483d] mb-1">ঠিকানা</label>
            <input
              type="text"
              maxLength={200}
              value={form.address}
              onChange={(e) => onChange({ ...form, address: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#35483d] mb-1">যোগদানের শুক্রবার</label>
              <select
                value={form.joinedIso}
                onChange={(e) => onChange({ ...form, joinedIso: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] bg-white text-sm"
              >
                {getVisibleFridayOptions(startIso, form.joinedIso, 52).map((f) => (
                  <option key={f.iso} value={f.iso}>
                    {f.iso >= startIso ? `#${formatWeekBnSerial(f.iso, startIso)} — ${f.bnDate}` : f.bnDate}
                  </option>
                ))}
              </select>
            </div>
            {!editing && (
              <div>
                <label className="block text-xs font-semibold text-[#35483d] mb-1">
                  প্রাথমিক শেয়ার (সর্বোচ্চ {toBnDigits(maxShares)})
                </label>
                <input
                  type="number"
                  min={1}
                  max={maxShares}
                  value={form.shares}
                  onChange={(e) => onChange({ ...form, shares: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[#35483d] mb-1">খতিয়ান পৃষ্ঠা নং</label>
              <input
                type="text"
                maxLength={40}
                value={form.ledgerPage}
                onChange={(e) => onChange({ ...form, ledgerPage: e.target.value })}
                placeholder="যেমন: ১৮৪–১৮৫"
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm"
              />
            </div>
          </div>

          {preJoiningPreview && (
            <div className="bg-[#eef7f1] border border-[#b9d9c6] rounded-xl px-3.5 py-2.5 text-xs text-[#093d24] leading-relaxed tabular-nums-bn">
              <p className="font-bold">যোগদানের দিন জরিমানা ব্যতিত বকেয়া হিসাব:</p>
              <p className="mt-0.5">
                আগের <strong>{toBnDigits(preJoiningPreview.weeksCount)} সপ্তাহে</strong> আদায়ের তালিকায় নাম থাকবে না। যোগদানের দিন পূর্বের বকেয়া <strong>{formatBnMoney(preJoiningPreview.arrearsSavings)}</strong> (জরিমানা ৳০) + ওই সপ্তাহের <strong>{formatBnMoney(preJoiningPreview.joinWeekDue)}</strong> = মোট <strong>{formatBnMoney(preJoiningPreview.totalFirstDay)}</strong>।
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#35483d] mb-1">
              গ্রাহক পাসবই লগইন ইমেইল (ঐচ্ছিক গুগল ইমেইল)
            </label>
            <input
              type="email"
              maxLength={160}
              value={form.linkedEmail}
              onChange={(e) => onChange({ ...form, linkedEmail: e.target.value })}
              placeholder="member@gmail.com"
              className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm"
            />
            <p className="text-[11px] text-[#5d7065] mt-1">
              এই ইমেইল দিয়ে সদস্য গুগল সাইন-ইন করলে শুধু নিজের হিসাবটাই দেখতে পারবেন (সম্পাদনা করতে পারবেন না)।
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-5 py-3.5 bg-[#f4f7f5] border-t border-[#dde5df]">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold">
            বাতিল
          </button>
          <button type="submit" className="px-4 py-2 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24]">
            {editing ? 'হালনাগাদ করুন' : 'সদস্য যোগ করুন'}
          </button>
        </div>
      </form>
    </div>
  );
}
