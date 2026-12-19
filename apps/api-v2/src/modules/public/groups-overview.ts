import type { Sql } from '../../db/client';
import { inferOquSpecialization } from '../oqu/routes';

/**
 * Public groups overview for the site.
 * Never returns child names / individual payment rows.
 * Prefer live OQU aggregates when active rows exist; otherwise empty with sync note.
 */

export type PublicGroupsOverview = {
  source: 'oqu' | 'empty';
  demo: false;
  syncedAt: string | null;
  note: string;
  totals: {
    students: number;
    groups: number;
    teachers: number;
    directions: number;
    voucher: number;
    paid: number;
  };
  branches: Array<{
    code: string;
    name: string;
    address: string;
    students: number;
    groups: number;
  }>;
  groups: Array<{
    id: string;
    name: string;
    organizationCode: string;
    direction: string;
    teacherName?: string | null;
    studentsActive: number;
    teacherPublished: false;
  }>;
};

export async function getPublicGroupsOverview(sql: Sql): Promise<PublicGroupsOverview> {
  const orgs = await sql<{
    id: string;
    code: string;
    name: string;
    address: string;
  }[]>`
    SELECT id, code, name, address
    FROM oqu_organizations
    WHERE "isActive" = TRUE
    ORDER BY name ASC
  `;

  const groupRows = await sql<{
    id: string;
    name: string;
    organizationId: string;
    direction: string;
    teacherName: string | null;
    enrolledCount: number | null;
    raw: Record<string, string> | null;
  }[]>`
    SELECT id, name, "organizationId", direction, "teacherName", "enrolledCount", raw
    FROM oqu_groups
    ORDER BY name ASC
  `;

  const studentCounts = await sql<{
    organizationId: string;
    active: number;
  }[]>`
    SELECT "organizationId", count(*)::int AS active
    FROM oqu_students
    WHERE status = 'ACTIVE'
    GROUP BY "organizationId"
  `;

  const studentByOrg = new Map(studentCounts.map((row) => [row.organizationId, row.active]));
  const groupsByOrg = new Map<string, number>();
  for (const group of groupRows) {
    groupsByOrg.set(group.organizationId, (groupsByOrg.get(group.organizationId) ?? 0) + 1);
  }

  const orgById = new Map(orgs.map((org) => [org.id, org]));
  const branches = orgs.map((org) => ({
    code: org.code,
    name: org.name,
    address: org.address,
    students: studentByOrg.get(org.id) ?? 0,
    groups: groupsByOrg.get(org.id) ?? 0,
  }));

  const normalizedGroups = groupRows.map((group) => {
    const direction = inferOquSpecialization(
      group.name,
      group.direction,
      group.raw?.['explicitSpec'] === 'true',
    );
    return {
      id: group.id,
      name: group.name,
      organizationCode: orgById.get(group.organizationId)?.code ?? '',
      direction,
      teacherName: group.teacherName?.trim() || null,
      studentsActive: group.enrolledCount ?? 0,
      teacherPublished: false as const,
    };
  });

  const totalsStudents = branches.reduce((sum, branch) => sum + branch.students, 0);
  const totalsGroups = branches.reduce((sum, branch) => sum + branch.groups, 0);
  const directions = new Set(
    normalizedGroups.map((group) => group.direction.trim()).filter(Boolean),
  );
  const teachers = new Set(
    normalizedGroups.map((group) => (group.teacherName ?? '').trim()).filter(Boolean),
  );
  const hasLive = totalsStudents > 0 || totalsGroups > 0;

  return {
    source: hasLive ? 'oqu' : 'empty',
    demo: false,
    syncedAt: hasLive ? new Date().toISOString() : null,
    note: hasLive
      ? 'Агрегированные данные из OQU. Персональные данные учеников не публикуются.'
      : 'В OQU пока нет активных групп/учеников для публичной статистики. Сайт может показывать DEMO-макет отдельно.',
    totals: {
      students: totalsStudents,
      groups: totalsGroups,
      teachers: teachers.size,
      directions: directions.size,
      voucher: totalsStudents,
      paid: 0,
    },
    branches,
    groups: normalizedGroups,
  };
}
