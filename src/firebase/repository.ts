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
  Query,
  QueryDocumentSnapshot,
  DocumentData,
  serverTimestamp,
  setDoc,
  startAfter,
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
  NoticeCategory,
  NoticeRecord,
  OfficerRecord,
  OfficerRole,
  RateHistoryEntry,
  SamityConfig,
  SamityState,
  SCHEMA_LIMITS,
  UidAccessRecord,
  UserAccessRole,
  WeekClosingRecord,
  WeeklyEntryRecord,
} from '../domain/types';
import {
  emailToKey,
  isValidIso,
  isWeeklyEntryEmpty,
  memberDocId,
  NormalizedLoginId,
  PHONE_AUTH_DOMAIN,
  round2,
} from '../domain/samityMath';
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
    arrearsFine: round2(Math.max(0, entry.arrearsFine || 0)),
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

function sanitizeRateHistory(history: RateHistoryEntry[] | undefined): RateHistoryEntry[] | undefined {
  if (!Array.isArray(history) || history.length === 0) return undefined;
  return history
    .filter((h) => h && isValidIso(h.effectiveFrom) && Number.isFinite(Number(h.value)))
    .slice(-SCHEMA_LIMITS.RATE_HISTORY_MAX)
    .map((h) => ({
      effectiveFrom: h.effectiveFrom,
      value: round2(Math.max(0, Number(h.value))),
      note: String(h.note || '').trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
    }));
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

function parseRateHistory(raw: unknown): RateHistoryEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out = raw
    .filter((h): h is Record<string, unknown> => !!h && typeof h === 'object' && isValidIso((h as Record<string, unknown>).effectiveFrom))
    .map((h) => ({
      effectiveFrom: String(h.effectiveFrom),
      value: round2(Math.max(0, Number(h.value) || 0)),
      note: String(h.note || ''),
    }));
  return out.length > 0 ? out : undefined;
}

function parseConfigSnap(cfgRes: Awaited<ReturnType<typeof getDoc>> | null): SamityConfig {
  let config: SamityConfig = { ...DEFAULT_CONFIG };
  if (cfgRes && cfgRes.exists()) {
    const d = cfgRes.data() as Record<string, unknown>;
    const sharePriceHistory = parseRateHistory(d.sharePriceHistory);
    const fineHistory = parseRateHistory(d.fineHistory);
    config = {
      name: String(d.name || DEFAULT_CONFIG.name),
      address: String(d.address || DEFAULT_CONFIG.address),
      established: String(d.established || DEFAULT_CONFIG.established),
      sharePrice: Number(d.sharePrice) || DEFAULT_CONFIG.sharePrice,
      maxShares: Number(d.maxShares) || DEFAULT_CONFIG.maxShares,
      finePerWeek: Number(d.finePerWeek ?? DEFAULT_CONFIG.finePerWeek),
      chargePerThousand: Number(d.chargePerThousand ?? DEFAULT_CONFIG.chargePerThousand),
      startIso: isValidIso(d.startIso) ? d.startIso : DEFAULT_CONFIG.startIso,
      ...(sharePriceHistory ? { sharePriceHistory } : {}),
      ...(fineHistory ? { fineHistory } : {}),
      ...(typeof d.autoLockOnComplete === 'boolean' ? { autoLockOnComplete: d.autoLockOnComplete } : {}),
    };
  }
  return config;
}

function parseNoticeDocs(docs: QueryDocumentSnapshot<DocumentData>[]): NoticeRecord[] {
  const out: NoticeRecord[] = [];
  for (const docSnap of docs) {
    const d = docSnap.data() as Record<string, unknown>;
    const cat = String(d.category || 'general');
    const category: NoticeCategory =
      cat === 'meeting' || cat === 'holiday' || cat === 'rule' ? cat : 'general';
    out.push({
      id: String(d.id || docSnap.id),
      title: String(d.title || ''),
      body: String(d.body || ''),
      category,
      pinned: !!d.pinned,
      dateIso: isValidIso(d.dateIso) ? d.dateIso : DEFAULT_CONFIG.startIso,
      authorName: String(d.authorName || ''),
      createdAtMs: toTimestampMs(d.createdAt),
      updatedAtMs: toTimestampMs(d.updatedAt),
    });
  }
  out.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAtMs - a.createdAtMs);
  return out;
}

