import { Injectable } from '@nestjs/common';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import type { MessagingQrPayload, MessagingStatusPayload } from './messaging.types';

@Injectable()
export class MessagingGateway {
  constructor(private readonly realtime: RealtimeGateway) {}

  emitQr(payload: MessagingQrPayload): void {
    this.realtime.emitToInbox('messaging.qr', payload);
  }

  emitStatus(payload: MessagingStatusPayload): void {
    this.realtime.emitToInbox('messaging.status', payload);
  }

  emitMessageNew(conversationId: string, payload: unknown): void {
    this.realtime.emitToConversation(conversationId, 'message.new', payload);
  }

  emitMessageStatus(conversationId: string, payload: unknown): void {
    this.realtime.emitToConversation(conversationId, 'message.status', payload);
  }

  emitConversationUpdated(payload: unknown): void {
    this.realtime.emitToInbox('conversation.updated', payload);
  }
}
