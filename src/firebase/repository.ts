import { User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AccessRequestRecord,
  AuditLogRecord,
  BOOTSTRAPPED_ADMIN_EMAIL,
  CashEntryRecord,
  DEFAULT_CONFIG,
  MemberRecord,
  OfficerRecord,
  OfficerRole,
  SamityConfig,
  SamityState,
  SCHEMA_LIMITS,
  UidAccessRecord,
  UserAccessRole,
  WeeklyEntryRecord,
} from '../domain/types';
import { emailToKey, isValidIso, memberDocId, NormalizedLoginId, PHONE_AUTH_DOMAIN, round2 } from '../domain/samityMath';
import { auth, db } from './config';
import { handleFirestoreError, OperationType } from './errors';

export interface ResolvedUserAccess {
  role: UserAccessRole;
  displayName: string;
  email: string;
  loginLabel: string;
  officerRole?: OfficerRole;
  memberId?: string;
  memberName?: string;
  authMethod?: 'google' | 'password';
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.slice(0, 64);
}

function toTimestampMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = Number((val as { seconds: number }).seconds);
    if (Number.isFinite(s)) return s * 1000;
  }
  return Date.now();
}

function sanitizeWeeklyEntryPayload(entry: WeeklyEntryRecord, uid: string) {
  return {
    iso: entry.iso,
    savings: round2(Math.max(0, entry.savings || 0)),
    withdraw: round2(Math.max(0, entry.withdraw || 0)),
    loanOut: round2(Math.max(0, entry.loanOut || 0)),
    loanIn: round2(Math.max(0, entry.loanIn || 0)),
    charge: round2(Math.max(0, entry.charge || 0)),
    fine: round2(Math.max(0, entry.fine || 0)),
    fineWaived: !!entry.fineWaived,
    waivedAmount: round2(Math.max(0, entry.waivedAmount || 0)),
    waiveNote: String(entry.waiveNote || '').trim().slice(0, SCHEMA_LIMITS.WAIVE_NOTE_MAX),
    paid: !!entry.paid,
    covers: Array.isArray(entry.covers)
      ? entry.covers.filter(isValidIso).slice(0, SCHEMA_LIMITS.COVERS_MAX)
      : [],
    collector: String(entry.collector || '').trim().slice(0, 80),
    note: String(entry.note || '').trim().slice(0, SCHEMA_LIMITS.NOTE_MAX),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
}

function sanitizeShareHistory(member: MemberRecord) {
  const list = Array.isArray(member.shareHistory) && member.shareHistory.length > 0
    ? member.shareHistory
    : [{ effectiveFrom: member.joinedIso || DEFAULT_CONFIG.startIso, shares: member.currentShares || 1, note: 'প্রাথমিক শেয়ার' }];
  return list.slice(-SCHEMA_LIMITS.SHARE_HISTORY_MAX).map((h) => ({
    effectiveFrom: h.effectiveFrom,
    shares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(h.shares || 1))),
    note: String(h.note || '').trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
  }));
}

function formatDisplayLoginId(authEmail: string): string {
  const lower = (authEmail || '').trim().toLowerCase();
  const phonePrefix = 'phone.';
  const phoneSuffix = `@${PHONE_AUTH_DOMAIN}`;
  if (lower.startsWith(phonePrefix) && lower.endsWith(phoneSuffix)) {
    return lower.slice(phonePrefix.length, -phoneSuffix.length);
  }
  return lower;
}

/**
 * Determine whether the signed-in user (Google OR Mobile/Email Password) is
 * Admin, an Officer, a linked read-only Member/Customer, or pending approval.
 * All lookups run IN PARALLEL for instant sign-in.
 */