function parseWeekClosingDocs(docs: QueryDocumentSnapshot<DocumentData>[]): Record<string, WeekClosingRecord> {
  const map: Record<string, WeekClosingRecord> = {};
  for (const docSnap of docs) {
    const d = docSnap.data() as Record<string, unknown>;
    const iso = isValidIso(d.iso) ? d.iso : docSnap.id;
    if (!isValidIso(iso)) continue;
    map[iso] = {
      iso,
      expectedCash: Number(d.expectedCash) || 0,
      countedCash: Number(d.countedCash) || 0,
      diff: Number(d.diff) || 0,
      note: String(d.note || ''),
      locked: !!d.locked,
      closedBy: String(d.closedBy || ''),
      closedAtMs: toTimestampMs(d.closedAt),
    };
  }
  return map;
}

function parseStaffDocs(
  cfgRes: Awaited<ReturnType<typeof getDoc>> | null,
  offDocs: QueryDocumentSnapshot<DocumentData>[],
  memDocs: QueryDocumentSnapshot<DocumentData>[],
  entryDocs: QueryDocumentSnapshot<DocumentData>[],
  expDocs: QueryDocumentSnapshot<DocumentData>[],
  logDocs: QueryDocumentSnapshot<DocumentData>[],
  noticeDocs: QueryDocumentSnapshot<DocumentData>[] = [],
  closingDocs: QueryDocumentSnapshot<DocumentData>[] = []
): SamityState {
  const config = parseConfigSnap(cfgRes);

  const officers: OfficerRecord[] = [];
  for (const docSnap of offDocs) {
    const d = docSnap.data() as Record<string, unknown>;
    if (d.email && typeof d.active === 'boolean') {
      officers.push({
        email: String(d.email).toLowerCase(),
        name: String(d.name || ''),
        role: (d.role as OfficerRole) || 'ক্যাশিয়ার',
        active: d.active,
      });
    }
  }

  const members: MemberRecord[] = [];
  for (const docSnap of memDocs) {
    const d = docSnap.data() as Record<string, unknown>;
    const id = Number(d.id);
    if (!(id > 0)) continue;
    const ledgerPage = typeof d.ledgerPage === 'string' && d.ledgerPage.trim() ? d.ledgerPage.trim() : undefined;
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
      ...(ledgerPage ? { ledgerPage } : {}),
      inactive: !!d.inactive,
    });
  }
  members.sort((a, b) => a.id - b.id);

  const entriesByMember: Record<string, Record<string, WeeklyEntryRecord>> = {};
  for (const eDoc of entryDocs) {
    const parentMemberDoc = eDoc.ref.parent.parent;
    if (!parentMemberDoc) continue;
    const mid = parentMemberDoc.id;
    const d = eDoc.data() as Record<string, unknown>;
    const iso = isValidIso(d.iso) ? d.iso : eDoc.id;
    if (!isValidIso(iso)) continue;
    if (!entriesByMember[mid]) entriesByMember[mid] = {};
    entriesByMember[mid][iso] = {
      iso,
      savings: Number(d.savings) || 0,
      withdraw: Number(d.withdraw) || 0,
      loanOut: Number(d.loanOut) || 0,
      loanIn: Number(d.loanIn) || 0,
      charge: Number(d.charge) || 0,
      fine: Number(d.fine) || 0,
      ...(typeof d.arrearsFine === 'number' && Number.isFinite(d.arrearsFine)
        ? { arrearsFine: Number(d.arrearsFine) }
        : {}),
      fineWaived: !!d.fineWaived,
      waivedAmount: Number(d.waivedAmount) || 0,
      waiveNote: String(d.waiveNote || ''),
      paid: !!d.paid,
      covers: Array.isArray(d.covers) ? (d.covers as unknown[]).filter(isValidIso) : [],
      collector: String(d.collector || ''),
      note: String(d.note || ''),
      updatedAtMs: toTimestampMs(d.updatedAt),
    };
  }

  const cashEntries: CashEntryRecord[] = [];
  for (const docSnap of expDocs) {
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
  }
  cashEntries.sort((a, b) => b.dateIso.localeCompare(a.dateIso));

  const auditLogs: AuditLogRecord[] = [];
  for (const docSnap of logDocs) {
    const d = docSnap.data() as Record<string, unknown>;
    auditLogs.push({
      id: String(d.id || docSnap.id),
      who: String(d.who || ''),
      whoEmail: String(d.whoEmail || ''),
      action: String(d.action || ''),
      detail: String(d.detail || ''),
      createdAtMs: toTimestampMs(d.createdAt),
    });
  }
  auditLogs.sort((a, b) => b.createdAtMs - a.createdAtMs);

  const notices = parseNoticeDocs(noticeDocs);
  const weekClosings = parseWeekClosingDocs(closingDocs);

  return { config, officers, members, entriesByMember, cashEntries, auditLogs, notices, weekClosings };
}

