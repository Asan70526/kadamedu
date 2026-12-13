'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Bot,
  Building2,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  FileSpreadsheet,
  GraduationCap,
  Layers3,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Ticket,
  Trash2,
  TrendingUp,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  createOquGroup,
  createOquStudent,
  deleteOquGroup,
  deleteOquStudent,
  fetchAiSalesOverview,
  fetchOquContingent,
  importOquCsv,
  updateOquGroup,
  updateOquStudent,
  type AiSalesOverview,
  type OquContingentGroup,
  type OquContingentResponse,
  type OquContingentStudent,
} from '@/lib/api';

type Props = { token: string };

type ParsedOquRow = {
  fullName: string;
  specialization: string;
  groupName: string;
};

const SPECIALIZATION_OPTIONS = [
  'Английский язык',
  'Программирование',
  'Ментальная арифметика',
  'Информатика',
  'Подготовка к школе',
  'Шахматы',
];

function inferSpecFromGroup(groupName: string, rawSpec?: string): string {
  const spec = (rawSpec ?? '').trim();
  if (/coding|cyber|програм|python|it\b/i.test(groupName)) {
    if (!spec || spec.toLowerCase() === 'английский язык') {
      return 'Программирование';
    }
  }
  return spec || 'Английский язык';
}

/**
 * Smart parser for text copied directly from https://oqu-qosymsha.edu.kz/ru/krg/control/children/contingent
 * or CSV/TSV tables.
 */
function parseSmartOquPaste(raw: string): ParsedOquRow[] {
  const lines = raw
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) return [];

  const result: ParsedOquRow[] = [];
  const skipWords = new Set([
    '№',
    'фио',
    'специализация',
    'группа',
    'действия',
    'сортировка',
    'сведения',
    'группы',
    'архив',
    'ученики и группы',
    'поиск',
    'фильтры',
  ]);

  // 1. Check if lines are tab-separated or semicolon-separated
  const tabOrSemiLines = lines.filter((l) => l.includes('\t') || l.includes(';'));
  if (tabOrSemiLines.length >= 1) {
    for (const line of lines) {
      const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const parts = line
        .split(sep)
        .map((p) => p.trim())
        .filter(Boolean);
      if (!parts.length) continue;

      const cleaned = /^\d+$/.test(parts[0] ?? '') ? parts.slice(1) : parts;
      const firstLower = (cleaned[0] ?? '').toLowerCase();
      if (!cleaned[0] || skipWords.has(firstLower) || firstLower.includes('фио')) continue;

      const fullName = cleaned[0];
      const groupName = cleaned[2] || 'Группа 1';
      const specialization = inferSpecFromGroup(groupName, cleaned[1]);
      result.push({ fullName, specialization, groupName });
    }
    if (result.length > 0) return result;
  }

  // 2. Multi-line block format (when Chrome copies HTML table cells on separate lines):
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const lower = line.toLowerCase();
    if (skipWords.has(lower)) {
      i++;
      continue;
    }
    if (/^\d+$/.test(line) && i + 1 < lines.length) {
      const fullName = lines[i + 1] ?? '';
      const spec = lines[i + 2] ?? 'Английский язык';
      const grp = lines[i + 3] ?? 'Группа 1';
      if (fullName && !skipWords.has(fullName.toLowerCase()) && !/^\d+$/.test(fullName)) {
        const cleanGrp = !/^\d+$/.test(grp) ? grp : 'Группа 1';
        const cleanSpec = !/^\d+$/.test(spec) ? spec : 'Английский язык';
        result.push({
          fullName,
          specialization: inferSpecFromGroup(cleanGrp, cleanSpec),
          groupName: cleanGrp,
        });
        i += 4;
        continue;
      }
    }
    i++;
  }

  return result;
}

const SAMPLE_SCREENSHOT_PASTE = `1\tКенжебаев Карим Ришадович\tАнглийский язык\tГруппа 2
2\tЕрғазы Ерасыл Еркебұланұлы\tАнглийский язык\tГруппа 3
3\tЕрғазы Нариман Еркебұланқызы\tАнглийский язык\tГруппа 2
4\tЯсин Б.\tАнглийский язык\tГруппа 2
5\tТөлеген Аңсар Ерболатұлы\tАнглийский язык\tГруппа 2
6\tНұртөлеу Асылжан Қабидоллаұлы\tАнглийский язык\tГруппа 4
7\tЖанайдар Еңлік Наурызханқызы\tАнглийский язык\tГруппа 3
8\tЗиябеу Ерасыл Жандосұлы\tАнглийский язык\tspecial
9\tЖанабаев Данияр Нурлыбекович\tАнглийский язык\tГруппа 2`;