export async function resolveUserAccess(user: User): Promise<ResolvedUserAccess> {
  const email = (user.email || '').trim().toLowerCase();
  const loginLabel = formatDisplayLoginId(email);
  const baseName = (user.displayName || loginLabel.split('@')[0] || 'ব্যবহারকারী').slice(0, 80);
  const isPasswordUser = user.providerData.some((p) => p.providerId === 'password');
  const authMethod: 'google' | 'password' = isPasswordUser && !user.providerData.some((p) => p.providerId === 'google.com')
    ? 'password'
    : 'google';

  // Admin strictly requires verified email (prevents unverified password spoofing)
  if (email && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return {
      role: 'admin',
      displayName: baseName,
      email,
      loginLabel,
      officerRole: 'সভাপতি',
      authMethod,
    };
  }

  const key = email ? emailToKey(email) : '';

  const [uidAccessSnap, officerSnap, portalSnap] = await Promise.all([
    getDoc(doc(db, 'uidAccess', user.uid)).catch((err) => {
      console.warn('uidAccess lookup skipped:', err instanceof Error ? err.message : err);
      return null;
    }),
    user.emailVerified && key
      ? getDoc(doc(db, 'officers', key)).catch((err) => {
          console.warn('Officer lookup skipped:', err instanceof Error ? err.message : err);
          return null;
        })
      : Promise.resolve(null),
    user.emailVerified && key
      ? getDoc(doc(db, 'memberPortal', key)).catch((err) => {
          console.warn('Member portal lookup skipped:', err instanceof Error ? err.message : err);
          return null;
        })
      : Promise.resolve(null),
  ]);

  // 1. UID-bound grant (works for mobile/password & email/password approved by Admin/Staff)
  if (uidAccessSnap && uidAccessSnap.exists()) {
    const d = uidAccessSnap.data() as Partial<UidAccessRecord>;
    if (d.active === true) {
      if (d.role === 'officer') {
        return {
          role: 'officer',
          displayName: d.displayName || baseName,
          email,
          loginLabel: d.loginId || loginLabel,
          officerRole: (d.officerRole as OfficerRole) || 'ক্যাশিয়ার',
          authMethod,
        };
      }
      if (d.role === 'member' && d.memberId) {
        return {
          role: 'member',
          displayName: d.memberName || d.displayName || baseName,
          email,
          loginLabel: d.loginId || loginLabel,
          memberId: d.memberId,
          memberName: d.memberName || d.displayName || baseName,
          authMethod,
        };
      }
    }
  }

  // 2. Verified Google officer
  if (officerSnap && officerSnap.exists()) {
    const data = officerSnap.data() as Partial<OfficerRecord>;
    if (data.active === true) {
      return {
        role: 'officer',
        displayName: data.name || baseName,
        email,
        loginLabel,
        officerRole: (data.role as OfficerRole) || 'ক্যাশিয়ার',
        authMethod,
      };
    }
  }

  // 3. Verified Google customer/member read-only passbook
  if (portalSnap && portalSnap.exists()) {
    const data = portalSnap.data() as {
      active?: boolean;
      memberId?: string;
      memberName?: string;
    };
    if (data.active === true && data.memberId) {
      return {
        role: 'member',
        displayName: data.memberName || baseName,
        email,
        loginLabel,
        memberId: data.memberId,
        memberName: data.memberName || baseName,
        authMethod,
      };
    }
  }

  return { role: 'none', displayName: baseName, email, loginLabel, authMethod };
}

function parseConfigSnap(cfgRes: Awaited<ReturnType<typeof getDoc>> | null): SamityConfig {
  let config: SamityConfig = { ...DEFAULT_CONFIG };
  if (cfgRes && cfgRes.exists()) {
    const d = cfgRes.data() as Record<string, unknown>;
    config = {
      name: String(d.name || DEFAULT_CONFIG.name),
      address: String(d.address || DEFAULT_CONFIG.address),
      established: String(d.established || DEFAULT_CONFIG.established),
      sharePrice: Number(d.sharePrice) || DEFAULT_CONFIG.sharePrice,
      maxShares: Number(d.maxShares) || DEFAULT_CONFIG.maxShares,
      finePerWeek: Number(d.finePerWeek ?? DEFAULT_CONFIG.finePerWeek),
      chargePerThousand: Number(d.chargePerThousand ?? DEFAULT_CONFIG.chargePerThousand),
      startIso: isValidIso(d.startIso) ? d.startIso : DEFAULT_CONFIG.startIso,
    };
  }
  return config;
}