/** Paginate any Firestore query using startAfter() so large collections are never silently truncated */
async function fetchAllPaginated(
  baseQueryBuilder: (cursor?: QueryDocumentSnapshot<DocumentData>, pageSize?: number) => Query<DocumentData>,
  pageSize = 500,
  maxPages = 50
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const all: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
  for (let i = 0; i < maxPages; i++) {
    const snap = await getDocs(baseQueryBuilder(cursor, pageSize));
    if (snap.empty) break;
    all.push(...snap.docs);
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return all;
}

/**
 * Fast cache-only read from Firestore IndexedDB so returning staff see the dashboard
 * instantaneously before live cloud data finishes refreshing.
 */
export async function loadStaffSamityStateFromCache(): Promise<SamityState | null> {
  try {
    const [cfgRes, offRes, memRes, entriesRes, expRes, logRes, noticeRes, closingRes] = await Promise.all([
      getDocFromCache(doc(db, 'samity', 'config')).catch(() => null),
      getDocsFromCache(query(collection(db, 'officers'), limit(200))).catch(() => null),
      getDocsFromCache(query(collection(db, 'members'), limit(1000))).catch(() => null),
      getDocsFromCache(query(collectionGroup(db, 'entries'))).catch(() => null),
      getDocsFromCache(query(collection(db, 'expenses'))).catch(() => null),
      getDocsFromCache(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80))).catch(() => null),
      getDocsFromCache(query(collection(db, 'notices'), limit(100))).catch(() => null),
      getDocsFromCache(query(collection(db, 'weekClosings'), limit(260))).catch(() => null),
    ]);
    if (!memRes || memRes.empty) return null;
    return parseStaffDocs(
      cfgRes,
      offRes ? offRes.docs : [],
      memRes.docs,
      entriesRes ? entriesRes.docs : [],
      expRes ? expRes.docs : [],
      logRes ? logRes.docs : [],
      noticeRes ? noticeRes.docs : [],
      closingRes ? closingRes.docs : []
    );
  } catch {
    return null;
  }
}

/**
 * Load full cooperative state for Admin / Officers with full pagination (no silent truncation)
 * and real error propagation (never silently opens an empty app on offline/quota/permission failure).
 */
