import { Injectable } from '@nestjs/common';
import { LeadStatus, Prisma, Role, StudentStatus } from '@prisma/client';
import { LEAD_STATUSES, canViewAllRecords } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { leadScope } from '../../common/utils/scope';
import type { AuthUser } from '../../common/auth/auth-user.interface';

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(user: AuthUser, days: number) {
    const from = new Date(Date.now() - days * 86_400_000);
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const scope = leadScope(user);
    const periodWhere: Prisma.LeadWhereInput = { AND: [scope, { createdAt: { gte: from } }] };

    const [newToday, activeConversations, clients, students, periodTotal, statusGroups, sources, managerGroups, activities] =
      await Promise.all([
        this.prisma.lead.count({ where: { AND: [scope, { createdAt: { gte: todayStart } }] } }),
        this.prisma.conversation.count({
          where: {
            status: 'OPEN',
            ...(canViewAllRecords(user.role)
              ? {}
              : { OR: [{ assignedUserId: user.id }, { assignedUserId: null }] }),
          },
        }),
        this.prisma.client.count({
          where: canViewAllRecords(user.role)
            ? {}
            : { OR: [{ managerId: user.id }, { managerId: null }] },
        }),
        this.prisma.student.count({
          where: {
            status: StudentStatus.ACTIVE,
            ...(canViewAllRecords(user.role)
              ? {}
              : { OR: [{ managerId: user.id }, { managerId: null }] }),
          },
        }),
        this.prisma.lead.count({ where: periodWhere }),
        this.prisma.lead.groupBy({ by: ['status'], where: periodWhere, _count: { _all: true } }),
        this.prisma.lead.groupBy({ by: ['source'], where: periodWhere, _count: { _all: true } }),
        this.prisma.lead.groupBy({
          by: ['managerId', 'status'],
          where: periodWhere,
          _count: { _all: true },
        }),
        this.prisma.activity.findMany({
          where: canViewAllRecords(user.role)
            ? {}
            : { OR: [{ actorId: user.id }, { lead: { managerId: user.id } }] },
          orderBy: { createdAt: 'desc' },
          take: 12,
          include: { actor: { select: { id: true, name: true } } },
        }),
      ]);

    const statusCount = new Map<LeadStatus, number>();
    for (const row of statusGroups) statusCount.set(row.status, row._count._all);

    const enrolled = statusCount.get(LeadStatus.ENROLLED) ?? 0;
    const rejected = statusCount.get(LeadStatus.REJECTED) ?? 0;
    const conversion = periodTotal > 0 ? Math.round((enrolled / periodTotal) * 1000) / 10 : 0;

    const managerIds = [...new Set(managerGroups.map((row) => row.managerId).filter((id): id is string => Boolean(id)))];
    const managerUsers =
      managerIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: managerIds } },
            select: { id: true, name: true, role: true, avatarUrl: true },
          })
        : [];

    const managerMap = new Map<string, { total: number; enrolled: number }>();
    for (const row of managerGroups) {
      if (!row.managerId) continue;
      const current = managerMap.get(row.managerId) ?? { total: 0, enrolled: 0 };
      current.total += row._count._all;
      if (row.status === LeadStatus.ENROLLED) current.enrolled += row._count._all;
      managerMap.set(row.managerId, current);
    }

    const managers = managerUsers
      .map((manager) => {
        const stats = managerMap.get(manager.id) ?? { total: 0, enrolled: 0 };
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
        newLeadsToday: newToday,
        activeConversations,
        totalClients: clients,
        activeStudents: students,
        periodLeads: periodTotal,
        enrolled,
        rejected,
        conversion,
      },
      funnel: LEAD_STATUSES.map((status) => ({
        status,
        count: statusCount.get(status as LeadStatus) ?? 0,
      })),
      sources: sources.map((row) => ({ source: row.source, count: row._count._all })),
      managers,
      recentActivities: activities,
    };
  }

  async channels(user: AuthUser) {
    const conversations = await this.prisma.conversation.findMany({
      where: canViewAllRecords(user.role)
        ? {}
        : { OR: [{ assignedUserId: user.id }, { assignedUserId: null }] },
      select: {
        status: true,
        channel: { select: { id: true, name: true, type: true } },
        _count: { select: { messages: true } },
      },
    });

    const grouped = new Map<
      string,
      { id: string; name: string; type: string; conversations: number; open: number; messages: number }
    >();

    for (const conversation of conversations) {
      const key = conversation.channel.id;
      const current =
        grouped.get(key) ??
        {
          id: conversation.channel.id,
          name: conversation.channel.name,
          type: conversation.channel.type,
          conversations: 0,
          open: 0,
          messages: 0,
        };
      current.conversations += 1;
      current.messages += conversation._count.messages;
      if (conversation.status === 'OPEN') current.open += 1;
      grouped.set(key, current);
    }

    return [...grouped.values()].sort((a, b) => b.conversations - a.conversations);
  }

  async auditSummary(user: AuthUser) {
    if (!canViewAllRecords(user.role)) {
      return { allowed: false };
    }
    const [totalLeads, assignedLeads, unassignedLeads, overdue] = await Promise.all([
      this.prisma.lead.count(),
      this.prisma.lead.count({ where: { managerId: { not: null } } }),
      this.prisma.lead.count({ where: { managerId: null, status: { notIn: ['ENROLLED', 'REJECTED'] } } }),
      this.prisma.lead.count({
        where: {
          status: { notIn: ['ENROLLED', 'REJECTED'] },
          nextActionAt: { lt: new Date() },
        },
      }),
    ]);
    return { allowed: true, totalLeads, assignedLeads, unassignedLeads, overdue };
  }

  async teamWorkload() {
    const managers = await this.prisma.user.findMany({
      where: { role: Role.MANAGER, isActive: true },
      select: { id: true, name: true, avatarUrl: true },
    });

    const open = await this.prisma.lead.groupBy({
      by: ['managerId'],
      where: { status: { notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED] } },
      _count: { _all: true },
    });
    const openMap = new Map(open.map((row) => [row.managerId, row._count._all]));

    const conversations = await this.prisma.conversation.groupBy({
      by: ['assignedUserId'],
      where: { status: 'OPEN' },
      _count: { _all: true },
    });
    const conversationMap = new Map(conversations.map((row) => [row.assignedUserId, row._count._all]));

    return managers.map((manager) => ({
      ...manager,
      openLeads: openMap.get(manager.id) ?? 0,
      openConversations: conversationMap.get(manager.id) ?? 0,
    }));
  }
}