function parseStaffSnapshots(
  cfgRes: Awaited<ReturnType<typeof getDoc>> | null,
  offRes: Awaited<ReturnType<typeof getDocs>> | null,
  memRes: Awaited<ReturnType<typeof getDocs>> | null,
  entriesRes: Awaited<ReturnType<typeof getDocs>> | null,
  expRes: Awaited<ReturnType<typeof getDocs>> | null,
  logRes: Awaited<ReturnType<typeof getDocs>> | null
): SamityState {
  const config = parseConfigSnap(cfgRes);

  const officers: OfficerRecord[] = [];
  if (offRes) {
    offRes.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      if (d.email && typeof d.active === 'boolean') {
        officers.push({
          email: String(d.email).toLowerCase(),
          name: String(d.name || ''),
          role: (d.role as OfficerRole) || 'ক্যাশিয়ার',
          active: d.active,
        });
      }
    });
  }

  const members: MemberRecord[] = [];
  if (memRes) {
    memRes.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const id = Number(d.id);
      if (!(id > 0)) return;
      members.push({
        id,
        code: String(d.code || String(id).padStart(2, '0')),
        name: String(d.name || ''),
        guardian: String(d.guardian || ''),
        phone: String(d.phone || ''),
        address: String(d.address || ''),
        linkedEmail: String(d.linkedEmail || '').toLowerCase(),
        joinedIso: isValidIso(d.joinedIso) ? d.joinedIso : config.startIso,
        currentShares: Number(d.currentShares) || 1,
        shareHistory: Array.isArray(d.shareHistory) && d.shareHistory.length > 0
          ? d.shareHistory as MemberRecord['shareHistory']
          : [{ effectiveFrom: config.startIso, shares: Number(d.currentShares) || 1, note: 'প্রাথমিক শেয়ার' }],
        inactive: !!d.inactive,
      });
    });
    members.sort((a, b) => a.id - b.id);
  }

  const entriesByMember: Record<string, Record<string, WeeklyEntryRecord>> = {};
  if (entriesRes) {
    entriesRes.forEach((eDoc) => {
      const parentMemberDoc = eDoc.ref.parent.parent;
      if (!parentMemberDoc) return;
      const mid = parentMemberDoc.id;
      const d = eDoc.data() as Record<string, unknown>;
      const iso = isValidIso(d.iso) ? d.iso : eDoc.id;
      if (!isValidIso(iso)) return;
      if (!entriesByMember[mid]) entriesByMember[mid] = {};
      entriesByMember[mid][iso] = {
        iso,
        savings: Number(d.savings) || 0,
        withdraw: Number(d.withdraw) || 0,
        loanOut: Number(d.loanOut) || 0,
        loanIn: Number(d.loanIn) || 0,
        charge: Number(d.charge) || 0,
        fine: Number(d.fine) || 0,
        fineWaived: !!d.fineWaived,
        waivedAmount: Number(d.waivedAmount) || 0,
        waiveNote: String(d.waiveNote || ''),
        paid: !!d.paid,
        covers: Array.isArray(d.covers) ? (d.covers as unknown[]).filter(isValidIso) : [],
        collector: String(d.collector || ''),
        note: String(d.note || ''),
        updatedAtMs: toTimestampMs(d.updatedAt),
      };
    });
  }

  const cashEntries: CashEntryRecord[] = [];
  if (expRes) {
    expRes.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      cashEntries.push({
        id: String(d.id || docSnap.id),
        type: d.type === 'income' ? 'income' : 'expense',
        title: String(d.title || ''),
        amount: Number(d.amount) || 0,
        dateIso: isValidIso(d.dateIso) ? d.dateIso : config.startIso,
        collector: String(d.collector || ''),
        note: String(d.note || ''),
      });
    });
    cashEntries.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  }

  const auditLogs: AuditLogRecord[] = [];
  if (logRes) {
    logRes.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      auditLogs.push({
        id: String(d.id || docSnap.id),
        who: String(d.who || ''),
        whoEmail: String(d.whoEmail || ''),
        action: String(d.action || ''),
        detail: String(d.detail || ''),
        createdAtMs: toTimestampMs(d.createdAt),
      });
    });
    auditLogs.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  return { config, officers, members, entriesByMember, cashEntries, auditLogs };
}

/**
 * Fast cache-only read from Firestore IndexedDB so returning staff see the dashboard
 * instantaneously before live cloud data finishes refreshing.
 */
export async function loadStaffSamityStateFromCache(): Promise<SamityState | null> {
  try {
    const [cfgRes, offRes, memRes, entriesRes, expRes, logRes] = await Promise.all([
      getDocFromCache(doc(db, 'samity', 'config')).catch(() => null),
      getDocsFromCache(query(collection(db, 'officers'), limit(50))).catch(() => null),
      getDocsFromCache(query(collection(db, 'members'), limit(300))).catch(() => null),
      getDocsFromCache(query(collectionGroup(db, 'entries'), limit(5000))).catch(() => null),
      getDocsFromCache(query(collection(db, 'expenses'), limit(300))).catch(() => null),
      getDocsFromCache(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80))).catch(() => null),
    ]);
    if (!memRes || memRes.empty) return null;
    return parseStaffSnapshots(cfgRes, offRes, memRes, entriesRes, expRes, logRes);
  } catch {
    return null;
  }
}

