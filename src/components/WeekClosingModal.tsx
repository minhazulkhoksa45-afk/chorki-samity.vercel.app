import React, { useMemo, useState } from 'react';
import { X, Lock, Unlock, CheckCircle2, AlertTriangle } from 'lucide-react';
import { SamityState, WeekClosingRecord } from '../domain/types';
import { computeFridayClosingSnapshot } from '../domain/cooperativeExtras';
import { formatBnMoney, round2, toBnDigits } from '../domain/samityMath';

export function WeekClosingModal({
  state,
  iso,
  existingClosing,
  isAdmin,
  collectorName,
  onSaveClosing,
  onToggleAutoLock,
  onClose,
}: {
  state: SamityState;
  iso: string;
  existingClosing?: WeekClosingRecord | null;
  isAdmin: boolean;
  collectorName: string;
  onSaveClosing: (closing: WeekClosingRecord, isUpdate: boolean) => Promise<boolean>;
  onToggleAutoLock?: (next: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  const snap = useMemo(() => computeFridayClosingSnapshot(state, iso), [state, iso]);
  const [countedText, setCountedText] = useState<string>(
    existingClosing ? String(existingClosing.countedCash) : String(snap.expectedCash)
  );
  const [note, setNote] = useState<string>(existingClosing?.note || '');
  const [saving, setSaving] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);

  const isLocked = !!existingClosing?.locked;
  const canEdit = !isLocked;
  const autoLockEnabled = !!state.config.autoLockOnComplete;
  const countedCash = round2(Number(countedText) || 0);
  const diff = round2(countedCash - snap.expectedCash);

  const handleCloseWeek = async () => {
    setSaving(true);
    try {
      const ok = await onSaveClosing(
        {
          iso,
          expectedCash: snap.expectedCash,
          countedCash,
          diff,
          note: note.trim().slice(0, 240),
          locked: true,
          closedBy: collectorName,
          closedAtMs: existingClosing?.closedAtMs || Date.now(),
        },
        !!existingClosing
      );
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleUnlockWeek = async () => {
    if (!existingClosing || !isAdmin) return;
    setSaving(true);
    try {
      const ok = await onSaveClosing(
        {
          ...existingClosing,
          locked: false,
          note: note.trim().slice(0, 240),
        },
        true
      );
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAuto = async (checked: boolean) => {
    if (!onToggleAutoLock || !isAdmin) return;
    setTogglingAuto(true);
    try {
      await onToggleAutoLock(checked);
    } finally {
      setTogglingAuto(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f2744]/55 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="শুক্রবারের ক্যাশ ক্লোজিং"
    >
      <div className="bg-white border border-[#dde3ec] rounded-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-4 bg-[#0f2744] text-white flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold leading-tight flex items-center gap-2">
              {isLocked ? <Lock className="w-4 h-4 text-[#fcd34d]" /> : <CheckCircle2 className="w-4 h-4 text-[#7bd0c3]" />}
              <span>শুক্রবারের ক্যাশ ক্লোজিং ও লক</span>
            </h3>
            <p className="text-xs text-[#bfd1e5] mt-0.5 tabular-nums-bn">
              সপ্তাহ #{snap.bnSerial} · {snap.bnDate} · আদায় {toBnDigits(snap.paidCount)}/{toBnDigits(snap.activeCount)} জন
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {isLocked && (
            <div className="p-3.5 rounded-xl bg-[#fef7e6] border border-[#f0d59a] text-xs text-[#78350f] flex items-start gap-2.5">
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#b45309]" />
              <div>
                <p className="font-semibold">এই সপ্তাহের সব হিসাব লক করা আছে</p>
                <p className="mt-0.5">
                  ক্লোজ করেছেন: {existingClosing?.closedBy || 'পরিচালক'}।{' '}
                  {isAdmin
                    ? 'কোনো পরিবর্তন করতে চাইলে আগে নিচের "সপ্তাহ আনলক করুন" বাটনে চাপুন।'
                    : 'কোনো ভুল সংশোধনের জন্য প্রধান অ্যাডমিনকে আনলক করতে বলুন।'}
                </p>
              </div>
            </div>
          )}

          {/* System cash breakdown */}
          <div className="rounded-xl border border-[#dde3ec] bg-[#f8fafc] p-4 space-y-2 text-xs tabular-nums-bn">
            <p className="font-bold text-[#111e2e] text-sm">হিসাব অনুযায়ী দিনের নিট ক্যাশ</p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[#4e6075]">
              <span>সঞ্চয় জমা: <strong className="text-[#0f766e]">{formatBnMoney(snap.savingsIn)}</strong></span>
              <span>ঋণ প্রদান: <strong className="text-[#b91c1c]">{formatBnMoney(snap.loanOut)}</strong></span>
              <span>ঋণ আদায়: <strong className="text-[#0f766e]">{formatBnMoney(snap.loanIn)}</strong></span>
              <span>সঞ্চয় উত্তোলন: <strong className="text-[#b91c1c]">{formatBnMoney(snap.withdrawOut)}</strong></span>
              <span>চার্জ+জরিমানা: <strong className="text-[#0f766e]">{formatBnMoney(snap.chargeIn + snap.fineIn)}</strong></span>
              <span>খরচ: <strong className="text-[#b91c1c]">{formatBnMoney(snap.expenseOut)}</strong></span>
            </div>
            <div className="pt-2 border-t border-[#dde3ec] flex items-center justify-between text-sm">
              <span className="font-semibold text-[#111e2e]">প্রত্যাশিত নিট নগদ</span>
              <span className="font-bold text-[#0f2744] text-base">{formatBnMoney(snap.expectedCash)}</span>
            </div>
          </div>

          {/* Counted physical cash */}
          <div className="space-y-3">
            <div>
              <label htmlFor="closing-counted" className="block text-xs font-semibold text-[#334155] mb-1">
                হাতে গোনা প্রকৃত নগদ টাকা (৳)
              </label>
              <input
                id="closing-counted"
                type="number"
                disabled={!canEdit}
                value={countedText}
                onChange={(e) => setCountedText(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl border border-[#cbd5e1] bg-white disabled:bg-[#f4f6f9] disabled:text-[#64748b] text-base font-bold text-[#0f2744] tabular-nums-bn"
              />
            </div>

            <div className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-sm tabular-nums-bn ${
              diff === 0
                ? 'bg-[#f0fdfa] border-[#99ddd2] text-[#0f766e]'
                : 'bg-[#fef2f2] border-[#f5c4c4] text-[#b91c1c]'
            }`}>
              <span className="inline-flex items-center gap-1.5 font-semibold text-xs">
                {diff === 0 ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                {diff === 0 ? 'ক্যাশ সম্পূর্ণ মিলেছে!' : diff > 0 ? 'ক্যাশে অতিরিক্ত টাকা আছে' : 'ক্যাশে ঘাটতি আছে'}
              </span>
              <span className="font-bold">{diff > 0 ? '+' : ''}{formatBnMoney(diff)}</span>
            </div>

            <div>
              <label htmlFor="closing-note" className="block text-xs font-semibold text-[#334155] mb-1">
                মন্তব্য / নোট (ঐচ্ছিক)
              </label>
              <input
                id="closing-note"
                type="text"
                disabled={!canEdit}
                maxLength={240}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="যেমন: সব টাকা ক্যাশিয়ারের কাছে জমা দেওয়া হলো"
                className="w-full h-10 px-3 rounded-xl border border-[#cbd5e1] bg-white disabled:bg-[#f4f6f9] disabled:text-[#64748b] text-sm text-[#111e2e]"
              />
            </div>

            {isAdmin && onToggleAutoLock && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#dde3ec] bg-[#f8fafc] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={togglingAuto}
                  checked={autoLockEnabled}
                  onChange={(e) => handleToggleAuto(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#0f766e] rounded shrink-0"
                />
                <span className="text-xs text-[#334155] leading-relaxed">
                  <strong className="text-[#0f2744] block">সব আদায় সম্পন্ন হলে অটো-লক</strong>
                  চালু থাকলে কোনো শুক্রবারে সব সক্রিয় সদস্যের আদায় শেষ হওয়ার সাথে সাথে সেই সপ্তাহ স্বয়ংক্রিয়ভাবে লক হয়ে যাবে।
                </span>
              </label>
            )}
          </div>
        </div>

        <div className="px-5 py-4 border-t border-[#e8edf3] flex flex-wrap items-center justify-end gap-2.5">
          {isLocked && isAdmin && (
            <button
              type="button"
              disabled={saving}
              onClick={handleUnlockWeek}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border border-[#f0d59a] bg-[#fef7e6] hover:bg-[#faeac4] text-[#78350f] text-sm font-semibold disabled:opacity-60 mr-auto"
            >
              <Unlock className="w-4 h-4" />
              <span>{saving ? 'আনলক হচ্ছে...' : 'সপ্তাহ আনলক করুন'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f4f6f9] text-sm font-semibold text-[#111e2e]"
          >
            বন্ধ করুন
          </button>
          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={handleCloseWeek}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[#0f766e] hover:bg-[#115e59] text-white text-sm font-semibold disabled:opacity-60"
            >
              <Lock className="w-4 h-4" />
              <span>{saving ? 'সংরক্ষণ হচ্ছে...' : 'ক্যাশ মিলিয়ে লক করুন'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
