import { canViewAllRecords, LEAD_STATUSES } from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import type { AuthUser } from '../../auth/types';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

const overviewSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

type CountRow = { count: number };
type GroupCountRow = { status: string; count: number };
type SourceCountRow = { source: string; count: number };
type ManagerGroupRow = { managerId: string | null; status: string; count: number };
type ActivityRow = Record<string, unknown> & {
  id: string;
  actorId: string | null;
  actorName: string | null;
};

function parseQuery<T>(schema: z.ZodType<T>, c: Context<AppEnv>): T {
  const result = schema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
  if (!result.success) {
    throw validationError('Некорректные параметры запроса', result.error.flatten());
  }
  return result.data;
}

function leadScope(user: AuthUser) {
  return {
    allRecords: canViewAllRecords(user.role),
    userId: user.id,
  };
}

async function overview(sql: Sql, user: AuthUser, days: number) {
  const from = new Date(Date.now() - days * 86_400_000);
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const scope = leadScope(user);

  const [
    newTodayRows,
    activeConversationRows,
    clientRows,
    studentRows,
    periodRows,
    statusGroups,
    sources,
    managerGroups,
    activities,
  ] = await Promise.all([
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM leads l
      WHERE (${scope.allRecords} OR l."managerId" IS NULL OR l."managerId" = ${scope.userId})
        AND l."createdAt" >= ${todayStart}
    `,
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM conversations cv
      WHERE cv.status = 'OPEN'::"ConversationStatus"
        AND (${scope.allRecords} OR cv."assignedUserId" IS NULL OR cv."assignedUserId" = ${scope.userId})
    `,
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM clients cl
      WHERE (${scope.allRecords} OR cl."managerId" IS NULL OR cl."managerId" = ${scope.userId})
    `,
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM students s
      WHERE s.status = 'ACTIVE'::"StudentStatus"
        AND (${scope.allRecords} OR s."managerId" IS NULL OR s."managerId" = ${scope.userId})
    `,
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM leads l
      WHERE (${scope.allRecords} OR l."managerId" IS NULL OR l."managerId" = ${scope.userId})
        AND l."createdAt" >= ${from}
    `,
    sql<GroupCountRow[]>`
      SELECT l.status::text AS status, count(*)::int AS count FROM leads l
      WHERE (${scope.allRecords} OR l."managerId" IS NULL OR l."managerId" = ${scope.userId})
        AND l."createdAt" >= ${from}
      GROUP BY l.status
    `,
    sql<SourceCountRow[]>`
      SELECT l.source::text AS source, count(*)::int AS count FROM leads l
      WHERE (${scope.allRecords} OR l."managerId" IS NULL OR l."managerId" = ${scope.userId})
        AND l."createdAt" >= ${from}
      GROUP BY l.source
    `,
    sql<ManagerGroupRow[]>`
      SELECT l."managerId", l.status::text AS status, count(*)::int AS count FROM leads l
      WHERE (${scope.allRecords} OR l."managerId" IS NULL OR l."managerId" = ${scope.userId})
        AND l."createdAt" >= ${from}
      GROUP BY l."managerId", l.status
    `,
    sql<ActivityRow[]>`
      SELECT a.*, u.name AS "actorName"
      FROM activities a
      LEFT JOIN users u ON u.id = a."actorId"
      LEFT JOIN leads l ON l.id = a."leadId"
      WHERE (${scope.allRecords} OR a."actorId" = ${scope.userId} OR l."managerId" = ${scope.userId})
      ORDER BY a."createdAt" DESC
      LIMIT 12
    `,
  ]);

  const statusCount = new Map(statusGroups.map((row) => [row.status, row.count]));
  const enrolled = statusCount.get('ENROLLED') ?? 0;
  const rejected = statusCount.get('REJECTED') ?? 0;
  const periodTotal = periodRows[0]?.count ?? 0;
  const managerTotals = new Map<string, { total: number; enrolled: number }>();
  for (const row of managerGroups) {
    if (!row.managerId) continue;
    const current = managerTotals.get(row.managerId) ?? { total: 0, enrolled: 0 };
    current.total += row.count;
    if (row.status === 'ENROLLED') current.enrolled += row.count;
    managerTotals.set(row.managerId, current);
  }
  const managerIds = [...managerTotals.keys()];
  const managerUsers = managerIds.length
    ? await sql<Array<{ id: string; name: string; role: string; avatarUrl: string | null }>>`
        SELECT id, name, role::text AS role, "avatarUrl"
        FROM users WHERE id = ANY(${sql.array(managerIds)})
      `
    : [];
  const managers = managerUsers
    .map((manager) => {
      const stats = managerTotals.get(manager.id) ?? { total: 0, enrolled: 0 };
      return {
        ...manager,
        totalLeads: stats.total,
        enrolled: stats.enrolled,
        conversion: stats.total > 0 ? Math.round((stats.enrolled / stats.total) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.totalLeads - a.totalLeads);

  return {
    periodDays: days,
    kpi: {
      newLeadsToday: newTodayRows[0]?.count ?? 0,
      activeConversations: activeConversationRows[0]?.count ?? 0,
      totalClients: clientRows[0]?.count ?? 0,
      activeStudents: studentRows[0]?.count ?? 0,
      periodLeads: periodTotal,
      enrolled,
      rejected,
      conversion: periodTotal > 0 ? Math.round((enrolled / periodTotal) * 1000) / 10 : 0,
    },
    funnel: LEAD_STATUSES.map((status) => ({
      status,
      count: statusCount.get(status) ?? 0,
    })),
    sources: sources.map((row) => ({ source: row.source, count: row.count })),
    managers,
    recentActivities: activities.map(({ actorName, ...activity }) => ({
      ...activity,
      actor: actorIdToActor(activity.actorId, actorName),
    })),
  };
}

function actorIdToActor(actorId: string | null, actorName: string | null) {
  return actorId && actorName ? { id: actorId, name: actorName } : null;
}

async function channels(sql: Sql, user: AuthUser) {
  const allRecords = canViewAllRecords(user.role);
  const rows = await sql<
    Array<{
      id: string;
      name: string;
      type: string;
      conversations: number;
      open: number;
      messages: number;
    }>
  >`
    SELECT ch.id, ch.name, ch.type::text AS type,
      count(cv.id)::int AS conversations,
      count(cv.id) FILTER (WHERE cv.status = 'OPEN'::"ConversationStatus")::int AS open,
      COALESCE(sum((SELECT count(*) FROM messages m WHERE m."conversationId" = cv.id)), 0)::int AS messages
    FROM conversations cv
    JOIN channels ch ON ch.id = cv."channelId"
    WHERE (${allRecords} OR cv."assignedUserId" IS NULL OR cv."assignedUserId" = ${user.id})
    GROUP BY ch.id, ch.name, ch.type
    ORDER BY conversations DESC
  `;
  return rows;
}

async function auditSummary(sql: Sql, user: AuthUser) {
  if (!canViewAllRecords(user.role)) return { allowed: false };
  const [total, assigned, unassigned, overdue] = await Promise.all([
    sql<CountRow[]>`SELECT count(*)::int AS count FROM leads`,
    sql<CountRow[]>`SELECT count(*)::int AS count FROM leads WHERE "managerId" IS NOT NULL`,
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM leads
      WHERE "managerId" IS NULL AND status NOT IN ('ENROLLED'::"LeadStatus", 'REJECTED'::"LeadStatus")
    `,
    sql<CountRow[]>`
      SELECT count(*)::int AS count FROM leads
      WHERE status NOT IN ('ENROLLED'::"LeadStatus", 'REJECTED'::"LeadStatus")
        AND "nextActionAt" < NOW()
    `,
  ]);
  return {
    allowed: true,
    totalLeads: total[0]?.count ?? 0,
    assignedLeads: assigned[0]?.count ?? 0,
    unassignedLeads: unassigned[0]?.count ?? 0,
    overdue: overdue[0]?.count ?? 0,
  };
}