/**
 * Load full cooperative state for Admin / Officers in ONE parallel round-trip
 * using collectionGroup('entries') instead of 102 sequential subcollection queries.
 */
export async function loadStaffSamityState(): Promise<SamityState> {
  const [cfgRes, offRes, memRes, entriesRes, expRes, logRes] = await Promise.all([
    getDoc(doc(db, 'samity', 'config')).catch((err) => {
      handleFirestoreError(err, OperationType.GET, 'samity/config');
      return null;
    }),
    getDocs(query(collection(db, 'officers'), limit(50))).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, 'officers');
      return null;
    }),
    getDocs(query(collection(db, 'members'), limit(300))).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, 'members');
      return null;
    }),
    getDocs(query(collectionGroup(db, 'entries'), limit(5000))).catch((err) => {
      console.warn('collectionGroup entries failed, falling back skipped:', err instanceof Error ? err.message : err);
      return null;
    }),
    getDocs(query(collection(db, 'expenses'), limit(300))).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, 'expenses');
      return null;
    }),
    getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80))).catch(async () => {
      return getDocs(query(collection(db, 'auditLogs'), where('action', '!=', ''), limit(80))).catch((innerErr) => {
        handleFirestoreError(innerErr, OperationType.LIST, 'auditLogs');
        return null;
      });
    }),
  ]);

  return parseStaffSnapshots(cfgRes, offRes, memRes, entriesRes, expRes, logRes);
}

/** Fast cache-only read for a linked member so their passbook opens instantly */
export async function loadMemberPortalDataFromCache(memberId: string): Promise<{
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
} | null> {
  try {
    const [cfgSnap, memSnap, entriesSnap] = await Promise.all([
      getDocFromCache(doc(db, 'samity', 'config')).catch(() => null),
      getDocFromCache(doc(db, 'members', memberId)).catch(() => null),
      getDocsFromCache(query(collection(db, 'members', memberId, 'entries'), limit(250))).catch(() => null),
    ]);
    if (!memSnap || !memSnap.exists()) return null;
    return parseMemberPortalSnapshots(cfgSnap, memSnap, entriesSnap);
  } catch {
    return null;
  }
}

function parseMemberPortalSnapshots(
  cfgSnap: Awaited<ReturnType<typeof getDoc>> | null,
  memSnap: Awaited<ReturnType<typeof getDoc>>,
  entriesSnap: Awaited<ReturnType<typeof getDocs>> | null
): {
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
} {
  const config = parseConfigSnap(cfgSnap);
  const md = memSnap.data() as Record<string, unknown>;
  const id = Number(md.id);
  const member: MemberRecord = {
    id,
    code: String(md.code || String(id).padStart(2, '0')),
    name: String(md.name || ''),
    guardian: String(md.guardian || ''),
    phone: String(md.phone || ''),
    address: String(md.address || ''),
    linkedEmail: String(md.linkedEmail || '').toLowerCase(),
    joinedIso: isValidIso(md.joinedIso) ? md.joinedIso : config.startIso,
    currentShares: Number(md.currentShares) || 1,
    shareHistory: Array.isArray(md.shareHistory) && md.shareHistory.length > 0
      ? md.shareHistory as MemberRecord['shareHistory']
      : [{ effectiveFrom: config.startIso, shares: Number(md.currentShares) || 1, note: 'প্রাথমিক শেয়ার' }],
    inactive: !!md.inactive,
  };

  const entries: Record<string, WeeklyEntryRecord> = {};
  if (entriesSnap) {
    entriesSnap.forEach((eDoc) => {
      const d = eDoc.data() as Record<string, unknown>;
      const iso = isValidIso(d.iso) ? d.iso : eDoc.id;
      if (!isValidIso(iso)) return;
      entries[iso] = {
        iso,
        savings: Number(d.savings) || 0,
        withdraw: Number(d.withdraw) || 0,
        loanOut: Number(d.loanOut) || 0,
        loanIn: Number(d.loanIn) || 0,
        charge: Number(d.charge) || 0,
        fine: Number(d.fine) || 0,
        fineWaived: !!d.fineWaived,
        waivedAmount: Number(d.waivedAmount) || 0,
        waiveNote: String(d.waiveNote || ''),
        paid: !!d.paid,
        covers: Array.isArray(d.covers) ? (d.covers as unknown[]).filter(isValidIso) : [],
        collector: String(d.collector || ''),
        note: String(d.note || ''),
        updatedAtMs: toTimestampMs(d.updatedAt),
      };
    });
  }

  return { config, member, entries };
}

