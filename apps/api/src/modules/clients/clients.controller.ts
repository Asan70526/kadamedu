import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import {
  childCreateSchema,
  childUpdateSchema,
  clientUpdateSchema,
} from '@kadamedu/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { ClientsService } from './clients.service';

const listClientsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
  branchId: z.string().trim().max(40).optional(),
  managerId: z.string().trim().max(40).optional(),
});

@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermissions('clients:read')
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listClientsSchema)) query: z.infer<typeof listClientsSchema>,
  ) {
    return this.clients.list(user, query);
  }

  @Get(':id')
  @RequirePermissions('clients:read')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.clients.get(user, id);
  }

  @Patch(':id')
  @RequirePermissions('clients:write')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(clientUpdateSchema)) body: z.infer<typeof clientUpdateSchema>,
    @Req() request: Request,
  ) {
    return this.clients.update(user, id, body, getRequestMeta(request));
  }

  @Post(':id/children')
  @RequirePermissions('clients:write')
  addChild(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(childCreateSchema)) body: z.infer<typeof childCreateSchema>,
    @Req() request: Request,
  ) {
    return this.clients.addChild(user, id, body, getRequestMeta(request));
  }

  @Patch(':id/children/:childId')
  @RequirePermissions('clients:write')
  updateChild(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('childId') childId: string,
    @Body(new ZodValidationPipe(childUpdateSchema)) body: z.infer<typeof childUpdateSchema>,
    @Req() request: Request,
  ) {
    return this.clients.updateChild(user, id, childId, body, getRequestMeta(request));
  }

  @Delete(':id/children/:childId')
  @RequirePermissions('clients:write')
  removeChild(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('childId') childId: string,
    @Req() request: Request,
  ) {
    return this.clients.removeChild(user, id, childId, getRequestMeta(request));
  }
}