export async function loadStaffSamityState(): Promise<SamityState> {
  try {
    const [cfgRes, offDocs, memDocs, entryDocs, expDocs, logRes, noticeRes, closingRes] = await Promise.all([
      getDoc(doc(db, 'samity', 'config')),
      fetchAllPaginated(
        (cur, size = 200) =>
          cur ? query(collection(db, 'officers'), startAfter(cur), limit(size)) : query(collection(db, 'officers'), limit(size)),
        200,
        10
      ),
      fetchAllPaginated(
        (cur, size = 500) =>
          cur ? query(collection(db, 'members'), startAfter(cur), limit(size)) : query(collection(db, 'members'), limit(size)),
        500,
        20
      ),
      fetchAllPaginated(
        (cur, size = 1000) =>
          cur
            ? query(collectionGroup(db, 'entries'), startAfter(cur), limit(size))
            : query(collectionGroup(db, 'entries'), limit(size)),
        1000,
        100
      ),
      fetchAllPaginated(
        (cur, size = 500) =>
          cur ? query(collection(db, 'expenses'), startAfter(cur), limit(size)) : query(collection(db, 'expenses'), limit(size)),
        500,
        40
      ),
      getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80))).catch(async () => {
        return getDocs(query(collection(db, 'auditLogs'), where('action', '!=', ''), limit(80)));
      }),
      getDocs(query(collection(db, 'notices'), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'weekClosings'), limit(260))).catch(() => null),
    ]);

    return parseStaffDocs(
      cfgRes,
      offDocs,
      memDocs,
      entryDocs,
      expDocs,
      logRes.docs,
      noticeRes ? noticeRes.docs : [],
      closingRes ? closingRes.docs : []
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'samity state');
  }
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
    return parseMemberPortalDocs(cfgSnap, memSnap, entriesSnap ? entriesSnap.docs : []);
  } catch {
    return null;
  }
}

function parseMemberPortalDocs(
  cfgSnap: Awaited<ReturnType<typeof getDoc>> | null,
  memSnap: Awaited<ReturnType<typeof getDoc>>,
  entryDocs: QueryDocumentSnapshot<DocumentData>[]
): {
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
} {
  const config = parseConfigSnap(cfgSnap);
  const md = memSnap.data() as Record<string, unknown>;
  const id = Number(md.id);
  const ledgerPage = typeof md.ledgerPage === 'string' && md.ledgerPage.trim() ? md.ledgerPage.trim() : undefined;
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
    ...(ledgerPage ? { ledgerPage } : {}),
    inactive: !!md.inactive,
  };

  const entries: Record<string, WeeklyEntryRecord> = {};
  for (const eDoc of entryDocs) {
    const d = eDoc.data() as Record<string, unknown>;
    const iso = isValidIso(d.iso) ? d.iso : eDoc.id;
    if (!isValidIso(iso)) continue;
    entries[iso] = {
      iso,
      savings: Number(d.savings) || 0,
      withdraw: Number(d.withdraw) || 0,
      loanOut: Number(d.loanOut) || 0,
      loanIn: Number(d.loanIn) || 0,
      charge: Number(d.charge) || 0,
      fine: Number(d.fine) || 0,
      ...(typeof d.arrearsFine === 'number' && Number.isFinite(d.arrearsFine)
        ? { arrearsFine: Number(d.arrearsFine) }
        : {}),
      fineWaived: !!d.fineWaived,
      waivedAmount: Number(d.waivedAmount) || 0,
      waiveNote: String(d.waiveNote || ''),
      paid: !!d.paid,
      covers: Array.isArray(d.covers) ? (d.covers as unknown[]).filter(isValidIso) : [],
      collector: String(d.collector || ''),
      note: String(d.note || ''),
      updatedAtMs: toTimestampMs(d.updatedAt),
    };
  }

  return { config, member, entries };
}

/** Strictly isolated read-only load for a linked customer/member (parallelized + paginated) */
export async function loadMemberPortalData(memberId: string): Promise<{
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
}> {
  try {
    const [cfgSnap, memSnap, entryDocs] = await Promise.all([
      getDoc(doc(db, 'samity', 'config')),
      getDoc(doc(db, 'members', memberId)),
      fetchAllPaginated(
        (cur, size = 300) =>
          cur
            ? query(collection(db, 'members', memberId, 'entries'), startAfter(cur), limit(size))
            : query(collection(db, 'members', memberId, 'entries'), limit(size)),
        300,
        20
      ),
    ]);

    if (!memSnap.exists()) {
      throw new Error('আপনার সদস্য হিসাবটি পাওয়া যায়নি।');
    }
    return parseMemberPortalDocs(cfgSnap, memSnap, entryDocs);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `members/${memberId}`);
  }
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('লগইন সেশন শেষ হয়েছে। পুনরায় সাইন-ইন করুন।');
  return uid;
}

