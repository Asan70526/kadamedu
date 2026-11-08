import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { AnalyticsService } from './analytics.service';

const overviewSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  @RequirePermissions('dashboard:view')
  overview(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(overviewSchema)) query: z.infer<typeof overviewSchema>,
  ) {
    return this.analytics.overview(user, query.days);
  }

  @Get('channels')
  @RequirePermissions('dashboard:view')
  channels(@CurrentUser() user: AuthUser) {
    return this.analytics.channels(user);
  }

  @Get('quality')
  @RequirePermissions('analytics:view')
  quality(@CurrentUser() user: AuthUser) {
    return this.analytics.auditSummary(user);
  }

  @Get('workload')
  @RequirePermissions('analytics:view')
  workload() {
    return this.analytics.teamWorkload();
  }
}
