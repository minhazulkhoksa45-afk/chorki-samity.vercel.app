import React, { useMemo, useState } from 'react';
import {
  X,
  MessageCircle,
  Smartphone,
  Copy,
  Check,
  Printer,
  FileText,
  BellRing,
} from 'lucide-react';
import { MemberRecord, SamityConfig, WeeklyEntryRecord } from '../domain/types';
import {
  buildArrearsReminderText,
  buildMemberReceiptText,
  buildSmsUrl,
  buildWhatsAppUrl,
  normalizeBdPhoneForWa,
} from '../domain/cooperativeExtras';
import { formatIsoToBnDate, toBnDigits } from '../domain/samityMath';

export function ReceiptShareModal({
  config,
  member,
  entries,
  iso,
  initialMode = 'receipt',
  onClose,
  onNotify,
}: {
  config: SamityConfig;
  member: MemberRecord;
  entries: Record<string, WeeklyEntryRecord> | undefined;
  iso: string;
  initialMode?: 'receipt' | 'reminder';
  onClose: () => void;
  onNotify?: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [mode, setMode] = useState<'receipt' | 'reminder'>(initialMode);
  const [copied, setCopied] = useState(false);

  const hasValidPhone = useMemo(
    () => normalizeBdPhoneForWa(member.phone).length > 0,
    [member.phone]
  );

  const messageText = useMemo(() => {
    if (mode === 'reminder') {
      return buildArrearsReminderText({ config, member, entries, iso });
    }
    return buildMemberReceiptText({ config, member, entries, iso });
  }, [mode, config, member, entries, iso]);

  const waUrl = useMemo(() => buildWhatsAppUrl(member.phone, messageText), [member.phone, messageText]);
  const smsUrl = useMemo(() => buildSmsUrl(member.phone, messageText), [member.phone, messageText]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(messageText);
      setCopied(true);
      onNotify?.('বার্তাটি কপি করা হয়েছে।');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.('কপি করা যায়নি, অনুগ্রহ করে হাতে সিলেক্ট করে কপি করুন।', 'err');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f2744]/55 flex items-center justify-center p-3 sm:p-5 no-print-bg"
      role="dialog"
      aria-modal="true"
      aria-label="রসিদ ও বকেয়া রিমাইন্ডার"
    >
      <div className="bg-white border border-[#dde3ec] rounded-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-[#0f2744] text-white flex items-start justify-between gap-3 no-print">
          <div className="min-w-0">
            <h3 className="text-base font-bold leading-tight truncate">
              #{toBnDigits(member.code)} {member.name}
            </h3>
            <p className="text-xs text-[#bfd1e5] mt-0.5 tabular-nums-bn">
              তারিখ: {formatIsoToBnDate(iso)}
              {member.phone ? ` · ${toBnDigits(member.phone)}` : ' · মোবাইল নম্বর নেই'}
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

        {/* Mode toggle */}
        <div className="px-5 pt-4 no-print">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#edf1f6]">
            <button
              type="button"
              onClick={() => setMode('receipt')}
              className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'receipt' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>আদায় রসিদ</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('reminder')}
              className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'reminder' ? 'bg-white text-[#0f2744]' : 'text-[#4e6075] hover:text-[#111e2e]'
              }`}
            >
              <BellRing className="w-3.5 h-3.5" />
              <span>বকেয়া রিমাইন্ডার</span>
            </button>
          </div>
        </div>

        {/* Receipt preview body */}
        <div className="p-5 overflow-y-auto space-y-3">
          {!hasValidPhone && (
            <div className="px-3.5 py-2.5 rounded-xl bg-[#fef7e6] border border-[#f0d59a] text-xs text-[#78350f] no-print">
              এই সদস্যের সঠিক মোবাইল নম্বর যুক্ত নেই। তবুও টেক্সট কপি করে বা সরাসরি হোয়াটসঅ্যাপে গিয়ে পাঠাতে পারবেন।
            </div>
          )}

          <div className="rounded-xl border border-[#dde3ec] bg-[#f8fafc] p-4">
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#111e2e] tabular-nums-bn m-0">
              {messageText}
            </pre>
          </div>
        </div>

        {/* Actions */}
        <div className="px-5 py-4 border-t border-[#e8edf3] bg-white space-y-2.5 no-print">
          <div className="grid grid-cols-2 gap-2.5">
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 h-10 rounded-xl bg-[#0f766e] hover:bg-[#115e59] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>হোয়াটসঅ্যাপে পাঠান</span>
            </a>
            <a
              href={smsUrl}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f4f6f9] text-[#0f2744] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-4 h-4 shrink-0 text-[#0f766e]" />
              <span>SMS পাঠান</span>
            </a>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center justify-center gap-2 h-9 rounded-xl border border-[#dde3ec] bg-[#f8fafc] hover:bg-[#edf1f6] text-[#111e2e] text-xs font-semibold transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#0f766e]" /> : <Copy className="w-3.5 h-3.5 text-[#4e6075]" />}
              <span>{copied ? 'কপি হয়েছে' : 'টেক্সট কপি করুন'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center justify-center gap-2 h-9 rounded-xl border border-[#dde3ec] bg-[#f8fafc] hover:bg-[#edf1f6] text-[#111e2e] text-xs font-semibold transition-colors"
            >
              <Printer className="w-3.5 h-3.5 text-[#4e6075]" />
              <span>রসিদ প্রিন্ট</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
