import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  CashEntryRecord,
  DEFAULT_CONFIG,
  MemberRecord,
  OfficerRecord,
  SamityConfig,
  SamityState,
  WeeklyEntryRecord,
} from './domain/types';
import {
  isWeeklyEntryEmpty,
  latestFridayIso,
  memberDocId,
  normalizeLoginIdentifier,
  parseLegacyBackupJson,
  toBnDigits,
} from './domain/samityMath';
import { auth, clearDriveAccessToken, googleProvider } from './firebase/config';
import {
  addAuditLogDoc,
  batchSaveWeeklyEntries,
  createLocalId,
  deleteCashEntryDoc,
  deleteMemberDoc,
  deleteOfficerDoc,
  deleteWeeklyEntryDoc,
  importBackupToFirestore,
  importOfficialMembersToFirestore,
  loadMemberPortalData,
  loadMemberPortalDataFromCache,
  loadStaffSamityState,
  loadStaffSamityStateFromCache,
  ResolvedUserAccess,
  resolveUserAccess,
  saveConfigDoc,
  saveWeeklyEntryDoc,
  submitAccessRequest,
  upsertCashEntryDoc,
  upsertMemberDoc,
  upsertOfficerDoc,
} from './firebase/repository';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignInView } from './components/SignInView';
import type { NavTab } from './components/AppShell';
import { ToastBanner, ToastItem, ToastType } from './components/Toast';
import { ConfirmDialog, ConfirmOptions } from './components/ConfirmDialog';

// Lazy-load authenticated views so the login home page stays ultra-light and fast
const AppShell = lazy(() => import('./components/AppShell').then((m) => ({ default: m.AppShell })));
const DashboardView = lazy(() => import('./components/DashboardView').then((m) => ({ default: m.DashboardView })));
const CollectionView = lazy(() => import('./components/CollectionView').then((m) => ({ default: m.CollectionView })));
const MembersView = lazy(() => import('./components/MembersView').then((m) => ({ default: m.MembersView })));
const KhotiyanView = lazy(() => import('./components/KhotiyanView').then((m) => ({ default: m.KhotiyanView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const MemberPortalView = lazy(() => import('./components/MemberPortalView').then((m) => ({ default: m.MemberPortalView })));

const OFFICIAL_START_ISO = '2026-11-20';
const DEMO_STORAGE_KEY = 'chorki_demo_state_v2';

const EMPTY_SAMITY_STATE: SamityState = {
  config: { ...DEFAULT_CONFIG },
  officers: [],
  members: [],
  entriesByMember: {},
  cashEntries: [],
  auditLogs: [],
};

function ViewFallback() {
  return (
    <div className="py-16 text-center text-sm font-medium text-[#54665c]">
      লোড হচ্ছে...
    </div>
  );
}

function loadSavedDemoStateSync(): SamityState | null {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.config && Array.isArray(parsed.members)) {
        return parsed;
      }
    }
  } catch {
    // Fallback to dynamic demo seed
  }
  return null;
}

function parseFriendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
      const lower = String(parsed.error).toLowerCase();
      if (lower.includes('quota') || lower.includes('resource-exhausted')) {
        return 'ডাটাবেজের দৈনিক কোটা সীমা পূর্ণ হয়েছে। অনুগ্রহ করে পরে চেষ্টা করুন।';
      }
      if (lower.includes('permission') || lower.includes('insufficient')) {
        return 'এই কাজের জন্য আপনার অনুমতি নেই।';
      }
      return String(parsed.error);
    }
  } catch {
    // Plain error
  }
  const lower = raw.toLowerCase();
  if (lower.includes('popup-closed-by-user')) return 'লগইন উইন্ডো বন্ধ করা হয়েছে।';
  if (lower.includes('popup-blocked')) return 'ব্রাউজারে পপআপ ব্লক করা হয়েছে। অনুগ্রহ করে অনুমতি দিন।';
  if (lower.includes('unauthorized-domain')) return 'এই ডোমেইনটি Firebase Auth-এ অনুমোদিত নয়।';
  if (lower.includes('invalid-credential') || lower.includes('wrong-password') || lower.includes('user-not-found')) {
    return 'মোবাইল নাম্বার/ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।';
  }
  if (lower.includes('email-already-in-use')) {
    return 'এই মোবাইল নাম্বার বা ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে "প্রবেশ করুন" অংশ থেকে লগইন করুন।';
  }
  if (lower.includes('weak-password')) {
    return 'পাসওয়ার্ডটি কমপক্ষে ৬ অক্ষরের হতে হবে।';
  }
  if (lower.includes('too-many-requests')) {
    return 'অনেকবার ভুল চেষ্টা হয়েছে। অনুগ্রহ করে কয়েক মিনিট পরে আবার চেষ্টা করুন।';
  }
  if (lower.includes('operation-not-allowed')) {
    return 'Firebase Console → Authentication → Sign-in method থেকে "Email/Password" চালু করা হয়নি।';
  }
  if (lower.includes('invalid-email')) {
    return 'সঠিক মোবাইল নাম্বার অথবা ইমেইল লিখুন।';
  }
  return raw || 'একটি ত্রুটি ঘটেছে।';
}