export async function saveConfigDoc(config: SamityConfig): Promise<void> {
  const uid = requireUid();
  const sharePriceHistory = sanitizeRateHistory(config.sharePriceHistory);
  const fineHistory = sanitizeRateHistory(config.fineHistory);
  const payload = {
    name: config.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
    address: config.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
    established: config.established.trim().slice(0, 40),
    sharePrice: Math.max(10, Math.min(100000, round2(config.sharePrice))),
    maxShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(config.maxShares))),
    finePerWeek: Math.max(0, round2(config.finePerWeek)),
    chargePerThousand: Math.max(0, round2(config.chargePerThousand)),
    startIso: isValidIso(config.startIso) ? config.startIso : DEFAULT_CONFIG.startIso,
    ...(sharePriceHistory ? { sharePriceHistory } : {}),
    ...(fineHistory ? { fineHistory } : {}),
    ...(typeof config.autoLockOnComplete === 'boolean' ? { autoLockOnComplete: config.autoLockOnComplete } : {}),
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

  // Prevent hijacking another member's portal email
  if (normalizedEmail) {
    const portalKey = emailToKey(normalizedEmail);
    const existingPortal = await getDoc(doc(db, 'memberPortal', portalKey));
    if (existingPortal.exists()) {
      const existingMid = String(existingPortal.data()?.memberId || '');
      if (existingMid && existingMid !== mid) {
        throw new Error(`এই ইমেইল (${normalizedEmail}) ইতিমধ্যেই অন্য সদস্যের (${existingMid}) সাথে যুক্ত আছে।`);
      }
    }
  }

  const ledgerPage = member.ledgerPage
    ? member.ledgerPage.trim().slice(0, SCHEMA_LIMITS.LEDGER_PAGE_MAX)
    : undefined;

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
        ...(ledgerPage ? { ledgerPage } : {}),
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
        ...(ledgerPage ? { ledgerPage } : {}),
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

/** Atomic batch insert for adding multiple new members at once (no partial Promise.all failures) */
export async function bulkAddMembersToFirestore(members: MemberRecord[]): Promise<void> {
  const uid = requireUid();
  const CHUNK = 300;
  for (let i = 0; i < members.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const m of members.slice(i, i + CHUNK)) {
      const mid = memberDocId(m.id);
      const ledgerPage = m.ledgerPage
        ? m.ledgerPage.trim().slice(0, SCHEMA_LIMITS.LEDGER_PAGE_MAX)
        : undefined;
      batch.set(doc(db, 'members', mid), {
        id: Math.round(m.id),
        code: String(Math.round(m.id)).padStart(2, '0'),
        name: m.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        guardian: m.guardian.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        phone: m.phone.trim().slice(0, SCHEMA_LIMITS.PHONE_MAX),
        address: m.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
        linkedEmail: m.linkedEmail.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
        joinedIso: isValidIso(m.joinedIso) ? m.joinedIso : DEFAULT_CONFIG.startIso,
        currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(m.currentShares))),
        shareHistory: sanitizeShareHistory(m),
        ...(ledgerPage ? { ledgerPage } : {}),
        inactive: !!m.inactive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'members (bulk add)');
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
      if (isWeeklyEntryEmpty(item.entry)) {
        batch.delete(ref);
      } else {
        batch.set(ref, sanitizeWeeklyEntryPayload(item.entry, uid));
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'members/*/entries (batch)');
    }
  }
}

/**
 * Atomically update one or more members' shareHistory/currentShares together with
 * any associated catch-up or reverted weekly entry docs in a single chunked writeBatch.
 * Guarantees members and their Friday ledger entries never drift out of sync.
 */