async function teamWorkload(sql: Sql) {
  const [managers, openLeads, openConversations] = await Promise.all([
    sql<Array<{ id: string; name: string; avatarUrl: string | null }>>`
      SELECT id, name, "avatarUrl" FROM users
      WHERE role = 'MANAGER'::"Role" AND "isActive" = TRUE
    `,
    sql<Array<{ managerId: string | null; count: number }>>`
      SELECT "managerId", count(*)::int AS count FROM leads
      WHERE status NOT IN ('ENROLLED'::"LeadStatus", 'REJECTED'::"LeadStatus")
      GROUP BY "managerId"
    `,
    sql<Array<{ assignedUserId: string | null; count: number }>>`
      SELECT "assignedUserId", count(*)::int AS count FROM conversations
      WHERE status = 'OPEN'::"ConversationStatus"
      GROUP BY "assignedUserId"
    `,
  ]);
  const leadMap = new Map(openLeads.map((row) => [row.managerId, row.count]));
  const conversationMap = new Map(openConversations.map((row) => [row.assignedUserId, row.count]));
  return managers.map((manager) => ({
    ...manager,
    openLeads: leadMap.get(manager.id) ?? 0,
    openConversations: conversationMap.get(manager.id) ?? 0,
  }));
}

export function createAnalyticsRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/analytics/overview', auth, requirePermission('dashboard:view'), async (c) => {
    const { days } = parseQuery(overviewSchema, c);
    const data = await withSql(c.env, getWaitUntil(c), (sql) =>
      overview(sql, c.get('authUser'), days),
    );
    return c.json(data);
  });

  routes.get('/analytics/channels', auth, requirePermission('dashboard:view'), async (c) => {
    const data = await withSql(c.env, getWaitUntil(c), (sql) => channels(sql, c.get('authUser')));
    return c.json(data);
  });

  routes.get('/analytics/quality', auth, requirePermission('analytics:view'), async (c) => {
    const data = await withSql(c.env, getWaitUntil(c), (sql) =>
      auditSummary(sql, c.get('authUser')),
    );
    return c.json(data);
  });

  routes.get('/analytics/workload', auth, requirePermission('analytics:view'), async (c) => {
    const data = await withSql(c.env, getWaitUntil(c), teamWorkload);
    return c.json(data);
  });

  return routes;
}
