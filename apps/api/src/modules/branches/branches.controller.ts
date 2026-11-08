import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import { branchSchema } from '@kadamedu/shared';
import { CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { BranchesService } from './branches.service';

@Controller('public/branches')
export class PublicBranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Public()
  @Get()
  list() {
    return this.branches.publicList();
  }

  @Public()
  @Get(':slug')
  bySlug(@Param('slug') slug: string) {
    return this.branches.publicBySlug(slug);
  }
}

@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  @RequirePermissions('branches:read')
  list() {
    return this.branches.list();
  }

  @Post()
  @RequirePermissions('branches:write')
  create(
    @Body(new ZodValidationPipe(branchSchema)) body: z.infer<typeof branchSchema>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.branches.create(body, actor, getRequestMeta(request));
  }

  @Patch(':id')
  @RequirePermissions('branches:write')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(branchSchema.partial())) body: Partial<z.infer<typeof branchSchema>>,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.branches.update(id, body, actor, getRequestMeta(request));
  }

  @Delete(':id')
  @RequirePermissions('branches:write')
  remove(
    @Param('id') id: string,
    @CurrentUser() actor: AuthUser,
    @Req() request: Request,
  ) {
    return this.branches.remove(id, actor, getRequestMeta(request));
  }
}