export async function batchSaveShareChangesToFirestore(
  memberUpdates: MemberRecord[],
  entryUpdates: { memberIdNum: number; entry: WeeklyEntryRecord }[]
): Promise<void> {
  const uid = requireUid();
  type Op =
    | { kind: 'member'; member: MemberRecord }
    | { kind: 'entry'; memberIdNum: number; entry: WeeklyEntryRecord };
  const ops: Op[] = [
    ...memberUpdates.map((member): Op => ({ kind: 'member', member })),
    ...entryUpdates.map((e): Op => ({ kind: 'entry', memberIdNum: e.memberIdNum, entry: e.entry })),
  ];
  if (ops.length === 0) return;

  const CHUNK = 320;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const slice = ops.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const op of slice) {
      if (op.kind === 'member') {
        const m = op.member;
        const mid = memberDocId(m.id);
        batch.update(doc(db, 'members', mid), {
          currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(m.currentShares))),
          shareHistory: sanitizeShareHistory(m),
          updatedAt: serverTimestamp(),
        });
      } else {
        const ref = doc(db, 'members', memberDocId(op.memberIdNum), 'entries', op.entry.iso);
        if (isWeeklyEntryEmpty(op.entry)) {
          batch.delete(ref);
        } else {
          batch.set(ref, sanitizeWeeklyEntryPayload(op.entry, uid));
        }
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'members (bulk share update)');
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

/**
 * Batch import parsed legacy backup into Firestore (Admin only for full replace).
 * Preserves immutable createdAt/createdBy for existing docs so rules never reject re-imports,
 * and keeps memberPortal links synchronized with linkedEmail.
 */
