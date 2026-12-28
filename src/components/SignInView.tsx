import React, { useState } from 'react';
import { Eye, EyeOff, AlertCircle, CheckCircle2, LogOut } from 'lucide-react';
import { DEFAULT_CONFIG } from '../domain/types';
import { PWAInstallButton } from './PWAInstallButton';

type AuthMode = 'login' | 'register';

function GoogleMark() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-4 h-4 shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function SignInView({
  busy,
  errorMessage,
  noticeMessage,
  unassignedLabel,
  defaultRequestName,
  onGoogleSignIn,
  onPasswordSignIn,
  onPasswordSignUp,
  onPasswordReset,
  onRefreshAccess,
  onSubmitAccessRequest,
  onSignOut,
}: {
  busy: boolean;
  errorMessage: string | null;
  noticeMessage: string | null;
  unassignedLabel: string | null;
  defaultRequestName?: string;
  onGoogleSignIn: () => void;
  onPasswordSignIn: (identifier: string, password: string) => Promise<void>;
  onPasswordSignUp: (name: string, identifier: string, password: string) => Promise<void>;
  onPasswordReset: (identifier: string) => Promise<void>;
  onRefreshAccess: () => Promise<void>;
  onSubmitAccessRequest?: (requestedName?: string) => Promise<void>;
  onSignOut: () => void;
}) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [requestName, setRequestName] = useState(defaultRequestName || '');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  React.useEffect(() => {
    if (defaultRequestName && !requestName) {
      setRequestName(defaultRequestName);
    }
  }, [defaultRequestName, requestName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await onPasswordSignIn(identifier, password);
    } else {
      await onPasswordSignUp(fullName, identifier, password);
    }
  };

  return (
    <div className="min-h-screen bg-[#f4f7f5] flex flex-col">
      <main className="flex-1 w-full flex flex-col items-center justify-center px-5 py-10">
        <div className="w-full max-w-[420px] space-y-6">
          {/* Minimal Centered Cooperative Brand */}
          <div className="flex flex-col items-center text-center space-y-3">
            <img
              src="/chorki-logo.png"
              alt="চরকী সঞ্চয় সমিতি লোগো"
              width={80}
              height={80}
              decoding="async"
              className="w-20 h-20 rounded-full object-contain border border-[#dde5df] bg-white p-1"
            />
            <div className="space-y-1">
              <h1 className="text-3xl font-bold text-[#093d24] leading-tight">
                {DEFAULT_CONFIG.name}
              </h1>
              <p className="text-sm text-[#4a5d52]">
                {DEFAULT_CONFIG.address} · স্থাপিত {DEFAULT_CONFIG.established}
              </p>
            </div>
          </div>

          {/* Clean Login Card */}
          <div className="bg-white border border-[#dde5df] rounded-2xl p-6 space-y-5">
            {unassignedLabel ? (
              <div className="space-y-4">
                <div className="space-y-1.5 text-center">
                  <h2 className="text-lg font-bold text-[#14211a]">অনুমোদন অপেক্ষমাণ</h2>
                  <p className="text-sm text-[#4a5d52] leading-relaxed">
                    <strong className="text-[#14211a]">{unassignedLabel}</strong> অ্যাকাউন্টটি অ্যাডমিনের অনুমোদনের অপেক্ষায় আছে।
                  </p>
                </div>

                {errorMessage && (
                  <div role="alert" className="p-3 rounded-xl bg-[#fef3f2] border border-[#fecdca] text-[#912018] text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {noticeMessage && (
                  <div className="p-3 rounded-xl bg-[#eef7f1] border border-[#a6d6b8] text-[#0e5a36] text-xs flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{noticeMessage}</span>
                  </div>
                )}

                {onSubmitAccessRequest && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await onSubmitAccessRequest(requestName);
                    }}
                    className="space-y-2.5 pt-2 border-t border-[#ebf0ec]"
                  >
                    <label htmlFor="req-fullname" className="block text-xs font-semibold text-[#35483d]">
                      আপনার নাম দিয়ে অনুমোদনের অনুরোধ পাঠান / পুনরায় পাঠান
                    </label>
                    <input
                      id="req-fullname"
                      type="text"
                      required
                      maxLength={120}
                      value={requestName}
                      onChange={(e) => setRequestName(e.target.value)}
                      placeholder="পূর্ণ নাম লিখুন"
                      className="w-full h-10 px-3 rounded-xl border border-[#c8d4cc] bg-white text-sm text-[#14211a]"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-10 rounded-xl border border-[#0e5a36] bg-[#eef7f1] hover:bg-[#dfeee5] disabled:opacity-60 text-[#093d24] text-xs font-semibold transition-colors"
                    >
                      {busy ? 'পাঠানো হচ্ছে...' : 'অনুমোদনের অনুরোধ পাঠান'}
                    </button>
                  </form>
                )}

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onRefreshAccess}
                    className="flex-1 h-11 rounded-xl bg-[#0e5a36] hover:bg-[#093d24] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                  >
                    {busy ? 'যাচাই হচ্ছে...' : 'পুনরায় যাচাই করুন'}
                  </button>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl border border-[#c8d4cc] bg-white hover:bg-[#f4f7f5] text-[#14211a] text-sm font-semibold transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>বের হন</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#eef3ef]">
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className={`h-9 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-white text-[#093d24]'
                        : 'text-[#4a5d52] hover:text-[#14211a]'
                    }`}
                  >
                    প্রবেশ করুন
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('register')}
                    className={`h-9 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-white text-[#093d24]'
                        : 'text-[#4a5d52] hover:text-[#14211a]'
                    }`}
                  >
                    নতুন অ্যাকাউন্ট
                  </button>
                </div>

                {errorMessage && (
                  <div role="alert" className="p-3 rounded-xl bg-[#fef3f2] border border-[#fecdca] text-[#912018] text-sm flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-snug">{errorMessage}</span>
                  </div>
                )}

                {noticeMessage && (
                  <div className="p-3 rounded-xl bg-[#eef7f1] border border-[#a6d6b8] text-[#0e5a36] text-sm flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-snug">{noticeMessage}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-3.5">
                  {mode === 'register' && (
                    <div>
                      <label htmlFor="auth-fullname" className="block text-xs font-semibold text-[#35483d] mb-1">
                        আপনার নাম
                      </label>
                      <input
                        id="auth-fullname"
                        type="text"
                        required
                        maxLength={120}
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="পূর্ণ নাম লিখুন"
                        className="w-full h-11 px-3.5 rounded-xl border border-[#c8d4cc] bg-white text-sm text-[#14211a]"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="auth-identifier" className="block text-xs font-semibold text-[#35483d] mb-1">
                      মোবাইল নাম্বার অথবা ইমেইল
                    </label>
                    <input
                      id="auth-identifier"
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="01XXXXXXXXX বা example@gmail.com"
                      className="w-full h-11 px-3.5 rounded-xl border border-[#c8d4cc] bg-white text-sm text-[#14211a]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="auth-password" className="text-xs font-semibold text-[#35483d]">
                        {mode === 'register' ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)' : 'পাসওয়ার্ড'}
                      </label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onPasswordReset(identifier)}
                          className="text-xs font-medium text-[#0e5a36] hover:underline whitespace-nowrap"
                        >
                          ভুলে গেছেন?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#c8d4cc] bg-white text-sm text-[#14211a]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#54665c] hover:text-[#14211a]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full h-11 rounded-xl bg-[#0e5a36] hover:bg-[#093d24] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                  >
                    {busy
                      ? 'অপেক্ষা করুন...'
                      : mode === 'login'
                        ? 'প্রবেশ করুন'
                        : 'অ্যাকাউন্ট তৈরি করুন'}
                  </button>
                </form>

                <div className="flex items-center gap-3 text-xs text-[#64756a]">
                  <span className="flex-1 h-px bg-[#dde5df]" />
                  <span>অথবা</span>
                  <span className="flex-1 h-px bg-[#dde5df]" />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={onGoogleSignIn}
                  className="w-full h-11 inline-flex items-center justify-center gap-2.5 px-4 rounded-xl border border-[#c8d4cc] bg-white hover:bg-[#f7faf8] disabled:opacity-60 text-[#1f1f1f] text-sm font-semibold transition-colors"
                >
                  <GoogleMark />
                  <span>গুগল দিয়ে প্রবেশ করুন</span>
                </button>
              </>
            )}
          </div>
          <PWAInstallButton variant="signin" />
        </div>
      </main>

      <footer className="w-full px-5 py-4 text-center text-xs text-[#5d7065]">
        © {DEFAULT_CONFIG.name} · {DEFAULT_CONFIG.address}
      </footer>
    </div>
  );
}