function ChorkiApp() {
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [access, setAccess] = useState<ResolvedUserAccess | null>(null);

  const [isDemoMode, setIsDemoMode] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('autostart') === '1';
    } catch {
      return false;
    }
  });
  const [demoMemberPreview, setDemoMemberPreview] = useState(false);

  const [samityState, setSamityState] = useState<SamityState>(() => {
    if (isDemoMode) {
      return loadSavedDemoStateSync() || EMPTY_SAMITY_STATE;
    }
    return EMPTY_SAMITY_STATE;
  });
  const [portalData, setPortalData] = useState<{
    config: SamityConfig;
    member: MemberRecord;
    entries: Record<string, WeeklyEntryRecord>;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedFridayIso, setSelectedFridayIso] = useState<string>(OFFICIAL_START_ISO);
  const [quickAddMemberTrigger, setQuickAddMemberTrigger] = useState(false);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [confirmOpts, setConfirmOpts] = useState<ConfirmOptions | null>(null);

  const notify = useCallback((message: string, type: ToastType = 'ok') => {
    setToast({ id: Date.now() + Math.random(), message, type });
  }, []);

  const [demoSeedReady, setDemoSeedReady] = useState(() => {
    if (!isDemoMode) return true;
    const saved = loadSavedDemoStateSync();
    return !!(saved && (saved.members.length > 0 || saved.cashEntries.length > 0));
  });

  // Load demo seed dynamically only when ?autostart=1 preview is active
  useEffect(() => {
    if (!isDemoMode) return;
    const existing = loadSavedDemoStateSync();
    if (existing && (existing.members.length > 0 || existing.cashEntries.length > 0)) {
      setDemoSeedReady(true);
      return;
    }
    let active = true;
    import('./domain/demoData').then((m) => {
      if (active) {
        setSamityState(m.createDemoState());
        setDemoSeedReady(true);
      }
    });
    return () => {
      active = false;
    };
  }, [isDemoMode]);

  // Persist offline demo edits locally so refresh keeps state (only after seed ready)
  useEffect(() => {
    if (!isDemoMode || !demoSeedReady) return;
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(samityState));
    } catch {
      // Ignore storage quota errors
    }
  }, [isDemoMode, demoSeedReady, samityState]);

  // Auth listener with instant cache-first hydration before silent server refresh
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        clearDriveAccessToken();
        setAccess(null);
        setPortalData(null);
        setAuthReady(true);
        return;
      }

      setAuthBusy(true);
      setAuthError(null);
      try {
        const resolved = await resolveUserAccess(user);
        setAccess(resolved);
        if (resolved.role === 'admin' || resolved.role === 'officer') {
          setIsDemoMode(false);
          // Paint cached state instantly if available, then refresh from cloud
          const cached = await loadStaffSamityStateFromCache();
          if (cached) {
            setSamityState(cached);
            setSelectedFridayIso(
              latestFridayIso(cached.config.startIso > latestFridayIso() ? cached.config.startIso : undefined)
            );
            setAuthReady(true);
            setAuthBusy(false);
          }
          const loaded = await loadStaffSamityState();
          setSamityState(loaded);
          setSelectedFridayIso(
            latestFridayIso(loaded.config.startIso > latestFridayIso() ? loaded.config.startIso : undefined)
          );
        } else if (resolved.role === 'member' && resolved.memberId) {
          setIsDemoMode(false);
          const cachedPortal = await loadMemberPortalDataFromCache(resolved.memberId);
          if (cachedPortal) {
            setPortalData(cachedPortal);
            setAuthReady(true);
            setAuthBusy(false);
          }
          const pData = await loadMemberPortalData(resolved.memberId);
          setPortalData(pData);
        }
      } catch (err) {
        setAuthError(parseFriendlyError(err));
      } finally {
        setAuthBusy(false);
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(parseFriendlyError(err));
      setAuthBusy(false);
    }
  };

  const handlePasswordSignIn = async (identifier: string, password: string) => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const normalized = normalizeLoginIdentifier(identifier);
      await signInWithEmailAndPassword(auth, normalized.authEmail, password);
    } catch (err) {
      setAuthError(parseFriendlyError(err));
      setAuthBusy(false);
    }
  };

  const handlePasswordSignUp = async (fullName: string, identifier: string, password: string) => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const cleanName = fullName.trim();
      if (!cleanName) throw new Error('অনুগ্রহ করে আপনার পূর্ণ নাম লিখুন।');
      if (password.length < 6) throw new Error('পাসওয়ার্ডটি কমপক্ষে ৬ অক্ষরের হতে হবে।');
      const normalized = normalizeLoginIdentifier(identifier);
      const cred = await createUserWithEmailAndPassword(auth, normalized.authEmail, password);
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      await submitAccessRequest(cred.user, normalized, cleanName);
      setAuthNotice('আপনার অ্যাকাউন্ট তৈরি ও অনুমোদনের অনুরোধ পাঠানো হয়েছে।');
    } catch (err) {
      setAuthError(parseFriendlyError(err));
      setAuthBusy(false);
    }
  };

  const handlePasswordReset = async (identifier: string) => {
    setAuthError(null);
    setAuthNotice(null);
    try {
      const normalized = normalizeLoginIdentifier(identifier);
      if (normalized.loginType === 'phone') {
        setAuthNotice('মোবাইল নাম্বারের পাসওয়ার্ড ভুলে গেলে অনুগ্রহ করে সমিতির অ্যাডমিনের সাথে যোগাযোগ করুন।');
        return;
      }
      setAuthBusy(true);
      await sendPasswordResetEmail(auth, normalized.authEmail);
      setAuthNotice(`${normalized.loginId} ঠিকানায় পাসওয়ার্ড রিসেটের লিংক পাঠানো হয়েছে। ইনবক্স/স্প্যাম চেক করুন।`);
    } catch (err) {
      setAuthError(parseFriendlyError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRefreshAccess = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const resolved = await resolveUserAccess(user);
      setAccess(resolved);
      if (resolved.role === 'admin' || resolved.role === 'officer') {
        setIsDemoMode(false);
        const loaded = await loadStaffSamityState();
        setSamityState(loaded);
        setSelectedFridayIso(latestFridayIso(loaded.config.startIso > latestFridayIso() ? loaded.config.startIso : undefined));
      } else if (resolved.role === 'member' && resolved.memberId) {
        setIsDemoMode(false);
        const pData = await loadMemberPortalData(resolved.memberId);
        setPortalData(pData);
      } else {
        setAuthError('আপনার অনুরোধটি এখনো অনুমোদন করা হয়নি। অ্যাডমিন অনুমোদন করার পর আবার চেষ্টা করুন।');
      }
    } catch (err) {
      setAuthError(parseFriendlyError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (isDemoMode) {
      setIsDemoMode(false);
      setDemoMemberPreview(false);
      setActiveTab('dashboard');
      return;
    }
    try {
      await signOut(auth);
      clearDriveAccessToken();
      setAccess(null);
      setPortalData(null);
      setAuthError(null);
      setAuthNotice(null);
      setActiveTab('dashboard');
    } catch (err) {
      notify(parseFriendlyError(err), 'err');
    }
  };

  const effectiveIsAdmin = isDemoMode || access?.role === 'admin';
  const collectorName = isDemoMode
    ? 'সভাপতি (ডেমো)'
    : access?.officerRole || access?.displayName || 'পরিচালক';
  const collectorEmail = isDemoMode ? 'demo@local' : access?.email || '';

  const appendLocalAudit = useCallback(
    (action: string, detail: string) => {
      const log = {
        id: createLocalId('log'),
        who: collectorName,
        whoEmail: collectorEmail,
        action,
        detail,
        createdAtMs: Date.now(),
      };
      setSamityState((prev) => ({
        ...prev,
        auditLogs: [log, ...prev.auditLogs].slice(0, 80),
      }));
    },
    [collectorName, collectorEmail]
  );

  // Non-blocking audit log writer so actions never stall on a 2nd sequential Firestore write
  const logAuditInBackground = useCallback(
    (action: string, detail: string) => {
      appendLocalAudit(action, detail);
      if (!isDemoMode) {
        void addAuditLogDoc(collectorName, collectorEmail, action, detail);
      }
    },
    [appendLocalAudit, collectorEmail, collectorName, isDemoMode]
  );

  // ==================== MUTATIONS ====================

  const handleSaveEntry = async (
    member: MemberRecord,
    entry: WeeklyEntryRecord,
    auditAction: string,
    auditDetail: string
  ) => {
    const mid = memberDocId(member.id);
    const shouldDelete = isWeeklyEntryEmpty(entry);
    const previousEntry = samityState.entriesByMember[mid]?.[entry.iso];

    // Optimistic UI update: tick feels instant (0ms)
    setSamityState((prev) => {
      const memberEntries = { ...(prev.entriesByMember[mid] || {}) };
      if (shouldDelete) delete memberEntries[entry.iso];
      else memberEntries[entry.iso] = { ...entry, updatedAtMs: Date.now() };
      return {
        ...prev,
        entriesByMember: {
          ...prev.entriesByMember,
          [mid]: memberEntries,
        },
      };
    });

    if (!isDemoMode) {
      try {
        if (shouldDelete) {
          await deleteWeeklyEntryDoc(member.id, entry.iso);
        } else {
          await saveWeeklyEntryDoc(member.id, entry);
        }
      } catch (err) {
        // Roll back optimistic state on write failure
        setSamityState((prev) => {
          const memberEntries = { ...(prev.entriesByMember[mid] || {}) };
          if (previousEntry) memberEntries[entry.iso] = previousEntry;
          else delete memberEntries[entry.iso];
          return {
            ...prev,
            entriesByMember: {
              ...prev.entriesByMember,
              [mid]: memberEntries,
            },
          };
        });
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }

    logAuditInBackground(auditAction, auditDetail);
  };

  const handleDeleteEntry = async (member: MemberRecord, iso: string) => {
    const mid = memberDocId(member.id);
    if (!isDemoMode) {
      try {
        await deleteWeeklyEntryDoc(member.id, iso);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => {
      const memberEntries = { ...(prev.entriesByMember[mid] || {}) };
      delete memberEntries[iso];
      return {
        ...prev,
        entriesByMember: {
          ...prev.entriesByMember,
          [mid]: memberEntries,
        },
      };
    });
    logAuditInBackground('এন্ট্রি মুছা হয়েছে', `${member.name} — ${iso}`);
    notify('এন্ট্রি মুছে ফেলা হয়েছে।');
  };

  const handleBatchSaveEntries = async (
    items: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ) => {
    if (!isDemoMode) {
      try {
        await batchSaveWeeklyEntries(
          items.map((it) => ({ memberIdNum: it.member.id, entry: it.entry }))
        );
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }

    setSamityState((prev) => {
      const nextEntries = { ...prev.entriesByMember };
      for (const it of items) {
        const mid = memberDocId(it.member.id);
        const map = { ...(nextEntries[mid] || {}) };
        if (isWeeklyEntryEmpty(it.entry)) delete map[it.entry.iso];
        else map[it.entry.iso] = it.entry;
        nextEntries[mid] = map;
      }
      return { ...prev, entriesByMember: nextEntries };
    });
    logAuditInBackground(auditAction, auditDetail);
  };

  const handleSaveMember = async (
    member: MemberRecord,
    isUpdate: boolean,
    prevLinkedEmail: string,
    auditAction: string,
    auditDetail: string
  ) => {
    if (!isDemoMode) {
      try {
        await upsertMemberDoc(member, isUpdate, prevLinkedEmail);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => {
      const exists = prev.members.some((m) => m.id === member.id);
      const nextMembers = exists
        ? prev.members.map((m) => (m.id === member.id ? member : m))
        : [...prev.members, member].sort((a, b) => a.id - b.id);
      return { ...prev, members: nextMembers };
    });
    logAuditInBackground(auditAction, auditDetail);
  };

  const handleDeleteMember = async (member: MemberRecord) => {
    if (!isDemoMode) {
      try {
        await deleteMemberDoc(member);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    const mid = memberDocId(member.id);
    setSamityState((prev) => {
      const nextEntries = { ...prev.entriesByMember };
      delete nextEntries[mid];
      return {
        ...prev,
        members: prev.members.filter((m) => m.id !== member.id),
        entriesByMember: nextEntries,
      };
    });
    logAuditInBackground('সদস্য স্থায়ীভাবে মুছা হয়েছে', `${member.name} (#${toBnDigits(member.code)})`);
  };

  const handleBulkAddMembers = async (members: MemberRecord[]) => {
    if (!isDemoMode) {
      try {
        await Promise.all(members.map((m) => upsertMemberDoc(m, false, '')));
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      members: [...prev.members, ...members].sort((a, b) => a.id - b.id),
    }));
    logAuditInBackground('একাধিক সদস্য যোগ', `${toBnDigits(members.length)} জন সদস্য`);
  };

  const handleSaveConfig = async (config: SamityConfig) => {
    if (!isDemoMode) {
      try {
        await saveConfigDoc(config);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({ ...prev, config }));
    logAuditInBackground('নিয়মাবলী পরিবর্তন', `শেয়ার ৳${toBnDigits(config.sharePrice)}, জরিমানা ৳${toBnDigits(config.finePerWeek)}`);
  };

  const handleSaveOfficer = async (officer: OfficerRecord, isUpdate: boolean) => {
    if (!isDemoMode) {
      try {
        await upsertOfficerDoc(officer, isUpdate);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => {
      const exists = prev.officers.some((o) => o.email.toLowerCase() === officer.email.toLowerCase());
      const next = exists
        ? prev.officers.map((o) => (o.email.toLowerCase() === officer.email.toLowerCase() ? officer : o))
        : [...prev.officers, officer];
      return { ...prev, officers: next };
    });
    logAuditInBackground('পরিচালক হালনাগাদ', `${officer.name} (${officer.role})`);
  };

  const handleDeleteOfficer = async (email: string) => {
    if (!isDemoMode) {
      try {
        await deleteOfficerDoc(email);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      officers: prev.officers.filter((o) => o.email.toLowerCase() !== email.toLowerCase()),
    }));
    logAuditInBackground('পরিচালক অপসারণ', email);
    notify('পরিচালকের প্রবেশাধিকার বাতিল হয়েছে।');
  };

  const handleSaveCashEntry = async (entry: CashEntryRecord, isUpdate: boolean) => {
    if (!isDemoMode) {
      try {
        await upsertCashEntryDoc(entry, isUpdate);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      cashEntries: [entry, ...prev.cashEntries.filter((c) => c.id !== entry.id)],
    }));
    logAuditInBackground(entry.type === 'income' ? 'অন্যান্য আয়' : 'খরচ', `${entry.title} — ৳${toBnDigits(entry.amount)}`);
  };

  const handleDeleteCashEntry = async (id: string) => {
    if (!isDemoMode) {
      try {
        await deleteCashEntryDoc(id);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      cashEntries: prev.cashEntries.filter((c) => c.id !== id),
    }));
    logAuditInBackground('ক্যাশ এন্ট্রি মুছা হয়েছে', id);
    notify('ক্যাশ এন্ট্রি মুছে ফেলা হয়েছে।');
  };

  const handleImportBackup = async (parsed: ReturnType<typeof parseLegacyBackupJson>) => {
    if (!isDemoMode) {
      try {
        await importBackupToFirestore(
          parsed.members,
          parsed.entriesByMember,
          parsed.cashEntries,
          parsed.startIso,
          samityState.config
        );
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      config: { ...prev.config, startIso: parsed.startIso },
      members: parsed.members,
      entriesByMember: parsed.entriesByMember,
      cashEntries: parsed.cashEntries,
    }));
    logAuditInBackground('ব্যাকআপ ইমপোর্ট', `${toBnDigits(parsed.members.length)} জন সদস্য`);
  };

  const handleLoadOfficialMembers = () => {
    setConfirmOpts({
      title: '১০২ জন সদস্যের মূল তালিকা লোড করবেন?',
      description: 'সমিতি শুরুর তারিখ ২০/১১/২০২৬ নির্ধারণ করে ১০২ জন সদস্য (মোট ৩৮৭টি শেয়ার, খতিয়ান পৃষ্ঠা ২–২০৫) সংরক্ষণ করা হবে।\n\nএটি চালিয়ে যেতে চান?',
      confirmLabel: 'হ্যাঁ, লোড করুন',
      onConfirm: async () => {
        const { buildOfficialMembers, OFFICIAL_TOTAL_SHARES } = await import('./domain/chorkiMembers');
        const officialMembers = buildOfficialMembers(OFFICIAL_START_ISO, samityState.config.address);
        if (!isDemoMode) {
          try {
            await importOfficialMembersToFirestore(
              officialMembers,
              OFFICIAL_START_ISO,
              samityState.config
            );
          } catch (err) {
            notify(parseFriendlyError(err), 'err');
            return;
          }
        }
        setSamityState((prev) => ({
          ...prev,
          config: { ...prev.config, startIso: OFFICIAL_START_ISO },
          members: officialMembers,
        }));
        setSelectedFridayIso(OFFICIAL_START_ISO);
        logAuditInBackground(
          'মূল তালিকা লোড',
          `২০/১১/২০২৬ থেকে শুরু — ১০২ জন সদস্য (${toBnDigits(OFFICIAL_TOTAL_SHARES)} শেয়ার)`
        );
        notify('১০২ জন সদস্য ও শুরুর তারিখ ২০/১১/২০২৬ সফলভাবে সংরক্ষিত হয়েছে!');
      },
    });
  };

  // ==================== RENDER GATES ====================

  if (!authReady && !isDemoMode) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <img
            src="/chorki-logo.png"
            alt="চরকী সঞ্চয় সমিতি"
            width={48}
            height={48}
            decoding="async"
            className="w-12 h-12 rounded-full mx-auto bg-white border border-[#dde5df] p-0.5"
          />
          <p className="text-sm font-semibold text-[#0e5a36]">লোড হচ্ছে...</p>
        </div>
      </div>
    );
  }

  // Real Read-Only Customer/Member Portal
  if (!isDemoMode && access?.role === 'member' && portalData) {
    return (
      <>
        <Suspense fallback={<ViewFallback />}>
          <MemberPortalView
            config={portalData.config}
            member={portalData.member}
            entries={portalData.entries}
            onExit={handleSignOut}
          />
        </Suspense>
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  // Demo Mode previewing Customer/Member Portal
  if (isDemoMode && demoMemberPreview && samityState.members[0]) {
    const sampleMember = samityState.members[0];
    return (
      <>
        <Suspense fallback={<ViewFallback />}>
          <MemberPortalView
            config={samityState.config}
            member={sampleMember}
            entries={samityState.entriesByMember[memberDocId(sampleMember.id)] || {}}
            isDemoPreview
            onExit={() => setDemoMemberPreview(false)}
          />
        </Suspense>
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  // Unauthenticated or unassigned user -> Clean Sign-In Screen
  if (!isDemoMode && (!access || access.role === 'none')) {
    return (
      <>
        <SignInView
          busy={authBusy}
          errorMessage={authError}
          noticeMessage={authNotice}
          unassignedLabel={access?.role === 'none' ? (access.loginLabel || access.email) : null}
          onGoogleSignIn={handleGoogleSignIn}
          onPasswordSignIn={handlePasswordSignIn}
          onPasswordSignUp={handlePasswordSignUp}
          onPasswordReset={handlePasswordReset}
          onRefreshAccess={handleRefreshAccess}
          onSignOut={handleSignOut}
        />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  return (
    <>
      <Suspense fallback={<ViewFallback />}>
        <AppShell
          config={samityState.config}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          userRole={isDemoMode ? 'admin' : access?.role || 'officer'}
          userDisplayName={isDemoMode ? 'পরিচালক (ডেমো)' : access?.displayName || 'ব্যবহারকারী'}
          userSubtitle={isDemoMode ? 'লোকাল প্রিভিউ' : access?.officerRole || access?.email || ''}
          isDemo={isDemoMode}
          onSignOut={handleSignOut}
          onToggleDemoMemberPreview={isDemoMode ? () => setDemoMemberPreview(true) : undefined}
        >
          <Suspense fallback={<ViewFallback />}>
            {activeTab === 'dashboard' && (
              <DashboardView
                state={samityState}
                selectedFridayIso={selectedFridayIso}
                onSelectFriday={setSelectedFridayIso}
                onNavigate={setActiveTab}
                onQuickAddMember={() => {
                  setQuickAddMemberTrigger(true);
                  setActiveTab('members');
                }}
                onLoadOfficialMembers={handleLoadOfficialMembers}
                onNotify={notify}
              />
            )}

            {activeTab === 'collection' && (
              <CollectionView
                state={samityState}
                selectedFridayIso={selectedFridayIso}
                onSelectFriday={setSelectedFridayIso}
                collectorName={collectorName}
                onSaveEntry={handleSaveEntry}
                onDeleteEntry={handleDeleteEntry}
                onBatchSaveEntries={handleBatchSaveEntries}
                onRequestConfirm={setConfirmOpts}
                onNotify={notify}
              />
            )}

            {activeTab === 'members' && (
              <MembersView
                state={samityState}
                isAdmin={effectiveIsAdmin}
                initialAddModalOpen={quickAddMemberTrigger}
                onClearInitialAddModal={() => setQuickAddMemberTrigger(false)}
                onSaveMember={handleSaveMember}
                onDeleteMember={handleDeleteMember}
                onBulkAddMembers={handleBulkAddMembers}
                onRequestConfirm={setConfirmOpts}
                onNotify={notify}
              />
            )}

            {activeTab === 'khotiyan' && (
              <KhotiyanView
                state={samityState}
                selectedFridayIso={selectedFridayIso}
                onSelectFriday={setSelectedFridayIso}
                onNotify={notify}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                state={samityState}
                isAdmin={effectiveIsAdmin}
                isDemo={isDemoMode}
                collectorName={collectorName}
                onSaveConfig={handleSaveConfig}
                onSaveOfficer={handleSaveOfficer}
                onDeleteOfficer={handleDeleteOfficer}
                onSaveCashEntry={handleSaveCashEntry}
                onDeleteCashEntry={handleDeleteCashEntry}
                onImportBackup={handleImportBackup}
                onLoadOfficialMembers={handleLoadOfficialMembers}
                onRequestConfirm={setConfirmOpts}
                onNotify={notify}
              />
            )}
          </Suspense>
        </AppShell>
      </Suspense>

      <ConfirmDialog options={confirmOpts} onClose={() => setConfirmOpts(null)} />
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ChorkiApp />
    </ErrorBoundary>
  );
}