export async function importBackupToFirestore(
  members: MemberRecord[],
  entriesByMember: Record<string, Record<string, WeeklyEntryRecord>>,
  cashEntries: CashEntryRecord[],
  startIso: string,
  currentConfig: SamityConfig
): Promise<void> {
  const uid = requireUid();

  // Save updated startIso in config (Admin only)
  await saveConfigDoc({ ...currentConfig, startIso });

  // Fetch existing member & cash entry doc IDs so updates preserve immutable createdAt / createdBy
  const [existingMemDocs, existingExpDocs, existingPortalDocs] = await Promise.all([
    fetchAllPaginated(
      (cur, size = 500) =>
        cur ? query(collection(db, 'members'), startAfter(cur), limit(size)) : query(collection(db, 'members'), limit(size)),
      500,
      20
    ),
    fetchAllPaginated(
      (cur, size = 500) =>
        cur ? query(collection(db, 'expenses'), startAfter(cur), limit(size)) : query(collection(db, 'expenses'), limit(size)),
      500,
      40
    ),
    fetchAllPaginated(
      (cur, size = 500) =>
        cur ? query(collection(db, 'memberPortal'), startAfter(cur), limit(size)) : query(collection(db, 'memberPortal'), limit(size)),
      500,
      20
    ),
  ]);
  const existingMemMap = new Map(existingMemDocs.map((d) => [d.id, d.data()]));
  const existingExpMap = new Map(existingExpDocs.map((d) => [d.id, d.data()]));
  const existingPortalMap = new Map(existingPortalDocs.map((d) => [d.id, d.data()]));

  // Members in batches (preserve createdAt/createdBy on existing docs)
  const memChunk = 300;
  for (let i = 0; i < members.length; i += memChunk) {
    const batch = writeBatch(db);
    for (const m of members.slice(i, i + memChunk)) {
      const mid = memberDocId(m.id);
      const ref = doc(db, 'members', mid);
      const existing = existingMemMap.get(mid);
      const ledgerPage = m.ledgerPage
        ? m.ledgerPage.trim().slice(0, SCHEMA_LIMITS.LEDGER_PAGE_MAX)
        : undefined;
      const baseFields = {
        name: m.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        guardian: m.guardian.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
        phone: m.phone.trim().slice(0, SCHEMA_LIMITS.PHONE_MAX),
        address: m.address.trim().slice(0, SCHEMA_LIMITS.ADDRESS_MAX),
        linkedEmail: m.linkedEmail.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
        joinedIso: isValidIso(m.joinedIso) ? m.joinedIso : startIso,
        currentShares: Math.max(1, Math.min(SCHEMA_LIMITS.MAX_SHARES_HARD, Math.round(m.currentShares))),
        shareHistory: sanitizeShareHistory(m),
        ...(ledgerPage ? { ledgerPage } : {}),
        inactive: !!m.inactive,
        updatedAt: serverTimestamp(),
      };
      if (existing) {
        batch.update(ref, baseFields);
      } else {
        batch.set(ref, {
          id: Math.round(m.id),
          code: String(Math.round(m.id)).padStart(2, '0'),
          ...baseFields,
          createdAt: serverTimestamp(),
          createdBy: uid,
        });
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'members (backup import)');
    }
  }

  // Sync memberPortal links for imported members
  const desiredPortalKeys = new Set<string>();
  const portalItems: { key: string; email: string; memberId: string; memberName: string; active: boolean }[] = [];
  for (const m of members) {
    const email = m.linkedEmail.trim().toLowerCase();
    if (!email) continue;
    const key = emailToKey(email);
    if (desiredPortalKeys.has(key)) continue;
    desiredPortalKeys.add(key);
    portalItems.push({
      key,
      email,
      memberId: memberDocId(m.id),
      memberName: m.name.trim().slice(0, SCHEMA_LIMITS.NAME_MAX),
      active: !m.inactive,
    });
  }
  for (let i = 0; i < portalItems.length; i += memChunk) {
    const batch = writeBatch(db);
    for (const p of portalItems.slice(i, i + memChunk)) {
      const ref = doc(db, 'memberPortal', p.key);
      if (existingPortalMap.has(p.key)) {
        batch.update(ref, {
          memberId: p.memberId,
          memberName: p.memberName,
          active: p.active,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      } else {
        batch.set(ref, {
          email: p.email,
          memberId: p.memberId,
          memberName: p.memberName,
          active: p.active,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'memberPortal (backup import)');
    }
  }

  // Entries in batches (empty entries are deleted automatically)
  const entryItems: { memberIdNum: number; entry: WeeklyEntryRecord }[] = [];
  for (const key of Object.keys(entriesByMember)) {
    const midNum = Number(key.replace(/^m/, ''));
    if (!(midNum > 0)) continue;
    for (const iso of Object.keys(entriesByMember[key])) {
      entryItems.push({ memberIdNum: midNum, entry: entriesByMember[key][iso] });
    }
  }
  await batchSaveWeeklyEntries(entryItems);

  // Cash entries in batches (preserve createdAt/createdBy on existing docs)
  for (let i = 0; i < cashEntries.length; i += memChunk) {
    const batch = writeBatch(db);
    for (const c of cashEntries.slice(i, i + memChunk)) {
      const ref = doc(db, 'expenses', c.id);
      const baseCash = {
        type: c.type,
        title: c.title.trim().slice(0, 200),
        amount: round2(Math.max(1, c.amount)),
        dateIso: c.dateIso,
        collector: c.collector.trim().slice(0, 80),
        note: c.note.trim().slice(0, SCHEMA_LIMITS.NOTE_MAX),
        updatedAt: serverTimestamp(),
      };
      if (existingExpMap.has(c.id)) {
        batch.update(ref, baseCash);
      } else {
        batch.set(ref, {
          id: c.id,
          ...baseCash,
          createdAt: serverTimestamp(),
          createdBy: uid,
        });
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'expenses (backup import)');
    }
  }
}

/**
 * Safely load the official 102-member roster and 2026-11-20 start date into Firestore.
 * NEVER overwrites existing members' PII (linkedEmail, phone, guardian, address, shareHistory, inactive)!
 * Only inserts missing members and preserves createdAt/createdBy on existing docs.
 */
export async function importOfficialMembersToFirestore(
  members: MemberRecord[],
  startIso: string,
  currentConfig: SamityConfig
): Promise<{ added: number; skipped: number }> {
  const uid = requireUid();

  try {
    await saveConfigDoc({ ...currentConfig, startIso });
  } catch {
    // Non-admin officers may not update samity/config
  }

  const existingDocs = await fetchAllPaginated(
    (cur, size = 500) =>
      cur ? query(collection(db, 'members'), startAfter(cur), limit(size)) : query(collection(db, 'members'), limit(size)),
    500,
    20
  );
  const existingIds = new Set(existingDocs.map((d) => d.id));

  const missingMembers = members.filter((m) => !existingIds.has(memberDocId(m.id)));
  const chunk = 200;
  for (let i = 0; i < missingMembers.length; i += chunk) {
    const batch = writeBatch(db);
    for (const m of missingMembers.slice(i, i + chunk)) {
      const mid = memberDocId(m.id);
      const ledgerPage = m.ledgerPage
        ? m.ledgerPage.trim().slice(0, SCHEMA_LIMITS.LEDGER_PAGE_MAX)
        : undefined;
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
        ...(ledgerPage ? { ledgerPage } : {}),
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
  return { added: missingMembers.length, skipped: members.length - missingMembers.length };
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

export async function upsertNoticeDoc(notice: NoticeRecord, isUpdate: boolean): Promise<void> {
  const uid = requireUid();
  const ref = doc(db, 'notices', notice.id);
  try {
    if (isUpdate) {
      await updateDoc(ref, {
        title: notice.title.trim().slice(0, SCHEMA_LIMITS.NOTICE_TITLE_MAX),
        body: notice.body.trim().slice(0, SCHEMA_LIMITS.NOTICE_BODY_MAX),
        category: notice.category,
        pinned: !!notice.pinned,
        dateIso: isValidIso(notice.dateIso) ? notice.dateIso : DEFAULT_CONFIG.startIso,
        authorName: notice.authorName.trim().slice(0, 80),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: notice.id,
        title: notice.title.trim().slice(0, SCHEMA_LIMITS.NOTICE_TITLE_MAX),
        body: notice.body.trim().slice(0, SCHEMA_LIMITS.NOTICE_BODY_MAX),
        category: notice.category,
        pinned: !!notice.pinned,
        dateIso: isValidIso(notice.dateIso) ? notice.dateIso : DEFAULT_CONFIG.startIso,
        authorName: notice.authorName.trim().slice(0, 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `notices/${notice.id}`);
  }
}

export async function deleteNoticeDoc(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notices', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `notices/${id}`);
  }
}

export async function loadNoticesForMember(): Promise<NoticeRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'notices'), limit(50)));
    return parseNoticeDocs(snap.docs);
  } catch {
    return [];
  }
}

export async function saveWeekClosingDoc(
  closing: WeekClosingRecord,
  isUpdate: boolean
): Promise<void> {
  const uid = requireUid();
  const ref = doc(db, 'weekClosings', closing.iso);
  const updatePayload = {
    expectedCash: round2(closing.expectedCash),
    countedCash: round2(closing.countedCash),
    diff: round2(closing.diff),
    note: closing.note.trim().slice(0, SCHEMA_LIMITS.CLOSING_NOTE_MAX),
    locked: !!closing.locked,
    closedBy: closing.closedBy.trim().slice(0, 80),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
  const createPayload = {
    iso: closing.iso,
    ...updatePayload,
    closedAt: serverTimestamp(),
  };
  try {
    if (isUpdate) {
      try {
        await updateDoc(ref, updatePayload);
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'not-found') {
          await setDoc(ref, createPayload);
        } else {
          throw err;
        }
      }
    } else {
      await setDoc(ref, createPayload);
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `weekClosings/${closing.iso}`);
  }
}

export function createLocalId(prefix: string): string {
  return makeDocId(prefix);
}
