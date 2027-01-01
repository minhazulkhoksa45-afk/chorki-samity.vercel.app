import React from 'react';
import {
  LayoutDashboard,
  ClipboardCheck,
  Users,
  FileSpreadsheet,
  Settings,
  LogOut,
  Eye,
  BookOpen,
  Landmark,
} from 'lucide-react';
import { SamityConfig, UserAccessRole } from '../domain/types';
import { PWAInstallButton } from './PWAInstallButton';

export type NavTab = 'dashboard' | 'collection' | 'members' | 'finance' | 'khotiyan' | 'settings';

const NAV_ITEMS: { id: NavTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }>; mobileVisible?: boolean }[] = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', shortLabel: 'হোম', icon: LayoutDashboard, mobileVisible: true },
  { id: 'collection', label: 'সাপ্তাহিক আদায়', shortLabel: 'আদায়', icon: ClipboardCheck, mobileVisible: true },
  { id: 'members', label: 'সদস্য ও পাসবই', shortLabel: 'সদস্য', icon: Users, mobileVisible: true },
  { id: 'finance', label: 'ঋণ ও লভ্যাংশ', shortLabel: 'ঋণ ও লাভ', icon: Landmark, mobileVisible: true },
  { id: 'khotiyan', label: 'খতিয়ান', shortLabel: 'খতিয়ান', icon: FileSpreadsheet, mobileVisible: false },
  { id: 'settings', label: 'ক্যাশ ও সেটিংস', shortLabel: 'সেটিংস', icon: Settings, mobileVisible: true },
];

export function AppShell({
  config,
  activeTab,
  onSelectTab,
  userRole,
  userDisplayName,
  userSubtitle,
  isDemo,
  onSignOut,
  onToggleDemoMemberPreview,
  children,
}: {
  config: SamityConfig;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  userRole: UserAccessRole;
  userDisplayName: string;
  userSubtitle: string;
  isDemo: boolean;
  onSignOut: () => void;
  onToggleDemoMemberPreview?: () => void;
  children: React.ReactNode;
}) {
  const roleLabel = isDemo
    ? 'ডেমো প্রিভিউ'
    : userRole === 'admin'
      ? 'প্রধান অ্যাডমিন'
      : 'পরিচালক';

  return (
    <div className="min-h-screen bg-[#f4f6f9] flex flex-col md:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:flex-col md:w-64 lg:w-64 bg-[#0f2744] text-white shrink-0 sticky top-0 h-screen no-print">
        <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3">
          <img
            src="/chorki-logo.png"
            alt={config.name}
            width={40}
            height={40}
            decoding="async"
            className="w-10 h-10 rounded-lg object-cover bg-white shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-base font-bold leading-tight truncate">{config.name}</h1>
            <p className="text-[11px] text-[#bfd1e5] truncate">{config.address}</p>
          </div>
        </div>

        <nav aria-label="প্রধান মেনু" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#0f2744] font-semibold'
                    : 'text-[#d6e2f0] hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{userDisplayName}</p>
            <p className="text-[11px] text-[#bfd1e5] truncate">
              {roleLabel} · {userSubtitle}
            </p>
          </div>

          {isDemo && onToggleDemoMemberPreview && (
            <button
              type="button"
              onClick={onToggleDemoMemberPreview}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#b45309] hover:bg-[#92400e] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span>গ্রাহক পাসবই ভিউ দেখুন</span>
            </button>
          )}

          <PWAInstallButton variant="sidebar" />

          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>{isDemo ? 'প্রিভিউ বন্ধ করুন' : 'সাইন-আউট'}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Compact Mobile Top Header (height <= 52px) */}
        <header className="md:hidden sticky top-0 z-40 h-[52px] bg-[#0f2744] text-white px-3.5 flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/chorki-logo.png"
              alt={config.name}
              width={32}
              height={32}
              decoding="async"
              className="w-8 h-8 rounded-md object-cover bg-white shrink-0"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight truncate">{config.name}</p>
              <p className="text-[10px] text-[#bfd1e5] truncate">{roleLabel}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton variant="headerIcon" />
            {isDemo && onToggleDemoMemberPreview && (
              <button
                type="button"
                onClick={onToggleDemoMemberPreview}
                aria-label="গ্রাহক পাসবই ভিউ দেখুন"
                className="p-2 rounded-lg bg-[#b45309] text-white hover:bg-[#92400e]"
              >
                <Eye className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              aria-label={isDemo ? 'প্রিভিউ বন্ধ করুন' : 'সাইন-আউট'}
              className="p-2 rounded-lg bg-white/10 text-white hover:bg-white/20"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Subtle Demo notice strip (non-sticky so mobile chrome stays <= 15%) */}
        {isDemo && (
          <div className="bg-[#fef7e6] border-b border-[#f0d59a] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#78350f] no-print">
            <span>
              <strong>লোকাল ডেমো প্রিভিউ:</strong> এখানে করা পরিবর্তন কেবল আপনার ব্রাউজারে সংরক্ষিত হবে, আসল ডাটাবেজে নয়।
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="font-semibold underline hover:text-[#3d2d00] whitespace-nowrap"
            >
              গুগল লগইনে ফিরুন
            </button>
          </div>
        )}

        {/* Page Content */}
        <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-5 pb-24 md:pb-8 min-w-0">
          {children}
        </main>

        {/* Mobile Bottom Navigation (height = 60px; 52+60 = 112px <= 15% of 844px) */}
        <nav
          aria-label="মোবাইল মেনু"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 h-[60px] bg-white border-t border-[#dde3ec] grid grid-cols-5 no-print"
        >
          {NAV_ITEMS.filter((item) => item.mobileVisible !== false).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                  active ? 'text-[#0f766e] font-bold' : 'text-[#5b6e82] font-medium'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