export function AnalyticsPanel({ token }: Props) {
  const [data, setData] = useState<AiSalesOverview | null>(null);
  const [contingent, setContingent] = useState<OquContingentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [okMessage, setOkMessage] = useState('');

  // OQU Sync Modal state
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncMode, setSyncMode] = useState<'paste' | 'csv'>('paste');
  const [orgCode, setOrgCode] = useState<'stepnoy-4' | 'karbysheva-15'>('stepnoy-4');
  const [csvEntity, setCsvEntity] = useState<'students' | 'groups' | 'payments' | 'attendance'>('students');
  const [pasteText, setPasteText] = useState('');
  const [csvFileText, setCsvFileText] = useState('');
  const [csvFileName, setCsvFileName] = useState('oqu-contingent.csv');
  const [importing, setImporting] = useState(false);

  // Contingent filter state
  const [branchFilter, setBranchFilter] = useState<'all' | 'stepnoy-4' | 'karbysheva-15'>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [studentSearch, setStudentSearch] = useState('');

  // Inline student edit state
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [editStudentForm, setEditStudentForm] = useState<{
    fullName: string;
    specialization: string;
    groupName: string;
    organizationCode: 'stepnoy-4' | 'karbysheva-15';
  }>({
    fullName: '',
    specialization: 'Английский язык',
    groupName: '',
    organizationCode: 'stepnoy-4',
  });
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);

  // Add student modal state
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);
  const [newStudentForm, setNewStudentForm] = useState<{
    fullName: string;
    specialization: string;
    groupName: string;
    organizationCode: 'stepnoy-4' | 'karbysheva-15';
  }>({
    fullName: '',
    specialization: 'Английский язык',
    groupName: 'Группа 1',
    organizationCode: 'stepnoy-4',
  });
  const [creatingStudent, setCreatingStudent] = useState(false);

  // Edit / Create group modal state
  const [editingGroup, setEditingGroup] = useState<OquContingentGroup | null>(null);
  const [showAddGroupModal, setShowAddGroupModal] = useState(false);
  const [groupForm, setGroupForm] = useState<{
    name: string;
    direction: string;
    teacherName: string;
    organizationCode: 'stepnoy-4' | 'karbysheva-15';
  }>({
    name: '',
    direction: 'Английский язык',
    teacherName: '',
    organizationCode: 'stepnoy-4',
  });
  const [savingGroup, setSavingGroup] = useState(false);
  const [busyGroupId, setBusyGroupId] = useState<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError('');
      try {
        const [overviewRes, contingentRes] = await Promise.all([
          fetchAiSalesOverview(token),
          fetchOquContingent(token).catch(() => null),
        ]);
        setData(overviewRes);
        if (contingentRes) setContingent(contingentRes);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Не удалось загрузить аналитику');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const parsedPreview = useMemo(() => parseSmartOquPaste(pasteText), [pasteText]);

  const allGroupNames = useMemo(() => {
    const names = new Set<string>();
    for (const g of contingent?.groups ?? []) {
      if (g.name) names.add(g.name);
    }
    for (const s of contingent?.students ?? []) {
      if (s.groupName && s.groupName !== '—') names.add(s.groupName);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [contingent?.groups, contingent?.students]);

  async function onSubmitSync(event: FormEvent) {
    event.preventDefault();
    setImporting(true);
    setError('');
    setOkMessage('');
    try {
      let csvPayload = '';
      let entityToUse = csvEntity;
      let fileToUse = csvFileName;

      if (syncMode === 'paste') {
        if (parsedPreview.length === 0) {
          throw new Error(
            'Не удалось распознать строки. Скопируйте строки из таблицы «Ученики и группы» на oqu-qosymsha.edu.kz или нажмите «Вставить пример со скриншота».',
          );
        }
        entityToUse = 'students';
        fileToUse = `oqu-paste-${orgCode}.csv`;
        const lines = [
          'фио;специализация;группа',
          ...parsedPreview.map(
            (r) =>
              `${r.fullName.replace(/;/g, ' ')};${r.specialization.replace(/;/g, ' ')};${r.groupName.replace(/;/g, ' ')}`,
          ),
        ];
        csvPayload = lines.join('\n');
      } else {
        if (!csvFileText.trim()) {
          throw new Error('Выберите CSV-файл или вставьте CSV-текст');
        }
        csvPayload = csvFileText;
      }

      const res = await importOquCsv(token, {
        organizationCode: orgCode,
        entity: entityToUse,
        fileName: fileToUse,
        csvText: csvPayload,
      });

      setOkMessage(
        `Синхронизация OQU успешна! Загружено записей: ${res.rowsImported} (филиал: ${
          orgCode === 'stepnoy-4' ? 'Степной-4' : 'Карбышева-15'
        }). ИИ и публичный сайт обновлены.`,
      );
      setShowSyncModal(false);
      setPasteText('');
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка импорта OQU');
    } finally {
      setImporting(false);
    }
  }

  function startEditStudent(st: OquContingentStudent) {
    setEditingStudentId(st.id);
    setEditStudentForm({
      fullName: st.fullName,
      specialization: st.specialization || 'Английский язык',
      groupName: st.groupName === '—' ? '' : st.groupName,
      organizationCode: st.organizationCode === 'karbysheva-15' ? 'karbysheva-15' : 'stepnoy-4',
    });
  }

  async function saveEditStudent(id: string) {
    if (!editStudentForm.fullName.trim() || !editStudentForm.groupName.trim()) {
      setError('Укажите ФИО ученика и название группы');
      return;
    }
    setBusyStudentId(id);
    setError('');
    try {
      await updateOquStudent(token, id, {
        fullName: editStudentForm.fullName.trim(),
        specialization: editStudentForm.specialization.trim() || 'Английский язык',
        groupName: editStudentForm.groupName.trim(),
        organizationCode: editStudentForm.organizationCode,
      });
      setEditingStudentId(null);
      setOkMessage('Данные ученика сохранены и обновлены на сайте.');
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить ученика');
    } finally {
      setBusyStudentId(null);
    }
  }

  async function handleDeleteStudent(st: OquContingentStudent) {
    setBusyStudentId(st.id);
    setError('');
    try {
      await deleteOquStudent(token, st.id);
      if (editingStudentId === st.id) setEditingStudentId(null);
      setOkMessage(`Ученик «${st.fullName}» удалён.`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить ученика');
    } finally {
      setBusyStudentId(null);
    }
  }

  async function handleCreateStudent(event: FormEvent) {
    event.preventDefault();
    if (!newStudentForm.fullName.trim() || !newStudentForm.groupName.trim()) {
      setError('Заполните ФИО ученика и группу');
      return;
    }
    setCreatingStudent(true);
    setError('');
    try {
      await createOquStudent(token, {
        fullName: newStudentForm.fullName.trim(),
        specialization: newStudentForm.specialization.trim() || 'Английский язык',
        groupName: newStudentForm.groupName.trim(),
        organizationCode: newStudentForm.organizationCode,
      });
      setShowAddStudentModal(false);
      setNewStudentForm((prev) => ({ ...prev, fullName: '' }));
      setOkMessage('Ученик добавлен в контингент OQU.');
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить ученика');
    } finally {
      setCreatingStudent(false);
    }
  }

  function openEditGroupModal(g: OquContingentGroup) {
    setEditingGroup(g);
    setGroupForm({
      name: g.name,
      direction: g.direction || 'Английский язык',
      teacherName: g.teacherName || '',
      organizationCode: g.organizationCode === 'karbysheva-15' ? 'karbysheva-15' : 'stepnoy-4',
    });
  }

  function openCreateGroupModal() {
    setEditingGroup(null);
    setGroupForm({
      name: '',
      direction: 'Английский язык',
      teacherName: '',
      organizationCode: branchFilter === 'karbysheva-15' ? 'karbysheva-15' : 'stepnoy-4',
    });
    setShowAddGroupModal(true);
  }

  async function handleSaveGroup(event: FormEvent) {
    event.preventDefault();
    if (!groupForm.name.trim()) {
      setError('Укажите название группы');
      return;
    }
    setSavingGroup(true);
    setError('');
    try {
      if (editingGroup) {
        await updateOquGroup(token, editingGroup.id, {
          name: groupForm.name.trim(),
          direction: groupForm.direction.trim() || 'Английский язык',
          teacherName: groupForm.teacherName.trim(),
          organizationCode: groupForm.organizationCode,
        });
        setOkMessage(`Группа «${groupForm.name.trim()}» и её ученики обновлены.`);
        setEditingGroup(null);
      } else {
        await createOquGroup(token, {
          name: groupForm.name.trim(),
          direction: groupForm.direction.trim() || 'Английский язык',
          teacherName: groupForm.teacherName.trim(),
          organizationCode: groupForm.organizationCode,
        });
        setOkMessage(`Группа «${groupForm.name.trim()}» создана.`);
        setShowAddGroupModal(false);
      }
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить группу');
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleDeleteGroup(g: OquContingentGroup) {
    setBusyGroupId(g.id);
    setError('');
    try {
      await deleteOquGroup(token, g.id);
      if (groupFilter === g.name) setGroupFilter('all');
      setOkMessage(`Группа «${g.name}» удалена.`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить группу');
    } finally {
      setBusyGroupId(null);
    }
  }

  function handleFileUpload(file: File | undefined) {
    if (!file) return;
    setCsvFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvFileText(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.readAsText(file, 'utf-8');
  }

  const filteredGroups = useMemo(() => {
    const list = contingent?.groups ?? [];
    if (branchFilter === 'all') return list;
    return list.filter((g) => g.organizationCode === branchFilter);
  }, [contingent?.groups, branchFilter]);

  const filteredStudents = useMemo(() => {
    const list = contingent?.students ?? [];
    const q = studentSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (branchFilter !== 'all' && s.organizationCode !== branchFilter) return false;
      if (groupFilter !== 'all' && s.groupName !== groupFilter) return false;
      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.groupName.toLowerCase().includes(q) ||
        s.specialization.toLowerCase().includes(q)
      );
    });
  }, [contingent?.students, branchFilter, groupFilter, studentSearch]);

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-ink-400">
        <LoaderCircle className="mr-2 h-5 w-5 animate-spin" />
        Загрузка аналитики и контура OQU…
      </div>
    );
  }

  const k = data?.kpis;
  const oquTotals = data?.oqu?.totals;
  const totalLeads = k?.totalLeads ?? 0;

  const funnelStages = [
    {
      label: 'Всего заявок',
      value: k?.totalLeads ?? 0,
      color: 'bg-blue-600',
      textColor: 'text-blue-600',
    },
    {
      label: 'Консультации',
      value: k?.consultation ?? 0,
      color: 'bg-indigo-500',
      textColor: 'text-indigo-600',
    },
    {
      label: 'Ожидают оплату',
      value: k?.awaitingPayment ?? 0,
      color: 'bg-amber-500',
      textColor: 'text-amber-600',
    },
    {
      label: 'Ожидают ваучер',
      value: k?.awaitingVoucher ?? 0,
      color: 'bg-sky-500',
      textColor: 'text-sky-600',
    },
    {
      label: 'Зачислено (Выиграно)',
      value: k?.won ?? 0,
      color: 'bg-emerald-500',
      textColor: 'text-emerald-600',
    },
  ];

  const cards = [
    {
      label: 'Всего заявок',
      value: String(k?.totalLeads ?? '—'),
      icon: Users,
      tone: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    },
    {
      label: 'Конверсия в продажу',
      value: k?.conversionPercent != null ? `${k.conversionPercent}%` : '0%',
      icon: TrendingUp,
      tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Консультации',
      value: String(k?.consultation ?? '—'),
      icon: MessageSquare,
      tone: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
    },
    {
      label: 'Ожидают оплату',
      value: String(k?.awaitingPayment ?? '—'),
      icon: CreditCard,
      tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    {
      label: 'Ожидают ваучер OQU',
      value: String(k?.awaitingVoucher ?? '—'),
      icon: Ticket,
      tone: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    },
    {
      label: 'Выиграно (Зачислено)',
      value: String(k?.won ?? '—'),
      icon: Award,
      tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Handoff менеджеру',
      value: String(k?.handoffs ?? '—'),
      icon: UserCheck,
      tone: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    },
    {
      label: 'Ответов ИИ',
      value: String(k?.aiMessages ?? '—'),
      icon: Bot,
      tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    {
      label: 'Проиграно (всего)',
      value: String(k?.lost ?? '—'),
      icon: XCircle,
      tone: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    },
    {
      label: 'Отказы клиентов',
      value: String(k?.lostRefusal ?? '—'),
      icon: XCircle,
      tone: 'bg-red-500/10 text-red-600 dark:text-red-400',
    },
    {
      label: 'Нет ответа 72ч',
      value: String(k?.lostNoResponse72h ?? '—'),
      icon: Clock,
      tone: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
    },
    {
      label: 'Контингент OQU',
      value:
        oquTotals?.studentsTotal != null
          ? `${oquTotals.studentsTotal} уч. · ${oquTotals.groups ?? 0} гр.`
          : 'Ожидает импорта',
      icon: BarChart3,
      tone: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">
            Аналитика и управление контингентом OQU Qosymsha
          </p>
          <h1 className="mt-1 flex items-center gap-2.5 text-2xl font-semibold text-ink-900 sm:text-3xl">
            <BarChart3 className="h-7 w-7 text-brand-600" />
            AI-продажи и контингент OQU
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            Обновлено: {data?.updatedAt ? new Date(data.updatedAt).toLocaleString('ru-RU') : '—'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://oqu-qosymsha.edu.kz/ru/krg/control/children/contingent"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-3.5 py-2 text-xs font-semibold text-ink-700 transition hover:border-brand-600 hover:text-brand-600"
          >
            <ExternalLink className="h-3.5 w-3.5 text-brand-600" />
            Открыть oqu-qosymsha.edu.kz
          </a>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-3.5 py-2 text-xs font-semibold text-ink-700 transition hover:border-brand-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-brand-600' : ''}`} />
            Обновить
          </button>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                const { downloadOquExport } = await import('@/lib/api');
                await downloadOquExport(token);
              })();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-3.5 py-2 text-xs font-semibold text-ink-700 transition hover:border-brand-600"
          >
            <Download className="h-3.5 w-3.5" />
            Экспорт CSV
          </button>
          <button
            type="button"
            onClick={() => setShowSyncModal(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700"
          >
            <Upload className="h-3.5 w-3.5" />
            Синхронизировать с OQU
          </button>
        </div>
      </header>

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-xs font-bold underline">
            Закрыть
          </button>
        </div>
      ) : null}

      {okMessage ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-800 dark:text-emerald-200">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {okMessage}
          </span>
          <button
            type="button"
            onClick={() => setOkMessage('')}
            className="text-xs font-semibold underline"
          >
            Скрыть
          </button>
        </div>
      ) : null}

      {/* Visual Conversion Funnel */}
      <section className="crm-card p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-ink-900">Конверсионная воронка</h2>
            <p className="text-xs text-ink-500">
              Распределение заявок от первого обращения до зачисления
            </p>
          </div>
          <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            Конверсия: {k?.conversionPercent != null ? `${k.conversionPercent}%` : '0%'}
          </span>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-5">
          {funnelStages.map((stage) => {
            const pct = totalLeads > 0 ? Math.min(100, Math.round((stage.value / totalLeads) * 100)) : 0;
            return (
              <div
                key={stage.label}
                className="rounded-xl border border-ink-100 bg-ink-50/60 p-3.5 dark:bg-ink-100/20"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink-500">{stage.label}</span>
                  <span className={`font-bold ${stage.textColor}`}>{pct}%</span>
                </div>
                <p className="mt-1.5 text-2xl font-semibold text-ink-900">{stage.value}</p>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-ink-200/70">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${stage.color}`}
                    style={{ width: `${Math.max(pct, stage.value > 0 ? 8 : 0)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* KPI Grid */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <article key={card.label} className="crm-card flex items-start justify-between gap-3 p-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-ink-400">
                  {card.label}
                </p>
                <p className="mt-2 text-2xl font-semibold text-ink-900">{card.value}</p>
              </div>
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${card.tone}`}>
                <Icon className="h-5 w-5" />
              </span>
            </article>
          );
        })}
      </div>

      {/* OQU Status, Organizations & Live Contingent CRUD */}
      <section className="crm-card p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 text-brand-600">
              <Sparkles className="h-4 w-4" />
              <span className="text-xs font-bold uppercase tracking-[0.14em]">
                Связка OQU Qosymsha + ИИ + Сайт
              </span>
            </div>
            <h2 className="mt-1 text-lg font-semibold text-ink-900">
              Управление группами и учениками OQU
            </h2>
            <p className="mt-0.5 text-xs text-ink-500">
              Вы можете изменить ФИО, специализацию, группу или филиал любого ученика, а также
              добавить или удалить записи — изменения сразу применяются в ИИ и на{' '}
              <code>kadamedu.site/ru/programs</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                data?.oqu?.available
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {data?.oqu?.available ? 'OQU синхронизирован' : 'Ожидание синхронизации'}
            </span>
            <button
              type="button"
              onClick={() => setShowAddStudentModal(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-xs font-bold text-brand-700 hover:bg-brand-100"
            >
              <UserPlus className="h-3.5 w-3.5" />
              + Добавить ученика
            </button>
            <button
              type="button"
              onClick={() => setShowSyncModal(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Массовая вставка из OQU
            </button>
          </div>
        </div>

        {data?.oqu?.organizations?.length ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {data.oqu.organizations.map((org) => (
              <div
                key={org.code}
                className="flex flex-col justify-between gap-3 rounded-xl border border-ink-200 bg-ink-50/40 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-ink-900">{org.name}</p>
                    <p className="text-xs text-ink-400">Код: {org.code}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOrgCode(org.code === 'karbysheva-15' ? 'karbysheva-15' : 'stepnoy-4');
                      setShowSyncModal(true);
                    }}
                    className="rounded-full border border-ink-200 bg-card px-2.5 py-1 text-[11px] font-semibold text-ink-700 hover:border-brand-600 hover:text-brand-600"
                  >
                    Импорт в филиал
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 border-t border-ink-200/70 pt-3 text-xs">
                  <div>
                    <span className="text-ink-400">Ученики OQU</span>
                    <p className="mt-0.5 text-base font-semibold text-ink-900">
                      {org.studentsTotal ?? 0}
                    </p>
                  </div>
                  <div>
                    <span className="text-ink-400">Группы OQU</span>
                    <p className="mt-0.5 text-base font-semibold text-ink-900">
                      {org.groups ?? 0}
                    </p>
                  </div>
                  <div>
                    <span className="text-ink-400">Статус</span>
                    <p className="mt-0.5 text-xs font-bold text-emerald-600">
                      Активен на сайте
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {/* Filter bar for groups and contingent */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink-200 pt-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all' as const, label: 'Все филиалы' },
              { id: 'stepnoy-4' as const, label: 'Степной-4' },
              { id: 'karbysheva-15' as const, label: 'Карбышева-15' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBranchFilter(tab.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  branchFilter === tab.id
                    ? 'bg-brand-600 text-white'
                    : 'bg-ink-100 text-ink-600 hover:bg-ink-200'
                }`}
              >
                {tab.label}
              </button>
            ))}

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="crm-input ml-1 rounded-full py-1.5 pl-3 pr-7 text-xs font-semibold"
            >
              <option value="all">Все группы ({allGroupNames.length})</option>
              {allGroupNames.map((gName) => (
                <option key={gName} value={gName}>
                  Группа: {gName}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
            <input
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Поиск по ФИО, группе, спец…"
              className="crm-input w-64 rounded-full py-1.5 pl-8 text-xs"
            />
          </div>
        </div>

        {/* Groups summary cards with Edit & Delete */}
        <div className="mt-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-400">
              <Layers3 className="h-3.5 w-3.5 text-brand-600" />
              Активные группы OQU ({filteredGroups.length})
            </p>
            <button
              type="button"
              onClick={openCreateGroupModal}
              className="inline-flex items-center gap-1 rounded-full border border-ink-200 bg-card px-3 py-1 text-xs font-bold text-ink-700 hover:border-brand-600 hover:text-brand-600"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить группу
            </button>
          </div>

          {filteredGroups.length > 0 ? (
            <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {filteredGroups.map((g) => {
                const isSelectedGroup = groupFilter === g.name;
                const isBusy = busyGroupId === g.id;
                return (
                  <div
                    key={g.id}
                    className={`flex flex-col justify-between rounded-xl border p-3 shadow-2xs transition ${
                      isSelectedGroup
                        ? 'border-brand-600 bg-brand-50/40'
                        : 'border-ink-200 bg-card hover:border-brand-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setGroupFilter(isSelectedGroup ? 'all' : g.name)}
                          className="text-left font-semibold text-ink-900 hover:text-brand-600"
                          title="Нажмите, чтобы отфильтровать учеников этой группы"
                        >
                          {g.name}
                        </button>
                        <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">
                          {g.enrolledCount ?? 0} уч.
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold text-brand-600">
                        {g.direction || 'Английский язык'}
                      </p>
                      {g.teacherName ? (
                        <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-ink-500">
                          <GraduationCap className="h-3 w-3 shrink-0" />
                          {g.teacherName}
                        </p>
                      ) : null}
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-ink-400">
                        <Building2 className="h-3 w-3 shrink-0" />
                        {g.organizationCode === 'karbysheva-15' ? 'Карбышева, 15' : 'Степной-4, 20'}
                      </p>
                    </div>

                    <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-ink-100 pt-2">
                      <button
                        type="button"
                        onClick={() => openEditGroupModal(g)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-card px-2 py-1 text-[11px] font-semibold text-ink-700 transition hover:border-brand-600 hover:text-brand-600"
                        title="Изменить название, специализацию или филиал группы"
                      >
                        <Pencil className="h-3 w-3" />
                        Изменить
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteGroup(g)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-50"
                        title="Удалить группу и её учеников"
                      >
                        {isBusy ? (
                          <LoaderCircle className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Contingent table with inline Edit & Delete actions */}
        <div className="mt-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-ink-400">
                Ученики и группы ({filteredStudents.length})
              </p>
              {groupFilter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => setGroupFilter('all')}
                  className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-brand-700"
                >
                  Группа: {groupFilter}
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setShowAddStudentModal(true)}
              className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-3 py-1 text-xs font-bold text-white hover:bg-brand-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить ученика
            </button>
          </div>

          {filteredStudents.length > 0 ? (
            <div className="max-h-[520px] overflow-auto rounded-xl border border-ink-200">
              <datalist id="oqu-groups-datalist">
                {allGroupNames.map((gName) => (
                  <option key={gName} value={gName} />
                ))}
              </datalist>
              <datalist id="oqu-specs-datalist">
                {SPECIALIZATION_OPTIONS.map((spec) => (
                  <option key={spec} value={spec} />
                ))}
              </datalist>

              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 z-10 border-b border-ink-200 bg-ink-50 text-xs uppercase tracking-wider text-ink-500">
                  <tr>
                    <th className="px-3.5 py-2.5 font-bold">№</th>
                    <th className="px-3.5 py-2.5 font-bold">ФИО ученика</th>
                    <th className="px-3.5 py-2.5 font-bold">Специализация</th>
                    <th className="px-3.5 py-2.5 font-bold">Группа</th>
                    <th className="px-3.5 py-2.5 font-bold">Филиал</th>
                    <th className="px-3.5 py-2.5 text-right font-bold">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((st, idx) => {
                    const isEditing = editingStudentId === st.id;
                    const isBusy = busyStudentId === st.id;

                    if (isEditing) {
                      return (
                        <tr
                          key={st.id}
                          className="border-b border-brand-200 bg-brand-50/40 last:border-0"
                        >
                          <td className="px-3.5 py-2 text-xs font-bold text-brand-700">
                            {idx + 1}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              value={editStudentForm.fullName}
                              onChange={(e) =>
                                setEditStudentForm((prev) => ({
                                  ...prev,
                                  fullName: e.target.value,
                                }))
                              }
                              placeholder="ФИО ученика"
                              className="crm-input py-1.5 text-xs font-semibold"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              list="oqu-specs-datalist"
                              value={editStudentForm.specialization}
                              onChange={(e) =>
                                setEditStudentForm((prev) => ({
                                  ...prev,
                                  specialization: e.target.value,
                                }))
                              }
                              placeholder="Специализация"
                              className="crm-input py-1.5 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              list="oqu-groups-datalist"
                              value={editStudentForm.groupName}
                              onChange={(e) =>
                                setEditStudentForm((prev) => ({
                                  ...prev,
                                  groupName: e.target.value,
                                }))
                              }
                              placeholder="Группа"
                              className="crm-input py-1.5 text-xs font-bold"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={editStudentForm.organizationCode}
                              onChange={(e) =>
                                setEditStudentForm((prev) => ({
                                  ...prev,
                                  organizationCode: e.target.value as 'stepnoy-4' | 'karbysheva-15',
                                }))
                              }
                              className="crm-input py-1.5 text-xs"
                            >
                              <option value="stepnoy-4">Степной-4</option>
                              <option value="karbysheva-15">Карбышева-15</option>
                            </select>
                          </td>
                          <td className="px-3.5 py-2 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => void saveEditStudent(st.id)}
                                disabled={isBusy}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                                title="Сохранить изменения"
                              >
                                {isBusy ? (
                                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" />
                                )}
                                Сохранить
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingStudentId(null)}
                                disabled={isBusy}
                                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-card px-2 py-1.5 text-xs font-semibold text-ink-600 hover:bg-ink-100"
                                title="Отмена"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr
                        key={st.id}
                        className="border-b border-ink-100 last:border-0 hover:bg-ink-50/50"
                      >
                        <td className="px-3.5 py-2.5 text-xs text-ink-400">{idx + 1}</td>
                        <td className="px-3.5 py-2.5 font-semibold text-ink-900">{st.fullName}</td>
                        <td className="px-3.5 py-2.5 text-ink-600">{st.specialization}</td>
                        <td className="px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setGroupFilter(groupFilter === st.groupName ? 'all' : st.groupName)
                            }
                            className="rounded-lg bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-brand-700 hover:bg-brand-100"
                          >
                            {st.groupName}
                          </button>
                        </td>
                        <td className="px-3.5 py-2.5 text-xs text-ink-500">
                          {st.organizationCode === 'karbysheva-15' ? 'Карбышева-15' : 'Степной-4'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEditStudent(st)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-brand-50/60 px-2.5 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50"
                              title="Изменить ФИО, специализацию, группу или филиал"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Изменить
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteStudent(st)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-50"
                              title="Удалить ученика"
                            >
                              {isBusy ? (
                                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                              Удалить
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-ink-200 bg-ink-50/40 p-6 text-center">
              <p className="text-sm font-semibold text-ink-700">
                Список учеников OQU пуст или не найден по фильтру
              </p>
              <p className="mx-auto mt-1 max-w-lg text-xs text-ink-500">
                Добавьте ученика вручную или вставьте строки из таблицы{' '}
                <code>oqu-qosymsha.edu.kz/ru/krg/control/children/contingent</code>.
              </p>
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddStudentModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-4 py-2 text-xs font-bold text-brand-700 hover:bg-brand-100"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  + Добавить ученика
                </button>
                <button
                  type="button"
                  onClick={() => setShowSyncModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Вставить таблицу из OQU
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Add Student Modal */}
      {showAddStudentModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 p-4 backdrop-blur-xs"
          onClick={() => setShowAddStudentModal(false)}
        >
          <form
            onSubmit={handleCreateStudent}
            onClick={(e) => e.stopPropagation()}
            className="crm-card w-full max-w-md space-y-4 p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-ink-200 pb-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  Контингент OQU
                </p>
                <h3 className="mt-0.5 text-lg font-semibold text-ink-900">
                  Добавить ученика в группу
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddStudentModal(false)}
                className="rounded-full p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <label className="block text-xs font-bold text-ink-600">
              ФИО ученика:
              <input
                required
                value={newStudentForm.fullName}
                onChange={(e) =>
                  setNewStudentForm((prev) => ({ ...prev, fullName: e.target.value }))
                }
                placeholder="Например: Кенжебаев Карим Ришадович"
                className="crm-input mt-1"
              />
            </label>

            <label className="block text-xs font-bold text-ink-600">
              Специализация (направление):
              <input
                required
                list="oqu-specs-datalist"
                value={newStudentForm.specialization}
                onChange={(e) =>
                  setNewStudentForm((prev) => ({ ...prev, specialization: e.target.value }))
                }
                placeholder="Английский язык / Программирование"
                className="crm-input mt-1"
              />
            </label>

            <label className="block text-xs font-bold text-ink-600">
              Группа:
              <input
                required
                list="oqu-groups-datalist"
                value={newStudentForm.groupName}
                onChange={(e) => {
                  const grp = e.target.value;
                  setNewStudentForm((prev) => ({
                    ...prev,
                    groupName: grp,
                    specialization: inferSpecFromGroup(grp, prev.specialization),
                  }));
                }}
                placeholder="Например: Группа 1, Stars 1, Cyber coding 1"
                className="crm-input mt-1"
              />
            </label>

            <label className="block text-xs font-bold text-ink-600">
              Филиал ИП КАДАМ:
              <select
                value={newStudentForm.organizationCode}
                onChange={(e) =>
                  setNewStudentForm((prev) => ({
                    ...prev,
                    organizationCode: e.target.value as 'stepnoy-4' | 'karbysheva-15',
                  }))
                }
                className="crm-input mt-1"
              >
                <option value="stepnoy-4">ИП КАДАМ — Степной-4, 20</option>
                <option value="karbysheva-15">ИП КАДАМ — Карбышева, 15</option>
              </select>
            </label>

            <div className="flex justify-end gap-2 border-t border-ink-200 pt-3">
              <button
                type="button"
                onClick={() => setShowAddStudentModal(false)}
                className="rounded-full border border-ink-200 px-4 py-2 text-xs font-semibold text-ink-700 hover:bg-ink-50"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={creatingStudent}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {creatingStudent ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Сохранить ученика
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Edit / Create Group Modal */}
      {editingGroup || showAddGroupModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 p-4 backdrop-blur-xs"
          onClick={() => {
            setEditingGroup(null);
            setShowAddGroupModal(false);
          }}
        >
          <form
            onSubmit={handleSaveGroup}
            onClick={(e) => e.stopPropagation()}
            className="crm-card w-full max-w-md space-y-4 p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-ink-200 pb-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  Управление группой OQU
                </p>
                <h3 className="mt-0.5 text-lg font-semibold text-ink-900">
                  {editingGroup ? `Изменить группу «${editingGroup.name}»` : 'Создать группу OQU'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingGroup(null);
                  setShowAddGroupModal(false);
                }}
                className="rounded-full p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <label className="block text-xs font-bold text-ink-600">
              Название группы:
              <input
                required
                value={groupForm.name}
                onChange={(e) => setGroupForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="Например: Cyber coding 1, Stars 1, Группа 1"
                className="crm-input mt-1"
              />
            </label>

            <label className="block text-xs font-bold text-ink-600">
              Специализация (обновится и у всех учеников группы):
              <input
                required
                list="oqu-specs-datalist"
                value={groupForm.direction}
                onChange={(e) => setGroupForm((prev) => ({ ...prev, direction: e.target.value }))}
                placeholder="Английский язык / Программирование"
                className="crm-input mt-1"
              />
            </label>

            <label className="block text-xs font-bold text-ink-600">
              Преподаватель (необязательно):
              <input
                value={groupForm.teacherName}
                onChange={(e) =>
                  setGroupForm((prev) => ({ ...prev, teacherName: e.target.value }))
                }
                placeholder="ФИО или имя преподавателя"
                className="crm-input mt-1"
              />
            </label>

            <label className="block text-xs font-bold text-ink-600">
              Филиал ИП КАДАМ:
              <select
                value={groupForm.organizationCode}
                onChange={(e) =>
                  setGroupForm((prev) => ({
                    ...prev,
                    organizationCode: e.target.value as 'stepnoy-4' | 'karbysheva-15',
                  }))
                }
                className="crm-input mt-1"
              >
                <option value="stepnoy-4">ИП КАДАМ — Степной-4, 20</option>
                <option value="karbysheva-15">ИП КАДАМ — Карбышева, 15</option>
              </select>
            </label>

            <div className="flex justify-end gap-2 border-t border-ink-200 pt-3">
              <button
                type="button"
                onClick={() => {
                  setEditingGroup(null);
                  setShowAddGroupModal(false);
                }}
                className="rounded-full border border-ink-200 px-4 py-2 text-xs font-semibold text-ink-700 hover:bg-ink-50"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={savingGroup}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {savingGroup ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Сохранить группу
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* OQU Sync Modal */}
      {showSyncModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 p-4 backdrop-blur-xs"
          onClick={() => setShowSyncModal(false)}
        >
          <form
            onSubmit={onSubmitSync}
            onClick={(e) => e.stopPropagation()}
            className="crm-card max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-ink-200 pb-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-brand-600">
                  Интеграция с oqu-qosymsha.edu.kz
                </p>
                <h3 className="mt-0.5 text-lg font-semibold text-ink-900">
                  Синхронизация контингента и групп OQU
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className="rounded-full p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Organization Selector */}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-ink-600">
                Выберите организацию / филиал ИП КАДАМ:
                <select
                  value={orgCode}
                  onChange={(e) =>
                    setOrgCode(e.target.value as 'stepnoy-4' | 'karbysheva-15')
                  }
                  className="crm-input mt-1"
                >
                  <option value="stepnoy-4">ИП КАДАМ — Степной-4, 20</option>
                  <option value="karbysheva-15">ИП КАДАМ — Карбышева, 15</option>
                </select>
              </label>

              <div className="flex flex-col justify-end">
                <div className="inline-flex rounded-xl border border-ink-200 bg-ink-50 p-1">
                  <button
                    type="button"
                    onClick={() => setSyncMode('paste')}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
                      syncMode === 'paste'
                        ? 'bg-card text-brand-600 shadow-2xs'
                        : 'text-ink-600'
                    }`}
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Вставка с сайта OQU
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncMode('csv')}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
                      syncMode === 'csv'
                        ? 'bg-card text-brand-600 shadow-2xs'
                        : 'text-ink-600'
                    }`}
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Загрузка CSV
                  </button>
                </div>
              </div>
            </div>

            {syncMode === 'paste' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50/60 px-3.5 py-2.5 text-xs text-ink-700">
                  <span>
                    Скопируйте строки таблицы на странице{' '}
                    <strong>«Ученики и группы» (contingent)</strong> в OQU и вставьте ниже:
                  </span>
                  <button
                    type="button"
                    onClick={() => setPasteText(SAMPLE_SCREENSHOT_PASTE)}
                    className="shrink-0 rounded-full bg-brand-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-brand-700"
                  >
                    Вставить данные с вашего скриншота (9 уч.)
                  </button>
                </div>

                <textarea
                  rows={6}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`Пример:\n1\tКенжебаев Карим Ришадович\tАнглийский язык\tГруппа 2\n2\tЕрғазы Ерасыл Еркебұланұлы\tАнглийский язык\tГруппа 3`}
                  className="crm-input font-mono text-xs"
                />

                {parsedPreview.length > 0 ? (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                    <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      Распознано учеников: {parsedPreview.length} · Группы будут созданы и
                      подсчитаны автоматически
                    </p>
                    <div className="mt-2 max-h-36 overflow-y-auto text-xs">
                      {parsedPreview.slice(0, 8).map((row, idx) => (
                        <div
                          key={`${row.fullName}-${idx}`}
                          className="flex items-center justify-between border-b border-ink-100 py-1 last:border-0"
                        >
                          <span className="font-semibold text-ink-900">{row.fullName}</span>
                          <span className="text-ink-500">
                            {row.specialization} · <strong>{row.groupName}</strong>
                          </span>
                        </div>
                      ))}
                      {parsedPreview.length > 8 ? (
                        <p className="pt-1 text-[11px] text-ink-400">
                          …и ещё {parsedPreview.length - 8} записей
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-bold text-ink-600">
                    Тип таблицы CSV:
                    <select
                      value={csvEntity}
                      onChange={(e) =>
                        setCsvEntity(
                          e.target.value as 'students' | 'groups' | 'payments' | 'attendance',
                        )
                      }
                      className="crm-input mt-1"
                    >
                      <option value="students">Ученики (контингент)</option>
                      <option value="groups">Группы</option>
                      <option value="attendance">Табель посещений</option>
                      <option value="payments">Платежи / АВР</option>
                    </select>
                  </label>

                  <label className="block text-xs font-bold text-ink-600">
                    Файл CSV:
                    <input
                      type="file"
                      accept=".csv,.txt,.tsv"
                      onChange={(e) => handleFileUpload(e.target.files?.[0])}
                      className="crm-input mt-1 text-xs"
                    />
                  </label>
                </div>

                <label className="block text-xs font-bold text-ink-600">
                  Содержимое CSV (разделитель `;` или `,` или Tab):
                  <textarea
                    rows={5}
                    value={csvFileText}
                    onChange={(e) => setCsvFileText(e.target.value)}
                    placeholder="фио;специализация;группа&#10;Кенжебаев Карим Ришадович;Английский язык;Группа 2"
                    className="crm-input mt-1 font-mono text-xs"
                  />
                </label>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-ink-200 pt-3">
              <p className="text-[11px] text-ink-400">
                На публичном сайте публикуется только количество учеников (без ФИО).
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowSyncModal(false)}
                  className="rounded-full border border-ink-200 px-4 py-2 text-xs font-semibold text-ink-700 hover:bg-ink-50"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={importing}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {importing ? (
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  Импортировать в базу и ИИ
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
