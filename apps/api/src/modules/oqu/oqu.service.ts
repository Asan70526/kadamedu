import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';
import { parseCsv, pick } from './oqu-csv';

@Injectable()
export class OquService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  listOrganizations() {
    return this.prisma.oquOrganization.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async ensureDefaults() {
    const defaults = [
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
    ];
    for (const org of defaults) {
      await this.prisma.oquOrganization.upsert({
        where: { code: org.code },
        update: { name: org.name, address: org.address },
        create: org,
      });
    }
  }

  async importCsv(
    actor: AuthUser,
    meta: RequestMeta,
    input: { organizationCode: string; entity: 'students' | 'groups' | 'payments' | 'attendance'; fileName: string; csvText: string },
  ) {
    await this.ensureDefaults();
    const org = await this.prisma.oquOrganization.findUnique({
      where: { code: input.organizationCode },
    });
    if (!org) throw new NotFoundException('Организация OQU не найдена');

    const rows = parseCsv(input.csvText);
    if (!rows.length) throw new BadRequestException('CSV пуст или без заголовков');

    let imported = 0;
    try {
      if (input.entity === 'students') {
        for (const row of rows) {
          const externalId =
            pick(row, ['id', 'externalid', 'iin', 'иин']) ||
            `${pick(row, ['fullname', 'фио', 'name'])}-${pick(row, ['group', 'группа'])}`;
          const fullName = pick(row, ['fullname', 'фио', 'name', 'ученик']);
          if (!fullName) continue;
          const ageRaw = pick(row, ['age', 'возраст']);
          await this.prisma.oquStudent.upsert({
            where: {
              organizationId_externalId: { organizationId: org.id, externalId: externalId || fullName },
            },
            update: {
              fullName,
              age: ageRaw ? Number(ageRaw) || null : null,
              groupName: pick(row, ['group', 'группа', 'groupname']),
              status: pick(row, ['status', 'статус']) || 'ACTIVE',
              raw: row,
            },
            create: {
              organizationId: org.id,
              externalId: externalId || fullName,
              fullName,
              age: ageRaw ? Number(ageRaw) || null : null,
              groupName: pick(row, ['group', 'группа', 'groupname']),
              status: pick(row, ['status', 'статус']) || 'ACTIVE',
              raw: row,
            },
          });
          imported++;
        }
      } else if (input.entity === 'groups') {
        for (const row of rows) {
          const name = pick(row, ['name', 'группа', 'group']);
          if (!name) continue;
          const externalId = pick(row, ['id', 'externalid']) || name;
          await this.prisma.oquGroup.upsert({
            where: { organizationId_externalId: { organizationId: org.id, externalId } },
            update: {
              name,
              teacherName: pick(row, ['teacher', 'преподаватель', 'teachername']),
              direction: pick(row, ['direction', 'направление']),
              capacity: Number(pick(row, ['capacity', 'мест'])) || null,
              enrolledCount: Number(pick(row, ['enrolled', 'учеников', 'count'])) || null,
              raw: row,
            },
            create: {
              organizationId: org.id,
              externalId,
              name,
              teacherName: pick(row, ['teacher', 'преподаватель', 'teachername']),
              direction: pick(row, ['direction', 'направление']),
              capacity: Number(pick(row, ['capacity', 'мест'])) || null,
              enrolledCount: Number(pick(row, ['enrolled', 'учеников', 'count'])) || null,
              raw: row,
            },
          });
          imported++;
        }
      } else if (input.entity === 'payments') {
        for (const row of rows) {
          const amount = Number(pick(row, ['amount', 'сумма', 'sum']).replace(',', '.'));
          if (!Number.isFinite(amount)) continue;
          const externalId =
            pick(row, ['id', 'externalid']) ||
            `${pick(row, ['fullname', 'фио'])}-${pick(row, ['date', 'дата'])}-${amount}`;
          const paidAtRaw = pick(row, ['date', 'дата', 'paidat']);
          await this.prisma.oquPayment.upsert({
            where: { organizationId_externalId: { organizationId: org.id, externalId } },
            update: {
              studentName: pick(row, ['fullname', 'фио', 'student']),
              amount: new Prisma.Decimal(amount),
              kind: pick(row, ['kind', 'тип']) || 'PAYMENT',
              paidAt: paidAtRaw ? new Date(paidAtRaw) : null,
              raw: row,
            },
            create: {
              organizationId: org.id,
              externalId,
              studentName: pick(row, ['fullname', 'фио', 'student']),
              amount: new Prisma.Decimal(amount),
              kind: pick(row, ['kind', 'тип']) || 'PAYMENT',
              paidAt: paidAtRaw ? new Date(paidAtRaw) : null,
              raw: row,
            },
          });
          imported++;
        }
      } else {
        for (const row of rows) {
          const dayRaw = pick(row, ['day', 'date', 'дата']);
          if (!dayRaw) continue;
          const day = new Date(dayRaw);
          if (Number.isNaN(day.getTime())) continue;
          const externalId =
            pick(row, ['id', 'externalid']) ||
            `${pick(row, ['group', 'группа'])}-${day.toISOString().slice(0, 10)}`;
          await this.prisma.oquAttendance.upsert({
            where: { organizationId_externalId: { organizationId: org.id, externalId } },
            update: {
              groupName: pick(row, ['group', 'группа']),
              presentCount: Number(pick(row, ['present', 'присутств'])) || 0,
              absentCount: Number(pick(row, ['absent', 'отсутств'])) || 0,
              day,
              raw: row,
            },
            create: {
              organizationId: org.id,
              externalId,
              groupName: pick(row, ['group', 'группа']),
              presentCount: Number(pick(row, ['present', 'присутств'])) || 0,
              absentCount: Number(pick(row, ['absent', 'отсутств'])) || 0,
              day,
              raw: row,
            },
          });
          imported++;
        }
      }

      const run = await this.prisma.oquSyncRun.create({
        data: {
          organizationId: org.id,
          source: 'csv',
          fileName: input.fileName,
          status: 'SUCCESS',
          rowsTotal: rows.length,
          rowsImported: imported,
          createdById: actor.id,
        },
      });

      await this.audit.log({
        type: 'OQU_IMPORT',
        entity: 'OquSyncRun',
        entityId: run.id,
        actorId: actor.id,
        message: `OQU CSV import ${input.entity} org=${org.code} rows=${imported}`,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      return run;
    } catch (error) {
      await this.prisma.oquSyncRun.create({
        data: {
          organizationId: org.id,
          source: 'csv',
          fileName: input.fileName,
          status: 'ERROR',
          rowsTotal: rows.length,
          rowsImported: imported,
          errorMessage: error instanceof Error ? error.message : 'import failed',
          createdById: actor.id,
        },
      });
      throw error;
    }
  }

  async analytics(organizationCode?: string) {
    await this.ensureDefaults();
    const orgs = await this.prisma.oquOrganization.findMany({
      where: {
        isActive: true,
        ...(organizationCode ? { code: organizationCode } : {}),
      },
      orderBy: { name: 'asc' },
    });

    const perOrg = [];
    for (const org of orgs) {
      const [students, active, groups, paymentsAgg, attendanceAgg] = await Promise.all([
        this.prisma.oquStudent.count({ where: { organizationId: org.id } }),
        this.prisma.oquStudent.count({ where: { organizationId: org.id, status: 'ACTIVE' } }),
        this.prisma.oquGroup.count({ where: { organizationId: org.id } }),
        this.prisma.oquPayment.aggregate({
          where: { organizationId: org.id, kind: { in: ['PAYMENT', 'PAID'] } },
          _sum: { amount: true },
          _count: true,
        }),
        this.prisma.oquAttendance.aggregate({
          where: { organizationId: org.id },
          _sum: { presentCount: true, absentCount: true },
        }),
      ]);

      const present = attendanceAgg._sum.presentCount ?? 0;
      const absent = attendanceAgg._sum.absentCount ?? 0;
      const attendanceTotal = present + absent;

      perOrg.push({
        organizationId: org.id,
        code: org.code,
        name: org.name,
        address: org.address,
        studentsTotal: students || null,
        studentsActive: active || null,
        groups: groups || null,
        revenue: paymentsAgg._sum.amount ? Number(paymentsAgg._sum.amount) : null,
        paymentsCount: paymentsAgg._count || null,
        attendanceRate:
          attendanceTotal > 0 ? Math.round((present / attendanceTotal) * 1000) / 10 : null,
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
        studentsTotal: sumNullable(perOrg.map((r) => r.studentsTotal)),
        studentsActive: sumNullable(perOrg.map((r) => r.studentsActive)),
        groups: sumNullable(perOrg.map((r) => r.groups)),
        revenue: sumNullable(perOrg.map((r) => r.revenue)),
        paymentsCount: sumNullable(perOrg.map((r) => r.paymentsCount)),
      },
    };
  }

  async exportCsv(organizationCode?: string): Promise<string> {
    const data = await this.analytics(organizationCode);
    const header = 'code;name;studentsTotal;studentsActive;groups;revenue;paymentsCount;attendanceRate';
    const lines = data.organizations.map((o) =>
      [
        o.code,
        o.name,
        o.studentsTotal ?? '',
        o.studentsActive ?? '',
        o.groups ?? '',
        o.revenue ?? '',
        o.paymentsCount ?? '',
        o.attendanceRate ?? '',
      ].join(';'),
    );
    return [header, ...lines].join('\n');
  }
}

function sumNullable(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => typeof v === 'number');
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0);
}
