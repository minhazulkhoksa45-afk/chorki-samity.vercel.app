# Security Specification — চরকী সঞ্চয় সমিতি (Chorki Sanchoy Samity)

## 1. Data Invariants
1. **Default Deny**: No path outside explicitly defined collections may be read or written.
2. **Verified Identity**: All authenticated mutations and PII reads require `request.auth != null && request.auth.token.email_verified == true`.
3. **Role Hierarchy (No Self-Escalation)**:
   - **Bootstrapped Admin**: `minhazulkhoksa45@gmail.com` (verified email only). Only Admin can add/edit/remove `/officers/{officerKey}`, update `/samity/config`, and permanently delete members/cashbook entries.
   - **Active Officer (4 committee roles)**: Exists in `/officers/{emailKey}` with `active == true`. Can manage members (create/update), weekly entries (create/update/delete), customer portal links, cashbook entries (create/update), and audit logs (create).
   - **Customer / Member**: Authenticated user whose verified email matches `linkedEmail` on a specific `/members/{memberId}` document. **Strictly read-only** access to their OWN `/memberPortal/{emailKey}`, their own `/members/{memberId}`, and its `/entries/{iso}` subcollection. Cannot list all members or view any other member's PII or ledger.
4. **PII Isolation**: `phone`, `address`, `guardian`, and `linkedEmail` live inside `/members/{memberId}`, blocked from anonymous users, unlinked signed-in users, and other members.
5. **Effective-Dated Share Integrity**: `shareHistory` is bounded (1–30 entries), validated by key count and positive integer bounds (`currentShares` 1–500).
6. **Temporal Integrity**: `createdAt` and `updatedAt` MUST equal `request.time` on create/update; `createdAt` and `createdBy` are immutable after creation.
7. **Immutable Audit Logs**: `/auditLogs/{logId}` supports `create` and `read` (staff only), never `update` or `delete`.

## 2. The "Dirty Dozen" Attack Payloads (All MUST Return `PERMISSION_DENIED`)
1. **Anonymous member read**: Unauthenticated client calls `getDoc(doc(db, 'members', 'm001'))`.
2. **Unverified admin spoof**: Client with `email: 'minhazulkhoksa45@gmail.com', email_verified: false` writes `/samity/config`.
3. **Self-assigned officer escalation**: Random signed-in user creates `/officers/attacker_gmail_com` with `role: 'সভাপতি', active: true`.
4. **Cross-member PII snooping**: Member A (`a@gmail.com`) calls `getDoc(doc(db, 'members', 'm002'))` owned by Member B (`b@gmail.com`).
5. **Blanket member list scraping**: Random signed-in user calls `getDocs(collection(db, 'members'))` without matching `linkedEmail`.
6. **Customer ledger tampering**: Linked member writes `/members/m001/entries/2026-12-18` setting `savings: 99999, fine: 0, paid: true`.
7. **Ghost / shadow field injection**: Officer updates `/members/m001` with extra unexpected key `isSuperAdmin: true`.
8. **Negative money poisoning**: Officer creates weekly entry with `savings: -5000` or `loanOut: -1000`.
9. **Client timestamp forgery**: Officer writes entry with client-forged `updatedAt: new Date('2020-01-01')`.
10. **ID poisoning (1.5KB junk key)**: Officer writes `/members/<1500_chars>` or invalid regex `/members/bad$id`.
11. **Unbounded array DoS**: Officer writes `covers` array with 100 entries (exceeds max 60) or `shareHistory` with 50 entries (exceeds max 30).
12. **Audit log erasure**: Officer calls `deleteDoc(doc(db, 'auditLogs', 'log1'))` or `updateDoc` to alter history.
