import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

type InstallVariant = 'sidebar' | 'headerIcon' | 'portal' | 'signin';

export function PWAInstallButton({ variant = 'sidebar' }: { variant?: InstallVariant }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  const label = isIOS ? 'আইফোনে অ্যাপ ইনস্টল' : 'অ্যাপ ইনস্টল করুন';

  const buttonClass =
    variant === 'sidebar'
      ? 'w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#166d43] hover:bg-[#1a7f4e] text-white text-xs font-semibold transition-colors whitespace-nowrap border border-white/15'
      : variant === 'headerIcon'
        ? 'p-2 rounded-lg bg-[#166d43] text-white hover:bg-[#1a7f4e]'
        : variant === 'portal'
          ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#166d43] hover:bg-[#1a7f4e] text-white text-xs font-semibold transition-colors whitespace-nowrap border border-white/15'
          : 'w-full h-10 inline-flex items-center justify-center gap-2 px-4 rounded-xl border border-[#0f766e]/30 bg-[#eefaf8] hover:bg-[#d9f3ee] text-[#0f2744] text-xs font-semibold transition-colors whitespace-nowrap';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label={label}
        title={label}
        className={buttonClass}
      >
        {isIOS ? <Share className="w-4 h-4 shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
        {variant !== 'headerIcon' && <span>{label}</span>}
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="আইফোনে অ্যাপ ইনস্টল করার নিয়ম"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl text-[#111e2e] space-y-3">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-[#0f2744]">আইফোনে অ্যাপ হিসেবে রাখুন</h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="বন্ধ করুন"
                className="p-1 rounded-lg text-[#586a7e] hover:bg-[#f4f6f9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-sm text-[#334155] space-y-2 list-decimal list-inside leading-relaxed">
              <li>Safari ব্রাউজারের নিচে <strong>Share</strong> আইকনে চাপুন।</li>
              <li>নিচে স্ক্রল করে <strong>Add to Home Screen</strong> সিলেক্ট করুন।</li>
              <li>উপরে <strong>Add</strong> চাপলেই হোম স্ক্রিনে অ্যাপ আইকন চলে আসবে।</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full h-10 rounded-xl bg-[#0f766e] hover:bg-[#0f2744] text-white text-sm font-semibold transition-colors"
            >
              বুঝেছি
            </button>
          </div>
        </div>
      )}
    </>
  );
}
