import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<unknown>;
}

export function ConfirmDialog({
  options,
  onClose,
}: {
  options: ConfirmOptions | null;
  onClose: () => void;
}) {
  if (!options) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-[110] bg-black/50 flex items-center justify-center p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white border border-[#dde3ec] rounded-xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#dde3ec]">
          <div className="flex items-center gap-2.5">
            {options.danger && <AlertTriangle className="w-5 h-5 text-[#b91c1c] shrink-0" />}
            <h2 id="confirm-dialog-title" className="text-lg font-bold text-[#111e2e]">
              {options.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="p-1 rounded-lg text-[#4e6075] hover:bg-[#f4f6f9]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4">
          <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-line">
            {options.description}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 bg-[#f4f6f9] border-t border-[#dde3ec]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[#cbd5e1] bg-white text-sm font-semibold text-[#111e2e] hover:bg-[#eef2ef] transition-colors whitespace-nowrap"
          >
            {options.cancelLabel || 'বাতিল'}
          </button>
          <button
            type="button"
            onClick={() => {
              const fn = options.onConfirm;
              onClose();
              void Promise.resolve(fn()).catch((err) => {
                console.error('Confirm action failed:', err);
              });
            }}
            className={`px-4 py-2 rounded-lg text-sm font-semibold text-white transition-colors whitespace-nowrap ${
              options.danger
                ? 'bg-[#b91c1c] hover:bg-[#911c13]'
                : 'bg-[#0f766e] hover:bg-[#0f2744]'
            }`}
          >
            {options.confirmLabel || 'নিশ্চিত করুন'}
          </button>
        </div>
      </div>
    </div>
  );
}
