import { Controller, Get, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { paginationParams, toPaginated } from '../../common/utils/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  entity: z.string().trim().max(60).optional(),
  type: z.string().trim().max(80).optional(),
  actorId: z.string().trim().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

@Controller('audit')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions('audit:read')
  async list(@Query(new ZodValidationPipe(auditQuerySchema)) query: z.infer<typeof auditQuerySchema>) {
    const where: Prisma.ActivityWhereInput = {
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.activity.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginationParams(query.page, query.pageSize),
        include: { actor: { select: { id: true, name: true, role: true } } },
      }),
      this.prisma.activity.count({ where }),
    ]);

    return toPaginated(items, total, query.page, query.pageSize);
  }
}
