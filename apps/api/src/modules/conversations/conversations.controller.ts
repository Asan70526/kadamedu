import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import {
  addNoteSchema,
  sendMessageSchema,
} from '@kadamedu/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import type { Request } from 'express';
import {
  ConversationsService,
  conversationAiModeSchema,
  conversationAssigneeSchema,
  conversationListQuerySchema,
  messagePageQuerySchema,
} from './conversations.service';

@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  @RequirePermissions('conversations:read')
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(conversationListQuerySchema))
    query: z.infer<typeof conversationListQuerySchema>,
  ) {
    return this.conversations.list(user, query);
  }

  @Get('stats')
  @RequirePermissions('conversations:read')
  stats(@CurrentUser() user: AuthUser) {
    return this.conversations.stats(user);
  }

  @Get('assignable-users')
  @RequirePermissions('conversations:read')
  assignableUsers() {
    return this.conversations.assignableUsers();
  }

  @Get(':id')
  @RequirePermissions('conversations:read')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conversations.get(user, id);
  }

  @Get(':id/messages')
  @RequirePermissions('conversations:read')
  messages(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(messagePageQuerySchema))
    query: z.infer<typeof messagePageQuerySchema>,
  ) {
    return this.conversations.messages(user, id, query);
  }

  @Post(':id/messages')
  @RequirePermissions('messages:send')
  send(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendMessageSchema)) body: z.infer<typeof sendMessageSchema>,
    @Req() request: Request,
  ) {
    return this.conversations.send(user, id, body, getRequestMeta(request));
  }

  @Post(':id/notes')
  @RequirePermissions('messages:note')
  async note(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addNoteSchema)) body: z.infer<typeof addNoteSchema>,
    @Req() request: Request,
  ) {
    const result = await this.conversations.send(
      user,
      id,
      { text: body.text, isInternalNote: true },
      getRequestMeta(request),
    );
    return result.messages[0];
  }

  @Post(':id/read')
  @RequirePermissions('conversations:read')
  markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.conversations.markRead(user, id);
  }

  @Post(':id/assign')
  @RequirePermissions('conversations:assign')
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(conversationAssigneeSchema))
    body: z.infer<typeof conversationAssigneeSchema>,
    @Req() request: Request,
  ) {
    return this.conversations.assign(user, id, body.userId, getRequestMeta(request));
  }

  @Post(':id/takeover')
  @RequirePermissions('conversations:write')
  takeover(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() request: Request,
  ) {
    return this.conversations.takeover(user, id, getRequestMeta(request));
  }

  @Post(':id/ai-mode')
  @RequirePermissions('conversations:write')
  aiMode(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(conversationAiModeSchema))
    body: z.infer<typeof conversationAiModeSchema>,
    @Req() request: Request,
  ) {
    return this.conversations.setAiMode(user, id, body, getRequestMeta(request));
  }

  @Post(':id/close')
  @RequirePermissions('conversations:close')
  close(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() request: Request) {
    return this.conversations.setStatus(user, id, 'CLOSED', getRequestMeta(request));
  }

  @Post(':id/reopen')
  @RequirePermissions('conversations:close')
  reopen(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() request: Request) {
    return this.conversations.setStatus(user, id, 'OPEN', getRequestMeta(request));
  }

  @Delete(':id')
  @RequirePermissions('conversations:write')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() request: Request) {
    return this.conversations.remove(user, id, getRequestMeta(request));
  }
}
