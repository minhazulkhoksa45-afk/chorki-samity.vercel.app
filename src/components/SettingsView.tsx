import React, { lazy, Suspense, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Edit3,
  Download,
  Upload,
  ShieldCheck,
  Wallet,
  Settings2,
  History,
  Megaphone,
} from 'lucide-react';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  CashEntryRecord,
  NoticeRecord,
  OFFICER_ROLES,
  OfficerRecord,
  OfficerRole,
  SamityConfig,
  SamityState,
} from '../domain/types';
import {
  ALL_FRIDAYS,
  clampNonNeg,
  formatBnMoney,
  formatIsoToBnDate,
  formatWeekBnSerial,
  getVisibleFridayOptions,
  isValidEmail,
  latestFridayIso,
  parseLegacyBackupJson,
  toBnDigits,
  todayIso,
  upsertRateHistory,
} from '../domain/samityMath';
import { createLocalId } from '../firebase/repository';
import { ConfirmOptions } from './ConfirmDialog';
import { NoticeManagerSection } from './NoticeBoardPanel';
const GoogleDriveBackupCard = lazy(() =>
  import('./GoogleDriveBackupCard').then((m) => ({ default: m.GoogleDriveBackupCard }))
);
const AccessApprovalPanel = lazy(() =>
  import('./AccessApprovalPanel').then((m) => ({ default: m.AccessApprovalPanel }))
);

type SettingsSection = 'cash' | 'notices' | 'officers' | 'rules' | 'backup' | 'logs';

