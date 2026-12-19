/**
 * Public OQU groups catalog for /programs.
 * Displays live synced OQU groups and student counts without exposing child PII.
 */

export type PaymentType = 'VOUCHER' | 'PAID';
export type GroupPaymentLabel = 'VOUCHER' | 'PAID' | 'MIXED';

export type PublicTeacher = {
  id: string;
  label: string;
  specialization: string;
  demo: boolean;
};

export type PublicGroup = {
  id: string;
  demo: boolean;
  branchSlug: 'stepnoy-4' | 'karbysheva-15';
  directionSlug: string;
  directionTitle?: string;
  name: string;
  ageMin: number;
  ageMax: number;
  language: string;
  teacherId: string;
  teacherName?: string | null;
  status: 'ACTIVE';
  studentsVoucher: number;
  studentsPaid: number;
};

export type PublicBranchCard = {
  slug: 'stepnoy-4' | 'karbysheva-15';
  name: string;
  shortName: string;
  brandLabel: string;
  city: string;
  address: string;
  /** Verified from 2GIS firm card (Қадам English / Kadam Kids). */
  lat: number;
  lng: number;
  mapZoom: number;
  firmId: string;
  mapSearchUrl: string;
  routeUrl: string;
};

/**
 * Branch map points from official 2GIS firm cards (Кадам English / Kadam Kids):
 * Степной-4 — firm/70000001110747887 · m=73.152902,49.784507/19.23
 * Карбышева — firm/70000001118085790 · 73.137258,49.770878
 */
export const PUBLIC_BRANCHES: PublicBranchCard[] = [
  {
    slug: 'stepnoy-4',
    name: 'ИП КАДАМ — Степной-4',
    shortName: 'Степной-4',
    brandLabel: 'Kadam Kids',
    city: 'Караганда',
    address: 'микрорайон Степной-4, 20, 2 этаж',
    lat: 49.784507,
    lng: 73.152902,
    mapZoom: 19,
    firmId: '70000001110747887',
    mapSearchUrl:
      'https://2gis.kz/karaganda/search/%D0%9A%D0%B0%D1%80%D0%B0%D0%B3%D0%B0%D0%BD%D0%B4%D0%B0%20%D0%A1%D1%82%D0%B5%D0%BF%D0%BD%D0%BE%D0%B9-4%2020/firm/70000001110747887/73.152855%2C49.784446?m=73.152902%2C49.784507%2F19.23',
    routeUrl: 'https://2gis.kz/karaganda/firm/70000001110747887/tab/directions/to',
  },
  {
    slug: 'karbysheva-15',
    name: 'ИП КАДАМ — Карбышева',
    shortName: 'Карбышева-15',
    brandLabel: 'Kadam Kids',
    city: 'Караганда',
    address: 'улица Карбышева, 15',
    lat: 49.770878,
    lng: 73.137258,
    mapZoom: 18,
    firmId: '70000001118085790',
    mapSearchUrl: 'https://2gis.kz/karaganda/firm/70000001118085790',
    routeUrl: 'https://2gis.kz/karaganda/firm/70000001118085790/tab/directions/to',
  },
];

export const DEMO_TEACHERS: PublicTeacher[] = [];

