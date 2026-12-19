import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { forbidden, notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

const MAX_IMPORT_BYTES = 5_000_000;
const organizations = [
  {
    code: 'stepnoy-4',
    name: 'ИП КАДАМ — Степной-4',
    address: 'Караганда, мкр. Степной-4, 20',
  },
  {
    code: 'karbysheva-15',
    name: 'ИП КАДАМ — Карбышева',
    address: 'Караганда, ул. Карбышева, 15, н.п. 2',
  },
] as const;

const importSchema = z.object({
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']),
  entity: z.enum(['students', 'groups', 'payments', 'attendance']),
  fileName: z.string().trim().max(260).default('import.csv'),
  csvText: z.string().min(1).max(5_000_000),
});

const organizationQuerySchema = z.object({
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']).optional(),
});

const createStudentSchema = z.object({
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']),
  fullName: z.string().trim().min(1).max(200),
  specialization: z.string().trim().min(1).max(160).default('Английский язык'),
  groupName: z.string().trim().min(1).max(120),
  age: z.number().int().min(3).max(25).nullable().optional(),
});

const updateStudentSchema = z.object({
  fullName: z.string().trim().min(1).max(200).optional(),
  specialization: z.string().trim().min(1).max(160).optional(),
  groupName: z.string().trim().min(1).max(120).optional(),
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']).optional(),
  age: z.number().int().min(3).max(25).nullable().optional(),
});

const createGroupSchema = z.object({
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']),
  name: z.string().trim().min(1).max(120),
  direction: z.string().trim().min(1).max(160).default('Английский язык'),
  teacherName: z.string().trim().max(160).optional().default(''),
  capacity: z.number().int().min(1).max(100).nullable().optional(),
});

const updateGroupSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  direction: z.string().trim().min(1).max(160).optional(),
  teacherName: z.string().trim().max(160).nullable().optional(),
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']).optional(),
  capacity: z.number().int().min(1).max(100).nullable().optional(),
});

export function inferOquSpecialization(
  groupName: string | null | undefined,
  rawSpec: string | null | undefined,
  explicitSpec?: boolean,
): string {
  const trimmedSpec = (rawSpec ?? '').trim();
  const grp = (groupName ?? '').trim();
  if (!explicitSpec && /coding|cyber|програм|python|it\b/i.test(grp)) {
    if (!trimmedSpec || trimmedSpec.toLowerCase() === 'английский язык') {
      return 'Программирование';
    }
  }
  return trimmedSpec || 'Английский язык';
}

type ImportInput = z.infer<typeof importSchema>;
type Organization = {
  id: string;
  code: string;
  name: string;
  address: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};
type CsvRow = Record<string, string>;

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  }
  return result.data;
}

function parseQuery<T>(schema: z.ZodType<T>, c: Context<AppEnv>): T {
  const result = schema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
  if (!result.success) {
    throw validationError('Некорректные параметры запроса', result.error.flatten());
  }
  return result.data;
}

