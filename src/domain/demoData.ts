import { DEFAULT_CONFIG, SamityState } from './types';
import { buildOfficialMembers, OFFICIAL_START_ISO } from './chorkiMembers';
import { memberDocId } from './samityMath';

/**
 * Deterministic demo dataset used ONLY in the clearly labeled offline Demo Preview mode.
 * Now uses the real 102-member roster starting 20/11/2026 so previews match production accurately.
 * Real authenticated Firebase accounts never receive automatic mock seeding.
 */
export function createDemoState(): SamityState {
  const startIso = OFFICIAL_START_ISO;
  const members = buildOfficialMembers(startIso, DEFAULT_CONFIG.address);

  // Realistic minimal preview entries for the first few members on 20/11/2026 & 27/11/2026
  const entriesByMember: SamityState['entriesByMember'] = {
    [memberDocId(1)]: {
      '2026-11-20': { iso: '2026-11-20', savings: 500, withdraw: 0, loanOut: 0, loanIn: 0, charge: 0, fine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '', paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '' },
      '2026-11-27': { iso: '2026-11-27', savings: 500, withdraw: 0, loanOut: 0, loanIn: 0, charge: 0, fine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '', paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '' },
    },
    [memberDocId(2)]: {
      '2026-11-20': { iso: '2026-11-20', savings: 1000, withdraw: 0, loanOut: 0, loanIn: 0, charge: 0, fine: 0, fineWaived: false, waivedAmount: 0, waiveNote: '', paid: true, covers: [], collector: 'ক্যাশিয়ার', note: '' },
    },
    [memberDocId(3)]: {
      '2026-11-20': { iso: '2026-11-20', savings: 0, withdraw: 0, loanOut: 0, loanIn: 0, charge: 0, fine: 0, fineWaived: true, waivedAmount: 10, waiveNote: 'পারিবারিক কারণে মাফ', paid: false, covers: [], collector: 'সভাপতি', note: '' },
    },
  };

  return {
    config: { ...DEFAULT_CONFIG, startIso },
    officers: [
      { email: 'minhazulkhoksa45@gmail.com', name: 'প্রধান অ্যাডমিন', role: 'সভাপতি', active: true },
    ],
    members,
    entriesByMember,
    cashEntries: [],
    auditLogs: [
      {
        id: 'log_init_102',
        who: 'সভাপতি',
        whoEmail: 'minhazulkhoksa45@gmail.com',
        action: 'সদস্য তালিকা প্রস্তুত',
        detail: '২০/১১/২০২৬ থেকে শুরু — ১০২ জন সদস্য (খতিয়ান পৃষ্ঠা ২–২০৫)',
        createdAtMs: Date.now() - 3600000,
      },
    ],
    notices: [
      {
        id: 'notice_demo_meeting',
        title: 'আগামী শুক্রবার সকাল ১০টায় সাপ্তাহিক আদায় ও সাধারণ সভা',
        body: 'সকল সম্মানিত সদস্যদের নিজ নিজ পাসবই সঙ্গে নিয়ে যথাসময়ে উপস্থিত থাকার জন্য অনুরোধ করা হচ্ছে। বকেয়া থাকলে সেদিনই পরিশোধ করা যাবে।',
        category: 'meeting',
        pinned: true,
        dateIso: '2026-11-27',
        authorName: 'সভাপতি',
        createdAtMs: Date.now() - 7200000,
        updatedAtMs: Date.now() - 7200000,
      },
      {
        id: 'notice_demo_backup',
        title: 'সাপ্তাহিক ক্যাশ ক্লোজিং ও ব্যাকআপ নিয়ম',
        body: 'প্রতি শুক্রবার আদায় শেষে মোট নগদ টাকা মিলিয়ে ক্যাশ ক্লোজিং লক করুন এবং মাসে অন্তত একবার ব্যাকআপ কপি সংরক্ষণ করুন।',
        category: 'rule',
        pinned: false,
        dateIso: '2026-11-20',
        authorName: 'প্রধান অ্যাডমিন',
        createdAtMs: Date.now() - 86400000,
        updatedAtMs: Date.now() - 86400000,
      },
    ],
    weekClosings: {
      '2026-11-20': {
        iso: '2026-11-20',
        expectedCash: 1500,
        countedCash: 1500,
        diff: 0,
        note: 'প্রথম শুক্রবারের ক্যাশ মিলিয়ে লক করা হয়েছে।',
        locked: true,
        closedBy: 'সভাপতি',
        closedAtMs: Date.now() - 80000000,
      },
    },
  };
}
