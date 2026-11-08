import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import {
  createUserSchema,
  resetUserPasswordSchema,
  updateUserSchema,
} from '@kadamedu/shared';
import { CurrentUser, RequirePermissions, Roles } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { UsersService } from './users.service';

const listUsersSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(200).optional(),
  role: z.nativeEnum(Role).optional(),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
});

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('managers:read')
  list(@Query(new ZodValidationPipe(listUsersSchema)) query: z.infer<typeof listUsersSchema>) {
    return this.users.list(query);
  }

  @Get('managers')
  @RequirePermissions('managers:read')
  managers() {
    return this.users.managers();
  }

  @Post()
  @RequirePermissions('managers:write')
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: z.infer<typeof createUserSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.users.create(body, actor, getRequestMeta(request));
  }

  @Patch(':id')
  @RequirePermissions('managers:write')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: z.infer<typeof updateUserSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.users.update(id, body, actor, getRequestMeta(request));
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  @Roles('ADMIN')
  resetPassword(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resetUserPasswordSchema))
    body: z.infer<typeof resetUserPasswordSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.users.resetPassword(id, body.newPassword, actor, getRequestMeta(request));
  }
}
