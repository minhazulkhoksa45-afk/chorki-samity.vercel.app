import { DEFAULT_SAMITY_ADDRESS, MemberRecord } from './types';

export interface OfficialMemberSeed {
  id: number;
  name: string;
  shares: number;
  pageNo: string;
}

export const OFFICIAL_START_ISO = '2026-11-20';

/**
 * Official 102-member roster for চরকী সঞ্চয় সমিতি (starting 20/11/2026).
 * Preserves exact Bengali names, initial shares, and ledger book page numbers (খতিয়ান বহির পৃষ্ঠা নং).
 */
export const OFFICIAL_MEMBERS_SEED: readonly OfficialMemberSeed[] = [
  { id: 1, name: 'উৎপল সাহা', shares: 5, pageNo: '২–৩' },
  { id: 2, name: 'ফারুক আহম্মেদ', shares: 10, pageNo: '৪–৫' },
  { id: 3, name: 'সাফিন / হারুন ভাই', shares: 10, pageNo: '৬–৭' },
  { id: 4, name: 'মো. আব্দুস সালাম হোসেন খান', shares: 2, pageNo: '৮–৯' },
  { id: 5, name: 'রাতুল হাসান', shares: 2, pageNo: '১০–১১' },
  { id: 6, name: 'সান্দ্র আহম্মেদ', shares: 5, pageNo: '১২–১৩' },
  { id: 7, name: 'বাবু জামাই', shares: 5, pageNo: '১৪–১৫' },
  { id: 8, name: 'সাজেদা', shares: 5, pageNo: '১৬–১৭' },
  { id: 9, name: 'PK', shares: 5, pageNo: '১৮–১৯' },
  { id: 10, name: 'আরিফা খানম', shares: 2, pageNo: '২০–২১' },
  { id: 11, name: 'মিহির', shares: 10, pageNo: '২২–২৩' },
  { id: 12, name: 'সুরাইয়া খাতুন', shares: 2, pageNo: '২৪–২৫' },
  { id: 13, name: 'ওবাইদুল কাদের', shares: 2, pageNo: '২৬–২৭' },
  { id: 14, name: 'আলামিন (কুমারখালী)', shares: 10, pageNo: '২৮–২৯' },
  { id: 15, name: 'লিংকন', shares: 3, pageNo: '৩০–৩১' },
  { id: 16, name: 'কামরুল ইসলাম', shares: 2, pageNo: '৩২–৩৩' },
  { id: 17, name: 'মো. রতন আলী', shares: 25, pageNo: '৩৪–৩৫' },
  { id: 18, name: 'মোছা. সুফিয়া খাতুন', shares: 8, pageNo: '৩৬–৩৭' },
  { id: 19, name: 'মো. আমিরুল ইসলাম', shares: 2, pageNo: '৩৮–৩৯' },
  { id: 20, name: 'মোছা. রহিমা খাতুন', shares: 2, pageNo: '৪০–৪১' },
  { id: 21, name: 'আলহাজুল ইসলাম', shares: 5, pageNo: '৪২–৪৩' },
  { id: 22, name: 'তামিম হোসেন', shares: 6, pageNo: '৪৪–৪৫' },
  { id: 23, name: 'মো. রাসেল হোসেন', shares: 3, pageNo: '৪৬–৪৭' },
  { id: 24, name: 'মোছা. বেগম', shares: 1, pageNo: '৪৮–৪৯' },
  { id: 25, name: 'মোছা. উরফা খাতুন', shares: 2, pageNo: '৫০–৫১' },
  { id: 26, name: 'মো. ইকরাম হোসেন', shares: 10, pageNo: '৫২–৫৩' },
  { id: 27, name: 'মো. সুমন হোসেন', shares: 10, pageNo: '৫৪–৫৫' },
  { id: 28, name: 'মো. ইমন হোসেন', shares: 10, pageNo: '৫৬–৫৭' },
  { id: 29, name: 'মোছা. ইসমা খাতুন', shares: 5, pageNo: '৫৮–৫৯' },
  { id: 30, name: 'মো. আকাশ আলী', shares: 5, pageNo: '৬০–৬১' },
  { id: 31, name: 'মো. সোহান হোসেন', shares: 3, pageNo: '৬২–৬৩' },
  { id: 32, name: 'মো. হিরন হোসেন', shares: 3, pageNo: '৬৪–৬৫' },
  { id: 33, name: 'মো. সুজন হোসেন', shares: 3, pageNo: '৬৬–৬৭' },
  { id: 34, name: 'প্রীতি সাহা', shares: 5, pageNo: '৬৮–৬৯' },
  { id: 35, name: 'মো. সবুজ আলী', shares: 5, pageNo: '৭০–৭১' },
  { id: 36, name: 'মো. চান্নু', shares: 2, pageNo: '৭২–৭৩' },
  { id: 37, name: 'মো. মন্টু বিশ্বাস', shares: 10, pageNo: '৭৪–৭৫' },
  { id: 38, name: 'মো. সাইদুল ইসলাম', shares: 3, pageNo: '৭৬–৭৭' },
  { id: 39, name: 'মো. সোহরাব হোসেন', shares: 6, pageNo: '৭৮–৭৯' },
  { id: 40, name: 'মো. মনোয়ার হোসেন', shares: 2, pageNo: '৮০–৮১' },
  { id: 41, name: 'মো. মহব্বত আলী', shares: 5, pageNo: '৮২–৮৩' },
  { id: 42, name: 'জানে-আলম', shares: 5, pageNo: '৮৪–৮৫' },
  { id: 43, name: 'মুন্না', shares: 1, pageNo: '৮৬–৮৭' },
  { id: 44, name: 'ভোর আলী', shares: 3, pageNo: '৮৮–৮৯' },
  { id: 45, name: 'রনি', shares: 2, pageNo: '৯০–৯১' },
  { id: 46, name: 'তামান্না', shares: 1, pageNo: '৯২–৯৩' },
  { id: 47, name: 'মোছা. রাশিদা খাতুন', shares: 1, pageNo: '৯৪–৯৫' },
  { id: 48, name: 'মো. সাব্বির হোসেন', shares: 1, pageNo: '৯৬–৯৭' },
  { id: 49, name: 'মো. মিরাজ হোসেন', shares: 5, pageNo: '৯৮–৯৯' },
  { id: 50, name: 'মো. ফিরোজ হোসেন', shares: 5, pageNo: '১০০–১০১' },
  { id: 51, name: 'রাইয়ান', shares: 6, pageNo: '১০২–১০৩' },
  { id: 52, name: 'ফাল্গুনী', shares: 2, pageNo: '১০৪–১০৫' },
  { id: 53, name: 'চুমকী', shares: 5, pageNo: '১০৬–১০৭' },
  { id: 54, name: 'শাওন হিরা', shares: 1, pageNo: '১০৮–১০৯' },
  { id: 55, name: 'মারুফ হোসেন', shares: 1, pageNo: '১১০–১১১' },
  { id: 56, name: 'পিপাসা পানি', shares: 2, pageNo: '১১২–১১৩' },
  { id: 57, name: 'কিরণী', shares: 2, pageNo: '১১৪–১১৫' },
  { id: 58, name: 'নুন', shares: 1, pageNo: '১১৬–১১৭' },
  { id: 59, name: 'রাসেল (বিলজানী)', shares: 2, pageNo: '১১৮–১১৯' },
  { id: 60, name: 'মো. কামরুজ্জামান', shares: 5, pageNo: '১২০–১২১' },
  { id: 61, name: 'মো. রায়হান আলী', shares: 5, pageNo: '১২২–১২৩' },
  { id: 62, name: 'মো. নাঈম', shares: 5, pageNo: '১২৪–১২৫' },
  { id: 63, name: 'মো. ইউসুফ', shares: 1, pageNo: '১২৬–১২৭' },
  { id: 64, name: 'মো. রকিবুল ইসলাম', shares: 1, pageNo: '১২৮–১২৯' },
  { id: 65, name: 'রায়হান হোসেন', shares: 2, pageNo: '১৩০–১৩১' },
  { id: 66, name: 'হাফসা', shares: 1, pageNo: '১৩২–১৩৩' },
  { id: 67, name: 'ইয়াসিন', shares: 2, pageNo: '১৩৪–১৩৫' },
  { id: 68, name: 'সুমি খাতুন', shares: 5, pageNo: '১৩৬–১৩৭' },
  { id: 69, name: 'আলাউদ্দিন খান', shares: 2, pageNo: '১৩৮–১৩৯' },
  { id: 70, name: 'মো. আশরাফুল ইসলাম', shares: 5, pageNo: '১৪০–১৪১' },
  { id: 71, name: 'সুমনা খাতুন', shares: 3, pageNo: '১৪২–১৪৩' },
  { id: 72, name: 'রুদ্র', shares: 2, pageNo: '১৪৪–১৪৫' },
  { id: 73, name: 'অর্চি', shares: 2, pageNo: '১৪৬–১৪৭' },
  { id: 74, name: 'স্বপ্না', shares: 2, pageNo: '১৪৮–১৪৯' },
  { id: 75, name: 'ফয়সাল', shares: 2, pageNo: '১৫০–১৫১' },
  { id: 76, name: 'ইফাদ', shares: 2, pageNo: '১৫২–১৫৩' },
  { id: 77, name: 'আশিক', shares: 2, pageNo: '১৫৪–১৫৫' },
  { id: 78, name: 'কুমারী', shares: 2, pageNo: '১৫৬–১৫৭' },
  { id: 79, name: 'বৈশাখী', shares: 1, pageNo: '১৫৮–১৫৯' },
  { id: 80, name: 'মো. সাকিব', shares: 2, pageNo: '১৬০–১৬১' },
  { id: 81, name: 'সুকন্যা', shares: 2, pageNo: '১৬২–১৬৩' },
  { id: 82, name: 'আব্দুল্লাহ', shares: 10, pageNo: '১৬৪–১৬৫' },
  { id: 83, name: 'নাহিদ হাসান', shares: 5, pageNo: '১৬৬–১৬৭' },
  { id: 84, name: 'নিশান আলী', shares: 5, pageNo: '১৬৮–১৬৯' },
  { id: 85, name: 'মেঘলা', shares: 2, pageNo: '১৭০–১৭১' },
  { id: 86, name: 'মো. রাশেদ আহম্মেদ', shares: 1, pageNo: '১৭২–১৭৩' },
  { id: 87, name: 'সুরাইয়া', shares: 1, pageNo: '১৭৪–১৭৫' },
  { id: 88, name: 'রবিউল ইসলাম রবি', shares: 2, pageNo: '১৭৬–১৭৭' },
  { id: 89, name: 'মো. অনিক সরকার', shares: 2, pageNo: '১৭৮–১৭৯' },
  { id: 90, name: 'আফরোজা', shares: 1, pageNo: '১৮০–১৮১' },
  { id: 91, name: 'মো. সাইম', shares: 2, pageNo: '১৮২–১৮৩' },
  { id: 92, name: 'ফারিহা', shares: 5, pageNo: '১৮৪–১৮৫' },
  { id: 93, name: 'সাদিয়া সুলতানা নিশি', shares: 2, pageNo: '১৮৬–১৮৭' },
  { id: 94, name: 'মুন্না (মোড়াগাছা)', shares: 2, pageNo: '১৮৮–১৮৯' },
  { id: 95, name: 'মো. হাসান আলী', shares: 2, pageNo: '১৯০–১৯১' },
  { id: 96, name: 'সুস্ময় মণ্ডল', shares: 2, pageNo: '১৯২–১৯৩' },
  { id: 97, name: 'মো. ইমরান হোসেন', shares: 1, pageNo: '১৯৪–১৯৫' },
  { id: 98, name: 'মো. সুমন বিশ্বাস', shares: 2, pageNo: '১৯৬–১৯৭' },
  { id: 99, name: 'নেপাল দাস', shares: 5, pageNo: '১৯৮–১৯৯' },
  { id: 100, name: 'অঙ্কুর কর্মকার', shares: 5, pageNo: '২০০–২০১' },
  { id: 101, name: 'সুরজ বাবু', shares: 2, pageNo: '২০২–২০৩' },
  { id: 102, name: 'মো. হাফিজুল শেখ', shares: 5, pageNo: '২০৪–২০৫' },
];

