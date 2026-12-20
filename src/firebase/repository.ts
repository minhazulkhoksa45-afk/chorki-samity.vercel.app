import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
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
  UserAccessRole,
  WeeklyEntryRecord,
} from '../domain/types';
import { emailToKey, isValidIso, memberDocId, round2 } from '../domain/samityMath';
import { auth, db } from './config';
import { handleFirestoreError, OperationType } from './errors';

export interface ResolvedUserAccess {
  role: UserAccessRole;
  displayName: string;
  email: string;
  officerRole?: OfficerRole;
  memberId?: string;
  memberName?: string;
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

/**
 * Determine whether the signed-in Google user is the Admin, one of the 4 Officers,
 * a linked read-only Member/Customer, or unassigned.
 */
export async function resolveUserAccess(user: User): Promise<ResolvedUserAccess> {
  const email = (user.email || '').trim().toLowerCase();
  const baseName = (user.displayName || email.split('@')[0] || 'ব্যবহারকারী').slice(0, 80);

  if (!email || !user.emailVerified) {
    return { role: 'none', displayName: baseName, email };
  }

  if (email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return {
      role: 'admin',
      displayName: baseName,
      email,
      officerRole: 'সভাপতি',
    };
  }

  const key = emailToKey(email);

  // Check if authorized as one of the 4 managing officers
  try {
    const officerSnap = await getDoc(doc(db, 'officers', key));
    if (officerSnap.exists()) {
      const data = officerSnap.data() as Partial<OfficerRecord>;
      if (data.active === true) {
        return {
          role: 'officer',
          displayName: data.name || baseName,
          email,
          officerRole: (data.role as OfficerRole) || 'ক্যাশিয়ার',
        };
      }
    }
  } catch (err) {
    // Expected permission-denied if not officer; continue checking memberPortal
    console.warn('Officer lookup skipped:', err instanceof Error ? err.message : err);
  }

  // Check if linked to a customer/member read-only passbook
  try {
    const portalSnap = await getDoc(doc(db, 'memberPortal', key));
    if (portalSnap.exists()) {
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
          memberId: data.memberId,
          memberName: data.memberName || baseName,
        };
      }
    }
  } catch (err) {
    console.warn('Member portal lookup skipped:', err instanceof Error ? err.message : err);
  }

  return { role: 'none', displayName: baseName, email };
}

/**
 * Load full cooperative state for Admin / Officers (quota-bounded queries).
 * Never seeds mock data into live Firestore.
 */
export async function loadStaffSamityState(): Promise<SamityState> {
  // 1. Config
  let config: SamityConfig = { ...DEFAULT_CONFIG };
  try {
    const cfgSnap = await getDoc(doc(db, 'samity', 'config'));
    if (cfgSnap.exists()) {
      const d = cfgSnap.data();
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
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'samity/config');
  }

  // 2. Officers
  const officers: OfficerRecord[] = [];
  try {
    const offSnap = await getDocs(query(collection(db, 'officers'), limit(50)));
    offSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d.email && typeof d.active === 'boolean') {
        officers.push({
          email: String(d.email).toLowerCase(),
          name: String(d.name || ''),
          role: (d.role as OfficerRole) || 'ক্যাশিয়ার',
          active: d.active,
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'officers');
  }

  // 3. Members
  const members: MemberRecord[] = [];
  try {
    const memSnap = await getDocs(query(collection(db, 'members'), limit(300)));
    memSnap.forEach((docSnap) => {
      const d = docSnap.data();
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
          ? d.shareHistory
          : [{ effectiveFrom: config.startIso, shares: Number(d.currentShares) || 1, note: 'প্রাথমিক শেয়ার' }],
        inactive: !!d.inactive,
      });
    });
    members.sort((a, b) => a.id - b.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'members');
  }

  // 4. Weekly entries per member (bounded per member subcollection)
  const entriesByMember: Record<string, Record<string, WeeklyEntryRecord>> = {};
  await Promise.all(
    members.map(async (m) => {
      const mid = memberDocId(m.id);
      try {
        const snap = await getDocs(query(collection(db, 'members', mid, 'entries'), limit(250)));
        if (snap.empty) return;
        const map: Record<string, WeeklyEntryRecord> = {};
        snap.forEach((eDoc) => {
          const d = eDoc.data();
          const iso = isValidIso(d.iso) ? d.iso : eDoc.id;
          if (!isValidIso(iso)) return;
          map[iso] = {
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
            covers: Array.isArray(d.covers) ? d.covers.filter(isValidIso) : [],
            collector: String(d.collector || ''),
            note: String(d.note || ''),
            updatedAtMs: toTimestampMs(d.updatedAt),
          };
        });
        entriesByMember[mid] = map;
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, `members/${mid}/entries`);
      }
    })
  );

  // 5. Cashbook income/expense
  const cashEntries: CashEntryRecord[] = [];
  try {
    const expSnap = await getDocs(query(collection(db, 'expenses'), limit(300)));
    expSnap.forEach((docSnap) => {
      const d = docSnap.data();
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
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'expenses');
  }

  // 6. Recent audit logs
  const auditLogs: AuditLogRecord[] = [];
  try {
    const logSnap = await getDocs(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80))
    );
    logSnap.forEach((docSnap) => {
      const d = docSnap.data();
      auditLogs.push({
        id: String(d.id || docSnap.id),
        who: String(d.who || ''),
        whoEmail: String(d.whoEmail || ''),
        action: String(d.action || ''),
        detail: String(d.detail || ''),
        createdAtMs: toTimestampMs(d.createdAt),
      });
    });
  } catch (err) {
    // Fallback without orderBy in case index isn't warm
    try {
      const logSnap = await getDocs(query(collection(db, 'auditLogs'), where('action', '!=', ''), limit(80)));
      logSnap.forEach((docSnap) => {
        const d = docSnap.data();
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
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.LIST, 'auditLogs');
    }
  }

  return { config, officers, members, entriesByMember, cashEntries, auditLogs };
}

/** Strictly isolated read-only load for a linked customer/member */
export async function loadMemberPortalData(memberId: string): Promise<{
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord>;
}> {
  let config: SamityConfig = { ...DEFAULT_CONFIG };
  try {
    const cfgSnap = await getDoc(doc(db, 'samity', 'config'));
    if (cfgSnap.exists()) {
      const d = cfgSnap.data();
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
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'samity/config');
  }

  let member: MemberRecord | null = null;
  try {
    const memSnap = await getDoc(doc(db, 'members', memberId));
    if (!memSnap.exists()) {
      throw new Error('আপনার সদস্য হিসাবটি পাওয়া যায়নি।');
    }
    const d = memSnap.data();
    const id = Number(d.id);
    member = {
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
        ? d.shareHistory
        : [{ effectiveFrom: config.startIso, shares: Number(d.currentShares) || 1, note: 'প্রাথমিক শেয়ার' }],
      inactive: !!d.inactive,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `members/${memberId}`);
  }

  const entries: Record<string, WeeklyEntryRecord> = {};
  try {
    const snap = await getDocs(query(collection(db, 'members', memberId, 'entries'), limit(250)));
    snap.forEach((eDoc) => {
      const d = eDoc.data();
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
        covers: Array.isArray(d.covers) ? d.covers.filter(isValidIso) : [],
        collector: String(d.collector || ''),
        note: String(d.note || ''),
        updatedAtMs: toTimestampMs(d.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `members/${memberId}/entries`);
  }

  return { config, member: member!, entries };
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

export function createLocalId(prefix: string): string {
  return makeDocId(prefix);
}
