import React, { useCallback, useEffect, useState } from 'react';
import {
  CloudUpload,
  RefreshCw,
  RotateCcw,
  Trash2,
  FolderOpen,
  AlertCircle,
  LogOut,
} from 'lucide-react';
import { SamityState } from '../domain/types';
import {
  formatIsoToBnDate,
  pad2,
  parseLegacyBackupJson,
  toBnDigits,
} from '../domain/samityMath';
import {
  clearDriveAccessToken,
  connectGoogleDrive,
  getDriveAccessToken,
} from '../firebase/config';
import {
  deleteDriveBackup,
  downloadDriveBackup,
  DriveAuthExpiredError,
  DriveBackupFile,
  formatDriveBytes,
  listDriveBackups,
  uploadBackupToDrive,
} from '../firebase/driveBackup';
import { ConfirmOptions } from './ConfirmDialog';

function formatDriveTimestampBn(isoString?: string): string {
  if (!isoString) return 'তারিখ অজানা';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'তারিখ অজানা';
  const datePart = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  const hours24 = d.getHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  const timePart = `${pad2(hours12)}:${pad2(d.getMinutes())} ${period}`;
  return `${toBnDigits(datePart)} · ${toBnDigits(timePart)}`;
}

function parseDriveError(err: unknown): string {
  if (err instanceof DriveAuthExpiredError) {
    return err.message;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('popup-closed-by-user')) {
    return 'Google Drive সংযোগ উইন্ডো বন্ধ করা হয়েছে।';
  }
  if (lower.includes('popup-blocked')) {
    return 'ব্রাউজারে পপআপ ব্লক করা হয়েছে। অনুগ্রহ করে পপআপ অনুমতি দিয়ে আবার চেষ্টা করুন।';
  }
  if (lower.includes('user-mismatch')) {
    return 'যে গুগল অ্যাকাউন্ট দিয়ে অ্যাপে লগইন আছেন, অনুগ্রহ করে সেই একই অ্যাকাউন্ট নির্বাচন করুন।';
  }
  if (lower.includes('unauthorized-domain')) {
    return 'এই ওয়েবসাইট ঠিকানাটি অনুমোদিত তালিকায় নেই।';
  }
  if (lower.includes('access_denied') || lower.includes('cancelled')) {
    return 'Google Drive অনুমতি বাতিল করা হয়েছে।';
  }
  return msg || 'Google Drive-এর সাথে যোগাযোগ করা যায়নি।';
}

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