export function buildOfficialMembers(
  startIso = OFFICIAL_START_ISO,
  address = DEFAULT_SAMITY_ADDRESS
): MemberRecord[] {
  return OFFICIAL_MEMBERS_SEED.map((m) => ({
    id: m.id,
    code: String(m.id).padStart(2, '0'),
    name: m.name,
    guardian: '',
    phone: '',
    address,
    linkedEmail: '',
    joinedIso: startIso,
    currentShares: m.shares,
    shareHistory: [
      {
        effectiveFrom: startIso,
        shares: m.shares,
        note: `খতিয়ান পৃষ্ঠা ${m.pageNo}`,
      },
    ],
    ledgerPage: m.pageNo,
    inactive: false,
  }));
}

export function getMemberLedgerPage(member: MemberRecord): string {
  if (typeof member.ledgerPage === 'string' && member.ledgerPage.trim()) {
    return member.ledgerPage.trim();
  }
  const hist = member.shareHistory || [];
  for (const h of hist) {
    const match = /খতিয়ান পৃষ্ঠা\s*([^·]+)/.exec(h.note || '');
    if (match && match[1]) return match[1].trim();
  }
  return '';
}

export const OFFICIAL_TOTAL_SHARES = OFFICIAL_MEMBERS_SEED.reduce((s, m) => s + m.shares, 0);
