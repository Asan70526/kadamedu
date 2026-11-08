import { z } from 'zod';
import { AI_MODES, CONVERSATION_STATUSES } from '../enums';
import { attachmentSchema } from './common';

export const sendMessageSchema = z
  .object({
    text: z.string().trim().max(4000, 'Сообщение слишком длинное').optional(),
    attachments: z.array(attachmentSchema).max(10).optional(),
    isInternalNote: z.boolean().optional(),
  })
  .refine(
    (value) => Boolean(value.text?.length) || Boolean(value.attachments?.length),
    'Введите текст сообщения или прикрепите файл',
  );

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const conversationFilterSchema = z.object({
  status: z.enum(CONVERSATION_STATUSES).optional(),
  channelId: z.string().optional(),
  assignedUserId: z.string().optional(),
  unreadOnly: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
});

export const assignConversationSchema = z.object({
  userId: z.string().trim().min(1).nullable(),
});

export const aiModeSchema = z.object({
  aiMode: z.enum(AI_MODES),
  aiEnabled: z.boolean().optional(),
});

export const approveSuggestionSchema = z.object({
  text: z.string().trim().min(1, 'Ответ не может быть пустым').max(4000).optional(),
});

export const addNoteSchema = z.object({
  text: z.string().trim().min(1, 'Введите текст заметки').max(2000),
});
