/**
 * Domain enums shared by API, website and CRM.
 * Kept in sync with packages/database/prisma/schema.prisma.
 */

export const ROLES = ['ADMIN', 'MANAGER', 'SUPERVISOR'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Администратор',
  MANAGER: 'Менеджер',
  SUPERVISOR: 'Супервайзер',
};

export const LEAD_STATUSES = [
  'NEW',
  'FIRST_CONTACT',
  'CONSULTATION',
  'TRIAL_BOOKED',
  'TRIAL_COMPLETED',
  'AWAITING_PAYMENT',
  'ENROLLED',
  'REJECTED',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface LeadStatusMeta {
  label: string;
  shortLabel: string;
  description: string;
  color: string;
}

export const LEAD_STATUS_META: Record<LeadStatus, LeadStatusMeta> = {
  NEW: {
    label: 'Новая заявка',
    shortLabel: 'Новая',
    description: 'Заявка получена, менеджер ещё не связался с клиентом',
    color: '#2563eb',
  },
  FIRST_CONTACT: {
    label: 'Первый контакт',
    shortLabel: 'Контакт',
    description: 'Менеджер связался с родителем',
    color: '#0ea5e9',
  },
  CONSULTATION: {
    label: 'Консультация',
    shortLabel: 'Консультация',
    description: 'Проводится консультация по направлениям и условиям',
    color: '#6366f1',
  },
  TRIAL_BOOKED: {
    label: 'Запись на пробное занятие',
    shortLabel: 'Пробное',
    description: 'Клиент записан на пробное занятие',
    color: '#8b5cf6',
  },
  TRIAL_COMPLETED: {
    label: 'Пробное занятие проведено',
    shortLabel: 'Проведено',
    description: 'Пробное занятие состоялось, ожидается решение',
    color: '#14b8a6',
  },
  AWAITING_PAYMENT: {
    label: 'Ожидает оплаты',
    shortLabel: 'Оплата',
    description: 'Клиент готов записаться, ожидается оплата',
    color: '#f59e0b',
  },
  ENROLLED: {
    label: 'Успешная запись',
    shortLabel: 'Записан',
    description: 'Клиент оплатил и зачислен',
    color: '#10b981',
  },
  REJECTED: {
    label: 'Отказ',
    shortLabel: 'Отказ',
    description: 'Клиент отказался от обучения',
    color: '#94a3b8',
  },
};

/** Statuses that close the funnel. */
export const CLOSED_LEAD_STATUSES: LeadStatus[] = ['ENROLLED', 'REJECTED'];

export const LEAD_SOURCES = [
  'SITE',
  'WHATSAPP',
  'INSTAGRAM',
  'TELEGRAM',
  'MANUAL',
  'REFERRAL',
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  SITE: 'Сайт',
  WHATSAPP: 'WhatsApp',
  INSTAGRAM: 'Instagram',
  TELEGRAM: 'Telegram',
  MANUAL: 'Вручную',
  REFERRAL: 'Рекомендация',
};

export const CHANNEL_TYPES = ['WHATSAPP', 'INSTAGRAM', 'TELEGRAM'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const CHANNEL_TYPE_LABELS: Record<ChannelType, string> = {
  WHATSAPP: 'WhatsApp',
  INSTAGRAM: 'Instagram Direct',
  TELEGRAM: 'Telegram',
};

export const CHANNEL_STATUSES = ['DISCONNECTED', 'CONNECTING', 'CONNECTED', 'ERROR'] as const;
export type ChannelStatus = (typeof CHANNEL_STATUSES)[number];

export const CONVERSATION_STATUSES = ['OPEN', 'PENDING', 'CLOSED'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const AI_MODES = ['AUTO', 'SUGGEST', 'MANUAL'] as const;
export type AiMode = (typeof AI_MODES)[number];

export const AI_MODE_LABELS: Record<AiMode, { label: string; description: string }> = {
  AUTO: {
    label: 'Автоматически',
    description: 'ИИ отвечает клиенту самостоятельно по базе знаний',
  },
  SUGGEST: {
    label: 'С подтверждением',
    description: 'ИИ готовит ответ, менеджер проверяет и отправляет',
  },
  MANUAL: {
    label: 'Вручную',
    description: 'ИИ не участвует, диалог ведёт менеджер',
  },
};

export const MESSAGE_DIRECTIONS = ['INBOUND', 'OUTBOUND'] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const MESSAGE_TYPES = [
  'TEXT',
  'IMAGE',
  'VIDEO',
  'DOCUMENT',
  'AUDIO',
  'STICKER',
  'LOCATION',
  'SYSTEM',
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGE_STATUSES = ['PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const STUDENT_STATUSES = ['ACTIVE', 'PAUSED', 'GRADUATED', 'LEFT'] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  ACTIVE: 'Обучается',
  PAUSED: 'Приостановлен',
  GRADUATED: 'Выпускник',
  LEFT: 'Прекратил обучение',
};

export const APPOINTMENT_TYPES = ['TRIAL', 'REGULAR', 'CONSULTATION'] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];

export const APPOINTMENT_TYPE_LABELS: Record<AppointmentType, string> = {
  TRIAL: 'Пробное занятие',
  REGULAR: 'Занятие',
  CONSULTATION: 'Консультация',
};

export const APPOINTMENT_STATUSES = [
  'SCHEDULED',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  SCHEDULED: 'Запланировано',
  CONFIRMED: 'Подтверждено',
  COMPLETED: 'Проведено',
  CANCELLED: 'Отменено',
  NO_SHOW: 'Не пришёл',
};

export const LANGUAGES = ['RU', 'KK', 'EN'] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<Language, string> = {
  RU: 'Русский',
  KK: 'Қазақша',
  EN: 'English',
};

export const SUGGESTION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

/**
 * Keys of automation rules seeded into the database.
 * Each rule can be enabled/disabled from CRM → Автоматизация.
 */
export const AUTOMATION_KEYS = [
  'SITE_LEAD_CREATE_CARD',
  'MESSENGER_MESSAGE_UPSERT_CLIENT',
  'NEW_CONVERSATION_AI_GREETING',
  'AI_QUALIFY_LEAD',
  'AI_HANDOFF_WHEN_READY',
  'MANAGER_TAKEOVER_DISABLES_AI',
  'LEAD_ENROLLED_STATUS_SYNC',
  'NO_REPLY_FOLLOW_UP',
] as const;
export type AutomationKey = (typeof AUTOMATION_KEYS)[number];

export interface AutomationRuleMeta {
  name: string;
  description: string;
  trigger: string;
}

export const AUTOMATION_RULE_META: Record<AutomationKey, AutomationRuleMeta> = {
  SITE_LEAD_CREATE_CARD: {
    name: 'Заявка с сайта → карточка в CRM',
    description: 'Создаёт клиента и сделку, назначает менеджера и уведомляет его',
    trigger: 'lead.created',
  },
  MESSENGER_MESSAGE_UPSERT_CLIENT: {
    name: 'Сообщение → клиент и диалог',
    description: 'Находит или создаёт клиента по номеру телефона, открывает диалог',
    trigger: 'message.inbound',
  },
  NEW_CONVERSATION_AI_GREETING: {
    name: 'Приветствие нового диалога',
    description: 'ИИ отправляет приветствие, если включён автоматический режим',
    trigger: 'conversation.created',
  },
  AI_QUALIFY_LEAD: {
    name: 'Квалификация клиента ИИ',
    description: 'ИИ уточняет возраст ребёнка, направление и филиал',
    trigger: 'message.inbound',
  },
  AI_HANDOFF_WHEN_READY: {
    name: 'Передача менеджеру',
    description: 'ИИ передаёт диалог, когда клиент готов записаться или задаёт вопрос вне базы знаний',
    trigger: 'ai.handoff',
  },
  MANAGER_TAKEOVER_DISABLES_AI: {
    name: 'Менеджер принял диалог',
    description: 'Отключает автоответы ИИ в диалоге до повторного включения',
    trigger: 'conversation.assigned',
  },
  LEAD_ENROLLED_STATUS_SYNC: {
    name: 'Запись клиента → статус сделки',
    description: 'Переводит сделку в «Успешная запись» и создаёт карточку ученика',
    trigger: 'appointment.completed',
  },
  NO_REPLY_FOLLOW_UP: {
    name: 'Напоминание без ответа',
    description: 'Отправляет согласованное напоминание, если клиент не ответил',
    trigger: 'conversation.no_reply',
  },
};
