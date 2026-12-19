import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { LeadSource, LeadStatus } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  internalLeadCreateSchema,
  leadAssignSchema,
  leadCommentSchema,
  leadStatusUpdateSchema,
  leadUpdateSchema,
  publicLeadSchema,
} from '@kadamedu/shared';
import { CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { LeadsService } from './leads.service';

const listLeadsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  branchId: z.string().trim().max(40).optional(),
  managerId: z.string().trim().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const moveLeadSchema = z.object({
  status: z.enum(LEAD_STATUSES),
  position: z.coerce.number().finite(),
});

@Controller('public/leads')
export class PublicLeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(publicLeadSchema)) body: z.infer<typeof publicLeadSchema>,
    @Req() request: Request,
  ) {
    return this.leads.createPublicLead(body, getRequestMeta(request));
  }
}

@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @RequirePermissions('leads:read')
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listLeadsSchema)) query: z.infer<typeof listLeadsSchema>,
  ) {
    return this.leads.list(user, {
      ...query,
      status: query.status as LeadStatus | undefined,
      source: query.source as LeadSource | undefined,
    });
  }

  @Get('board')
  @RequirePermissions('leads:read')
  board(@CurrentUser() user: AuthUser) {
    return this.leads.board(user);
  }

  @Get('board-summary')
  @RequirePermissions('leads:read')
  boardSummary(@CurrentUser() user: AuthUser) {
    return this.leads.boardSummary(user);
  }

  @Get(':id')
  @RequirePermissions('leads:read')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leads.get(user, id);
  }

  @Post()
  @RequirePermissions('leads:write')
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(internalLeadCreateSchema))
    body: z.infer<typeof internalLeadCreateSchema>,
    @Req() request: Request,
  ) {
    return this.leads.createInternal(
      user,
      { ...body, source: body.source as LeadSource },
      getRequestMeta(request),
    );
  }

  @Patch(':id')
  @RequirePermissions('leads:write')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(leadUpdateSchema)) body: z.infer<typeof leadUpdateSchema>,
    @Req() request: Request,
  ) {
    return this.leads.update(user, id, body, getRequestMeta(request));
  }

  @Patch(':id/status')
  @RequirePermissions('leads:write')
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(leadStatusUpdateSchema))
    body: z.infer<typeof leadStatusUpdateSchema>,
    @Req() request: Request,
  ) {
    return this.leads.updateStatus(
      user,
      id,
      body.status as LeadStatus,
      body.note,
      body.lostReason,
      getRequestMeta(request),
      {
        lostReasonCode: body.lostReasonCode,
        paymentPath: body.paymentPath,
        wonReasonCode: body.wonReasonCode,
      },
    );
  }

  @Patch(':id/move')
  @RequirePermissions('leads:write')
  move(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(moveLeadSchema)) body: z.infer<typeof moveLeadSchema>,
    @Req() request: Request,
  ) {
    return this.leads.move(user, id, body.status as LeadStatus, body.position, getRequestMeta(request));
  }

  @Patch(':id/assign')
  @RequirePermissions('leads:assign')
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(leadAssignSchema)) body: z.infer<typeof leadAssignSchema>,
    @Req() request: Request,
  ) {
    return this.leads.assign(user, id, body.managerId, getRequestMeta(request));
  }

  @Post(':id/comments')
  @RequirePermissions('leads:write')
  comment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(leadCommentSchema)) body: z.infer<typeof leadCommentSchema>,
    @Req() request: Request,
  ) {
    return this.leads.comment(user, id, body.text, getRequestMeta(request));
  }

  @Delete(':id')
  @RequirePermissions('leads:delete')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() request: Request) {
    return this.leads.remove(user, id, getRequestMeta(request));
  }
}