export function GoogleDriveBackupCard({
  state,
  isAdmin = true,
  isDemo,
  onImportBackup,
  onBackupCompleted,
  onRequestConfirm,
  onNotify,
}: {
  state: SamityState;
  isAdmin?: boolean;
  isDemo: boolean;
  onImportBackup: (parsed: ReturnType<typeof parseLegacyBackupJson>) => Promise<boolean>;
  onBackupCompleted?: () => void;
  onRequestConfirm: (opts: ConfirmOptions) => void;
  onNotify: (msg: string, type?: 'ok' | 'err' | 'info') => void;
}) {
  const [token, setToken] = useState<string | null>(() => getDriveAccessToken());
  const [files, setFiles] = useState<DriveBackupFile[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAuthExpired = useCallback((err: unknown) => {
    if (err instanceof DriveAuthExpiredError) {
      setToken(null);
      setFiles([]);
    }
    setErrorMsg(parseDriveError(err));
  }, []);

  const refreshBackups = useCallback(
    async (activeToken: string) => {
      setLoadingList(true);
      setErrorMsg(null);
      try {
        const list = await listDriveBackups(activeToken);
        setFiles(list);
      } catch (err) {
        handleAuthExpired(err);
      } finally {
        setLoadingList(false);
      }
    },
    [handleAuthExpired]
  );

  useEffect(() => {
    if (!isDemo && token) {
      void refreshBackups(token);
    }
  }, [isDemo, token, refreshBackups]);

  const handleConnect = async () => {
    setConnecting(true);
    setErrorMsg(null);
    try {
      const nextToken = await connectGoogleDrive();
      setToken(nextToken);
      onNotify('Google Drive সফলভাবে সংযুক্ত হয়েছে।');
    } catch (err) {
      setErrorMsg(parseDriveError(err));
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    clearDriveAccessToken();
    setToken(null);
    setFiles([]);
    setErrorMsg(null);
    onNotify('এই সেশন থেকে Google Drive সংযোগ বিচ্ছিন্ন হয়েছে।', 'info');
  };

  const handleUploadNow = async () => {
    const activeToken = token || getDriveAccessToken();
    if (!activeToken) {
      setToken(null);
      setErrorMsg('অনুগ্রহ করে আগে Google Drive সংযুক্ত করুন।');
      return;
    }
    setUploading(true);
    setErrorMsg(null);
    try {
      const uploaded = await uploadBackupToDrive(activeToken, state);
      onBackupCompleted?.();
      onNotify(`Google Drive-এ ব্যাকআপ সংরক্ষিত হয়েছে (${uploaded.name})।`);
      await refreshBackups(activeToken);
    } catch (err) {
      handleAuthExpired(err);
    } finally {
      setUploading(false);
    }
  };

  const handleRestoreClick = async (file: DriveBackupFile) => {
    const activeToken = token || getDriveAccessToken();
    if (!activeToken) {
      setToken(null);
      setErrorMsg('অনুগ্রহ করে পুনরায় Google Drive সংযুক্ত করুন।');
      return;
    }
    setBusyFileId(file.id);
    setErrorMsg(null);
    try {
      const rawJson = await downloadDriveBackup(activeToken, file.id);
      const parsed = parseLegacyBackupJson(rawJson);
      onRequestConfirm({
        title: 'Google Drive ব্যাকআপ ফিরিয়ে আনবেন?',
        description: `"${file.name}" ফাইলে ${toBnDigits(parsed.members.length)} জন সদস্য, ${toBnDigits(parsed.cashEntries.length)}টি ক্যাশ এন্ট্রি এবং শুরুর তারিখ ${formatIsoToBnDate(parsed.startIso)} রয়েছে।\n\nএটি ফিরিয়ে আনলে বর্তমান সদস্য তালিকা ও হিসাব এই ব্যাকআপ অনুযায়ী হালনাগাদ হবে।`,
        confirmLabel: 'হ্যাঁ, ফিরিয়ে আনুন',
        onConfirm: async () => {
          const ok = await onImportBackup(parsed);
          if (!ok) return;
          onNotify(`"${file.name}" থেকে ${toBnDigits(parsed.members.length)} জন সদস্যের হিসাব ফিরিয়ে আনা হয়েছে।`);
        },
      });
    } catch (err) {
      handleAuthExpired(err);
    } finally {
      setBusyFileId(null);
    }
  };

  const handleDeleteClick = (file: DriveBackupFile) => {
    const activeToken = token || getDriveAccessToken();
    if (!activeToken) {
      setToken(null);
      setErrorMsg('অনুগ্রহ করে পুনরায় Google Drive সংযুক্ত করুন।');
      return;
    }
    onRequestConfirm({
      title: 'Google Drive ব্যাকআপ ফাইল মুছবেন?',
      description: `"${file.name}" (${formatDriveTimestampBn(file.createdTime)}) ফাইলটি আপনার Google Drive থেকে স্থায়ীভাবে মুছে যাবে।\n\nসমিতির লাইভ ডাটাবেজের কোনো হিসাব এতে মুছবে না।`,
      danger: true,
      confirmLabel: 'স্থায়ীভাবে মুছুন',
      onConfirm: async () => {
        setBusyFileId(file.id);
        setErrorMsg(null);
        try {
          await deleteDriveBackup(activeToken, file.id);
          setFiles((prev) => prev.filter((item) => item.id !== file.id));
          onNotify(`"${file.name}" ফাইলটি Google Drive থেকে মুছে ফেলা হয়েছে।`);
        } catch (err) {
          handleAuthExpired(err);
        } finally {
          setBusyFileId(null);
        }
      },
    });
  };

  return (
    <section className="bg-white border border-[#dde3ec] rounded-xl p-5 space-y-4 md:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#0f766e] shrink-0" />
            <h3 className="text-base font-bold text-[#111e2e]">Google Drive ব্যাকআপ</h3>
          </div>
          <p className="text-sm text-[#4e6075] leading-relaxed">
            আপনার সমিতির সকল প্রতিদিনের হিসাব মূল ক্লাউড ডাটাবেজে স্বয়ংক্রিয়ভাবে সংরক্ষিত থাকে। অতিরিক্ত নিরাপত্তার জন্য নিজের Google Drive-এর{' '}
            <strong className="font-semibold text-[#111e2e]">Chorki Sanchoy Samity Backups</strong>{' '}
            ফোল্ডারে সম্পূর্ণ ব্যাকআপ কপি জমা রাখতে ও প্রয়োজনে ফিরিয়ে আনতে পারবেন। এই অ্যাপ কেবল নিজের তৈরি ব্যাকআপ ফাইলগুলোই দেখতে ও পরিচালনা করতে পারে।
          </p>
        </div>

        {!isDemo && token && (
          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#dde3ec] bg-white text-xs font-semibold text-[#4e6075] hover:bg-[#f4f6f9]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>সংযোগ বিচ্ছিন্ন করুন</span>
          </button>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-lg bg-[#fef3f2] border border-[#f5b8b8] text-sm text-[#b91c1c]"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-snug">{errorMsg}</p>
        </div>
      )}

      {isDemo ? (
        <div className="rounded-lg bg-[#fef7e6] border border-[#f0d59a] p-4 text-sm text-[#78350f] leading-relaxed">
          ডেমো প্রিভিউ মোডে Google Drive ব্যাকআপ চালু করা যায় না। আসল গুগল অ্যাকাউন্ট দিয়ে সাইন-ইন করলে সরাসরি আপনার Google Drive-এ ব্যাকআপ রাখতে ও ফিরিয়ে আনতে পারবেন।
        </div>
      ) : !token ? (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleConnect}
            disabled={connecting}
            className="inline-flex items-center gap-2.5 h-10 px-4 rounded-lg border border-[#cbd5e1] bg-white text-[#1f1f1f] text-sm font-semibold hover:bg-[#f7f9fc] disabled:opacity-60 transition-colors"
          >
            <GoogleMark />
            <span>{connecting ? 'সংযুক্ত হচ্ছে...' : 'Google Drive সংযুক্ত করুন'}</span>
          </button>
          <span className="text-xs text-[#607387]">
            অনুমতি দিলে শুধুমাত্র এই অ্যাপের তৈরি ব্যাকআপ ফাইলগুলোতে প্রবেশাধিকার থাকবে।
          </span>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleUploadNow}
              disabled={uploading}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-[#0f766e] text-white text-sm font-semibold hover:bg-[#0f2744] disabled:opacity-60 transition-colors"
            >
              <CloudUpload className="w-4 h-4" />
              <span>{uploading ? 'ব্যাকআপ রাখা হচ্ছে...' : 'এখনই Google Drive-এ ব্যাকআপ রাখুন'}</span>
            </button>

            <button
              type="button"
              onClick={() => refreshBackups(token)}
              disabled={loadingList}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-[#cbd5e1] bg-white text-sm font-semibold text-[#111e2e] hover:bg-[#f4f6f9] disabled:opacity-60 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 text-[#0f766e] ${loadingList ? 'animate-spin' : ''}`} />
              <span>তালিকা রিফ্রেশ</span>
            </button>
          </div>

          <div className="border border-[#dde3ec] rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-[#f4f6f9] border-b border-[#dde3ec] flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#334155]">
                সংরক্ষিত ব্যাকআপ ফাইলসমূহ
              </p>
              <p className="text-xs text-[#607387] tabular-nums-bn">
                {loadingList ? 'লোড হচ্ছে...' : `${toBnDigits(files.length)}টি ফাইল`}
              </p>
            </div>

            {loadingList ? (
              <div className="divide-y divide-[#e8edf3]">
                {[0, 1].map((idx) => (
                  <div key={idx} className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="space-y-2 flex-1">
                      <div className="h-3.5 w-48 bg-[#e2e8f0] rounded animate-pulse" />
                      <div className="h-3 w-32 bg-[#eef2f6] rounded animate-pulse" />
                    </div>
                    <div className="h-8 w-24 bg-[#e2e8f0] rounded animate-pulse" />
                  </div>
                ))}
              </div>
            ) : files.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-[#607387]">
                এখনো কোনো Google Drive ব্যাকআপ ফাইল নেই।
              </p>
            ) : (
              <ul className="divide-y divide-[#e8edf3]">
                {files.map((file) => {
                  const isBusy = busyFileId === file.id;
                  return (
                    <li
                      key={file.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111e2e] truncate">
                          {file.name}
                        </p>
                        <p className="text-xs text-[#607387] mt-0.5 tabular-nums-bn">
                          {formatDriveTimestampBn(file.createdTime)} · {formatDriveBytes(file.size)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRestoreClick(file)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold text-[#0f766e] hover:bg-[#eefaf8] disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{isBusy ? 'অপেক্ষা...' : 'ফিরিয়ে আনুন'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-label={`${file.name} মুছুন`}
                          onClick={() => handleDeleteClick(file)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#f0a9a9] bg-white text-xs font-semibold text-[#b91c1c] hover:bg-[#fef3f2] disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>মুছুন</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
