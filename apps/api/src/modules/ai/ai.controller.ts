import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  aiSettingsSchema,
  approveSuggestionSchema,
  knowledgeEntrySchema,
} from '@kadamedu/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import type { Request } from 'express';
import { AiService } from './ai.service';
import { AiSalesAnalyticsService } from './ai-sales-analytics.service';

const knowledgeQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  language: z.enum(['RU', 'KK']).optional(),
  category: z.string().trim().max(120).optional(),
});

const suggestionsQuerySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  conversationId: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const salesQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const directorChatSchema = z.object({
  question: z.string().trim().min(2).max(2000),
});

@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly salesAnalytics: AiSalesAnalyticsService,
  ) {}

  @Get('status')
  @RequirePermissions('ai:read')
  status() {
    return this.ai.status();
  }

  @Get('settings')
  @RequirePermissions('ai:read')
  settings() {
    return this.ai.settings();
  }

  @Patch('settings')
  @RequirePermissions('ai:write')
  updateSettings(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(aiSettingsSchema)) body: z.infer<typeof aiSettingsSchema>,
    @Req() request: Request,
  ) {
    return this.ai.updateSettings(body, user, getRequestMeta(request));
  }

  @Post('probe')
  @RequirePermissions('ai:write')
  probe() {
    return this.ai.probeModel();
  }

  @Post('smoke')
  @RequirePermissions('ai:write')
  smoke() {
    return this.ai.smokeFunnel();
  }

  @Get('knowledge')
  @RequirePermissions('ai:read')
  knowledge(
    @Query(new ZodValidationPipe(knowledgeQuerySchema))
    query: z.infer<typeof knowledgeQuerySchema>,
  ) {
    return this.ai.listKnowledge(query);
  }

  @Post('knowledge')
  @RequirePermissions('ai:write')
  createKnowledge(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(knowledgeEntrySchema)) body: z.infer<typeof knowledgeEntrySchema>,
    @Req() request: Request,
  ) {
    return this.ai.createKnowledge(body, user, getRequestMeta(request));
  }

  @Patch('knowledge/:id')
  @RequirePermissions('ai:write')
  updateKnowledge(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(knowledgeEntrySchema.partial()))
    body: Partial<z.infer<typeof knowledgeEntrySchema>>,
    @Req() request: Request,
  ) {
    return this.ai.updateKnowledge(id, body, user, getRequestMeta(request));
  }

  @Delete('knowledge/:id')
  @RequirePermissions('ai:write')
  deleteKnowledge(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() request: Request,
  ) {
    return this.ai.deleteKnowledge(id, user, getRequestMeta(request));
  }

  @Get('suggestions')
  @RequirePermissions('ai:read')
  suggestions(
    @Query(new ZodValidationPipe(suggestionsQuerySchema))
    query: z.infer<typeof suggestionsQuerySchema>,
  ) {
    return this.ai.listSuggestions(query);
  }

  @Post('conversations/:id/suggest')
  @RequirePermissions('conversations:write')
  suggest(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.ai.generateSuggestion(user, id);
  }

  @Post('suggestions/:id/approve')
  @RequirePermissions('messages:send')
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveSuggestionSchema))
    body: z.infer<typeof approveSuggestionSchema>,
    @Req() request: Request,
  ) {
    return this.ai.approveSuggestion(user, id, body.text, getRequestMeta(request));
  }

  @Post('suggestions/:id/reject')
  @RequirePermissions('conversations:write')
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() request: Request,
  ) {
    return this.ai.rejectSuggestion(user, id, getRequestMeta(request));
  }

  @Get('sales-overview')
  @RequirePermissions('analytics:view')
  salesOverview(
    @Query(new ZodValidationPipe(salesQuerySchema)) query: z.infer<typeof salesQuerySchema>,
  ) {
    return this.salesAnalytics.salesOverview(query.from, query.to);
  }

  @Post('director-chat')
  @RequirePermissions('ai:read')
  directorChat(
    @Body(new ZodValidationPipe(directorChatSchema)) body: z.infer<typeof directorChatSchema>,
  ) {
    return this.salesAnalytics.directorAnswer(body.question);
  }
}
