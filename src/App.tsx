import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { OfflineIndicator } from './components/OfflineIndicator';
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
  NoticeRecord,
  OfficerRecord,
  SamityConfig,
  SamityState,
  WeekClosingRecord,
  WeeklyEntryRecord,
} from './domain/types';
import {
  isWeeklyEntryEmpty,
  latestFridayIso,
  memberDocId,
  normalizeLoginIdentifier,
  parseLegacyBackupJson,
  PHONE_AUTH_DOMAIN,
  toBnDigits,
} from './domain/samityMath';
import { auth, clearDriveAccessToken, googleProvider } from './firebase/config';
import {
  addAuditLogDoc,
  batchSaveShareChangesToFirestore,
  batchSaveWeeklyEntries,
  bulkAddMembersToFirestore,
  createLocalId,
  deleteCashEntryDoc,
  deleteMemberDoc,
  deleteNoticeDoc,
  deleteOfficerDoc,
  deleteWeeklyEntryDoc,
  importBackupToFirestore,
  importOfficialMembersToFirestore,
  loadMemberPortalData,
  loadMemberPortalDataFromCache,
  loadNoticesForMember,
  loadStaffSamityState,
  loadStaffSamityStateFromCache,
  ResolvedUserAccess,
  resolveUserAccess,
  saveConfigDoc,
  saveWeekClosingDoc,
  saveWeeklyEntryDoc,
  submitAccessRequest,
  upsertCashEntryDoc,
  upsertMemberDoc,
  upsertNoticeDoc,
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
const LoansDividendView = lazy(() => import('./components/LoansDividendView').then((m) => ({ default: m.LoansDividendView })));
const KhotiyanView = lazy(() => import('./components/KhotiyanView').then((m) => ({ default: m.KhotiyanView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const MemberPortalView = lazy(() => import('./components/MemberPortalView').then((m) => ({ default: m.MemberPortalView })));

const OFFICIAL_START_ISO = '2026-11-20';
const DEMO_STORAGE_KEY = 'chorki_demo_state_v2';
const UI_PREFS_KEY = 'chorki_ui_prefs_v1';
const LAST_BACKUP_KEY = 'chorki_last_backup_at_ms';
const VALID_NAV_TABS: NavTab[] = ['dashboard', 'collection', 'members', 'finance', 'khotiyan', 'settings'];

function loadUiPrefs(): { activeTab: NavTab; selectedFridayIso: string } {
  try {
    const raw = localStorage.getItem(UI_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { activeTab?: string; selectedFridayIso?: string };
      const tab = VALID_NAV_TABS.includes(parsed.activeTab as NavTab)
        ? (parsed.activeTab as NavTab)
        : 'dashboard';
      const fri =
        typeof parsed.selectedFridayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.selectedFridayIso)
          ? parsed.selectedFridayIso
          : OFFICIAL_START_ISO;
      return { activeTab: tab, selectedFridayIso: fri };
    }
  } catch {
    // Ignore storage read errors
  }
  return { activeTab: 'dashboard', selectedFridayIso: OFFICIAL_START_ISO };
}

function saveUiPrefs(activeTab: NavTab, selectedFridayIso: string) {
  try {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ activeTab, selectedFridayIso }));
  } catch {
    // Ignore storage write errors
  }
}

function clearUiPrefs() {
  try {
    localStorage.removeItem(UI_PREFS_KEY);
    localStorage.removeItem('chorki_settings_section_v1');
    localStorage.removeItem('chorki_selected_member_v1');
  } catch {
    // Ignore storage errors
  }
}

const EMPTY_SAMITY_STATE: SamityState = {
  config: { ...DEFAULT_CONFIG },
  officers: [],
  members: [],
  entriesByMember: {},
  cashEntries: [],
  auditLogs: [],
  notices: [],
  weekClosings: {},
};

function ViewFallback() {
  return (
    <div className="py-16 text-center text-sm font-medium text-[#4e6075]">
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dataLoaded, setDataLoaded] = useState(false);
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
    notices?: NoticeRecord[];
  } | null>(null);

  const [lastBackupAtMs, setLastBackupAtMs] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem(LAST_BACKUP_KEY);
      if (saved) {
        const n = Number(saved);
        if (Number.isFinite(n) && n > 0) return n;
      }
    } catch {
      // Ignore storage read errors
    }
    return null;
  });

  const handleBackupCompleted = useCallback(() => {
    const now = Date.now();
    setLastBackupAtMs(now);
    try {
      localStorage.setItem(LAST_BACKUP_KEY, String(now));
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const initialPrefs = React.useMemo(() => loadUiPrefs(), []);
  const [activeTab, setActiveTab] = useState<NavTab>(initialPrefs.activeTab);
  const [selectedFridayIso, setSelectedFridayIso] = useState<string>(initialPrefs.selectedFridayIso);
  const [quickAddMemberTrigger, setQuickAddMemberTrigger] = useState(false);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [confirmOpts, setConfirmOpts] = useState<ConfirmOptions | null>(null);

  // Remember current tab and selected Friday across browser reloads
  useEffect(() => {
    saveUiPrefs(activeTab, selectedFridayIso);
  }, [activeTab, selectedFridayIso]);

  const notify = useCallback((message: string, type: ToastType = 'ok') => {
    setToast({ id: Date.now() + Math.random(), message, type });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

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

  // Auth listener with instant parallel cache hydration before silent cloud refresh
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        clearDriveAccessToken();
        setAccess(null);
        setPortalData(null);
        setLoadError(null);
        setDataLoaded(false);
        setAuthReady(true);
        return;
      }

      // Preload shell chunk immediately so authenticated UI appears without waterfall delay
      void import('./components/AppShell');

      setAuthBusy(true);
      setAuthError(null);
      setLoadError(null);
      let showedCache = false;
      try {
        const resolved = await resolveUserAccess(user);
        setAccess(resolved);
        const savedPrefs = loadUiPrefs();

        if (resolved.role === 'admin' || resolved.role === 'officer') {
          setIsDemoMode(false);
          // Paint cached state instantaneously if available, then refresh from cloud
          const cached = await loadStaffSamityStateFromCache();
          if (cached) {
            showedCache = true;
            setSamityState(cached);
            setDataLoaded(true);
            setSelectedFridayIso(
              savedPrefs.selectedFridayIso >= cached.config.startIso
                ? savedPrefs.selectedFridayIso
                : latestFridayIso(cached.config.startIso > latestFridayIso() ? cached.config.startIso : undefined)
            );
            setAuthReady(true);
            setAuthBusy(false);
          }
          const loaded = await loadStaffSamityState();
          setSamityState(loaded);
          setDataLoaded(true);
          setLoadError(null);
          setSelectedFridayIso(
            savedPrefs.selectedFridayIso >= loaded.config.startIso
              ? savedPrefs.selectedFridayIso
              : latestFridayIso(loaded.config.startIso > latestFridayIso() ? loaded.config.startIso : undefined)
          );
        } else if (resolved.role === 'member' && resolved.memberId) {
          setIsDemoMode(false);
          const cachedPortal = await loadMemberPortalDataFromCache(resolved.memberId);
          if (cachedPortal) {
            showedCache = true;
            setPortalData(cachedPortal);
            setDataLoaded(true);
            setAuthReady(true);
            setAuthBusy(false);
          }
          const [pData, pNotices] = await Promise.all([
            loadMemberPortalData(resolved.memberId),
            loadNoticesForMember(),
          ]);
          setPortalData({ ...pData, notices: pNotices });
          setDataLoaded(true);
          setLoadError(null);
        } else {
          setDataLoaded(false);
        }
      } catch (err) {
        const msg = parseFriendlyError(err);
        if (showedCache) {
          // Keep cached workspace visible instead of blocking the screen on transient network errors
          notify(`সর্বশেষ তথ্য সিঙ্ক করা যায়নি (অফলাইন কপি দেখানো হচ্ছে): ${msg}`, 'info');
        } else {
          setLoadError(msg);
          setAuthError(msg);
        }
      } finally {
        setAuthBusy(false);
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [notify]);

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

  const handleSubmitAccessRequest = async (requestedName?: string) => {
    const user = auth.currentUser;
    if (!user || !user.email) {
      setAuthError('অনুগ্রহ করে পুনরায় লগইন করুন।');
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const cleanName = (requestedName ?? user.displayName ?? '').trim();
      if (!cleanName) {
        throw new Error('অনুগ্রহ করে আপনার পূর্ণ নাম লিখুন।');
      }
      const lowerEmail = user.email.toLowerCase();
      const phonePrefix = 'phone.';
      const phoneSuffix = `@${PHONE_AUTH_DOMAIN}`;
      const normalized =
        lowerEmail.startsWith(phonePrefix) && lowerEmail.endsWith(phoneSuffix)
          ? normalizeLoginIdentifier(lowerEmail.slice(phonePrefix.length, -phoneSuffix.length))
          : normalizeLoginIdentifier(lowerEmail);
      await submitAccessRequest(user, normalized, cleanName);
      setAuthNotice('আপনার অনুমোদনের অনুরোধ অ্যাডমিনের কাছে পাঠানো হয়েছে। অনুমোদন হলে পুনরায় যাচাই করুন বাটনে চাপ দিন।');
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
    setLoadError(null);
    try {
      const resolved = await resolveUserAccess(user);
      setAccess(resolved);
      if (resolved.role === 'admin' || resolved.role === 'officer') {
        setIsDemoMode(false);
        const loaded = await loadStaffSamityState();
        setSamityState(loaded);
        setDataLoaded(true);
        setLoadError(null);
        setSelectedFridayIso(latestFridayIso(loaded.config.startIso > latestFridayIso() ? loaded.config.startIso : undefined));
      } else if (resolved.role === 'member' && resolved.memberId) {
        setIsDemoMode(false);
        const [pData, pNotices] = await Promise.all([
          loadMemberPortalData(resolved.memberId),
          loadNoticesForMember(),
        ]);
        setPortalData({ ...pData, notices: pNotices });
        setDataLoaded(true);
        setLoadError(null);
      } else {
        setAuthError('আপনার অনুরোধটি এখনো অনুমোদন করা হয়নি। অ্যাডমিন অনুমোদন করার পর আবার চেষ্টা করুন।');
      }
    } catch (err) {
      const msg = parseFriendlyError(err);
      setLoadError(msg);
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    clearUiPrefs();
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
      setLoadError(null);
      setDataLoaded(false);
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
  ): Promise<boolean> => {
    if (samityState.weekClosings?.[entry.iso]?.locked) {
      notify('এই শুক্রবারের হিসাব লক করা আছে। পরিবর্তনের জন্য আদায় পেজ থেকে সপ্তাহ আনলক করুন।', 'info');
      return false;
    }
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
        return false;
      }
    }

    logAuditInBackground(auditAction, auditDetail);
    return true;
  };

  const handleDeleteEntry = async (member: MemberRecord, iso: string): Promise<boolean> => {
    if (samityState.weekClosings?.[iso]?.locked) {
      notify('এই শুক্রবারের হিসাব লক করা আছে। পরিবর্তনের জন্য আদায় পেজ থেকে সপ্তাহ আনলক করুন।', 'info');
      return false;
    }
    const mid = memberDocId(member.id);
    if (!isDemoMode) {
      try {
        await deleteWeeklyEntryDoc(member.id, iso);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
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
    return true;
  };

  const handleBatchSaveEntries = async (
    items: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ): Promise<boolean> => {
    const lockedIso = items.find((it) => samityState.weekClosings?.[it.entry.iso]?.locked)?.entry.iso;
    if (lockedIso) {
      notify(`${lockedIso} তারিখের হিসাব লক করা আছে। পরিবর্তনের জন্য আগে আনলক করুন।`, 'info');
      return false;
    }
    if (!isDemoMode) {
      try {
        await batchSaveWeeklyEntries(
          items.map((it) => ({ memberIdNum: it.member.id, entry: it.entry }))
        );
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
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
    return true;
  };

  const handleSaveMember = async (
    member: MemberRecord,
    isUpdate: boolean,
    prevLinkedEmail: string,
    auditAction: string,
    auditDetail: string
  ): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await upsertMemberDoc(member, isUpdate, prevLinkedEmail);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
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
    return true;
  };

  const handleDeleteMember = async (member: MemberRecord): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await deleteMemberDoc(member);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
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
    return true;
  };

  const handleBulkAddMembers = async (members: MemberRecord[]): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await bulkAddMembersToFirestore(members);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      members: [...prev.members, ...members].sort((a, b) => a.id - b.id),
    }));
    logAuditInBackground('একাধিক সদস্য যোগ', `${toBnDigits(members.length)} জন সদস্য`);
    return true;
  };

  const handleBatchSaveShareChanges = async (
    memberUpdates: MemberRecord[],
    entryUpdates: { member: MemberRecord; entry: WeeklyEntryRecord }[],
    auditAction: string,
    auditDetail: string
  ): Promise<boolean> => {
    if (memberUpdates.length === 0 && entryUpdates.length === 0) return true;
    if (!isDemoMode) {
      try {
        await batchSaveShareChangesToFirestore(
          memberUpdates,
          entryUpdates.map((it) => ({ memberIdNum: it.member.id, entry: it.entry }))
        );
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => {
      const updatedMap = new Map(memberUpdates.map((m) => [m.id, m]));
      const nextMembers =
        memberUpdates.length > 0
          ? prev.members.map((m) => updatedMap.get(m.id) || m)
          : prev.members;
      const nextEntries = { ...prev.entriesByMember };
      for (const it of entryUpdates) {
        const mid = memberDocId(it.member.id);
        const map = { ...(nextEntries[mid] || {}) };
        if (isWeeklyEntryEmpty(it.entry)) delete map[it.entry.iso];
        else map[it.entry.iso] = { ...it.entry, updatedAtMs: Date.now() };
        nextEntries[mid] = map;
      }
      return { ...prev, members: nextMembers, entriesByMember: nextEntries };
    });
    logAuditInBackground(auditAction, auditDetail);
    return true;
  };

  const handleSaveConfig = async (config: SamityConfig): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await saveConfigDoc(config);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => ({ ...prev, config }));
    logAuditInBackground('নিয়মাবলী পরিবর্তন', `শেয়ার ৳${toBnDigits(config.sharePrice)}, জরিমানা ৳${toBnDigits(config.finePerWeek)}`);
    return true;
  };

  const handleSaveOfficer = async (officer: OfficerRecord, isUpdate: boolean): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await upsertOfficerDoc(officer, isUpdate);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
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
    return true;
  };

  const handleDeleteOfficer = async (email: string): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await deleteOfficerDoc(email);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      officers: prev.officers.filter((o) => o.email.toLowerCase() !== email.toLowerCase()),
    }));
    logAuditInBackground('পরিচালক অপসারণ', email);
    notify('পরিচালকের প্রবেশাধিকার বাতিল হয়েছে।');
    return true;
  };

  const handleSaveCashEntry = async (entry: CashEntryRecord, isUpdate: boolean): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await upsertCashEntryDoc(entry, isUpdate);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      cashEntries: [entry, ...prev.cashEntries.filter((c) => c.id !== entry.id)],
    }));
    logAuditInBackground(entry.type === 'income' ? 'অন্যান্য আয়' : 'খরচ', `${entry.title} — ৳${toBnDigits(entry.amount)}`);
    return true;
  };

  const handleDeleteCashEntry = async (id: string): Promise<boolean> => {
    if (!isDemoMode) {
      try {
        await deleteCashEntryDoc(id);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      cashEntries: prev.cashEntries.filter((c) => c.id !== id),
    }));
    logAuditInBackground('ক্যাশ এন্ট্রি মুছা হয়েছে', id);
    notify('ক্যাশ এন্ট্রি মুছে ফেলা হয়েছে।');
    return true;
  };

  const handleSaveNotice = async (notice: NoticeRecord, isUpdate: boolean): Promise<void> => {
    if (!isDemoMode) {
      try {
        await upsertNoticeDoc(notice, isUpdate);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => {
      const next = [notice, ...(prev.notices || []).filter((n) => n.id !== notice.id)].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.dateIso !== b.dateIso) return b.dateIso.localeCompare(a.dateIso);
        return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
      });
      return { ...prev, notices: next };
    });
    logAuditInBackground(isUpdate ? 'নোটিশ সম্পাদনা' : 'নতুন নোটিশ প্রকাশ', notice.title);
    notify(isUpdate ? 'নোটিশ হালনাগাদ হয়েছে।' : 'নতুন নোটিশ প্রকাশিত হয়েছে।');
  };

  const handleDeleteNotice = async (id: string): Promise<void> => {
    if (!isDemoMode) {
      try {
        await deleteNoticeDoc(id);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      notices: (prev.notices || []).filter((n) => n.id !== id),
    }));
    logAuditInBackground('নোটিশ মুছা হয়েছে', id);
    notify('নোটিশ মুছে ফেলা হয়েছে।');
  };

  const handleSaveWeekClosing = async (closing: WeekClosingRecord, isUpdate: boolean): Promise<boolean> => {
    const existsInState = !!(samityState.weekClosings && samityState.weekClosings[closing.iso]);
    if (!isDemoMode) {
      try {
        await saveWeekClosingDoc(closing, isUpdate || existsInState);
      } catch (err) {
        notify(parseFriendlyError(err), 'err');
        return false;
      }
    }
    setSamityState((prev) => ({
      ...prev,
      weekClosings: {
        ...(prev.weekClosings || {}),
        [closing.iso]: { ...closing },
      },
    }));
    logAuditInBackground(
      closing.locked ? 'সপ্তাহ ক্যাশ ক্লোজিং লক' : 'সপ্তাহ আনলক',
      `${closing.iso} — হিসাব ৳${toBnDigits(closing.expectedCash)}, গোনা ৳${toBnDigits(closing.countedCash)}`
    );
    notify(closing.locked ? 'এই শুক্রবারের ক্যাশ ক্লোজিং সফলভাবে লক করা হয়েছে।' : 'এই শুক্রবারের হিসাব আনলক করা হয়েছে।');
    return true;
  };

  const handleImportBackup = async (parsed: ReturnType<typeof parseLegacyBackupJson>): Promise<boolean> => {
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
        return false;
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
    return true;
  };

  const handleLoadOfficialMembers = () => {
    setConfirmOpts({
      title: '১০২ জন সদস্যের মূল তালিকা লোড করবেন?',
      description: 'সমিতি শুরুর তারিখ ২০/১১/২০২৬ নির্ধারণ করে ১০২ জন সদস্যের মধ্য থেকে শুধু অনুপস্থিত সদস্যদের যুক্ত করা হবে (মোট ৩৮৭টি শেয়ার, খতিয়ান পৃষ্ঠা ২–২০৫)।\n\nআগে থেকে থাকা সদস্যদের ইমেইল, ফোন, অভিভাবক ও শেয়ার-ইতিহাস নিরাপদে অপরিবর্তিত থাকবে।',
      confirmLabel: 'হ্যাঁ, লোড করুন',
      onConfirm: async () => {
        const { buildOfficialMembers, OFFICIAL_TOTAL_SHARES } = await import('./domain/chorkiMembers');
        const officialMembers = buildOfficialMembers(OFFICIAL_START_ISO, samityState.config.address);
        let result = { added: 0, skipped: 0 };
        if (!isDemoMode) {
          try {
            result = await importOfficialMembersToFirestore(
              officialMembers,
              OFFICIAL_START_ISO,
              samityState.config
            );
          } catch (err) {
            notify(parseFriendlyError(err), 'err');
            return;
          }
        } else {
          const existingIds = new Set(samityState.members.map((m) => m.id));
          const addedCount = officialMembers.filter((m) => !existingIds.has(m.id)).length;
          result = { added: addedCount, skipped: officialMembers.length - addedCount };
        }
        setSamityState((prev) => {
          const existingIds = new Set(prev.members.map((m) => m.id));
          const missing = officialMembers.filter((m) => !existingIds.has(m.id));
          return {
            ...prev,
            config: { ...prev.config, startIso: OFFICIAL_START_ISO },
            members: [...prev.members, ...missing].sort((a, b) => a.id - b.id),
          };
        });
        setSelectedFridayIso(OFFICIAL_START_ISO);
        logAuditInBackground(
          'মূল তালিকা লোড',
          `নতুন ${toBnDigits(result.added)} জন যুক্ত, ${toBnDigits(result.skipped)} জন আগেই ছিল (${toBnDigits(OFFICIAL_TOTAL_SHARES)} শেয়ার)`
        );
        notify(
          `১০২ জন সদস্যের মধ্যে ${toBnDigits(result.added)} জন নতুন যুক্ত হয়েছে (${toBnDigits(result.skipped)} জন আগেই ছিল, তাদের তথ্য সুরক্ষিত রাখা হয়েছে)।`
        );
      },
    });
  };

  // ==================== RENDER GATES ====================

  if (!authReady && !isDemoMode) {
    return (
      <div className="min-h-screen bg-[#f4f6f9] flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <img
            src="/chorki-logo.png"
            alt="চরকী সঞ্চয় সমিতি"
            width={48}
            height={48}
            decoding="async"
            className="w-12 h-12 rounded-full mx-auto bg-white border border-[#dde3ec] p-0.5"
          />
          <p className="text-sm font-semibold text-[#0f766e]">লোড হচ্ছে...</p>
        </div>
      </div>
    );
  }

  // Real Read-Only Customer/Member Portal
  if (!isDemoMode && access?.role === 'member') {
    if (loadError && !portalData) {
      return (
        <div className="min-h-screen bg-[#f4f6f9] flex items-center justify-center p-5">
          <div className="w-full max-w-md bg-white border border-[#dde3ec] rounded-2xl p-6 text-center space-y-4">
            <h2 className="text-lg font-bold text-[#991b1b]">পাসবই লোড করা যায়নি</h2>
            <p className="text-sm text-[#4e6075] leading-relaxed">{loadError}</p>
            <div className="flex gap-2.5 justify-center">
              <button
                type="button"
                disabled={authBusy}
                onClick={handleRefreshAccess}
                className="px-4 py-2.5 rounded-xl bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744] disabled:opacity-60"
              >
                {authBusy ? 'চেষ্টা হচ্ছে...' : 'পুনরায় চেষ্টা করুন'}
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="px-4 py-2.5 rounded-xl border border-[#cbd5e1] bg-white text-sm font-semibold text-[#111e2e] hover:bg-[#f4f6f9]"
              >
                বের হন
              </button>
            </div>
          </div>
          <ToastBanner toast={toast} onDismiss={dismissToast} />
        </div>
      );
    }

    if (!portalData) {
      return (
        <div className="min-h-screen bg-[#f4f6f9] flex items-center justify-center p-4">
          <p className="text-sm font-semibold text-[#0f766e]">আপনার পাসবই লোড হচ্ছে...</p>
          <ToastBanner toast={toast} onDismiss={dismissToast} />
        </div>
      );
    }

    return (
      <>
        <Suspense fallback={<ViewFallback />}>
          <MemberPortalView
            config={portalData.config}
            member={portalData.member}
            entries={portalData.entries}
            notices={portalData.notices || []}
            onExit={handleSignOut}
          />
        </Suspense>
        <ToastBanner toast={toast} onDismiss={dismissToast} />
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
            notices={samityState.notices || []}
            isDemoPreview
            onExit={() => setDemoMemberPreview(false)}
          />
        </Suspense>
        <ToastBanner toast={toast} onDismiss={dismissToast} />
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
          defaultRequestName={access?.displayName || auth.currentUser?.displayName || ''}
          onGoogleSignIn={handleGoogleSignIn}
          onPasswordSignIn={handlePasswordSignIn}
          onPasswordSignUp={handlePasswordSignUp}
          onPasswordReset={handlePasswordReset}
          onRefreshAccess={handleRefreshAccess}
          onSubmitAccessRequest={handleSubmitAccessRequest}
          onSignOut={handleSignOut}
        />
        <ToastBanner toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  // CRITICAL: Never open an empty staff shell if cloud loading failed (prevents destructive re-import!)
  if (!isDemoMode && (loadError || !dataLoaded)) {
    return (
      <div className="min-h-screen bg-[#f4f6f9] flex items-center justify-center p-5">
        <div className="w-full max-w-md bg-white border border-[#dde3ec] rounded-2xl p-6 text-center space-y-4">
          <img
            src="/chorki-logo.png"
            alt="চরকী সঞ্চয় সমিতি"
            width={48}
            height={48}
            decoding="async"
            className="w-12 h-12 rounded-full mx-auto bg-white border border-[#dde3ec] p-0.5"
          />
          {loadError ? (
            <>
              <h2 className="text-lg font-bold text-[#991b1b]">ডাটাবেজ থেকে তথ্য লোড করা যায়নি</h2>
              <p className="text-sm text-[#4e6075] leading-relaxed">{loadError}</p>
              <p className="text-xs text-[#64748b]">
                আপনার আসল হিসাব নিরাপদ রাখতে ফাঁকা অ্যাপ খোলা হয়নি। ইন্টারনেট সংযোগ দেখে পুনরায় চেষ্টা করুন।
              </p>
              <div className="flex gap-2.5 justify-center pt-1">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleRefreshAccess}
                  className="px-4 py-2.5 rounded-xl bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744] disabled:opacity-60"
                >
                  {authBusy ? 'চেষ্টা হচ্ছে...' : 'পুনরায় চেষ্টা করুন'}
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-4 py-2.5 rounded-xl border border-[#cbd5e1] bg-white text-sm font-semibold text-[#111e2e] hover:bg-[#f4f6f9]"
                >
                  বের হন
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm font-semibold text-[#0f766e]">সমিতির তথ্য লোড হচ্ছে...</p>
          )}
        </div>
        <ToastBanner toast={toast} onDismiss={dismissToast} />
      </div>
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
                lastBackupAtMs={lastBackupAtMs}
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
                isAdmin={effectiveIsAdmin}
                onSaveEntry={handleSaveEntry}
                onDeleteEntry={handleDeleteEntry}
                onBatchSaveEntries={handleBatchSaveEntries}
                onBatchSaveShareChanges={handleBatchSaveShareChanges}
                onSaveWeekClosing={handleSaveWeekClosing}
                onSaveConfig={handleSaveConfig}
                onRequestConfirm={setConfirmOpts}
                onNotify={notify}
              />
            )}

            {activeTab === 'members' && (
              <MembersView
                state={samityState}
                isAdmin={effectiveIsAdmin}
                selectedFridayIso={selectedFridayIso}
                collectorName={collectorName}
                initialAddModalOpen={quickAddMemberTrigger}
                onClearInitialAddModal={() => setQuickAddMemberTrigger(false)}
                onSaveMember={handleSaveMember}
                onDeleteMember={handleDeleteMember}
                onBulkAddMembers={handleBulkAddMembers}
                onBatchSaveShareChanges={handleBatchSaveShareChanges}
                onBatchSaveEntries={handleBatchSaveEntries}
                onSaveEntry={handleSaveEntry}
                onRequestConfirm={setConfirmOpts}
                onNotify={notify}
              />
            )}

            {activeTab === 'finance' && (
              <LoansDividendView
                state={samityState}
                selectedFridayIso={selectedFridayIso}
                onOpenMemberPassbook={(memberId) => {
                  try {
                    localStorage.setItem('chorki_selected_member_v1', String(memberId));
                  } catch {
                    // Ignore storage errors
                  }
                  setActiveTab('members');
                }}
                onOpenKhotiyan={() => setActiveTab('khotiyan')}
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
                onSaveNotice={handleSaveNotice}
                onDeleteNotice={handleDeleteNotice}
                onImportBackup={handleImportBackup}
                onBackupCompleted={handleBackupCompleted}
                onLoadOfficialMembers={handleLoadOfficialMembers}
                onRequestConfirm={setConfirmOpts}
                onNotify={notify}
              />
            )}
          </Suspense>
        </AppShell>
      </Suspense>

      <ConfirmDialog options={confirmOpts} onClose={() => setConfirmOpts(null)} />
      <ToastBanner toast={toast} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ChorkiApp />
      <OfflineIndicator />
    </ErrorBoundary>
  );
}