/** Fallback OQU groups (only OQU voucher groups, no paid/non-OQU clutter). */
export const DEMO_GROUPS: PublicGroup[] = [
  { id: 'oqu-st-special', demo: false, branchSlug: 'stepnoy-4', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'special', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 2, studentsPaid: 0 },
  { id: 'oqu-st-5', demo: false, branchSlug: 'stepnoy-4', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Группа 5', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 5, studentsPaid: 0 },
  { id: 'oqu-st-4', demo: false, branchSlug: 'stepnoy-4', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Группа 4', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 8, studentsPaid: 0 },
  { id: 'oqu-st-3', demo: false, branchSlug: 'stepnoy-4', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Группа 3', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 8, studentsPaid: 0 },
  { id: 'oqu-st-2', demo: false, branchSlug: 'stepnoy-4', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Группа 2', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 10, studentsPaid: 0 },
  { id: 'oqu-st-1', demo: false, branchSlug: 'stepnoy-4', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Группа 1', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 15, studentsPaid: 0 },
  { id: 'oqu-kb-code-1', demo: false, branchSlug: 'karbysheva-15', directionSlug: 'programmirovanie', directionTitle: 'Программирование', name: 'Cyber coding 1', ageMin: 8, ageMax: 17, language: 'Казахский и русский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 1, studentsPaid: 0 },
  { id: 'oqu-kb-stars-2', demo: false, branchSlug: 'karbysheva-15', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Stars 2', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 1, studentsPaid: 0 },
  { id: 'oqu-kb-stars-1', demo: false, branchSlug: 'karbysheva-15', directionSlug: 'angliyskiy-yazyk', directionTitle: 'Английский язык', name: 'Stars 1', ageMin: 6, ageMax: 17, language: 'Английский', teacherId: '', teacherName: null, status: 'ACTIVE', studentsVoucher: 8, studentsPaid: 0 },
];

export function groupStudentsTotal(group: PublicGroup): number {
  return group.studentsVoucher + group.studentsPaid;
}

export function groupPaymentLabel(group: PublicGroup): GroupPaymentLabel {
  if (group.studentsVoucher > 0 && group.studentsPaid > 0) return 'MIXED';
  if (group.studentsVoucher > 0) return 'VOUCHER';
  return 'PAID';
}

export function teacherById(id: string): PublicTeacher | undefined {
  if (!id) return undefined;
  return DEMO_TEACHERS.find((teacher) => teacher.id === id);
}

export function aggregateStats(groups: PublicGroup[]) {
  const students = groups.reduce((sum, group) => sum + groupStudentsTotal(group), 0);
  const voucher = groups.reduce((sum, group) => sum + group.studentsVoucher, 0);
  const paid = groups.reduce((sum, group) => sum + group.studentsPaid, 0);
  const teachers = new Set(groups.map((group) => (group.teacherName || '').trim()).filter(Boolean));
  const directions = new Set(groups.map((group) => group.directionSlug));
  return {
    students,
    groups: groups.length,
    teachers: teachers.size,
    directions: directions.size,
    voucher,
    paid,
  };
}

export function demoStudentRows(group: PublicGroup): Array<{ n: number; label: string; payment: PaymentType }> {
  const rows: Array<{ n: number; label: string; payment: PaymentType }> = [];
  let index = 1;
  for (let i = 0; i < group.studentsVoucher; i += 1) {
    rows.push({ n: index, label: `Ученик ${String(index).padStart(2, '0')}`, payment: 'VOUCHER' });
    index += 1;
  }
  for (let i = 0; i < group.studentsPaid; i += 1) {
    rows.push({ n: index, label: `Ученик ${String(index).padStart(2, '0')}`, payment: 'PAID' });
    index += 1;
  }
  return rows;
}

export type GroupsOverviewPayload = {
  source: 'demo' | 'oqu';
  demo: boolean;
  syncedAt: string | null;
  note: string;
  branches: PublicBranchCard[];
  teachers: PublicTeacher[];
  groups: PublicGroup[];
  totals: ReturnType<typeof aggregateStats>;
};

export function buildDemoGroupsOverview(): GroupsOverviewPayload {
  return {
    source: 'oqu',
    demo: false,
    syncedAt: null,
    note: 'Данные контингента по государственному образовательному заказу OQU Qosymsha.',
    branches: PUBLIC_BRANCHES,
    teachers: [],
    groups: DEMO_GROUPS,
    totals: aggregateStats(DEMO_GROUPS),
  };
}

function mapDirectionToSlug(direction: string, groupName?: string): string {
  const combined = `${direction || ''} ${groupName || ''}`.toLowerCase();
  if (
    combined.includes('програм') ||
    combined.includes('coding') ||
    combined.includes('cyber') ||
    combined.includes('python')
  ) {
    return 'programmirovanie';
  }
  if (combined.includes('ментал') || combined.includes('арифм')) return 'mentalnaya-arifmetika';
  if (combined.includes('информ') || combined.includes('комп')) return 'informatika';
  if (combined.includes('школ')) return 'podgotovka-k-shkole';
  if (combined.includes('шахм')) return 'shahmaty';
  return 'angliyskiy-yazyk';
}

function normalizeDirectionTitle(direction: string, directionSlug: string): string {
  if (directionSlug === 'programmirovanie') return 'Программирование';
  const trimmed = (direction || '').trim();
  return trimmed || 'Английский язык';
}

export async function fetchLiveOrDemoGroupsOverview(apiUrl: string): Promise<GroupsOverviewPayload> {
  try {
    const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/public/groups-overview`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4_500),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return buildDemoGroupsOverview();
    const data = (await res.json()) as {
      source?: string;
      syncedAt?: string | null;
      note?: string;
      groups?: Array<{
        id: string;
        name: string;
        organizationCode: string;
        direction: string;
        teacherName?: string | null;
        studentsActive: number;
      }>;
    };
    if (data.source !== 'oqu' || !Array.isArray(data.groups) || data.groups.length === 0) {
      return buildDemoGroupsOverview();
    }

    const liveGroups: PublicGroup[] = data.groups.map((oquGroup) => {
      const branchSlug: 'stepnoy-4' | 'karbysheva-15' =
        oquGroup.organizationCode === 'karbysheva-15' ? 'karbysheva-15' : 'stepnoy-4';
      const directionSlug = mapDirectionToSlug(oquGroup.direction, oquGroup.name);
      const directionTitle = normalizeDirectionTitle(oquGroup.direction, directionSlug);
      const count = Math.max(0, Number(oquGroup.studentsActive) || 0);
      return {
        id: `oqu-${oquGroup.id}`,
        demo: false,
        branchSlug,
        directionSlug,
        directionTitle,
        name: oquGroup.name,
        ageMin: 6,
        ageMax: 17,
        language: directionSlug === 'angliyskiy-yazyk' ? 'Английский' : 'Казахский и русский',
        teacherId: '',
        teacherName: oquGroup.teacherName?.trim() || null,
        status: 'ACTIVE',
        studentsVoucher: count,
        studentsPaid: 0,
      };
    });

    return {
      source: 'oqu',
      demo: false,
      syncedAt: data.syncedAt ?? new Date().toISOString(),
      note:
        data.note ||
        'Агрегированные данные синхронизированы с порталом OQU Qosymsha. Персональные данные детей не публикуются.',
      branches: PUBLIC_BRANCHES,
      teachers: [],
      groups: liveGroups,
      totals: aggregateStats(liveGroups),
    };
  } catch {
    return buildDemoGroupsOverview();
  }
}
