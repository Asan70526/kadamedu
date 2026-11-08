import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermissions, CurrentUser } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import type { Request } from 'express';
import { ChannelsService, channelUpdateSchema } from './channels.service';

@Controller('channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  @RequirePermissions('conversations:read')
  list() {
    return this.channels.list();
  }

  @Get('status')
  @RequirePermissions('integrations:manage')
  status() {
    return this.channels.integrationStatus();
  }

  @Patch(':id')
  @RequirePermissions('integrations:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(channelUpdateSchema)) body: z.infer<typeof channelUpdateSchema>,
    @Req() request: Request,
  ) {
    return this.channels.update(id, body, user, getRequestMeta(request));
  }
}
