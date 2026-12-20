import React from 'react';
import { ShieldCheck, Users, BookOpen, LogIn, Play, AlertCircle } from 'lucide-react';
import { DEFAULT_CONFIG } from '../domain/types';

export function SignInView({
  busy,
  errorMessage,
  unassignedEmail,
  onGoogleSignIn,
  onSignOut,
  onStartDemo,
}: {
  busy: boolean;
  errorMessage: string | null;
  unassignedEmail: string | null;
  onGoogleSignIn: () => void;
  onSignOut: () => void;
  onStartDemo: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#f4f7f5] flex flex-col">
      {/* Minimal clean header */}
      <header className="w-full max-w-6xl mx-auto px-5 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/chorki-logo.png"
            alt="চরকী সঞ্চয় সমিতি লোগো"
            className="w-11 h-11 rounded-xl object-cover border border-[#dde5df] bg-white shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-[#093d24] leading-tight truncate">
              {DEFAULT_CONFIG.name}
            </h1>
            <p className="text-xs text-[#4a5d52] truncate">{DEFAULT_CONFIG.address}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onStartDemo}
          className="px-3.5 py-2 rounded-lg border border-[#c8d4cc] bg-white text-sm font-semibold text-[#0e5a36] hover:bg-[#eef4f0] transition-colors whitespace-nowrap shrink-0"
        >
          ডেমো দেখুন
        </button>
      </header>

      {/* Main split hero */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-5 py-8 md:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-3">
            <p className="text-sm font-semibold text-[#a17a0a] tracking-wide">
              সাপ্তাহিক হিসাব · স্বচ্ছ পাসবই · স্থাপিত {DEFAULT_CONFIG.established}
            </p>
            <h2 className="text-3xl sm:text-4xl md:text-[2.65rem] font-bold text-[#0f2419] leading-[1.2]">
              সমিতির সঞ্চয়, ঋণ ও জরিমানার হিসাব এখন একক নিরাপদ ওয়েব পোর্টালে
            </h2>
            <p className="text-base text-[#3d5246] leading-relaxed max-w-2xl">
              প্রতি শুক্রবারে একজন সদস্যে টিক দিলে কেবল সেই সদস্যের সেই সপ্তাহই আদায় হবে। প্রতিটি বকেয়া সপ্তাহের জরিমানা আলাদাভাবে আংশিক বা সম্পূর্ণ মাফ করা যাবে এবং ভবিষ্যতের শেয়ার পরিবর্তন করলে পুরনো হিসাব কখনো বদলাবে না।
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#dde5df]">
            <div className="pt-3 space-y-1">
              <div className="flex items-center gap-2 text-[#0e5a36] font-bold text-sm">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>অ্যাডমিন ও ৪ পরিচালক</span>
              </div>
              <p className="text-xs text-[#4a5d52] leading-relaxed">
                সভাপতি, সাধারণ সম্পাদক, ক্যাশিয়ার ও কোষাধ্যক্ষের জন্য আলাদা ইমেইল-ভিত্তিক প্রবেশাধিকার।
              </p>
            </div>
            <div className="pt-3 space-y-1">
              <div className="flex items-center gap-2 text-[#0e5a36] font-bold text-sm">
                <Users className="w-4 h-4 shrink-0" />
                <span>আলাদা হিসাব ও মাফ</span>
              </div>
              <p className="text-xs text-[#4a5d52] leading-relaxed">
                সাপ্তাহিক আদায়, বকেয়া, আংশিক জরিমানা মাফ ও কারণ সংরক্ষণ সম্পূর্ণ আলাদাভাবে।
              </p>
            </div>
            <div className="pt-3 space-y-1">
              <div className="flex items-center gap-2 text-[#0e5a36] font-bold text-sm">
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>গ্রাহকের পাসবই</span>
              </div>
              <p className="text-xs text-[#4a5d52] leading-relaxed">
                সদস্যরা নিজ গুগল অ্যাকাউন্ট দিয়ে ঢুকে শুধু নিজের সঞ্চয়, ঋণ ও কিস্তির হিসাব দেখতে পারবেন।
              </p>
            </div>
          </div>
        </section>

        {/* Sign-in card */}
        <section className="lg:col-span-5">
          <div className="bg-white border border-[#dde5df] rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="space-y-1.5">
              <h3 className="text-xl font-bold text-[#14211a]">পোর্টালে প্রবেশ করুন</h3>
              <p className="text-sm text-[#4a5d52] leading-relaxed">
                অ্যাডমিন, পরিচালক বা নিবন্ধিত সদস্য হিসেবে প্রবেশ করতে আপনার গুগল অ্যাকাউন্ট দিয়ে সাইন-ইন করুন।
              </p>
            </div>

            {unassignedEmail && (
              <div className="p-3.5 rounded-xl bg-[#fcf5e0] border border-[#e6d194] text-[#5c4503] text-sm space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="leading-snug">
                    <p className="font-semibold">অনুমোদন বাকি আছে</p>
                    <p className="text-xs mt-1">
                      <strong>{unassignedEmail}</strong> ইমেইলটি এখনো পরিচালক বা কোনো সদস্যের পাসবইয়ের সাথে যুক্ত করা হয়নি। অনুগ্রহ করে প্রধান অ্যাডমিনের সাথে যোগাযোগ করুন।
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="text-xs font-semibold underline hover:text-[#3d2d00]"
                >
                  অন্য গুগল অ্যাকাউন্ট দিয়ে চেষ্টা করুন
                </button>
              </div>
            )}

            {errorMessage && (
              <div className="p-3.5 rounded-xl bg-[#fef3f2] border border-[#fecdca] text-[#912018] text-sm flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMessage}</span>
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                disabled={busy}
                onClick={onGoogleSignIn}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl bg-[#0e5a36] hover:bg-[#093d24] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>{busy ? 'যাচাই করা হচ্ছে...' : 'গুগল অ্যাকাউন্ট দিয়ে প্রবেশ করুন'}</span>
              </button>

              <div className="flex items-center gap-3 text-xs text-[#64756a]">
                <span className="flex-1 h-px bg-[#dde5df]" />
                <span>অথবা</span>
                <span className="flex-1 h-px bg-[#dde5df]" />
              </div>

              <button
                type="button"
                onClick={onStartDemo}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-[#c8d4cc] bg-[#f4f7f5] hover:bg-[#e8efe9] text-[#14211a] text-sm font-semibold transition-colors"
              >
                <Play className="w-4 h-4 shrink-0 text-[#0e5a36]" />
                <span>ডেমো দেখুন (লোকাল প্রিভিউ)</span>
              </button>
            </div>

            <p className="text-xs text-[#5d7065] leading-relaxed">
              লোকাল প্রিভিউ কেবল আপনার ব্রাউজারে নমুনা হিসাব দেখায়। আসল তথ্য নিরাপদে ক্লাউড ডাটাবেজে সংরক্ষিত থাকে।
            </p>
          </div>
        </section>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-5 py-4 text-xs text-[#5d7065] flex flex-wrap items-center justify-between gap-2 border-t border-[#dde5df]">
        <span>© {DEFAULT_CONFIG.name} · {DEFAULT_CONFIG.address}</span>
        <span>স্বচ্ছ ও নিরাপদ সঞ্চয় ব্যবস্থাপনা</span>
      </footer>
    </div>
  );
}