export function SettingsView({
  state,
  isAdmin,
  isDemo,
  collectorName,
  onSaveConfig,
  onSaveOfficer,
  onDeleteOfficer,
  onSaveCashEntry,
  onDeleteCashEntry,
  onSaveNotice,
  onDeleteNotice,
  onImportBackup,
  onBackupCompleted,
  onLoadOfficialMembers,
  onRequestConfirm,
  onNotify,
}: {
  state: SamityState;
  isAdmin: boolean;
  isDemo: boolean;
  collectorName: string;
  onSaveConfig: (config: SamityConfig) => Promise<boolean>;
  onSaveOfficer: (officer: OfficerRecord, isUpdate: boolean) => Promise<boolean>;
  onDeleteOfficer: (email: string) => Promise<boolean>;
  onSaveCashEntry: (entry: CashEntryRecord, isUpdate: boolean) => Promise<boolean>;
  onDeleteCashEntry: (id: string) => Promise<boolean>;
  onSaveNotice?: (notice: NoticeRecord, isUpdate: boolean) => Promise<void>;
  onDeleteNotice?: (id: string) => Promise<void>;
  onImportBackup: (parsed: ReturnType<typeof parseLegacyBackupJson>) => Promise<boolean>;
  onBackupCompleted?: () => void;
  onLoadOfficialMembers: () => void;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [section, setSection] = useState<SettingsSection>(() => {
    try {
      const saved = localStorage.getItem('chorki_settings_section_v1');
      if (saved === 'cash' || saved === 'notices' || saved === 'officers' || saved === 'rules' || saved === 'backup' || saved === 'logs') {
        return saved;
      }
    } catch {
      // Ignore storage read errors
    }
    return 'cash';
  });
  React.useEffect(() => {
    try {
      localStorage.setItem('chorki_settings_section_v1', section);
    } catch {
      // Ignore storage write errors
    }
  }, [section]);
  const fileRef = useRef<HTMLInputElement>(null);

  // Cashbook form (supports adding & editing existing entries)
  const [editingCashId, setEditingCashId] = useState<string | null>(null);
  const [cashForm, setCashForm] = useState({
    type: 'expense' as 'expense' | 'income',
    title: '',
    amount: '',
    dateIso: todayIso(),
    note: '',
  });

  // Officer form (supports adding & editing existing officer name/role)
  const [editingOfficerEmail, setEditingOfficerEmail] = useState<string | null>(null);
  const [officerForm, setOfficerForm] = useState({
    email: '',
    name: '',
    role: 'ক্যাশিয়ার' as OfficerRole,
  });

  // Cooperative rules form (synced when state.config updates after backup restore or roster load)
  const [rulesForm, setRulesForm] = useState({
    name: state.config.name,
    address: state.config.address,
    established: state.config.established,
    sharePrice: String(state.config.sharePrice),
    maxShares: String(state.config.maxShares),
    finePerWeek: String(state.config.finePerWeek),
    chargePerThousand: String(state.config.chargePerThousand),
    startIso: state.config.startIso,
    autoLockOnComplete: !!state.config.autoLockOnComplete,
  });
  const [rateEffectiveFrom, setRateEffectiveFrom] = useState<string>(() => latestFridayIso());

  React.useEffect(() => {
    setRulesForm({
      name: state.config.name,
      address: state.config.address,
      established: state.config.established,
      sharePrice: String(state.config.sharePrice),
      maxShares: String(state.config.maxShares),
      finePerWeek: String(state.config.finePerWeek),
      chargePerThousand: String(state.config.chargePerThousand),
      startIso: state.config.startIso,
      autoLockOnComplete: !!state.config.autoLockOnComplete,
    });
  }, [state.config]);

  const startEditCash = (item: CashEntryRecord) => {
    setEditingCashId(item.id);
    setCashForm({
      type: item.type,
      title: item.title,
      amount: String(item.amount),
      dateIso: item.dateIso,
      note: item.note || '',
    });
  };

  const cancelEditCash = () => {
    setEditingCashId(null);
    setCashForm({ type: 'expense', title: '', amount: '', dateIso: todayIso(), note: '' });
  };

  const handleSaveCash = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = cashForm.title.trim();
    const amount = clampNonNeg(cashForm.amount);
    if (!title || !(amount > 0)) {
      onNotify('বিবরণ এবং সঠিক টাকার পরিমাণ লিখুন।', 'err');
      return;
    }
    const existing = editingCashId ? state.cashEntries.find((c) => c.id === editingCashId) : null;
    const record: CashEntryRecord = {
      id: editingCashId || createLocalId(cashForm.type === 'income' ? 'inc' : 'exp'),
      type: cashForm.type,
      title,
      amount,
      dateIso: cashForm.dateIso,
      collector: existing?.collector || collectorName,
      note: cashForm.note.trim().slice(0, 240),
    };
    const ok = await onSaveCashEntry(record, !!editingCashId);
    if (!ok) return;
    setEditingCashId(null);
    setCashForm({ ...cashForm, title: '', amount: '', note: '' });
    onNotify(
      editingCashId
        ? `${cashForm.type === 'income' ? 'আয়' : 'খরচ'} সংশোধন করা হয়েছে।`
        : `${cashForm.type === 'income' ? 'আয়' : 'খরচ'} নথিভুক্ত হয়েছে।`
    );
  };

  const startEditOfficer = (off: OfficerRecord) => {
    setEditingOfficerEmail(off.email.toLowerCase());
    setOfficerForm({
      email: off.email,
      name: off.name,
      role: off.role,
    });
  };

  const cancelEditOfficer = () => {
    setEditingOfficerEmail(null);
    setOfficerForm({ email: '', name: '', role: 'ক্যাশিয়ার' });
  };

  const handleSaveOfficerForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = officerForm.email.trim().toLowerCase();
    const name = officerForm.name.trim();
    if (!email || !isValidEmail(email)) {
      onNotify('একটি সঠিক গুগল ইমেইল লিখুন।', 'err');
      return;
    }
    if (!name) {
      onNotify('পরিচালকের নাম লিখুন।', 'err');
      return;
    }
    const existing = state.officers.find((o) => o.email.toLowerCase() === email);
    const ok = await onSaveOfficer(
      { email, name, role: officerForm.role, active: existing ? existing.active : true },
      !!existing
    );
    if (!ok) return;
    setEditingOfficerEmail(null);
    setOfficerForm({ email: '', name: '', role: 'ক্যাশিয়ার' });
    onNotify(`${name} (${officerForm.role}) সংরক্ষিত হয়েছে।`);
  };

  const handleDeleteRateEntry = (kind: 'sharePrice' | 'fine', effectiveFrom: string) => {
    const list = kind === 'sharePrice' ? state.config.sharePriceHistory || [] : state.config.fineHistory || [];
    if (list.length <= 1) {
      onNotify('অন্তত একটি প্রাথমিক হার অবশ্যই থাকতে হবে।', 'info');
      return;
    }
    const label = kind === 'sharePrice' ? 'শেয়ার মূল্যের হার' : 'জরিমানার হার';
    onRequestConfirm({
      title: `${label} মুছবেন?`,
      description: `${formatIsoToBnDate(effectiveFrom)} তারিখের পরিবর্তিত ${label}টি মুছে ফেলা হবে।`,
      danger: true,
      confirmLabel: 'হ্যাঁ, মুছুন',
      onConfirm: async () => {
        const remaining = list
          .filter((h) => h.effectiveFrom !== effectiveFrom)
          .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
        const latestVal = remaining[remaining.length - 1].value;
        const nextConfig: SamityConfig =
          kind === 'sharePrice'
            ? { ...state.config, sharePrice: latestVal, sharePriceHistory: remaining }
            : { ...state.config, finePerWeek: latestVal, fineHistory: remaining };
        const ok = await onSaveConfig(nextConfig);
        if (!ok) return;
        onNotify(`${formatIsoToBnDate(effectiveFrom)} তারিখের ${label} মুছে ফেলা হয়েছে।`);
      },
    });
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextSharePrice = Math.max(10, clampNonNeg(rulesForm.sharePrice));
    const nextFine = clampNonNeg(rulesForm.finePerWeek);
    const effectiveIso = rateEffectiveFrom || latestFridayIso();
    const nextSharePriceHistory =
      nextSharePrice !== state.config.sharePrice
        ? upsertRateHistory(
            state.config.sharePriceHistory,
            state.config.sharePrice,
            state.config.startIso,
            effectiveIso,
            nextSharePrice,
            'শেয়ার মূল্য পরিবর্তন'
          )
        : state.config.sharePriceHistory;
    const nextFineHistory =
      nextFine !== state.config.finePerWeek
        ? upsertRateHistory(
            state.config.fineHistory,
            state.config.finePerWeek,
            state.config.startIso,
            effectiveIso,
            nextFine,
            'জরিমানার হার পরিবর্তন'
          )
        : state.config.fineHistory;

    const next: SamityConfig = {
      name: rulesForm.name.trim() || state.config.name,
      address: rulesForm.address.trim() || state.config.address,
      established: rulesForm.established.trim() || state.config.established,
      sharePrice: nextSharePrice,
      maxShares: Math.max(1, Math.min(500, Math.round(clampNonNeg(rulesForm.maxShares)))),
      finePerWeek: nextFine,
      chargePerThousand: clampNonNeg(rulesForm.chargePerThousand),
      startIso: rulesForm.startIso,
      autoLockOnComplete: !!rulesForm.autoLockOnComplete,
      ...(nextSharePriceHistory ? { sharePriceHistory: nextSharePriceHistory } : {}),
      ...(nextFineHistory ? { fineHistory: nextFineHistory } : {}),
    };
    const ok = await onSaveConfig(next);
    if (!ok) return;
    onNotify('সমিতির নিয়মাবলী হালনাগাদ হয়েছে।');
  };

  const handleExportJson = () => {
    const payload = {
      format: 'chorki-web-v1',
      exportedAt: new Date().toISOString(),
      data: state,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chorki-backup-${todayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onBackupCompleted?.();
    onNotify('সম্পূর্ণ JSON ব্যাকআপ ডাউনলোড হয়েছে।');
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseLegacyBackupJson(text);
      onRequestConfirm({
        title: 'ব্যাকআপ ইমপোর্ট করবেন?',
        description: `এই ফাইলে ${toBnDigits(parsed.members.length)} জন সদস্য, ${toBnDigits(parsed.cashEntries.length)}টি ক্যাশ এন্ট্রি এবং শুরুর তারিখ ${formatIsoToBnDate(parsed.startIso)} পাওয়া গেছে।\n\nএগুলো বর্তমান তালিকায় যুক্ত/হালনাগাদ হবে।`,
        confirmLabel: 'হ্যাঁ, ইমপোর্ট করুন',
        onConfirm: async () => {
          const ok = await onImportBackup(parsed);
          if (!ok) return;
          onNotify(`${toBnDigits(parsed.members.length)} জন সদস্যের ব্যাকআপ সফলভাবে ইমপোর্ট হয়েছে।`);
        },
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ব্যাকআপ ফাইল পড়া যায়নি।', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const totalIncome = state.cashEntries.filter((c) => c.type === 'income').reduce((s, c) => s + c.amount, 0);
  const totalExpense = state.cashEntries.filter((c) => c.type === 'expense').reduce((s, c) => s + c.amount, 0);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-[#111e2e]">ক্যাশ ও সেটিংস</h2>
        <p className="text-sm text-[#4e6075] mt-0.5">
          আয়-ব্যয় হিসাব, ৪ জন পরিচালক ব্যবস্থাপনা, সমিতির নিয়মাবলী, পুরনো ব্যাকআপ ইমপোর্ট ও কার্যবিবরণী।
        </p>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#dde3ec] pb-3">
        {(
          [
            { id: 'cash', label: 'আয় ও খরচ', icon: Wallet },
            { id: 'notices', label: 'নোটিশ বোর্ড', icon: Megaphone },
            { id: 'officers', label: '৪ পরিচালক ও প্রবেশাধিকার', icon: ShieldCheck },
            { id: 'rules', label: 'সমিতির নিয়মাবলী', icon: Settings2 },
            { id: 'backup', label: 'ব্যাকআপ ও ইমপোর্ট', icon: Download },
            { id: 'logs', label: 'কার্যবিবরণী', icon: History },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0f766e] text-white'
                  : 'bg-white border border-[#dde3ec] text-[#334155] hover:bg-[#edf1f6]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. Cashbook Section */}
      {section === 'cash' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSaveCash} className="lg:col-span-5 bg-white border border-[#dde3ec] rounded-xl p-5 space-y-3.5 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#111e2e]">
                {editingCashId ? 'আয় / খরচ সংশোধন করুন' : 'নতুন আয় / খরচ লিখুন'}
              </h3>
              {editingCashId && (
                <button
                  type="button"
                  onClick={cancelEditCash}
                  className="text-xs font-semibold text-[#0f766e] underline"
                >
                  বাতিল
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCashForm((f) => ({ ...f, type: 'expense' }))}
                className={`py-2 rounded-lg text-xs font-semibold border ${
                  cashForm.type === 'expense'
                    ? 'bg-[#fef3f2] border-[#f0a9a9] text-[#b91c1c]'
                    : 'bg-white border-[#dde3ec] text-[#4e6075]'
                }`}
              >
                খরচ (ব্যয়)
              </button>
              <button
                type="button"
                onClick={() => setCashForm((f) => ({ ...f, type: 'income' }))}
                className={`py-2 rounded-lg text-xs font-semibold border ${
                  cashForm.type === 'income'
                    ? 'bg-[#eefaf8] border-[#9fd0b4] text-[#0f766e]'
                    : 'bg-white border-[#dde3ec] text-[#4e6075]'
                }`}
              >
                অন্যান্য আয়
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">বিবরণ *</label>
              <input
                type="text"
                required
                maxLength={200}
                value={cashForm.title}
                onChange={(e) => setCashForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="যেমন: রেজিস্টার খাতা ক্রয় / ভর্তি ফর্ম ফি"
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">টাকা *</label>
                <input
                  type="number"
                  required
                  min={1}
                  step="0.5"
                  value={cashForm.amount}
                  onChange={(e) => setCashForm((f) => ({ ...f, amount: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">তারিখ</label>
                <input
                  type="date"
                  value={cashForm.dateIso}
                  onChange={(e) => setCashForm((f) => ({ ...f, dateIso: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">নোট (ঐচ্ছিক)</label>
              <input
                type="text"
                maxLength={240}
                value={cashForm.note}
                onChange={(e) => setCashForm((f) => ({ ...f, note: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 h-10 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744]"
            >
              {editingCashId ? <Edit3 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{editingCashId ? 'সংশোধন সংরক্ষণ করুন' : 'সংরক্ষণ করুন'}</span>
            </button>
          </form>

          <section className="lg:col-span-7 bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#dde3ec] flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#111e2e]">আয়-ব্যয়ের তালিকা</h3>
              <p className="text-xs tabular-nums-bn text-[#4e6075]">
                মোট আয় <strong className="text-[#0f766e]">{formatBnMoney(totalIncome)}</strong> · মোট খরচ <strong className="text-[#b91c1c]">{formatBnMoney(totalExpense)}</strong>
              </p>
            </div>
            {state.cashEntries.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#607387]">এখনো কোনো আয় বা খরচ লেখা হয়নি।</p>
            ) : (
              <ul className="divide-y divide-[#e8edf3]">
                {state.cashEntries.map((item) => (
                  <li key={item.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111e2e] truncate">{item.title}</p>
                      <p className="text-xs text-[#607387] mt-0.5 tabular-nums-bn">
                        {formatIsoToBnDate(item.dateIso)} · {item.type === 'income' ? 'আয়' : 'খরচ'} · {item.collector || '—'}
                        {item.note ? ` · ${item.note}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-sm font-bold tabular-nums-bn ${item.type === 'income' ? 'text-[#0f766e]' : 'text-[#b91c1c]'}`}>
                        {item.type === 'income' ? '+' : '-'}{formatBnMoney(item.amount)}
                      </span>
                      <button
                        type="button"
                        aria-label={`${item.title} সম্পাদনা`}
                        onClick={() => startEditCash(item)}
                        className="p-1.5 rounded text-[#0f766e] hover:bg-[#eef6f1]"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          aria-label={`${item.title} মুছুন`}
                          onClick={() =>
                            onRequestConfirm({
                              title: 'এন্ট্রি মুছবেন?',
                              description: `"${item.title}" (${formatBnMoney(item.amount)}) স্থায়ীভাবে মুছে যাবে।`,
                              danger: true,
                              confirmLabel: 'মুছুন',
                              onConfirm: () => onDeleteCashEntry(item.id),
                            })
                          }
                          className="p-1.5 rounded text-[#b91c1c] hover:bg-[#fef3f2]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* 1b. Notice Board Manager */}
      {section === 'notices' && onSaveNotice && onDeleteNotice && (
        <NoticeManagerSection
          notices={state.notices || []}
          authorName={collectorName}
          onSaveNotice={onSaveNotice}
          onDeleteNotice={(notice) =>
            onRequestConfirm({
              title: 'নোটিশ মুছবেন?',
              description: `"${notice.title}" নোটিশটি স্থায়ীভাবে মুছে যাবে।`,
              danger: true,
              confirmLabel: 'মুছুন',
              onConfirm: () => onDeleteNotice(notice.id),
            })
          }
        />
      )}

      {/* 2. Officers & Role Management */}
      {section === 'officers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Suspense fallback={<div className="lg:col-span-7 bg-white border border-[#dde3ec] rounded-xl p-5 text-sm text-[#586a7e]">লোড হচ্ছে...</div>}>
            <AccessApprovalPanel
              members={state.members}
              isAdmin={isAdmin}
              isDemo={isDemo}
              onRequestConfirm={onRequestConfirm}
              onNotify={onNotify}
            />
          </Suspense>

          <section className="lg:col-span-5 bg-white border border-[#dde3ec] rounded-xl p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-base font-bold text-[#111e2e]">পরিচালক যোগ / অনুমোদন</h3>
              <p className="text-xs text-[#4e6075] mt-1 leading-relaxed">
                সমিতি পরিচালনাকারী ৪ জন (সভাপতি, সাধারণ সম্পাদক, ক্যাশিয়ার, কোষাধ্যক্ষ) যার যার গুগল ইমেইল দিয়ে লগইন করে হিসাব চালাতে পারবেন। প্রধান অ্যাডমিন ইমেইল: <strong>{BOOTSTRAPPED_ADMIN_EMAIL}</strong>
              </p>
            </div>

            {isAdmin ? (
              <form onSubmit={handleSaveOfficerForm} className="space-y-3">
                {editingOfficerEmail && (
                  <div className="bg-[#eef6f1] border border-[#b9d9c6] rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs text-[#0f2744]">
                    <span><strong>সম্পাদনা:</strong> {editingOfficerEmail}</span>
                    <button type="button" onClick={cancelEditOfficer} className="font-semibold underline">
                      বাতিল
                    </button>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">গুগল ইমেইল *</label>
                  <input
                    type="email"
                    required
                    disabled={!!editingOfficerEmail}
                    value={officerForm.email}
                    onChange={(e) => setOfficerForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="officer@gmail.com"
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm disabled:bg-[#f4f6f9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">পরিচালকের নাম *</label>
                  <input
                    type="text"
                    required
                    value={officerForm.name}
                    onChange={(e) => setOfficerForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="পূর্ণ নাম লিখুন"
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">পদবি</label>
                  <select
                    value={officerForm.role}
                    onChange={(e) => setOfficerForm((f) => ({ ...f, role: e.target.value as OfficerRole }))}
                    className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm"
                  >
                    {OFFICER_ROLES.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="w-full h-10 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744]"
                >
                  {editingOfficerEmail ? 'পরিচালক তথ্য আপডেট করুন' : 'পরিচালক সংরক্ষণ করুন'}
                </button>
              </form>
            ) : (
              <p className="text-xs text-[#92400e] bg-[#fef7e6] p-3 rounded-lg">
                শুধুমাত্র প্রধান অ্যাডমিন নতুন পরিচালক যুক্ত বা বাতিল করতে পারেন।
              </p>
            )}
          </section>

          <section className="lg:col-span-7 bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#dde3ec]">
              <h3 className="text-base font-bold text-[#111e2e]">অনুমোদিত পরিচালক তালিকা</h3>
            </div>
            <ul className="divide-y divide-[#e8edf3]">
              {state.officers.map((off) => {
                const isRoot = off.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
                return (
                  <li key={off.email} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#111e2e]">
                        {off.name}
                        <span className="font-normal text-[#0f766e]"> · {off.role}</span>
                      </p>
                      <p className="text-xs text-[#586a7e]">
                        {off.email} · {off.active ? 'সক্রিয়' : 'স্থগিত'}
                        {isRoot ? ' · প্রধান অ্যাডমিন' : ''}
                      </p>
                    </div>
                    {isAdmin && !isRoot && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startEditOfficer(off)}
                          aria-label={`${off.name} সম্পাদনা`}
                          className="p-1.5 rounded text-[#0f766e] hover:bg-[#eef6f1]"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSaveOfficer({ ...off, active: !off.active }, true)}
                          className="px-2.5 py-1 rounded border border-[#cbd5e1] bg-white text-xs font-semibold hover:bg-[#edf1f6]"
                        >
                          {off.active ? 'স্থগিত' : 'সক্রিয়'}
                        </button>
                        <button
                          type="button"
                          aria-label={`${off.name} অপসারণ`}
                          onClick={() =>
                            onRequestConfirm({
                              title: 'পরিচালক সরাবেন?',
                              description: `${off.name} (${off.email})-এর প্রবেশাধিকার বাতিল হবে।`,
                              danger: true,
                              confirmLabel: 'অপসারণ করুন',
                              onConfirm: () => onDeleteOfficer(off.email),
                            })
                          }
                          className="p-1.5 rounded text-[#b91c1c] hover:bg-[#fef3f2]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
              {state.officers.length === 0 && (
                <li className="px-5 py-8 text-center text-sm text-[#607387]">
                  এখনো কোনো অতিরিক্ত পরিচালক যুক্ত হয়নি।
                </li>
              )}
            </ul>
          </section>
        </div>
      )}

      {/* 3. Cooperative Rules */}
      {section === 'rules' && (
        <form onSubmit={handleSaveRules} className="bg-white border border-[#dde3ec] rounded-xl p-5 sm:p-6 max-w-2xl space-y-4">
          <h3 className="text-base font-bold text-[#111e2e]">সমিতির মূল নিয়মাবলী</h3>
          <p className="text-xs text-[#4e6075]">
            শেয়ারের দাম, জরিমানা, সার্ভিস চার্জ ও হিসাব শুরুর তারিখ এখানে পরিবর্তন করা যাবে।
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#334155] mb-1">সমিতির নাম</label>
              <input
                type="text"
                disabled={!isAdmin}
                value={rulesForm.name}
                onChange={(e) => setRulesForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm disabled:bg-[#f4f6f9]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#334155] mb-1">ঠিকানা</label>
              <input
                type="text"
                disabled={!isAdmin}
                value={rulesForm.address}
                onChange={(e) => setRulesForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm disabled:bg-[#f4f6f9]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">প্রতি শেয়ারের মূল্য (৳)</label>
              <input
                type="number"
                min={10}
                disabled={!isAdmin}
                value={rulesForm.sharePrice}
                onChange={(e) => setRulesForm((f) => ({ ...f, sharePrice: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn disabled:bg-[#f4f6f9]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">সর্বোচ্চ শেয়ার সীমা</label>
              <input
                type="number"
                min={1}
                max={500}
                disabled={!isAdmin}
                value={rulesForm.maxShares}
                onChange={(e) => setRulesForm((f) => ({ ...f, maxShares: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn disabled:bg-[#f4f6f9]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">সাপ্তাহিক জরিমানা (৳)</label>
              <input
                type="number"
                min={0}
                disabled={!isAdmin}
                value={rulesForm.finePerWeek}
                onChange={(e) => setRulesForm((f) => ({ ...f, finePerWeek: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn disabled:bg-[#f4f6f9]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">সার্ভিস চার্জ (প্রতি ৳১০০০-এ)</label>
              <input
                type="number"
                min={0}
                step="0.5"
                disabled={!isAdmin}
                value={rulesForm.chargePerThousand}
                onChange={(e) => setRulesForm((f) => ({ ...f, chargePerThousand: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm tabular-nums-bn disabled:bg-[#f4f6f9]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">হিসাব শুরুর শুক্রবার</label>
              <select
                disabled={!isAdmin}
                value={rulesForm.startIso}
                onChange={(e) => setRulesForm((f) => ({ ...f, startIso: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm disabled:bg-[#f4f6f9]"
              >
                {getVisibleFridayOptions(undefined, rulesForm.startIso, 26).map((f) => (
                  <option key={f.iso} value={f.iso}>
                    {f.bnDate}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">প্রতিষ্ঠা সন</label>
              <input
                type="text"
                disabled={!isAdmin}
                value={rulesForm.established}
                onChange={(e) => setRulesForm((f) => ({ ...f, established: e.target.value }))}
                className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] text-sm disabled:bg-[#f4f6f9]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#dde3ec] bg-[#f8fafc] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={rulesForm.autoLockOnComplete}
                  onChange={(e) => setRulesForm((f) => ({ ...f, autoLockOnComplete: e.target.checked }))}
                  className="mt-0.5 w-4 h-4 accent-[#0f766e] rounded shrink-0"
                />
                <span className="text-xs text-[#334155] leading-relaxed">
                  <strong className="text-[#0f2744] block">সব আদায় সম্পন্ন হলে অটো-লক</strong>
                  চালু থাকলে কোনো শুক্রবারে সব সক্রিয় সদস্যের আদায় শেষ হওয়ার সাথে সাথে সেই সপ্তাহ স্বয়ংক্রিয়ভাবে লক হয়ে যাবে।
                </span>
              </label>
            </div>
            {isAdmin && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  শেয়ার মূল্য / জরিমানা পরিবর্তনের কার্যকর শুক্রবার
                </label>
                <select
                  value={rateEffectiveFrom}
                  onChange={(e) => setRateEffectiveFrom(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm"
                >
                  {getVisibleFridayOptions(state.config.startIso, rateEffectiveFrom, 52).map((f) => (
                    <option key={f.iso} value={f.iso}>
                      সপ্তাহ #{formatWeekBnSerial(f.iso, state.config.startIso)} — {f.bnDate}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#607387] mt-1">
                  শেয়ারের দাম বা জরিমানা পরিবর্তন করলে কেবল এই শুক্রবার ও তার পরের সপ্তাহগুলোতেই নতুন হার প্রযোজ্য হবে — পুরোনো বকেয়ার হিসাব বদলাবে না।
                </p>
              </div>
            )}
          </div>

          {isAdmin ? (
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744]"
            >
              নিয়মাবলী সংরক্ষণ করুন
            </button>
          ) : (
            <p className="text-xs text-[#92400e]">শুধুমাত্র প্রধান অ্যাডমিন নিয়মাবলী পরিবর্তন করতে পারেন।</p>
          )}

          {/* Rate Change Histories (Share Price & Fine) */}
          {((state.config.sharePriceHistory && state.config.sharePriceHistory.length > 0) ||
            (state.config.fineHistory && state.config.fineHistory.length > 0)) && (
            <div className="pt-4 border-t border-[#e8edf3] space-y-4">
              {state.config.sharePriceHistory && state.config.sharePriceHistory.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-[#334155] mb-2">শেয়ার মূল্যের ইতিহাস</h4>
                  <ul className="divide-y divide-[#e8edf3] border border-[#e2e8f0] rounded-lg">
                    {[...state.config.sharePriceHistory]
                      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
                      .map((h) => (
                        <li key={h.effectiveFrom} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <span className="tabular-nums-bn text-[#111e2e]">
                            <strong>{formatIsoToBnDate(h.effectiveFrom)}</strong> থেকে প্রতি শেয়ার{' '}
                            <strong>{formatBnMoney(h.value)}</strong>
                          </span>
                          {isAdmin && state.config.sharePriceHistory!.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRateEntry('sharePrice', h.effectiveFrom)}
                              className="text-[#b91c1c] hover:underline font-semibold"
                            >
                              মুছুন
                            </button>
                          )}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
              {state.config.fineHistory && state.config.fineHistory.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-[#334155] mb-2">জরিমানা হারের ইতিহাস</h4>
                  <ul className="divide-y divide-[#e8edf3] border border-[#e2e8f0] rounded-lg">
                    {[...state.config.fineHistory]
                      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
                      .map((h) => (
                        <li key={h.effectiveFrom} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <span className="tabular-nums-bn text-[#111e2e]">
                            <strong>{formatIsoToBnDate(h.effectiveFrom)}</strong> থেকে জরিমানা{' '}
                            <strong>{formatBnMoney(h.value)}</strong>/সপ্তাহ
                          </span>
                          {isAdmin && state.config.fineHistory!.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRateEntry('fine', h.effectiveFrom)}
                              className="text-[#b91c1c] hover:underline font-semibold"
                            >
                              মুছুন
                            </button>
                          )}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </form>
      )}

      {/* 4. Backup & Legacy Import */}
      {section === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 max-w-3xl">
          <Suspense fallback={<div className="bg-white border border-[#dde3ec] rounded-xl p-5 text-sm text-[#586a7e]">লোড হচ্ছে...</div>}>
            <GoogleDriveBackupCard
              state={state}
              isAdmin={isAdmin}
              isDemo={isDemo}
              onImportBackup={onImportBackup}
              onBackupCompleted={onBackupCompleted}
              onRequestConfirm={onRequestConfirm}
              onNotify={onNotify}
            />
          </Suspense>

          <div className="bg-white border border-[#dde3ec] rounded-xl p-5 space-y-3">
            <h3 className="text-base font-bold text-[#111e2e]">JSON ব্যাকআপ ডাউনলোড</h3>
            <p className="text-sm text-[#4e6075] leading-relaxed">
              সকল সদস্য, সাপ্তাহিক আদায়, জরিমানা মাফ ও আয়-ব্যয়ের সম্পূর্ণ কপি নিরাপদে নিজের ফোন বা কম্পিউটারে সংরক্ষণ করুন।
            </p>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744]"
            >
              <Download className="w-4 h-4" />
              <span>ব্যাকআপ ডাউনলোড করুন</span>
            </button>
          </div>

          <div className="bg-white border border-[#dde3ec] rounded-xl p-5 space-y-3">
            <h3 className="text-base font-bold text-[#111e2e]">পুরনো ব্যাকআপ ইমপোর্ট</h3>
            <p className="text-sm text-[#4e6075] leading-relaxed">
              আপনার আগের HTML অ্যাপের (v4/v5) JSON ব্যাকআপ ফাইল সরাসরি এখানে আপলোড করে সব সদস্য ও হিসাব নিয়ে আসতে পারবেন।
            </p>
            {isAdmin ? (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileImport}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#cbd5e1] bg-[#f4f6f9] text-[#111e2e] text-sm font-semibold hover:bg-[#e2e8f0]"
                >
                  <Upload className="w-4 h-4 text-[#0f766e]" />
                  <span>JSON ফাইল নির্বাচন করুন</span>
                </button>
              </>
            ) : (
              <p className="text-xs text-[#92400e] bg-[#fef7e6] p-3 rounded-lg">
                শুধুমাত্র প্রধান অ্যাডমিন ব্যাকআপ ফাইল ইমপোর্ট করতে পারেন।
              </p>
            )}
          </div>

          <div className="bg-white border border-[#dde3ec] rounded-xl p-5 space-y-3 md:col-span-2">
            <h3 className="text-base font-bold text-[#111e2e]">মূল ১০২ জন সদস্যের তালিকা লোড (২০/১১/২০২৬)</h3>
            <p className="text-sm text-[#4e6075] leading-relaxed">
              উৎপল সাহা (ক্রমিক ১, পৃষ্ঠা ২–৩) থেকে মো. হাফিজুল শেখ (ক্রমিক ১০২, পৃষ্ঠা ২০৪–২০৫) পর্যন্ত সকল ১০২ জন সদস্যের নাম, শেয়ার ও খতিয়ান বহির পৃষ্ঠা নম্বর এবং সমিতির শুরুর তারিখ ২০/১১/২০২৬ এক ক্লিকেই ডাটাবেজে সংরক্ষণ করুন।
            </p>
            <button
              type="button"
              onClick={onLoadOfficialMembers}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744]"
            >
              <Upload className="w-4 h-4" />
              <span>১০২ জন সদস্যের তালিকা লোড করুন</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. Audit Logs */}
      {section === 'logs' && (
        <section className="bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#dde3ec]">
            <h3 className="text-base font-bold text-[#111e2e]">সম্পূর্ণ কার্যবিবরণী (অডিট লগ)</h3>
          </div>
          {state.auditLogs.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#607387]">এখনো কোনো লগ নেই।</p>
          ) : (
            <ul className="divide-y divide-[#e8edf3]">
              {state.auditLogs.map((log) => (
                <li key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div>
                    <p className="text-sm font-semibold text-[#111e2e]">
                      {log.action}
                      <span className="font-normal text-[#4e6075]"> — {log.detail}</span>
                    </p>
                    <p className="text-xs text-[#64748b] mt-0.5">
                      দায়িত্বপ্রাপ্ত: {log.who} {log.whoEmail ? `(${log.whoEmail})` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
