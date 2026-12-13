import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, RequirePermissions, Roles } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { OquService } from './oqu.service';

const importSchema = z.object({
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']),
  entity: z.enum(['students', 'groups', 'payments', 'attendance']),
  fileName: z.string().trim().max(260).default('import.csv'),
  csvText: z.string().min(1).max(5_000_000),
});

const orgQuerySchema = z.object({
  organizationCode: z.enum(['stepnoy-4', 'karbysheva-15']).optional(),
});

@Controller('oqu')
export class OquController {
  constructor(private readonly oqu: OquService) {}

  @Get('organizations')
  @RequirePermissions('analytics:view')
  organizations() {
    return this.oqu.listOrganizations();
  }

  @Get('analytics')
  @RequirePermissions('analytics:view')
  analytics(
    @Query(new ZodValidationPipe(orgQuerySchema)) query: z.infer<typeof orgQuerySchema>,
  ) {
    return this.oqu.analytics(query.organizationCode);
  }

  @Get('export.csv')
  @RequirePermissions('analytics:view')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @Query(new ZodValidationPipe(orgQuerySchema)) query: z.infer<typeof orgQuerySchema>,
    @Res() res: Response,
  ) {
    const csv = await this.oqu.exportCsv(query.organizationCode);
    res.setHeader('Content-Disposition', 'attachment; filename="oqu-analytics.csv"');
    res.send(csv);
  }

  @Post('import')
  @Roles('ADMIN')
  @RequirePermissions('integrations:manage')
  importCsv(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(importSchema)) body: z.infer<typeof importSchema>,
    @Req() request: Request,
  ) {
    return this.oqu.importCsv(user, getRequestMeta(request), body);
  }
}
