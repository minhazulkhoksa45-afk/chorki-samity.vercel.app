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
} from 'lucide-react';
import {
  DEFAULT_SAMITY_ADDRESS,
  MemberRecord,
  SamityState,
} from '../domain/types';
import {
  ALL_FRIDAYS,
  clampShares,
  computeMemberBalances,
  computeMemberLedger,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  fromBnDigits,
  getLatestShares,
  getVisibleFridayOptions,
  isValidEmail,
  memberDocId,
  memberMatchesQuery,
  sortShareHistory,
  toBnDigits,
  todayIso,
  upsertShareHistory,
} from '../domain/samityMath';
import { getMemberLedgerPage } from '../domain/chorkiMembers';
import { ConfirmOptions } from './ConfirmDialog';

type MemberFilter = 'active' | 'inactive' | 'all';

export function MembersView({
  state,
  isAdmin,
  initialAddModalOpen,
  onClearInitialAddModal,
  onSaveMember,
  onDeleteMember,
  onBulkAddMembers,
  onRequestConfirm,
  onNotify,
}: {
  state: SamityState;
  isAdmin: boolean;
  initialAddModalOpen: boolean;
  onClearInitialAddModal: () => void;
  onSaveMember: (member: MemberRecord, isUpdate: boolean, prevLinkedEmail: string, auditAction: string, auditDetail: string) => Promise<boolean>;
  onDeleteMember: (member: MemberRecord) => Promise<boolean>;
  onBulkAddMembers: (members: MemberRecord[]) => Promise<boolean>;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<MemberFilter>('active');
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [editingMember, setEditingMember] = useState<MemberRecord | null>(null);
  const [showAddModal, setShowAddModal] = useState(initialAddModalOpen);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkText, setBulkText] = useState('');

  // Share change form inside passbook
  const [shareChangeDate, setShareChangeDate] = useState(ALL_FRIDAYS[4]?.iso || state.config.startIso);
  const [shareChangeCount, setShareChangeCount] = useState('2');
  const [shareChangeNote, setShareChangeNote] = useState('');

  const [form, setForm] = useState({
    name: '',
    guardian: '',
    phone: '',
    address: DEFAULT_SAMITY_ADDRESS,
    linkedEmail: '',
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

    if (editingMember) {
      const updated: MemberRecord = {
        ...editingMember,
        name: cleanName,
        guardian: form.guardian.trim(),
        phone: fromBnDigits(form.phone.trim()),
        address: form.address.trim() || state.config.address,
        linkedEmail: cleanEmail,
        joinedIso: form.joinedIso,
      };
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
        joinedIso: form.joinedIso,
        currentShares: safeShares,
        shareHistory: [
          {
            effectiveFrom: form.joinedIso,
            shares: safeShares,
            note: 'প্রাথমিক শেয়ার',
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

  const handleAddShareChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember) return;
    const newShares = clampShares(shareChangeCount, state.config.maxShares);
    const updatedHistory = upsertShareHistory(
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
    const ok = await onSaveMember(
      updatedMember,
      true,
      selectedMember.linkedEmail || '',
      'ভবিষ্যৎ শেয়ার পরিবর্তন',
      `${selectedMember.name} — ${formatIsoToBnDate(shareChangeDate)} থেকে ${toBnDigits(newShares)}টি শেয়ার`
    );
    if (!ok) return;
    setShareChangeNote('');
    onNotify(
      `${formatIsoToBnDate(shareChangeDate)} থেকে ${toBnDigits(newShares)}টি শেয়ার কার্যকর হবে। পুরনো সপ্তাহের হিসাব অপরিবর্তিত থাকবে।`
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
      (r) => r.iso >= (selectedMember.joinedIso || state.config.startIso) && r.iso <= maxIso
    );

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
          <div>
            <h3 className="text-base font-bold text-[#14211a]">ভবিষ্যৎ শেয়ার পরিবর্তন ও ইতিহাস</h3>
            <p className="text-xs text-[#4a5d52] mt-0.5">
              যে শুক্রবার থেকে নতুন শেয়ার সংখ্যা কার্যকর হবে তা নির্বাচন করুন। এতে পূর্বের কোনো সপ্তাহের পাওনা বা হিসাব কখনো পরিবর্তিত হবে না।
            </p>
          </div>

          <ul className="divide-y divide-[#ebf0ec] border-t border-b border-[#ebf0ec]">
            {sortedHistory.map((h) => (
              <li key={h.effectiveFrom} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-[#14211a] tabular-nums-bn">
                  {formatIsoToBnDate(h.effectiveFrom)} থেকে {toBnDigits(h.shares)}টি শেয়ার ({formatBnMoney(h.shares * state.config.sharePrice)}/সপ্তাহ)
                </span>
                <span className="text-xs text-[#54665c]">{h.note || '—'}</span>
              </li>
            ))}
          </ul>

          <form onSubmit={handleAddShareChange} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-4">
              <label htmlFor="share-from" className="block text-xs font-semibold text-[#35483d] mb-1">
                কার্যকর হওয়ার শুক্রবার
              </label>
              <select
                id="share-from"
                value={shareChangeDate}
                onChange={(e) => setShareChangeDate(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] bg-white text-sm"
              >
                {getVisibleFridayOptions(state.config.startIso, shareChangeDate, 52).map((f) => (
                  <option key={f.iso} value={f.iso}>
                    #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="share-count" className="block text-xs font-semibold text-[#35483d] mb-1">
                নতুন শেয়ার
              </label>
              <input
                id="share-count"
                type="number"
                min={1}
                max={state.config.maxShares}
                value={shareChangeCount}
                onChange={(e) => setShareChangeCount(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm tabular-nums-bn"
              />
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="share-note" className="block text-xs font-semibold text-[#35483d] mb-1">
                কারণ / নোট
              </label>
              <input
                id="share-note"
                type="text"
                maxLength={120}
                value={shareChangeNote}
                onChange={(e) => setShareChangeNote(e.target.value)}
                placeholder="যেমন: সদস্যের অনুরোধে শেয়ার বৃদ্ধি"
                className="w-full h-10 px-3 rounded-lg border border-[#c8d4cc] text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                className="w-full h-10 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24] whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>যোগ করুন</span>
              </button>
            </div>
          </form>
        </section>

        {/* Weekly Ledger */}
        <section className="bg-white border border-[#dde5df] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#dde5df]">
            <h3 className="text-base font-bold text-[#14211a]">সাপ্তাহিক পাসবই তালিকা</h3>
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
                  <th className="py-2.5 px-3 text-left whitespace-nowrap">অবস্থা</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ebf0ec]">
                {activeRows.map((row) => (
                  <tr key={row.iso} className="hover:bg-[#f9fbfa]">
                    <td className="py-2.5 px-3 tabular-nums-bn">#{row.bnSerial}</td>
                    <td className="py-2.5 px-3 tabular-nums-bn whitespace-nowrap">{row.bnDate}</td>
                    <td className="py-2.5 px-3 text-center tabular-nums-bn">{toBnDigits(row.sharesOnWeek)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{formatBnMoney(row.weeklyDue)}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.savings > 0 ? formatBnMoney(row.savings) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.loanOut > 0 ? formatBnMoney(row.loanOut) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">{row.loanIn > 0 ? formatBnMoney(row.loanIn) : '—'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums-bn">
                      {row.fine > 0 ? formatBnMoney(row.fine) : row.waivedAmount > 0 ? `মাফ ${formatBnMoney(row.waivedAmount)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[#4a5d52]">
                      {row.paid ? 'আদায়' : row.coveredByIso ? `${formatIsoToBnDate(row.coveredByIso)} তারিখে` : row.fineWaived ? 'মাফকৃত' : 'বাকি'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Share edit modal if triggered inside passbook */}
        {showAddModal && (
          <MemberFormModal
            editing={!!editingMember}
            form={form}
            maxShares={state.config.maxShares}
            startIso={state.config.startIso}
            onChange={setForm}
            onSubmit={submitMemberForm}
            onClose={() => setShowAddModal(false)}
          />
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
            সহজে নতুন সদস্য যোগ, তথ্য সংশোধন, নিষ্ক্রিয়/সক্রিয়, ভবিষ্যৎ শেয়ার পরিবর্তন এবং গ্রাহকের গুগল ইমেইল যুক্ত করুন।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
    </div>
  );
}

function MemberFormModal({
  editing,
  form,
  maxShares,
  startIso,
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
    joinedIso: string;
    shares: string;
  };
  maxShares: number;
  startIso: string;
  onChange: (next: any) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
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
          </div>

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
