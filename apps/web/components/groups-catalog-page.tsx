'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  MapPin,
  Users,
  Layers3,
  GraduationCap,
  School,
  X,
  Search,
  ChevronDown,
  SlidersHorizontal,
  Building2,
  BookOpen,
  CheckCircle2,
  ExternalLink,
} from 'lucide-react';
import type { Dictionary, Locale } from '@/lib/i18n';
import type { Course } from '@/lib/types';
import {
  aggregateStats,
  demoStudentRows,
  groupStudentsTotal,
  type GroupsOverviewPayload,
  type PublicGroup,
} from '@/lib/groups-catalog';

type BranchFilter = 'all' | 'stepnoy-4' | 'karbysheva-15';
type SortKey = 'default' | 'name-asc' | 'name-desc' | 'students-desc' | 'students-asc' | 'branch';

function parseBranch(value: string | null): BranchFilter {
  if (value === 'stepnoy-4' || value === 'stepnoy') return 'stepnoy-4';
  if (value === 'karbysheva-15' || value === 'karbysheva') return 'karbysheva-15';
  return 'all';
}

function parseSort(value: string | null): SortKey {
  const allowed: SortKey[] = ['default', 'name-asc', 'name-desc', 'students-desc', 'students-asc', 'branch'];
  if (value && (allowed as string[]).includes(value)) return value as SortKey;
  return 'default';
}

