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
  };
}