async function readBoundedJson(c: Context<AppEnv>): Promise<unknown> {
  const contentLength = Number(c.req.header('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BYTES) {
    throw validationError('Некорректные данные: импорт OQU', { maxBytes: MAX_IMPORT_BYTES });
  }
  const body = c.req.raw.body;
  if (!body) return null;

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMPORT_BYTES) {
        await reader.cancel();
        throw validationError('Некорректные данные: импорт OQU', { maxBytes: MAX_IMPORT_BYTES });
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AppError') throw error;
    throw validationError('Некорректные данные: импорт OQU');
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function ensureDefaults(sql: Sql): Promise<void> {
  for (const organization of organizations) {
    await sql`
      INSERT INTO oqu_organizations (id, code, name, address, "isActive", "createdAt", "updatedAt")
      VALUES (${makeId()}, ${organization.code}, ${organization.name}, ${organization.address}, TRUE, NOW(), NOW())
      ON CONFLICT (code) DO UPDATE
      SET name = EXCLUDED.name, address = EXCLUDED.address, "updatedAt" = NOW()
    `;
  }
}

/** CSV/TSV parser matching the Nest service: comma/semicolon/tab delimiter, first row headers. */
export function parseCsv(text: string): CsvRow[] {
  const normalized = text.replace(/^\uFEFF/, '').trim();
  if (!normalized) return [];
  const lines = normalized.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];
  const headerLine = lines[0] ?? '';
  const delimiter =
    headerLine.includes('\t') && !headerLine.includes(';') && !headerLine.includes(',')
      ? '\t'
      : headerLine.includes(';') && !headerLine.includes(',')
        ? ';'
        : ',';
  const headers = splitCsvLine(headerLine, delimiter).map((header) => header.trim().toLowerCase());
  const rows: CsvRow[] = [];
  for (let index = 1; index < lines.length; index++) {
    const columns = splitCsvLine(lines[index] ?? '', delimiter);
    const row: CsvRow = {};
    headers.forEach((header, columnIndex) => {
      row[header] = (columns[columnIndex] ?? '').trim();
    });
    rows.push(row);
  }
  return rows;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const output: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (character === delimiter && !inQuotes) {
      output.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  output.push(current);
  return output;
}

function pick(row: CsvRow, keys: string[]): string {
  for (const key of keys) {
    const found = Object.entries(row).find(([column]) => column === key || column.includes(key));
    if (found?.[1]) return found[1];
  }
  return '';
}

async function importCsv(sql: Sql, input: ImportInput, actorId: string, meta: { ip?: string; userAgent?: string }) {
  await ensureDefaults(sql);
  const organizationsFound = await sql<Organization[]>`
    SELECT * FROM oqu_organizations WHERE code = ${input.organizationCode} LIMIT 1
  `;
  const organization = organizationsFound[0];
  if (!organization) throw notFound('Организация OQU не найдена');
  const rows = parseCsv(input.csvText);
  if (!rows.length) throw validationError('CSV пуст или без заголовков');
  let imported = 0;
  const runId = makeId();

  try {
    return await sql.begin(async (tx) => {
      const discoveredGroups = new Map<string, { direction: string; count: number }>();

      for (const row of rows) {
        if (input.entity === 'students') {
          const externalId =
            pick(row, ['id', 'externalid', 'iin', 'иин']) ||
            `${pick(row, ['fullname', 'фио', 'name', 'ученик'])}-${pick(row, ['group', 'группа', 'groupname'])}`;
          const fullName = pick(row, ['fullname', 'фио', 'name', 'ученик']);
          if (!fullName) continue;
          const ageRaw = pick(row, ['age', 'возраст']);
          const age = ageRaw ? Number(ageRaw) || null : null;
          const groupName = pick(row, ['group', 'группа', 'groupname']);
          const direction = pick(row, ['direction', 'специализация', 'направление', 'specialization']);
          const status = pick(row, ['status', 'статус']) || 'ACTIVE';
          await tx`
            INSERT INTO oqu_students (
              id, "organizationId", "externalId", "fullName", age, "groupName", status, raw, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${organization.id}, ${externalId || fullName}, ${fullName}, ${age},
              ${groupName}, ${status}, ${JSON.stringify(row)}::jsonb, NOW(), NOW()
            )
            ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
              "fullName" = EXCLUDED."fullName", age = EXCLUDED.age, "groupName" = EXCLUDED."groupName",
              status = EXCLUDED.status, raw = EXCLUDED.raw, "updatedAt" = NOW()
          `;
          if (groupName) {
            const existingGroup = discoveredGroups.get(groupName);
            discoveredGroups.set(groupName, {
              direction: direction || existingGroup?.direction || '',
              count: (existingGroup?.count ?? 0) + 1,
            });
          }
          imported++;
        } else if (input.entity === 'groups') {
          const name = pick(row, ['name', 'группа', 'group']);
          if (!name) continue;
          const externalId = pick(row, ['id', 'externalid']) || name;
          const teacherName = pick(row, ['teacher', 'преподаватель', 'teachername']);
          const direction = pick(row, ['direction', 'специализация', 'направление', 'specialization']);
          const capacity = Number(pick(row, ['capacity', 'мест'])) || null;
          const enrolledCount = Number(pick(row, ['enrolled', 'учеников', 'count'])) || null;
          await tx`
            INSERT INTO oqu_groups (
              id, "organizationId", "externalId", name, "teacherName", direction, capacity,
              "enrolledCount", raw, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${organization.id}, ${externalId}, ${name}, ${teacherName}, ${direction},
              ${capacity}, ${enrolledCount}, ${JSON.stringify(row)}::jsonb, NOW(), NOW()
            )
            ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
              name = EXCLUDED.name, "teacherName" = EXCLUDED."teacherName", direction = EXCLUDED.direction,
              capacity = EXCLUDED.capacity, "enrolledCount" = EXCLUDED."enrolledCount",
              raw = EXCLUDED.raw, "updatedAt" = NOW()
          `;
          imported++;
        } else if (input.entity === 'payments') {
          const amount = Number(pick(row, ['amount', 'сумма', 'sum']).replace(',', '.'));
          if (!Number.isFinite(amount)) continue;
          const externalId =
            pick(row, ['id', 'externalid']) ||
            `${pick(row, ['fullname', 'фио'])}-${pick(row, ['date', 'дата'])}-${amount}`;
          const studentName = pick(row, ['fullname', 'фио', 'student']);
          const kind = pick(row, ['kind', 'тип']) || 'PAYMENT';
          const paidAtRaw = pick(row, ['date', 'дата', 'paidat']);
          const paidAt = paidAtRaw ? new Date(paidAtRaw) : null;
          await tx`
            INSERT INTO oqu_payments (
              id, "organizationId", "externalId", "studentName", amount, kind, "paidAt", raw, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${organization.id}, ${externalId}, ${studentName}, ${amount}, ${kind},
              ${paidAt}, ${JSON.stringify(row)}::jsonb, NOW(), NOW()
            )
            ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
              "studentName" = EXCLUDED."studentName", amount = EXCLUDED.amount, kind = EXCLUDED.kind,
              "paidAt" = EXCLUDED."paidAt", raw = EXCLUDED.raw, "updatedAt" = NOW()
          `;
          imported++;
        } else {
          const dayRaw = pick(row, ['day', 'date', 'дата']);
          if (!dayRaw) continue;
          const day = new Date(dayRaw);
          if (Number.isNaN(day.getTime())) continue;
          const groupName = pick(row, ['group', 'группа']);
          const externalId =
            pick(row, ['id', 'externalid']) || `${groupName}-${day.toISOString().slice(0, 10)}`;
          const presentCount = Number(pick(row, ['present', 'присутств'])) || 0;
          const absentCount = Number(pick(row, ['absent', 'отсутств'])) || 0;
          await tx`
            INSERT INTO oqu_attendance (
              id, "organizationId", "externalId", "groupName", "presentCount", "absentCount",
              day, raw, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${organization.id}, ${externalId}, ${groupName}, ${presentCount},
              ${absentCount}, ${day}, ${JSON.stringify(row)}::jsonb, NOW(), NOW()
            )
            ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
              "groupName" = EXCLUDED."groupName", "presentCount" = EXCLUDED."presentCount",
              "absentCount" = EXCLUDED."absentCount", day = EXCLUDED.day, raw = EXCLUDED.raw, "updatedAt" = NOW()
          `;
          imported++;
        }
      }

      if (input.entity === 'students' && discoveredGroups.size > 0) {
        for (const [groupName, info] of discoveredGroups.entries()) {
          const inferredDir = inferOquSpecialization(groupName, info.direction);
          await tx`
            INSERT INTO oqu_groups (
              id, "organizationId", "externalId", name, "teacherName", direction, capacity,
              "enrolledCount", raw, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${organization.id}, ${groupName}, ${groupName}, '', ${inferredDir},
              NULL, ${info.count}, ${JSON.stringify({ autoFromContingent: true, groupName, direction: inferredDir })}::jsonb, NOW(), NOW()
            )
            ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
              name = EXCLUDED.name,
              direction = CASE WHEN EXCLUDED.direction <> '' THEN EXCLUDED.direction ELSE oqu_groups.direction END,
              "enrolledCount" = (
                SELECT count(*)::int FROM oqu_students
                WHERE "organizationId" = ${organization.id} AND "groupName" = ${groupName} AND status = 'ACTIVE'
              ),
              "updatedAt" = NOW()
          `;
        }
      }

      const runRows = await tx`
        INSERT INTO oqu_sync_runs (
          id, "organizationId", source, "fileName", status, "rowsTotal", "rowsImported",
          "createdById", "createdAt"
        ) VALUES (
          ${runId}, ${organization.id}, 'csv', ${input.fileName}, 'SUCCESS', ${rows.length},
          ${imported}, ${actorId}, NOW()
        )
        RETURNING *
      `;
      const run = runRows[0];
      await tx`
        INSERT INTO activities (
          id, type, entity, "entityId", "actorId", message, ip, "userAgent", "createdAt"
        ) VALUES (
          ${makeId()}, 'OQU_IMPORT', 'OquSyncRun', ${runId}, ${actorId},
          ${`OQU CSV import ${input.entity} org=${organization.code} rows=${imported}`},
          ${meta.ip ?? null}, ${meta.userAgent ?? null}, NOW()
        )
      `;
      return run;
    });
  } catch (error) {
    await sql`
      INSERT INTO oqu_sync_runs (
        id, "organizationId", source, "fileName", status, "rowsTotal", "rowsImported",
        "errorMessage", "createdById", "createdAt"
      ) VALUES (
        ${makeId()}, ${organization.id}, 'csv', ${input.fileName}, 'ERROR', ${rows.length},
        ${imported}, ${error instanceof Error ? error.message : 'import failed'}, ${actorId}, NOW()
      )
    `;
    throw error;
  }
}

async function analytics(sql: Sql, organizationCode?: string) {
  await ensureDefaults(sql);
  const orgs = await sql<Organization[]>`
    SELECT * FROM oqu_organizations
    WHERE "isActive" = TRUE AND (${organizationCode ?? null}::text IS NULL OR code = ${organizationCode ?? ''})
    ORDER BY name ASC
  `;
  const perOrg = [];
  for (const organization of orgs) {
    const [studentRows, activeRows, groupRows, paymentRows, attendanceRows] = await Promise.all([
      sql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM oqu_students WHERE "organizationId" = ${organization.id}
      `,
      sql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM oqu_students
        WHERE "organizationId" = ${organization.id} AND status = 'ACTIVE'
      `,
      sql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM oqu_groups WHERE "organizationId" = ${organization.id}
      `,
      sql<Array<{ revenue: string | number | null; count: number }>>`
        SELECT sum(amount) AS revenue, count(*)::int AS count FROM oqu_payments
        WHERE "organizationId" = ${organization.id} AND kind IN ('PAYMENT', 'PAID')
      `,
      sql<Array<{ present: number | null; absent: number | null }>>`
        SELECT sum("presentCount")::int AS present, sum("absentCount")::int AS absent
        FROM oqu_attendance WHERE "organizationId" = ${organization.id}
      `,
    ]);
    const present = attendanceRows[0]?.present ?? 0;
    const absent = attendanceRows[0]?.absent ?? 0;
    const attendanceTotal = present + absent;
    const revenue = paymentRows[0]?.revenue;
    const paymentsCount = paymentRows[0]?.count ?? 0;
    const students = studentRows[0]?.count ?? 0;
    const active = activeRows[0]?.count ?? 0;
    const groups = groupRows[0]?.count ?? 0;
    perOrg.push({
      organizationId: organization.id,
      code: organization.code,
      name: organization.name,
      address: organization.address,
      studentsTotal: students || null,
      studentsActive: active || null,
      groups: groups || null,
      revenue: revenue === null || revenue === undefined ? null : Number(revenue),
      paymentsCount: paymentsCount || null,
      attendanceRate: attendanceTotal > 0 ? Math.round((present / attendanceTotal) * 1000) / 10 : null,
      absentCount: absent || null,
    });
  }
  const hasAny = perOrg.some(
    (row) =>
      (row.studentsTotal ?? 0) > 0 ||
      (row.groups ?? 0) > 0 ||
      (row.paymentsCount ?? 0) > 0,
  );
  return {
    available: hasAny,
    reason: hasAny
      ? undefined
      : 'Нет импортированных данных OQU. Загрузите CSV по организациям или запросите официальный API у поддержки OQU (+7 775 007-24-70).',
    updatedAt: new Date().toISOString(),
    organizations: perOrg,
    totals: {
      studentsTotal: sumNullable(perOrg.map((row) => row.studentsTotal)),
      studentsActive: sumNullable(perOrg.map((row) => row.studentsActive)),
      groups: sumNullable(perOrg.map((row) => row.groups)),
      revenue: sumNullable(perOrg.map((row) => row.revenue)),
      paymentsCount: sumNullable(perOrg.map((row) => row.paymentsCount)),
    },
  };
}

function sumNullable(values: Array<number | null>): number | null {
  const numbers = values.filter((value): value is number => typeof value === 'number');
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : null;
}

async function exportCsv(sql: Sql, organizationCode?: string): Promise<string> {
  const data = await analytics(sql, organizationCode);
  const header = 'code;name;studentsTotal;studentsActive;groups;revenue;paymentsCount;attendanceRate';
  const lines = data.organizations.map((organization) =>
    [
      organization.code,
      organization.name,
      organization.studentsTotal ?? '',
      organization.studentsActive ?? '',
      organization.groups ?? '',
      organization.revenue ?? '',
      organization.paymentsCount ?? '',
      organization.attendanceRate ?? '',
    ].join(';'),
  );
  return [header, ...lines].join('\n');
}

async function recalculateOrgGroups(sql: Sql, organizationId: string): Promise<void> {
  const groupedStudents = await sql<
    Array<{ groupName: string; cnt: number; spec: string | null; explicitSpec: string | null }>
  >`
    SELECT
      "groupName",
      count(*)::int AS cnt,
      max(COALESCE(raw->>'специализация', raw->>'direction', raw->>'направление')) AS spec,
      max(raw->>'explicitSpec') AS "explicitSpec"
    FROM oqu_students
    WHERE "organizationId" = ${organizationId}
      AND status = 'ACTIVE'
      AND COALESCE("groupName", '') <> ''
    GROUP BY "groupName"
  `;

  for (const row of groupedStudents) {
    const dir = inferOquSpecialization(row.groupName, row.spec, row.explicitSpec === 'true');
    await sql`
      INSERT INTO oqu_groups (
        id, "organizationId", "externalId", name, "teacherName", direction, capacity,
        "enrolledCount", raw, "createdAt", "updatedAt"
      ) VALUES (
        ${makeId()}, ${organizationId}, ${row.groupName}, ${row.groupName}, '', ${dir},
        NULL, ${row.cnt},
        ${JSON.stringify({ autoFromContingent: true, groupName: row.groupName, direction: dir })}::jsonb,
        NOW(), NOW()
      )
      ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
        name = EXCLUDED.name,
        direction = CASE
          WHEN COALESCE(oqu_groups.raw->>'explicitSpec', '') = 'true' THEN oqu_groups.direction
          ELSE EXCLUDED.direction
        END,
        "enrolledCount" = EXCLUDED."enrolledCount",
        "updatedAt" = NOW()
    `;
  }

  // Update enrolledCount for all existing groups in this org
  await sql`
    UPDATE oqu_groups g
    SET "enrolledCount" = (
      SELECT count(*)::int FROM oqu_students s
      WHERE s."organizationId" = g."organizationId"
        AND s."groupName" = g.name
        AND s.status = 'ACTIVE'
    ),
    "updatedAt" = NOW()
    WHERE g."organizationId" = ${organizationId}
  `;

  // Clean up empty auto-generated groups that no longer have students
  await sql`
    DELETE FROM oqu_groups
    WHERE "organizationId" = ${organizationId}
      AND COALESCE("enrolledCount", 0) = 0
      AND COALESCE(raw->>'manualGroup', 'false') <> 'true'
  `;
}

async function invalidatePublicGroupsCache(c: Context<AppEnv>): Promise<void> {
  try {
    const cache = typeof caches === 'undefined' ? undefined : caches.default;
    if (!cache) return;
    const url = new URL('/api/v1/public/groups-overview', c.req.url);
    await cache.delete(new Request(url, { method: 'GET' }));
  } catch {
    /* ignore cache invalidation errors */
  }
}

export function createOquRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);
  const read = requirePermission('analytics:view');
  const manageIntegrations = requirePermission('integrations:manage');

  routes.get('/oqu/organizations', auth, read, async (c) => {
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await ensureDefaults(sql);
      return sql<Organization[]>`
        SELECT * FROM oqu_organizations WHERE "isActive" = TRUE ORDER BY name ASC
      `;
    });
    return c.json(result);
  });

  routes.get('/oqu/analytics', auth, read, async (c) => {
    const { organizationCode } = parseQuery(organizationQuerySchema, c);
    const result = await withSql(c.env, getWaitUntil(c), (sql) => analytics(sql, organizationCode));
    return c.json(result);
  });

  routes.get('/oqu/contingent', auth, read, async (c) => {
    const { organizationCode } = parseQuery(organizationQuerySchema, c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await ensureDefaults(sql);
      const orgs = await sql<Organization[]>`
        SELECT * FROM oqu_organizations
        WHERE "isActive" = TRUE AND (${organizationCode ?? null}::text IS NULL OR code = ${organizationCode ?? ''})
        ORDER BY name ASC
      `;
      const orgIds = orgs.map((o) => o.id);
      const orgMap = new Map(orgs.map((o) => [o.id, o]));
      if (!orgIds.length) {
        return { groups: [], students: [], syncRuns: [] };
      }
      const [groupRows, studentRows, syncRows] = await Promise.all([
        sql<Array<{
          id: string;
          organizationId: string;
          name: string;
          teacherName: string | null;
          direction: string | null;
          capacity: number | null;
          enrolledCount: number | null;
          raw: Record<string, string> | null;
          updatedAt: Date;
        }>>`
          SELECT id, "organizationId", name, "teacherName", direction, capacity, "enrolledCount", raw, "updatedAt"
          FROM oqu_groups
          ORDER BY name ASC
          LIMIT 200
        `,
        sql<Array<{
          id: string;
          organizationId: string;
          externalId: string;
          fullName: string;
          age: number | null;
          groupName: string | null;
          status: string;
          raw: Record<string, string> | null;
          updatedAt: Date;
        }>>`
          SELECT id, "organizationId", "externalId", "fullName", age, "groupName", status, raw, "updatedAt"
          FROM oqu_students
          ORDER BY "groupName" ASC NULLS LAST, "fullName" ASC
          LIMIT 500
        `,
        sql<Array<{
          id: string;
          organizationId: string;
          fileName: string;
          status: string;
          rowsTotal: number;
          rowsImported: number;
          createdAt: Date;
        }>>`
          SELECT id, "organizationId", "fileName", status, "rowsTotal", "rowsImported", "createdAt"
          FROM oqu_sync_runs
          ORDER BY "createdAt" DESC
          LIMIT 15
        `,
      ]);
      const allowedSet = new Set(orgIds);
      return {
        groups: groupRows
          .filter((g) => allowedSet.has(g.organizationId))
          .map((g) => ({
            id: g.id,
            organizationId: g.organizationId,
            name: g.name,
            teacherName: g.teacherName,
            direction: inferOquSpecialization(
              g.name,
              g.direction,
              g.raw?.['explicitSpec'] === 'true',
            ),
            capacity: g.capacity,
            enrolledCount: g.enrolledCount,
            updatedAt: g.updatedAt,
            organizationCode: orgMap.get(g.organizationId)?.code ?? '',
            organizationName: orgMap.get(g.organizationId)?.name ?? '',
          })),
        students: studentRows
          .filter((s) => allowedSet.has(s.organizationId))
          .map((s) => {
            const rawSpec =
              s.raw && (s.raw['специализация'] || s.raw['direction'] || s.raw['направление']);
            const explicitSpec = s.raw?.['explicitSpec'] === 'true';
            return {
              id: s.id,
              organizationCode: orgMap.get(s.organizationId)?.code ?? '',
              organizationName: orgMap.get(s.organizationId)?.name ?? '',
              fullName: s.fullName,
              age: s.age,
              groupName: s.groupName || '—',
              specialization: inferOquSpecialization(s.groupName, rawSpec, explicitSpec),
              status: s.status,
              updatedAt: s.updatedAt,
            };
          }),
        syncRuns: syncRows
          .filter((r) => allowedSet.has(r.organizationId))
          .map((r) => ({
            ...r,
            organizationCode: orgMap.get(r.organizationId)?.code ?? '',
            organizationName: orgMap.get(r.organizationId)?.name ?? '',
          })),
      };
    });
    return c.json(result);
  });

  routes.get('/oqu/export.csv', auth, read, async (c) => {
    const { organizationCode } = parseQuery(organizationQuerySchema, c);
    const csv = await withSql(c.env, getWaitUntil(c), (sql) => exportCsv(sql, organizationCode));
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="oqu-analytics.csv"',
    });
  });

  routes.post('/oqu/import', auth, manageIntegrations, async (c) => {
    if (c.get('authUser').role !== 'ADMIN') throw forbidden('Только ADMIN может импортировать данные OQU');
    const body = parseBody(importSchema, await readBoundedJson(c), 'импорт OQU');
    const meta = {
      ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: c.req.header('user-agent')?.slice(0, 500),
    };
    const result = await withSql(c.env, getWaitUntil(c), (sql) =>
      importCsv(sql, body, c.get('authUser').id, meta),
    );
    await invalidatePublicGroupsCache(c);
    return c.json(result);
  });

  routes.post('/oqu/students', auth, read, async (c) => {
    const body = parseBody(createStudentSchema, await c.req.json().catch(() => null), 'создание ученика OQU');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await ensureDefaults(sql);
      const orgs = await sql<Organization[]>`
        SELECT * FROM oqu_organizations WHERE code = ${body.organizationCode} LIMIT 1
      `;
      const org = orgs[0];
      if (!org) throw notFound('Организация OQU не найдена');
      const id = makeId();
      const raw = {
        фио: body.fullName,
        специализация: body.specialization,
        direction: body.specialization,
        группа: body.groupName,
        explicitSpec: 'true',
      };
      await sql`
        INSERT INTO oqu_students (
          id, "organizationId", "externalId", "fullName", age, "groupName", status, raw, "createdAt", "updatedAt"
        ) VALUES (
          ${id}, ${org.id}, ${id}, ${body.fullName}, ${body.age ?? null}, ${body.groupName}, 'ACTIVE',
          ${JSON.stringify(raw)}::jsonb, NOW(), NOW()
        )
      `;
      await recalculateOrgGroups(sql, org.id);
      await sql`
        UPDATE oqu_groups
        SET direction = ${body.specialization},
            raw = COALESCE(raw, '{}'::jsonb) || '{"explicitSpec":"true"}'::jsonb,
            "updatedAt" = NOW()
        WHERE "organizationId" = ${org.id} AND name = ${body.groupName}
      `;
      return {
        id,
        organizationCode: org.code,
        organizationName: org.name,
        fullName: body.fullName,
        age: body.age ?? null,
        groupName: body.groupName,
        specialization: body.specialization,
        status: 'ACTIVE',
      };
    });
    await invalidatePublicGroupsCache(c);
    return c.json(result, 201);
  });

  routes.patch('/oqu/students/:id', auth, read, async (c) => {
    const id = c.req.param('id');
    const body = parseBody(updateStudentSchema, await c.req.json().catch(() => null), 'обновление ученика OQU');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await ensureDefaults(sql);
      const existingRows = await sql<Array<{
        id: string;
        organizationId: string;
        fullName: string;
        age: number | null;
        groupName: string | null;
        status: string;
        raw: Record<string, string> | null;
      }>>`
        SELECT id, "organizationId", "fullName", age, "groupName", status, raw
        FROM oqu_students WHERE id = ${id} LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) throw notFound('Ученик OQU не найден');

      let targetOrgId = existing.organizationId;
      if (body.organizationCode) {
        const orgs = await sql<Organization[]>`
          SELECT * FROM oqu_organizations WHERE code = ${body.organizationCode} LIMIT 1
        `;
        if (!orgs[0]) throw notFound('Организация OQU не найдена');
        targetOrgId = orgs[0].id;
      }

      const nextFullName = body.fullName ?? existing.fullName;
      const nextGroupName = body.groupName ?? existing.groupName ?? '';
      const currentSpec =
        existing.raw?.['специализация'] || existing.raw?.['direction'] || existing.raw?.['направление'];
      const nextSpec =
        body.specialization ??
        inferOquSpecialization(nextGroupName, currentSpec, existing.raw?.['explicitSpec'] === 'true');
      const nextAge = body.age !== undefined ? body.age : existing.age;
      const nextRaw = {
        ...(existing.raw ?? {}),
        фио: nextFullName,
        специализация: nextSpec,
        direction: nextSpec,
        группа: nextGroupName,
        explicitSpec: 'true',
      };

      await sql`
        UPDATE oqu_students
        SET "organizationId" = ${targetOrgId},
            "fullName" = ${nextFullName},
            age = ${nextAge},
            "groupName" = ${nextGroupName},
            raw = ${JSON.stringify(nextRaw)}::jsonb,
            "updatedAt" = NOW()
        WHERE id = ${id}
      `;

      await recalculateOrgGroups(sql, existing.organizationId);
      if (targetOrgId !== existing.organizationId) {
        await recalculateOrgGroups(sql, targetOrgId);
      }

      if (body.specialization && nextGroupName) {
        await sql`
          UPDATE oqu_groups
          SET direction = ${nextSpec},
              raw = COALESCE(raw, '{}'::jsonb) || '{"explicitSpec":"true"}'::jsonb,
              "updatedAt" = NOW()
          WHERE "organizationId" = ${targetOrgId} AND name = ${nextGroupName}
        `;
      }

      return {
        id,
        fullName: nextFullName,
        age: nextAge,
        groupName: nextGroupName,
        specialization: nextSpec,
        organizationId: targetOrgId,
      };
    });
    await invalidatePublicGroupsCache(c);
    return c.json(result);
  });

  routes.delete('/oqu/students/:id', auth, read, async (c) => {
    const id = c.req.param('id');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const existingRows = await sql<Array<{ id: string; organizationId: string }>>`
        SELECT id, "organizationId" FROM oqu_students WHERE id = ${id} LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) throw notFound('Ученик OQU не найден');
      await sql`DELETE FROM oqu_students WHERE id = ${id}`;
      await recalculateOrgGroups(sql, existing.organizationId);
      return { ok: true, id };
    });
    await invalidatePublicGroupsCache(c);
    return c.json(result);
  });

  routes.post('/oqu/groups', auth, read, async (c) => {
    const body = parseBody(createGroupSchema, await c.req.json().catch(() => null), 'создание группы OQU');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await ensureDefaults(sql);
      const orgs = await sql<Organization[]>`
        SELECT * FROM oqu_organizations WHERE code = ${body.organizationCode} LIMIT 1
      `;
      const org = orgs[0];
      if (!org) throw notFound('Организация OQU не найдена');
      const id = makeId();
      const raw = {
        manualGroup: 'true',
        explicitSpec: 'true',
        groupName: body.name,
        direction: body.direction,
      };
      await sql`
        INSERT INTO oqu_groups (
          id, "organizationId", "externalId", name, "teacherName", direction, capacity,
          "enrolledCount", raw, "createdAt", "updatedAt"
        ) VALUES (
          ${id}, ${org.id}, ${body.name}, ${body.name}, ${body.teacherName || ''}, ${body.direction},
          ${body.capacity ?? null}, 0, ${JSON.stringify(raw)}::jsonb, NOW(), NOW()
        )
        ON CONFLICT ("organizationId", "externalId") DO UPDATE SET
          name = EXCLUDED.name,
          "teacherName" = EXCLUDED."teacherName",
          direction = EXCLUDED.direction,
          capacity = EXCLUDED.capacity,
          raw = EXCLUDED.raw,
          "updatedAt" = NOW()
      `;
      await recalculateOrgGroups(sql, org.id);
      return { ok: true, name: body.name, direction: body.direction };
    });
    await invalidatePublicGroupsCache(c);
    return c.json(result, 201);
  });

  routes.patch('/oqu/groups/:id', auth, read, async (c) => {
    const id = c.req.param('id');
    const body = parseBody(updateGroupSchema, await c.req.json().catch(() => null), 'обновление группы OQU');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await ensureDefaults(sql);
      const existingRows = await sql<Array<{
        id: string;
        organizationId: string;
        name: string;
        teacherName: string | null;
        direction: string | null;
        capacity: number | null;
        raw: Record<string, string> | null;
      }>>`
        SELECT id, "organizationId", name, "teacherName", direction, capacity, raw
        FROM oqu_groups WHERE id = ${id} LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) throw notFound('Группа OQU не найдена');

      let targetOrgId = existing.organizationId;
      if (body.organizationCode) {
        const orgs = await sql<Organization[]>`
          SELECT * FROM oqu_organizations WHERE code = ${body.organizationCode} LIMIT 1
        `;
        if (!orgs[0]) throw notFound('Организация OQU не найдена');
        targetOrgId = orgs[0].id;
      }

      const nextName = body.name ?? existing.name;
      const nextDirection = body.direction ?? existing.direction ?? 'Английский язык';
      const nextTeacher = body.teacherName !== undefined ? (body.teacherName ?? '') : (existing.teacherName ?? '');
      const nextCapacity = body.capacity !== undefined ? body.capacity : existing.capacity;
      const nextRaw = {
        ...(existing.raw ?? {}),
        groupName: nextName,
        direction: nextDirection,
        explicitSpec: 'true',
      };

      // Cascade update all students belonging to this group so group name, branch, and specialization stay in sync!
      const studentPatch = JSON.stringify({
        специализация: nextDirection,
        direction: nextDirection,
        группа: nextName,
        explicitSpec: 'true',
      });
      await sql`
        UPDATE oqu_students
        SET "organizationId" = ${targetOrgId},
            "groupName" = ${nextName},
            raw = COALESCE(raw, '{}'::jsonb) || ${studentPatch}::jsonb,
            "updatedAt" = NOW()
        WHERE "organizationId" = ${existing.organizationId}
          AND "groupName" = ${existing.name}
      `;

      await sql`
        UPDATE oqu_groups
        SET "organizationId" = ${targetOrgId},
            "externalId" = ${nextName},
            name = ${nextName},
            direction = ${nextDirection},
            "teacherName" = ${nextTeacher},
            capacity = ${nextCapacity},
            raw = ${JSON.stringify(nextRaw)}::jsonb,
            "updatedAt" = NOW()
        WHERE id = ${id}
      `;

      await recalculateOrgGroups(sql, existing.organizationId);
      if (targetOrgId !== existing.organizationId) {
        await recalculateOrgGroups(sql, targetOrgId);
      }

      return {
        id,
        name: nextName,
        direction: nextDirection,
        teacherName: nextTeacher,
        capacity: nextCapacity,
        organizationId: targetOrgId,
      };
    });
    await invalidatePublicGroupsCache(c);
    return c.json(result);
  });

  routes.delete('/oqu/groups/:id', auth, read, async (c) => {
    const id = c.req.param('id');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const existingRows = await sql<Array<{ id: string; organizationId: string; name: string }>>`
        SELECT id, "organizationId", name FROM oqu_groups WHERE id = ${id} LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) throw notFound('Группа OQU не найдена');

      await sql`
        DELETE FROM oqu_students
        WHERE "organizationId" = ${existing.organizationId} AND "groupName" = ${existing.name}
      `;
      await sql`DELETE FROM oqu_groups WHERE id = ${id}`;
      await recalculateOrgGroups(sql, existing.organizationId);
      return { ok: true, id };
    });
    await invalidatePublicGroupsCache(c);
    return c.json(result);
  });

  return routes;
}
