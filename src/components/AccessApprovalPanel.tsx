import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Check, X, Trash2, UserCheck, Smartphone, Mail } from 'lucide-react';
import {
  AccessRequestRecord,
  MemberRecord,
  OFFICER_ROLES,
  OfficerRole,
  UidAccessRecord,
} from '../domain/types';
import { fromBnDigits, toBnDigits } from '../domain/samityMath';
import {
  approveAccessAsMember,
  approveAccessAsOfficer,
  loadStaffAccessManagement,
  rejectAccessRequest,
  revokeUidAccess,
  toggleUidAccessActive,
} from '../firebase/repository';
import { ConfirmOptions } from './ConfirmDialog';

function findMatchingMemberId(req: AccessRequestRecord, members: MemberRecord[]): number {
  if (req.loginType === 'phone') {
    const reqDigits = fromBnDigits(req.loginId).replace(/[\s\-()+]/g, '');
    const hit = members.find((m) => {
      const mDigits = fromBnDigits(m.phone || '').replace(/[\s\-()+]/g, '');
      return mDigits && mDigits.endsWith(reqDigits.slice(-10));
    });
    if (hit) return hit.id;
  } else {
    const hit = members.find((m) => m.linkedEmail.toLowerCase() === req.loginId.toLowerCase());
    if (hit) return hit.id;
  }
  return 0;
}