/** Strictly isolated read-only load for a linked customer/member (parallelized) */
export async function loadMemberPortalData(memberId: string): Promise<{
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
}> {
  const [cfgSnap, memSnap, entriesSnap] = await Promise.all([
    getDoc(doc(db, 'samity', 'config')).catch((err) => {
      handleFirestoreError(err, OperationType.GET, 'samity/config');
      return null;
    }),
    getDoc(doc(db, 'members', memberId)).catch((err) => {
      handleFirestoreError(err, OperationType.GET, `members/${memberId}`);
      return null;
    }),
    getDocs(query(collection(db, 'members', memberId, 'entries'), limit(250))).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, `members/${memberId}/entries`);
      return null;
    }),
  ]);

  if (!memSnap || !memSnap.exists()) {
    throw new Error('আপনার সদস্য হিসাবটি পাওয়া যায়নি।');
  }
  return parseMemberPortalSnapshots(cfgSnap, memSnap, entriesSnap);
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('লগইন সেশন শেষ হয়েছে। পুনরায় সাইন-ইন করুন।');
  return uid;
}

export async function saveConfigDoc(config: SamityConfig): Promise<void> {
  const uid = requireUid();
  const payload = {
    name: config.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
    address: config.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
    established: config.established.trim().slice(0, 40),
    sharePrice: Math.max(10, Math.min(100000, round2(config.sharePrice))),
    maxShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(config.maxShares))),
    finePerWeek: Math.max(0, round2(config.finePerWeek)),
    chargePerThousand: Math.max(0, round2(config.chargePerThousand)),
    startIso: isValidIso(config.startIso) ? config.startIso : DEFAULT_CONFIG.startIso,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
  try {
    await setDoc(doc(db, 'samity', 'config'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'samity/config');
  }
}