function FilterSection({
  title,
  icon,
  open,
  onToggle,
  children,
}: {
  title: string;
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="border-b border-ink-200 py-3.5 last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-bold text-ink-900">
          <span className="text-[#155EEF]">{icon}</span>
          {title}
        </span>
        <ChevronDown
          className={`h-4 w-4 text-ink-500 transition ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {open ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}

export function GroupsCatalogPage({
  locale,
  dict,
  courses,
  overview,
}: {
  locale: Locale;
  dict: Dictionary;
  courses: Course[];
  overview: GroupsOverviewPayload;
}) {
  const g = dict.groups;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [branch, setBranch] = useState<BranchFilter>(() => parseBranch(searchParams.get('branch')));
  const [direction, setDirection] = useState(() => searchParams.get('direction') || 'all');
  const [sort, setSort] = useState<SortKey>(() => parseSort(searchParams.get('sort')));
  const [query, setQuery] = useState(() => searchParams.get('q') || '');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState({
    branch: true,
    direction: true,
  });

  const [draft, setDraft] = useState({
    branch,
    direction,
  });

  useEffect(() => {
    setDraft({ branch, direction });
  }, [branch, direction]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (branch !== 'all') params.set('branch', branch === 'stepnoy-4' ? 'stepnoy' : 'karbysheva');
    if (direction !== 'all') params.set('direction', direction);
    if (sort !== 'default') params.set('sort', sort);
    if (query.trim()) params.set('q', query.trim());
    const next = params.toString();
    const current = searchParams.toString();
    if (next !== current) {
      router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
    }
  }, [branch, direction, sort, query, pathname, router, searchParams]);

  const branchCounts = useMemo(() => {
    const ste = overview.groups.filter((item) => item.branchSlug === 'stepnoy-4').length;
    const kar = overview.groups.filter((item) => item.branchSlug === 'karbysheva-15').length;
    return { all: overview.groups.length, 'stepnoy-4': ste, 'karbysheva-15': kar };
  }, [overview.groups]);

  // Only directions that actually exist in OQU groups
  const oquDirections = useMemo(() => {
    const map = new Map<string, { slug: string; title: string; count: number }>();
    for (const grp of overview.groups) {
      const existing = map.get(grp.directionSlug);
      const courseTitle =
        grp.directionTitle ||
        courses.find((c) => c.slug === grp.directionSlug)?.title ||
        grp.directionSlug;
      map.set(grp.directionSlug, {
        slug: grp.directionSlug,
        title: existing?.title || courseTitle,
        count: (existing?.count ?? 0) + 1,
      });
    }
    return Array.from(map.values());
  }, [overview.groups, courses]);

  const resolveDirectionTitle = useCallback(
    (group: PublicGroup) => {
      return (
        group.directionTitle ||
        courses.find((c) => c.slug === group.directionSlug)?.title ||
        group.directionSlug
      );
    },
    [courses],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = overview.groups.filter((group) => {
      if (branch !== 'all' && group.branchSlug !== branch) return false;
      if (direction !== 'all' && group.directionSlug !== direction) return false;
      if (!q) return true;
      const teacherLabel = group.teacherName ?? '';
      const courseTitle = resolveDirectionTitle(group);
      const branchLabel = overview.branches.find((b) => b.slug === group.branchSlug)?.shortName ?? '';
      return (
        group.name.toLowerCase().includes(q)
        || courseTitle.toLowerCase().includes(q)
        || teacherLabel.toLowerCase().includes(q)
        || branchLabel.toLowerCase().includes(q)
      );
    });

    list = [...list];
    if (sort === 'name-asc') list.sort((a, b) => a.name.localeCompare(b.name, locale));
    if (sort === 'name-desc') list.sort((a, b) => b.name.localeCompare(a.name, locale));
    if (sort === 'students-desc') list.sort((a, b) => groupStudentsTotal(b) - groupStudentsTotal(a));
    if (sort === 'students-asc') list.sort((a, b) => groupStudentsTotal(a) - groupStudentsTotal(b));
    if (sort === 'branch') {
      list.sort((a, b) => a.branchSlug.localeCompare(b.branchSlug) || a.name.localeCompare(b.name, locale));
    }
    return list;
  }, [overview.groups, overview.branches, branch, direction, query, sort, resolveDirectionTitle, locale]);

  const stats = useMemo(() => aggregateStats(overview.groups), [overview.groups]);

  const resetAll = useCallback(() => {
    setBranch('all');
    setDirection('all');
    setSort('default');
    setQuery('');
    setDraft({
      branch: 'all',
      direction: 'all',
    });
  }, []);

  const applyDraft = () => {
    setBranch(draft.branch);
    setDirection(draft.direction);
    setMobileFiltersOpen(false);
  };

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; clear: () => void }> = [];
    if (branch !== 'all') {
      chips.push({
        key: 'branch',
        label: branch === 'stepnoy-4' ? 'Степной-4' : 'Карбышева-15',
        clear: () => setBranch('all'),
      });
    }
    if (direction !== 'all') {
      const dirTitle =
        oquDirections.find((d) => d.slug === direction)?.title ??
        courses.find((c) => c.slug === direction)?.title ??
        direction;
      chips.push({
        key: 'direction',
        label: dirTitle,
        clear: () => setDirection('all'),
      });
    }
    if (query.trim()) {
      chips.push({ key: 'q', label: `«${query.trim()}»`, clear: () => setQuery('') });
    }
    return chips;
  }, [branch, direction, query, oquDirections, courses]);

  const selected = overview.groups.find((group) => group.id === selectedId) ?? null;
  const selectedCourse = selected
    ? courses.find((course) => course.slug === selected.directionSlug)
    : null;
  const selectedDirectionTitle = selected ? resolveDirectionTitle(selected) : '';
  const selectedBranch = selected
    ? overview.branches.find((item) => item.slug === selected.branchSlug)
    : null;

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderSidebar = (mode: 'live' | 'draft') => {
    const value = mode === 'live' ? { branch, direction } : draft;
    const setValue = mode === 'live'
      ? {
          branch: setBranch,
          direction: setDirection,
        }
      : {
          branch: (next: BranchFilter) => setDraft((prev) => ({ ...prev, branch: next })),
          direction: (next: string) => setDraft((prev) => ({ ...prev, direction: next })),
        };

    return (
      <div className="rounded-[20px] border border-ink-200 bg-card p-5 shadow-sm dark:border-ink-200 dark:bg-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-ink-900">{g.filters} OQU</h2>
          <button
            type="button"
            onClick={resetAll}
            className="text-xs font-bold text-[#155EEF] hover:underline"
          >
            {g.resetAll}
          </button>
        </div>

        <FilterSection
          title={g.branchesTitle}
          icon={<Building2 className="h-4 w-4" />}
          open={openSections.branch}
          onToggle={() => toggleSection('branch')}
        >
          <div className="grid gap-2.5">
            {([
              ['all', g.filterAll],
              ['stepnoy-4', 'Степной-4'],
              ['karbysheva-15', 'Карбышева-15'],
            ] as const).map(([id, label]) => (
              <label key={id} className="flex cursor-pointer items-center justify-between gap-2 text-sm text-ink-800">
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`branch-${mode}`}
                    checked={value.branch === id}
                    onChange={() => setValue.branch(id)}
                    className="accent-[#155EEF]"
                  />
                  {label}
                </span>
                <span className="rounded-full bg-ink-100 px-2 py-0.5 text-xs font-bold text-ink-600">
                  {branchCounts[id]}
                </span>
              </label>
            ))}
          </div>
        </FilterSection>

        <FilterSection
          title="Специализация OQU"
          icon={<BookOpen className="h-4 w-4" />}
          open={openSections.direction}
          onToggle={() => toggleSection('direction')}
        >
          <div className="grid gap-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-sm text-ink-800">
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`direction-${mode}`}
                  checked={value.direction === 'all'}
                  onChange={() => setValue.direction('all')}
                  className="accent-[#155EEF]"
                />
                {g.filterDirection}
              </span>
              <span className="rounded-full bg-ink-100 px-2 py-0.5 text-xs font-bold text-ink-600">
                {overview.groups.length}
              </span>
            </label>
            {oquDirections.map((dir) => (
              <label
                key={dir.slug}
                className="flex cursor-pointer items-center justify-between gap-2 text-sm text-ink-800"
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`direction-${mode}`}
                    checked={value.direction === dir.slug}
                    onChange={() => setValue.direction(dir.slug)}
                    className="accent-[#155EEF]"
                  />
                  {dir.title}
                </span>
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-[#155EEF]">
                  {dir.count}
                </span>
              </label>
            ))}
          </div>
        </FilterSection>

        {mode === 'draft' ? (
          <button
            type="button"
            onClick={applyDraft}
            className="mt-5 w-full rounded-full bg-[#155EEF] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#1249c7]"
          >
            {g.applyFilters}
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <div className="bg-page">
      <div className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
        <div className="mb-5 flex items-center justify-between gap-3 lg:hidden">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">
              {g.title}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            className="inline-flex items-center gap-2 rounded-full border border-ink-200 bg-card px-3 py-2 text-xs font-bold text-ink-900 dark:border-ink-200 dark:bg-card dark:text-ink-800"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#155EEF]" aria-hidden />
            {g.filters}
          </button>
        </div>

        <div className="grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-8">
          {/* LEFT: sticky OQU filter sidebar */}
          <aside className="hidden lg:block">
            <div className="sticky top-24 space-y-3">
              {renderSidebar('live')}
              <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-xs text-emerald-900 dark:text-emerald-200">
                <div className="flex items-center gap-1.5 font-extrabold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Синхронизировано с OQU Qosymsha
                </div>
                <p className="mt-1 leading-relaxed opacity-90">
                  Отображаются действующие группы государственного образовательного заказа ИП КАДАМ.
                  ФИО учеников скрыты для защиты персональных данных.
                </p>
                <a
                  href="https://oqu-qosymsha.edu.kz/ru/krg"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 font-bold text-emerald-700 underline hover:no-underline dark:text-emerald-300"
                >
                  Портал oqu-qosymsha.edu.kz
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </aside>

          {/* RIGHT: main content */}
          <main className="min-w-0">
            <div className="hidden lg:block">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-[#155EEF]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Государственный образовательный заказ · OQU Qosymsha
              </div>
              <h1 className="mt-2.5 text-3xl font-extrabold tracking-tight text-ink-900 xl:text-4xl">
                {g.title}
              </h1>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-500 sm:text-base">
                Актуальные группы и количество учеников по государственному ваучеру OQU в филиалах
                ИП КАДАМ (Степной-4 и Карбышева-15).
              </p>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
              {[
                { icon: Users, label: `${g.statStudents} OQU`, value: stats.students },
                { icon: Layers3, label: `${g.statGroups} OQU`, value: stats.groups },
                { icon: School, label: g.statDirections, value: stats.directions },
                { icon: Building2, label: g.branchesTitle, value: overview.branches.length },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-[18px] border border-ink-200 bg-card p-4 shadow-sm dark:border-ink-200 dark:bg-card"
                >
                  <div className="flex items-center gap-2 text-ink-500">
                    <item.icon className="h-4 w-4 text-[#155EEF]" aria-hidden />
                    <span className="text-[0.68rem] font-bold uppercase tracking-[0.1em]">{item.label}</span>
                  </div>
                  <p className="mt-3 text-2xl font-extrabold text-ink-900 xl:text-3xl">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-[0_0_100%] sm:flex-[1_1_68%]">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Поиск по названию группы, направлению или филиалу..."
                  className="w-full rounded-2xl border border-ink-200 bg-card py-3 pl-10 pr-10 text-sm font-semibold text-ink-900 outline-none ring-[#155EEF]/30 focus:ring-2 dark:border-ink-200 dark:text-ink-800"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-500 hover:bg-brand-50 hover:text-[#155EEF]"
                    aria-label={dict.common.close}
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <label className="flex min-w-0 flex-[1_1_100%] items-center gap-2 text-xs font-bold text-ink-500 sm:flex-[0_0_30%]">
                <span className="shrink-0">{g.sortLabel}</span>
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortKey)}
                  className="w-full rounded-2xl border border-ink-200 bg-card px-3 py-3 text-xs font-bold text-ink-900 dark:border-ink-200 dark:text-ink-800"
                >
                  <option value="default">{g.sortDefault}</option>
                  <option value="name-asc">{g.sortNameAsc}</option>
                  <option value="name-desc">{g.sortNameDesc}</option>
                  <option value="students-desc">{g.sortStudentsDesc}</option>
                  <option value="students-asc">{g.sortStudentsAsc}</option>
                  <option value="branch">{g.sortBranch}</option>
                </select>
              </label>
            </div>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {activeChips.length > 0 ? (
                  <>
                    <span className="text-xs font-bold text-ink-500">{g.filters}:</span>
                    {activeChips.map((chip) => (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={chip.clear}
                        className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-bold text-[#155EEF]"
                      >
                        {chip.label}
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={resetAll}
                      className="text-xs font-bold text-ink-500 hover:text-[#155EEF]"
                    >
                      {g.resetAll}
                    </button>
                  </>
                ) : null}
              </div>
              <p className="shrink-0 text-sm font-semibold text-ink-500">
                {g.foundGroups} {filtered.length} {g.groupsWord}
                <span className="font-normal">
                  {' · '}
                  {g.shownOf} {filtered.length} {g.ofGroups} {overview.groups.length}
                </span>
              </p>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((group, index) => (
                <GroupCard
                  key={group.id}
                  index={index + 1}
                  group={group}
                  courseTitle={resolveDirectionTitle(group)}
                  branchLabel={overview.branches.find((b) => b.slug === group.branchSlug)?.shortName ?? ''}
                  labels={g}
                  onOpen={() => setSelectedId(group.id)}
                />
              ))}
            </div>

            {filtered.length === 0 ? (
              <div className="mt-8 rounded-[20px] border border-dashed border-ink-200 px-6 py-12 text-center dark:border-ink-200">
                <p className="text-sm font-semibold text-ink-500">{g.emptyFiltered}</p>
                <button
                  type="button"
                  onClick={resetAll}
                  className="mt-5 rounded-full bg-[#155EEF] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#1249c7]"
                >
                  {g.resetFilters}
                </button>
              </div>
            ) : null}
          </main>
        </div>
      </div>

      {mobileFiltersOpen ? (
        <div className="fixed inset-0 z-[80] lg:hidden" role="dialog" aria-modal>
          <button
            type="button"
            className="absolute inset-0 bg-[#101828]/50"
            aria-label={dict.common.close}
            onClick={() => setMobileFiltersOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-[min(100%,340px)] overflow-y-auto bg-card p-4 shadow-lift dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-extrabold text-ink-900">{g.filters} OQU</h3>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="rounded-full border border-ink-200 p-2 text-ink-500"
                aria-label={dict.common.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderSidebar('draft')}
          </div>
        </div>
      ) : null}

      {selected && selectedBranch ? (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[#101828]/50 p-3 sm:items-center sm:p-6" role="dialog" aria-modal>
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[20px] border border-ink-200 bg-card p-5 shadow-lift sm:p-7 dark:border-ink-200 dark:bg-card">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-[#155EEF]">
                  {selectedDirectionTitle}
                </p>
                <h3 className="mt-1 text-2xl font-extrabold text-ink-900">{selected.name}</h3>
                <p className="mt-1 text-sm text-ink-500">
                  {selectedBranch.name} · {selectedBranch.address}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded-full border border-ink-200 p-2 text-ink-500 hover:text-ink-900"
                aria-label={dict.common.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="mt-6 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-ink-500">Специализация OQU</dt>
                <dd className="font-bold text-ink-900">{selectedDirectionTitle}</dd>
              </div>
              <div>
                <dt className="text-ink-500">{g.students}</dt>
                <dd className="font-bold text-ink-900">{groupStudentsTotal(selected)} уч.</dd>
              </div>
              <div>
                <dt className="text-ink-500">{g.paymentType}</dt>
                <dd className="font-bold text-[#155EEF]">{g.paymentVoucher}</dd>
              </div>
              <div>
                <dt className="text-ink-500">Филиал</dt>
                <dd className="font-bold text-ink-900">{selectedBranch.shortName}</dd>
              </div>
              {selected.teacherName ? (
                <div className="sm:col-span-2">
                  <dt className="text-ink-500">{g.teacher}</dt>
                  <dd className="font-bold text-ink-900">{selected.teacherName}</dd>
                </div>
              ) : null}
            </dl>

            <div className="mt-6">
              <h4 className="text-sm font-extrabold text-ink-900">
                Контингент группы ({groupStudentsTotal(selected)} уч.)
              </h4>
              <p className="mt-1 text-xs text-ink-500">
                Персональные данные (ФИО детей) доступны только в закрытом контуре CRM и на портале OQU.
              </p>
              <div className="mt-3 max-h-64 overflow-y-auto rounded-2xl border border-ink-200 dark:border-ink-100">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-ink-50 text-xs uppercase tracking-wide text-ink-500 dark:bg-ink-50">
                    <tr>
                      <th className="px-3 py-2">№</th>
                      <th className="px-3 py-2">{g.student}</th>
                      <th className="px-3 py-2">{g.paymentType}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {demoStudentRows(selected).map((row) => (
                      <tr key={row.n} className="border-t border-ink-200 dark:border-ink-100">
                        <td className="px-3 py-2 text-ink-500">{row.n}</td>
                        <td className="px-3 py-2 font-semibold text-ink-800">{row.label}</td>
                        <td className="px-3 py-2">
                          <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-[#155EEF]">
                            {g.paymentVoucher}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              {selectedCourse ? (
                <Link
                  href={`/${locale}/directions/${selectedCourse.slug}`}
                  className="rounded-full bg-brand-50 px-4 py-2 text-xs font-bold text-[#155EEF] hover:bg-[#155EEF] hover:text-white"
                >
                  {g.openDirection}
                </Link>
              ) : null}
              <a
                href={selectedBranch.mapSearchUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-ink-200 px-4 py-2 text-xs font-bold text-ink-900 dark:border-ink-200 dark:text-ink-800"
              >
                {g.openMap}
              </a>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function GroupCard({
  index,
  group,
  courseTitle,
  branchLabel,
  labels,
  onOpen,
}: {
  index: number;
  group: PublicGroup;
  courseTitle: string;
  branchLabel: string;
  labels: Dictionary['groups'];
  onOpen: () => void;
}) {
  const total = groupStudentsTotal(group);
  return (
    <article className="flex h-full flex-col rounded-[18px] border border-ink-200 bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-[#BFDBFE] hover:shadow-md dark:border-ink-200 dark:bg-card">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-[#155EEF]">
          {courseTitle}
        </span>
        <span className="text-xs font-bold text-[#94A3B8]">#{index}</span>
      </div>
      <h3 className="mt-2 text-lg font-extrabold text-ink-900">{group.name}</h3>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-500">
        <MapPin className="h-3.5 w-3.5 text-[#155EEF]" aria-hidden />
        {branchLabel}
      </p>

      <div className="mt-4 grid gap-2 text-sm text-ink-800">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-[#155EEF]" aria-hidden />
          <span className="font-bold">{total}</span>
          <span className="text-ink-500">{labels.studentsWord}</span>
        </div>
        {group.teacherName ? (
          <div className="flex items-center gap-2">
            <GraduationCap className="h-4 w-4 text-[#155EEF]" aria-hidden />
            <span className="font-semibold">{group.teacherName}</span>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex w-fit rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-[#155EEF] ring-1 ring-[#BFDBFE]">
          {labels.paymentVoucher}
        </span>
        <span className="text-xs font-semibold text-ink-500">
          {labels.voucherShort}: {group.studentsVoucher} уч.
        </span>
      </div>

      <button
        type="button"
        onClick={onOpen}
        className="mt-auto pt-5 text-center text-sm font-bold text-[#155EEF] transition hover:text-[#1249c7]"
      >
        {labels.details} →
      </button>
    </article>
  );
}