export function AccessApprovalPanel({
  members,
  isAdmin,
  isDemo,
  onRequestConfirm,
  onNotify,
}: {
  members: MemberRecord[];
  isAdmin: boolean;
  isDemo: boolean;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [requests, setRequests] = useState<AccessRequestRecord[]>([]);
  const [grants, setGrants] = useState<UidAccessRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [roleChoice, setRoleChoice] = useState<Record<string, 'member' | 'officer'>>({});
  const [memberChoice, setMemberChoice] = useState<Record<string, number>>({});
  const [officerRoleChoice, setOfficerRoleChoice] = useState<Record<string, OfficerRole>>({});

  const refresh = useCallback(async () => {
    if (isDemo) return;
    setLoading(true);
    try {
      const res = await loadStaffAccessManagement();
      setRequests(res.requests);
      setGrants(res.grants);
      const nextMemberChoice: Record<string, number> = {};
      for (const req of res.requests) {
        nextMemberChoice[req.uid] = findMatchingMemberId(req, members);
      }
      setMemberChoice((prev) => ({ ...nextMemberChoice, ...prev }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'অনুরোধের তালিকা লোড করা যায়নি।', 'err');
    } finally {
      setLoading(false);
    }
  }, [isDemo, members, onNotify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleApprove = async (req: AccessRequestRecord) => {
    const type = isAdmin ? roleChoice[req.uid] || 'member' : 'member';
    setBusyUid(req.uid);
    try {
      if (type === 'officer') {
        const chosenRole = officerRoleChoice[req.uid] || 'ক্যাশিয়ার';
        const grant = await approveAccessAsOfficer(req, chosenRole);
        setRequests((prev) => prev.filter((r) => r.uid !== req.uid));
        setGrants((prev) => [grant, ...prev.filter((g) => g.uid !== grant.uid)]);
        onNotify(`${req.requestedName}-কে ${chosenRole} হিসেবে অনুমোদন দেওয়া হয়েছে।`);
      } else {
        const targetId = memberChoice[req.uid] || findMatchingMemberId(req, members);
        const member = members.find((m) => m.id === targetId);
        if (!member) {
          onNotify('অনুগ্রহ করে একজন সদস্য নির্বাচন করুন।', 'err');
          return;
        }
        const grant = await approveAccessAsMember(req, member);
        setRequests((prev) => prev.filter((r) => r.uid !== req.uid));
        setGrants((prev) => [grant, ...prev.filter((g) => g.uid !== grant.uid)]);
        onNotify(`${req.loginId} অ্যাকাউন্টটি "${member.name}"-এর পাসবইয়ের সাথে যুক্ত হয়েছে।`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'অনুমোদন দেওয়া যায়নি।', 'err');
    } finally {
      setBusyUid(null);
    }
  };

  const handleReject = (req: AccessRequestRecord) => {
    onRequestConfirm({
      title: 'লগইন অনুরোধ বাতিল করবেন?',
      description: `${req.requestedName} (${req.loginId})-এর প্রবেশাধিকার অনুরোধটি মুছে ফেলা হবে।`,
      danger: true,
      confirmLabel: 'বাতিল করুন',
      onConfirm: async () => {
        setBusyUid(req.uid);
        try {
          await rejectAccessRequest(req.uid);
          setRequests((prev) => prev.filter((r) => r.uid !== req.uid));
          onNotify('অনুরোধটি বাতিল করা হয়েছে।', 'info');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'বাতিল করা যায়নি।', 'err');
        } finally {
          setBusyUid(null);
        }
      },
    });
  };

  const handleToggle = async (grant: UidAccessRecord) => {
    setBusyUid(grant.uid);
    try {
      await toggleUidAccessActive(grant);
      setGrants((prev) => prev.map((g) => (g.uid === grant.uid ? { ...g, active: !g.active } : g)));
      onNotify(`${grant.displayName} ${grant.active ? 'স্থগিত' : 'সক্রিয়'} করা হয়েছে।`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'হালনাগাদ করা যায়নি।', 'err');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRevoke = (grant: UidAccessRecord) => {
    onRequestConfirm({
      title: 'লগইন প্রবেশাধিকার প্রত্যাহার করবেন?',
      description: `${grant.displayName} (${grant.loginId}) আর মোবাইল/ইমেইল পাসওয়ার্ড দিয়ে ঢুকতে পারবেন না।`,
      danger: true,
      confirmLabel: 'প্রত্যাহার করুন',
      onConfirm: async () => {
        setBusyUid(grant.uid);
        try {
          await revokeUidAccess(grant.uid);
          setGrants((prev) => prev.filter((g) => g.uid !== grant.uid));
          onNotify('প্রবেশাধিকার প্রত্যাহার করা হয়েছে।', 'info');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'প্রত্যাহার করা যায়নি।', 'err');
        } finally {
          setBusyUid(null);
        }
      },
    });
  };

  if (isDemo) {
    return (
      <section className="bg-white border border-[#dde5df] rounded-xl p-5 lg:col-span-12">
        <h3 className="text-base font-bold text-[#14211a]">মোবাইল নাম্বার / ইমেইল পাসওয়ার্ড অনুমোদন</h3>
        <p className="text-sm text-[#4a5d52] mt-1">
          সদস্য বা পরিচালকগণ নতুন মোবাইল নাম্বার বা ইমেইল পাসওয়ার্ড অ্যাকাউন্ট খুললে আসল গুগল লগইন অবস্থায় এখানে অনুমোদনের তালিকা দেখা যাবে।
        </p>
      </section>
    );
  }

  return (
    <section className="bg-white border border-[#dde5df] rounded-xl overflow-hidden lg:col-span-12">
      <div className="px-5 py-4 border-b border-[#dde5df] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-[#14211a]">মোবাইল / ইমেইল পাসওয়ার্ড অ্যাকাউন্ট অনুমোদন</h3>
          <p className="text-xs text-[#4a5d52] mt-0.5">
            কেউ মোবাইল নাম্বার বা ইমেইল দিয়ে নতুন অ্যাকাউন্ট খুললে এখানে দেখে এক ক্লিকে নির্দিষ্ট সদস্যের পাসবই বা পরিচালকের দায়িত্ব দিন।
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold text-[#14211a] hover:bg-[#f4f7f5]"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#0e5a36] ${loading ? 'animate-spin' : ''}`} />
          <span>রিফ্রেশ</span>
        </button>
      </div>

      {/* Pending Requests */}
      <div className="p-5 space-y-3 border-b border-[#ebf0ec]">
        <p className="text-xs font-semibold text-[#35483d]">
          অপেক্ষমাণ অনুরোধ ({toBnDigits(requests.length)})
        </p>
        {requests.length === 0 ? (
          <p className="text-sm text-[#5d7065] py-2">এই মুহূর্তে কোনো নতুন লগইন অনুরোধ অপেক্ষমাণ নেই।</p>
        ) : (
          <ul className="divide-y divide-[#ebf0ec] border border-[#dde5df] rounded-lg">
            {requests.map((req) => {
              const type = isAdmin ? roleChoice[req.uid] || 'member' : 'member';
              const busy = busyUid === req.uid;
              return (
                <li key={req.uid} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-bold text-[#14211a] flex items-center gap-1.5">
                      {req.loginType === 'phone' ? (
                        <Smartphone className="w-3.5 h-3.5 text-[#0e5a36]" />
                      ) : (
                        <Mail className="w-3.5 h-3.5 text-[#0e5a36]" />
                      )}
                      <span>{req.requestedName}</span>
                    </p>
                    <p className="text-xs text-[#54665c] tabular-nums-bn">
                      {req.loginType === 'phone' ? toBnDigits(req.loginId) : req.loginId}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAdmin && (
                      <select
                        value={type}
                        onChange={(e) =>
                          setRoleChoice((prev) => ({
                            ...prev,
                            [req.uid]: e.target.value as 'member' | 'officer',
                          }))
                        }
                        className="h-9 px-2.5 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold"
                      >
                        <option value="member">সদস্য (পাসবই)</option>
                        <option value="officer">পরিচালক</option>
                      </select>
                    )}

                    {type === 'officer' ? (
                      <select
                        value={officerRoleChoice[req.uid] || 'ক্যাশিয়ার'}
                        onChange={(e) =>
                          setOfficerRoleChoice((prev) => ({
                            ...prev,
                            [req.uid]: e.target.value as OfficerRole,
                          }))
                        }
                        className="h-9 px-2.5 rounded-lg border border-[#c8d4cc] bg-white text-xs"
                      >
                        {OFFICER_ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    ) : (
                      <select
                        value={memberChoice[req.uid] ?? findMatchingMemberId(req, members)}
                        onChange={(e) =>
                          setMemberChoice((prev) => ({
                            ...prev,
                            [req.uid]: Number(e.target.value),
                          }))
                        }
                        className="h-9 px-2.5 rounded-lg border border-[#c8d4cc] bg-white text-xs max-w-[240px]"
                      >
                        <option value={0}>— সদস্য নির্বাচন করুন —</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            #{toBnDigits(m.code)} — {m.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      disabled={
                        busy ||
                        (type === 'member' && !(memberChoice[req.uid] ?? findMatchingMemberId(req, members)))
                      }
                      onClick={() => handleApprove(req)}
                      className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#0e5a36] text-white text-xs font-semibold hover:bg-[#093d24] disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>অনুমোদন</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReject(req)}
                      className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg border border-[#e5c2be] bg-white text-xs font-semibold text-[#b42318] hover:bg-[#fef3f2] disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>বাতিল</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Approved Accounts */}
      <div className="p-5 space-y-3">
        <p className="text-xs font-semibold text-[#35483d] flex items-center gap-1.5">
          <UserCheck className="w-3.5 h-3.5 text-[#0e5a36]" />
          <span>অনুমোদিত মোবাইল / ইমেইল অ্যাকাউন্ট ({toBnDigits(grants.length)})</span>
        </p>
        {grants.length === 0 ? (
          <p className="text-sm text-[#5d7065] py-1">এখনো কোনো মোবাইল বা ইমেইল পাসওয়ার্ড অ্যাকাউন্ট অনুমোদন করা হয়নি।</p>
        ) : (
          <ul className="divide-y divide-[#ebf0ec] border border-[#dde5df] rounded-lg">
            {grants.map((g) => {
              const busy = busyUid === g.uid;
              const canManage = isAdmin || g.role === 'member';
              return (
                <li key={g.uid} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#14211a]">
                      {g.displayName}
                      <span className="font-normal text-[#0e5a36]">
                        {' '}· {g.role === 'officer' ? g.officerRole || 'পরিচালক' : 'সদস্য পাসবই'}
                      </span>
                    </p>
                    <p className="text-xs text-[#54665c] tabular-nums-bn">
                      {g.loginType === 'phone' ? toBnDigits(g.loginId) : g.loginId} · {g.active ? 'সক্রিয়' : 'স্থগিত'}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggle(g)}
                        className="px-2.5 py-1 rounded-lg border border-[#c8d4cc] bg-white text-xs font-semibold hover:bg-[#eef3ef]"
                      >
                        {g.active ? 'স্থগিত' : 'সক্রিয়'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRevoke(g)}
                        aria-label={`${g.displayName} প্রত্যাহার`}
                        className="p-1.5 rounded-lg text-[#b42318] hover:bg-[#fef3f2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
