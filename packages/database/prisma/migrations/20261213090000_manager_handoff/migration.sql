-- Chats split into «ИИ» / «Менеджер»: handoff state on conversations, Telegram alerts for staff,
-- configurable reminder timings. Additive only: new nullable columns / defaults, no data rewritten.

ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "handoffAt" TIMESTAMP(3);
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "handoffReason" TEXT;
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "handoffSummary" TEXT;
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "managerRemindedAt" TIMESTAMP(3);
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "adminNotifiedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "conversations_aiEnabled_lastMessageAt_idx"
  ON "conversations"("aiEnabled", "lastMessageAt");

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "telegramChatId" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "telegramLinkCode" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "telegramLinkExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "users_telegramChatId_key" ON "users"("telegramChatId");
CREATE UNIQUE INDEX IF NOT EXISTS "users_telegramLinkCode_key" ON "users"("telegramLinkCode");

ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "handoffReminderMinutes" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "handoffEscalationMinutes" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "handoffOverdueHours" INTEGER NOT NULL DEFAULT 24;
