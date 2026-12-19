import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { automationRuleSchema } from '@kadamedu/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { AutomationService } from './automation.service';

@Controller('automation')
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get()
  @RequirePermissions('automation:read')
  list() {
    return this.automation.list();
  }

  @Get('rules')
  @RequirePermissions('automation:read')
  listRules() {
    return this.automation.list();
  }

  @Patch('rules/:key')
  @RequirePermissions('automation:write')
  update(
    @Param('key') key: string,
    @Body(new ZodValidationPipe(automationRuleSchema)) body: z.infer<typeof automationRuleSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.automation.update(key, body, actor, getRequestMeta(request));
  }
}
