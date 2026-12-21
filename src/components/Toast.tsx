import React, { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export type ToastType = 'ok' | 'err' | 'info';

export interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastItem | null;
  onDismiss: () => void;
}) {
  const toastId = toast?.id;
  useEffect(() => {
    if (toastId === undefined) return;
    const t = setTimeout(onDismiss, 3600);
    return () => clearTimeout(t);
  }, [toastId, onDismiss]);

  if (!toast) return null;

  const tone =
    toast.type === 'err'
      ? 'bg-[#7a1b14] text-white border-[#99241b]'
      : toast.type === 'info'
        ? 'bg-[#1c3226] text-white border-[#2d4d3b]'
        : 'bg-[#093d24] text-white border-[#0e5a36]';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-2rem)] max-w-md no-print"
    >
      <div className={`flex items-center gap-3 px-4 py-3 rounded-xl border ${tone} shadow-lg`}>
        {toast.type === 'err' ? (
          <AlertCircle className="w-5 h-5 shrink-0" />
        ) : toast.type === 'info' ? (
          <Info className="w-5 h-5 shrink-0" />
        ) : (
          <CheckCircle2 className="w-5 h-5 shrink-0" />
        )}
        <p className="text-sm font-medium flex-1 leading-snug">{toast.message}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="বার্তা বন্ধ করুন"
          className="p-1 rounded hover:bg-white/15 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
