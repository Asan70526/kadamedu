import type { ChannelType, MessageType } from '@prisma/client';

export type MessagingChannelKind = 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';

export type MessagingConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'ERROR';

export type MessagingQrPayload = {
  type: MessagingChannelKind;
  qr: string;
  qrDataUrl?: string | null;
  expiresAt?: string | null;
};

export type MessagingStatusPayload = {
  type: MessagingChannelKind;
  provider: 'baileys' | 'gramjs' | 'meta' | null;
  state: MessagingConnectionState;
  statusMessage: string | null;
  accountLabel: string | null;
  channelId: string | null;
  qrSupported: boolean;
  oauthSupported: boolean;
  ready: boolean;
  hint: string | null;
};

export type InboundAttachment = {
  url?: string;
  mimeType?: string;
  fileName?: string;
  size?: number;
};

export type InboundMessageInput = {
  channelId: string;
  channelType: ChannelType;
  externalChatId: string;
  /** Alternate chat ids (e.g. LID + PN) used to find existing conversation. */
  alternateChatIds?: string[];
  externalMessageId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  text?: string;
  type?: MessageType;
  attachments?: InboundAttachment[];
  contactName?: string;
  contactPhone?: string;
  contactUsername?: string;
  contactAvatarUrl?: string | null;
  contactLastSeenAt?: Date | null;
  contactOnline?: boolean;
  timestamp?: Date;
};

export type ContactPresenceUpdate = {
  channelId: string;
  externalChatId: string;
  alternateChatIds?: string[];
  avatarUrl?: string | null;
  lastSeenAt?: Date | null;
  online?: boolean;
};

export type OutboundSendInput = {
  channelId: string;
  externalChatId: string;
  text?: string;
  mediaUrl?: string;
  mimeType?: string;
  fileName?: string;
};

export type OutboundSendResult = {
  externalId: string;
};