export async function upsertOfficerDoc(officer: OfficerRecord, isUpdate: boolean): Promise<void> {
  const uid = requireUid();
  const email = officer.email.trim().toLowerCase();
  const key = emailToKey(email);
  const ref = doc(db, 'officers', key);
  try {
    if (isUpdate) {
      await updateDoc(ref, {
        name: officer.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        role: officer.role,
        active: !!officer.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        email,
        name: officer.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        role: officer.role,
        active: !!officer.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `officers/${key}`);
  }
}

export async function deleteOfficerDoc(email: string): Promise<void> {
  const key = emailToKey(email);
  try {
    await deleteDoc(doc(db, 'officers', key));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `officers/${key}`);
  }
}

export async function upsertMemberDoc(
  member: MemberRecord,
  isUpdate: boolean,
  previousLinkedEmail = ''
): Promise<void> {
  const uid = requireUid();
  const mid = memberDocId(member.id);
  const ref = doc(db, 'members', mid);
  const normalizedEmail = member.linkedEmail.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX);
  const prevEmail = previousLinkedEmail.trim().toLowerCase();

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        name: member.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        guardian: member.guardian.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        phone: member.phone.trim().slice(0, SCHEMA_LIMITS.PHONE_MAX),
        address: member.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
        linkedEmail: normalizedEmail,
        joinedIso: isValidIso(member.joinedIso) ? member.joinedIso : DEFAULT_CONFIG.startIso,
        currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(member.currentShares))),
        shareHistory: sanitizeShareHistory(member),
        inactive: !!member.inactive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: Math.round(member.id),
        code: String(Math.round(member.id)).padStart(2, '0'),
        name: member.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        guardian: member.guardian.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        phone: member.phone.trim().slice(0, SCHEMA_LIMITS.PHONE_MAX),
        address: member.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
        linkedEmail: normalizedEmail,
        joinedIso: isValidIso(member.joinedIso) ? member.joinedIso : DEFAULT_CONFIG.startIso,
        currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(member.currentShares))),
        shareHistory: sanitizeShareHistory(member),
        inactive: !!member.inactive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `members/${mid}`);
  }

  // Keep /memberPortal/{emailKey} strictly synchronized for read-only customer login
  if (prevEmail && prevEmail !== normalizedEmail) {
    try {
      await deleteDoc(doc(db, 'memberPortal', emailToKey(prevEmail)));
    } catch {
      // Ignore missing previous portal link
    }
  }

  if (normalizedEmail) {
    const portalKey = emailToKey(normalizedEmail);
    const portalRef = doc(db, 'memberPortal', portalKey);
    try {
      const existingPortal = await getDoc(portalRef);
      if (existingPortal.exists()) {
        await updateDoc(portalRef, {
          memberId: mid,
          memberName: member.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
          active: !member.inactive,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      } else {
        await setDoc(portalRef, {
          email: normalizedEmail,
          memberId: mid,
          memberName: member.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
          active: !member.inactive,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `memberPortal/${portalKey}`);
    }
  }
}

export async function deleteMemberDoc(member: MemberRecord): Promise<void> {
  const mid = memberDocId(member.id);
  try {
    // Delete entries subcollection in chunks
    const snap = await getDocs(query(collection(db, 'members', mid, 'entries'), limit(300)));
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    if (member.linkedEmail) {
      await deleteDoc(doc(db, 'memberPortal', emailToKey(member.linkedEmail))).catch(() => {});
    }
    await deleteDoc(doc(db, 'members', mid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `members/${mid}`);
  }
}

export async function saveWeeklyEntryDoc(memberIdNum: number, entry: WeeklyEntryRecord): Promise<void> {
  const uid = requireUid();
  const mid = memberDocId(memberIdNum);
  const path = `members/${mid}/entries/${entry.iso}`;
  try {
    await setDoc(doc(db, 'members', mid, 'entries', entry.iso), sanitizeWeeklyEntryPayload(entry, uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteWeeklyEntryDoc(memberIdNum: number, iso: string): Promise<void> {
  const mid = memberDocId(memberIdNum);
  const path = `members/${mid}/entries/${iso}`;
  try {
    await deleteDoc(doc(db, 'members', mid, 'entries', iso));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchSaveWeeklyEntries(
  items: { memberIdNum: number; entry: WeeklyEntryRecord }[]
): Promise<void> {
  const uid = requireUid();
  const CHUNK = 350;
  for (let i = 0; i < items.length; i += CHUNK) {
    const slice = items.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const item of slice) {
      const ref = doc(db, 'members', memberDocId(item.memberIdNum), 'entries', item.entry.iso);
      batch.set(ref, sanitizeWeeklyEntryPayload(item.entry, uid));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'members/*/entries (batch)');
    }
  }
}

export async function upsertCashEntryDoc(entry: CashEntryRecord, isUpdate: boolean): Promise<void> {
  const uid = requireUid();
  const ref = doc(db, 'expenses', entry.id);
  try {
    if (isUpdate) {
      await updateDoc(ref, {
        type: entry.type,
        title: entry.title.trim().slice(0, 200),
        amount: round2(Math.max(1, entry.amount)),
        dateIso: entry.dateIso,
        collector: entry.collector.trim().slice(0, 80),
        note: entry.note.trim().slice(0, SCHEMA_LIMITS.NOTE_MAX),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: entry.id,
        type: entry.type,
        title: entry.title.trim().slice(0, 200),
        amount: round2(Math.max(1, entry.amount)),
        dateIso: entry.dateIso,
        collector: entry.collector.trim().slice(0, 80),
        note: entry.note.trim().slice(0, SCHEMA_LIMITS.NOTE_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `expenses/${entry.id}`);
  }
}

export async function deleteCashEntryDoc(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'expenses', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `expenses/${id}`);
  }
}

export async function addAuditLogDoc(
  who: string,
  whoEmail: string,
  action: string,
  detail: string
): Promise<AuditLogRecord | null> {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const id = makeDocId('log');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      who: who.trim().slice(0, 80),
      whoEmail: whoEmail.trim().slice(0, 160),
      action: action.trim().slice(0, 120),
      detail: detail.trim().slice(0, 300),
      createdAt: serverTimestamp(),
      createdBy: uid,
    });
    return {
      id,
      who,
      whoEmail,
      action,
      detail,
      createdAtMs: Date.now(),
    };
  } catch (err) {
    console.warn('Audit log write failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Batch import parsed legacy backup into Firestore */
export async function importBackupToFirestore(
  members: MemberRecord[],
  entriesByMember: Record<string, Record<string, WeeklyEntryRecord>>,
  cashEntries: CashEntryRecord[],
  startIso: string,
  currentConfig: SamityConfig
): Promise<void> {
  const uid = requireUid();

  // Save updated startIso in config (Admin only, skip silently if officer)
  try {
    await saveConfigDoc({ ...currentConfig, startIso });
  } catch {
    // Officer may not have admin config permission
  }

  // Members in batches
  const memChunk = 300;
  for (let i = 0; i < members.length; i += memChunk) {
    const batch = writeBatch(db);
    for (const m of members.slice(i, i + memChunk)) {
      const mid = memberDocId(m.id);
      batch.set(doc(db, 'members', mid), {
        id: Math.round(m.id),
        code: String(Math.round(m.id)).padStart(2, '0'),
        name: m.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        guardian: m.guardian.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        phone: m.phone.trim().slice(0, SCHEMA_LIMITS.PHONE_MAX),
        address: m.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
        linkedEmail: m.linkedEmail.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
        joinedIso: isValidIso(m.joinedIso) ? m.joinedIso : startIso,
        currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(m.currentShares))),
        shareHistory: sanitizeShareHistory(m),
        inactive: !!m.inactive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
    await batch.commit();
  }

  // Entries in batches
  const entryItems: { memberIdNum: number; entry: WeeklyEntryRecord }[] = [];
  for (const key of Object.keys(entriesByMember)) {
    const midNum = Number(key.replace(/^m/, ''));
    if (!(midNum > 0)) continue;
    for (const iso of Object.keys(entriesByMember[key])) {
      entryItems.push({ memberIdNum: midNum, entry: entriesByMember[key][iso] });
    }
  }
  await batchSaveWeeklyEntries(entryItems);

  // Cash entries in batches
  for (let i = 0; i < cashEntries.length; i += memChunk) {
    const batch = writeBatch(db);
    for (const c of cashEntries.slice(i, i + memChunk)) {
      batch.set(doc(db, 'expenses', c.id), {
        id: c.id,
        type: c.type,
        title: c.title.trim().slice(0, 200),
        amount: round2(Math.max(1, c.amount)),
        dateIso: c.dateIso,
        collector: c.collector.trim().slice(0, 80),
        note: c.note.trim().slice(0, SCHEMA_LIMITS.NOTE_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
    await batch.commit();
  }
}

/** Batch load the official 102-member roster and 2026-11-20 start date into Firestore */
export async function importOfficialMembersToFirestore(
  members: MemberRecord[],
  startIso: string,
  currentConfig: SamityConfig
): Promise<void> {
  const uid = requireUid();

  try {
    await saveConfigDoc({ ...currentConfig, startIso });
  } catch {
    // Non-admin officers may not update samity/config
  }

  const chunk = 200;
  for (let i = 0; i < members.length; i += chunk) {
    const batch = writeBatch(db);
    for (const m of members.slice(i, i + chunk)) {
      const mid = memberDocId(m.id);
      batch.set(doc(db, 'members', mid), {
        id: Math.round(m.id),
        code: String(Math.round(m.id)).padStart(2, '0'),
        name: m.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        guardian: m.guardian.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        phone: m.phone.trim().slice(0, SCHEMA_LIMITS.PHONE_MAX),
        address: m.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
        linkedEmail: m.linkedEmail.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
        joinedIso: isValidIso(m.joinedIso) ? m.joinedIso : startIso,
        currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(m.currentShares))),
        shareHistory: sanitizeShareHistory(m),
        inactive: !!m.inactive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'members (official 102 batch)');
    }
  }
}

/** Submit a self-registration approval request for a mobile/email password account */
export async function submitAccessRequest(
  user: User,
  normalized: NormalizedLoginId,
  requestedName: string
): Promise<void> {
  const cleanName = String(requestedName || '').trim().slice(0, SCHEMA_LIMITS.NAME_MAX);
  if (!cleanName) throw new Error('আপনার পূর্ণ নাম লিখুন।');
  try {
    await setDoc(doc(db, 'accessRequests', user.uid), {
      uid: user.uid,
      loginId: normalized.loginId.slice(0, SCHEMA_LIMITS.EMAIL_MAX),
      loginType: normalized.loginType,
      authEmail: normalized.authEmail.slice(0, SCHEMA_LIMITS.EMAIL_MAX),
      requestedName: cleanName,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `accessRequests/${user.uid}`);
  }
}

/** Load pending mobile/email requests and active UID-bound grants for Admin/Staff */
export async function loadStaffAccessManagement(): Promise<{
  requests: AccessRequestRecord[];
  grants: UidAccessRecord[];
}> {
  const [reqSnap, grantSnap] = await Promise.all([
    getDocs(query(collection(db, 'accessRequests'), limit(100))).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, 'accessRequests');
      return null;
    }),
    getDocs(query(collection(db, 'uidAccess'), limit(200))).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, 'uidAccess');
      return null;
    }),
  ]);

  const requests: AccessRequestRecord[] = [];
  if (reqSnap) {
    reqSnap.forEach((dSnap) => {
      const d = dSnap.data();
      requests.push({
        uid: String(d.uid || dSnap.id),
        loginId: String(d.loginId || ''),
        loginType: d.loginType === 'phone' ? 'phone' : 'email',
        authEmail: String(d.authEmail || ''),
        requestedName: String(d.requestedName || ''),
        createdAtMs: toTimestampMs(d.createdAt),
      });
    });
    requests.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  const grants: UidAccessRecord[] = [];
  if (grantSnap) {
    grantSnap.forEach((dSnap) => {
      const d = dSnap.data();
      grants.push({
        uid: String(d.uid || dSnap.id),
        loginId: String(d.loginId || ''),
        loginType: d.loginType === 'phone' ? 'phone' : 'email',
        role: d.role === 'officer' ? 'officer' : 'member',
        displayName: String(d.displayName || ''),
        officerRole: d.officerRole ? (d.officerRole as OfficerRole) : undefined,
        memberId: d.memberId ? String(d.memberId) : undefined,
        memberName: d.memberName ? String(d.memberName) : undefined,
        active: d.active !== false,
        updatedAtMs: toTimestampMs(d.updatedAt),
      });
    });
    grants.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  return { requests, grants };
}

export async function approveAccessAsMember(
  req: AccessRequestRecord,
  member: MemberRecord
): Promise<UidAccessRecord> {
  const adminUid = requireUid();
  const mid = memberDocId(member.id);
  const payload = {
    uid: req.uid,
    loginId: req.loginId,
    loginType: req.loginType,
    role: 'member' as const,
    displayName: member.name.slice(0, SCHEMA_LIMITS.NAME_MAX),
    officerRole: '' as const,
    memberId: mid,
    memberName: member.name.slice(0, SCHEMA_LIMITS.NAME_MAX),
    active: true,
    updatedAt: serverTimestamp(),
    updatedBy: adminUid,
  };
  try {
    await setDoc(doc(db, 'uidAccess', req.uid), payload);
    await deleteDoc(doc(db, 'accessRequests', req.uid)).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `uidAccess/${req.uid}`);
  }
  return {
    uid: req.uid,
    loginId: req.loginId,
    loginType: req.loginType,
    role: 'member',
    displayName: member.name,
    memberId: mid,
    memberName: member.name,
    active: true,
    updatedAtMs: Date.now(),
  };
}

export async function approveAccessAsOfficer(
  req: AccessRequestRecord,
  officerRole: OfficerRole
): Promise<UidAccessRecord> {
  const adminUid = requireUid();
  const payload = {
    uid: req.uid,
    loginId: req.loginId,
    loginType: req.loginType,
    role: 'officer' as const,
    displayName: req.requestedName.slice(0, SCHEMA_LIMITS.NAME_MAX),
    officerRole,
    memberId: '',
    memberName: '',
    active: true,
    updatedAt: serverTimestamp(),
    updatedBy: adminUid,
  };
  try {
    await setDoc(doc(db, 'uidAccess', req.uid), payload);
    await deleteDoc(doc(db, 'accessRequests', req.uid)).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `uidAccess/${req.uid}`);
  }
  return {
    uid: req.uid,
    loginId: req.loginId,
    loginType: req.loginType,
    role: 'officer',
    displayName: req.requestedName,
    officerRole,
    active: true,
    updatedAtMs: Date.now(),
  };
}

export async function rejectAccessRequest(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'accessRequests', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `accessRequests/${uid}`);
  }
}

export async function toggleUidAccessActive(grant: UidAccessRecord): Promise<void> {
  const adminUid = requireUid();
  try {
    await updateDoc(doc(db, 'uidAccess', grant.uid), {
      active: !grant.active,
      updatedAt: serverTimestamp(),
      updatedBy: adminUid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `uidAccess/${grant.uid}`);
  }
}

export async function revokeUidAccess(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'uidAccess', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `uidAccess/${uid}`);
  }
}

export function createLocalId(prefix: string): string {
  return makeDocId(prefix);
}
