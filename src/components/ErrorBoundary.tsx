import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = 'অ্যাপটি চালানোর সময় একটি অপ্রত্যাশিত ত্রুটি ঘটেছে।';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.error) {
        const lower = String(parsed.error).toLowerCase();
        if (lower.includes('permission') || lower.includes('insufficient')) {
          message = 'এই তথ্য দেখার বা পরিবর্তনের অনুমতি নেই। অনুগ্রহ করে সঠিক গুগল অ্যাকাউন্ট দিয়ে সাইন-ইন করুন।';
        } else if (lower.includes('quota') || lower.includes('resource-exhausted')) {
          message = 'ডাটাবেজের দৈনিক কোটা সীমা শেষ হয়েছে। অনুগ্রহ করে পরে চেষ্টা করুন বা ফায়ারবেস কনসোল দেখুন।';
        } else {
          message = `ডাটাবেজ ত্রুটি: ${parsed.error}`;
        }
      }
    } catch {
      if (error?.message) message = error.message;
    }
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: Error) {
    console.error('UI ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#dde5df] rounded-xl p-6 text-center">
            <AlertTriangle className="w-10 h-10 text-[#b42318] mx-auto mb-3" />
            <h1 className="text-xl font-bold text-[#14211a] mb-2">একটি সমস্যা হয়েছে</h1>
            <p className="text-sm text-[#4a5d52] leading-relaxed mb-5">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0e5a36] text-white text-sm font-semibold hover:bg-[#093d24] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              পুনরায় লোড করুন
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
