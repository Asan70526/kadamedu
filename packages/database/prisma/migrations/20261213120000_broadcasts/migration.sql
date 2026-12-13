-- «Рассылки»: plain broadcasts and two AI-led reminders («Оплата», «Подпись посещения OQU»).
-- Additive only: new tables, new nullable / defaulted columns. Existing rows are not rewritten.

-- Client card: child, direction, monthly fee, opt-out from broadcasts.
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "childName" TEXT;
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "direction" TEXT;
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "monthlyFee" INTEGER;
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "broadcastOptOut" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "broadcastOptOutAt" TIMESTAMP(3);

-- AI settings: OQU instructions for parents.
ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "oquParentInstructions" TEXT NOT NULL DEFAULT '';

-- Which campaign recipient an outgoing message belongs to (pacing, receipts, statuses).
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "broadcastRecipientId" TEXT;
CREATE INDEX IF NOT EXISTS "messages_broadcastRecipientId_idx" ON "messages"("broadcastRecipientId");
CREATE INDEX IF NOT EXISTS "messages_broadcast_pending_idx"
  ON "messages"("createdAt") WHERE "broadcastRecipientId" IS NOT NULL AND status = 'PENDING';

-- Saved recipient groups («Группа английский 1», «Ваучер OQU»).
CREATE TABLE IF NOT EXISTS "broadcast_groups" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "broadcast_group_members" (
  "id" TEXT PRIMARY KEY,
  "groupId" TEXT NOT NULL REFERENCES "broadcast_groups"("id") ON DELETE CASCADE,
  "phone" TEXT NOT NULL,
  "parentName" TEXT,
  "childName" TEXT,
  "amount" INTEGER,
  "clientId" TEXT REFERENCES "clients"("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_group_members_groupId_phone_key"
  ON "broadcast_group_members"("groupId", "phone");

-- Campaigns. kind: BROADCAST | PAYMENT | OQU.
-- status: SCHEDULED | RUNNING | PAUSED | COMPLETED | CANCELLED.
-- schedule: NOW | ONCE | MONTHLY | WEEKLY (times are Asia/Almaty).
CREATE TABLE IF NOT EXISTS "broadcast_campaigns" (
  "id" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "template" TEXT NOT NULL DEFAULT '',
  "vars" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "amount" INTEGER,
  "dueDate" TEXT,
  "month" TEXT,
  "link" TEXT,
  "schedule" TEXT NOT NULL DEFAULT 'NOW',
  "scheduleTime" TEXT,
  "scheduleDay" INTEGER,
  "nextRunAt" TIMESTAMP(3),
  "lastRunAt" TIMESTAMP(3),
  "reminderIntervalHours" INTEGER NOT NULL DEFAULT 48,
  "maxReminders" INTEGER NOT NULL DEFAULT 2,
  "createdById" TEXT,
  "sourceCampaignId" TEXT,
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "broadcast_campaigns_status_nextRunAt_idx"
  ON "broadcast_campaigns"("status", "nextRunAt");

-- Recipients and their status in the current run.
-- status: QUEUED | SENT | DELIVERED | READ | REPLIED | PAID_PENDING | PAID | CONFIRMED | MANAGER |
--         NO_RESPONSE | FAILED | STALE | DONE | REMOVED | OPTED_OUT.
CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
  "id" TEXT PRIMARY KEY,
  "campaignId" TEXT NOT NULL REFERENCES "broadcast_campaigns"("id") ON DELETE CASCADE,
  "phone" TEXT NOT NULL,
  "parentName" TEXT,
  "childName" TEXT,
  "vars" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "clientId" TEXT REFERENCES "clients"("id") ON DELETE SET NULL,
  "conversationId" TEXT REFERENCES "conversations"("id") ON DELETE SET NULL,
  "channelType" TEXT,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "dueAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastSentAt" TIMESTAMP(3),
  "lastMessageId" TEXT,
  "repliedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "completedById" TEXT,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_campaignId_phone_key"
  ON "broadcast_recipients"("campaignId", "phone");
CREATE INDEX IF NOT EXISTS "broadcast_recipients_status_dueAt_idx"
  ON "broadcast_recipients"("status", "dueAt");
CREATE INDEX IF NOT EXISTS "broadcast_recipients_conversationId_idx"
  ON "broadcast_recipients"("conversationId");

-- Number protection (one row): daily cap, sending window, random pause, stop on errors.
CREATE TABLE IF NOT EXISTS "broadcast_settings" (
  "id" TEXT PRIMARY KEY DEFAULT 'singleton',
  "dailyLimit" INTEGER NOT NULL DEFAULT 100,
  "windowStartHour" INTEGER NOT NULL DEFAULT 9,
  "windowEndHour" INTEGER NOT NULL DEFAULT 21,
  "minDelaySeconds" INTEGER NOT NULL DEFAULT 20,
  "maxDelaySeconds" INTEGER NOT NULL DEFAULT 60,
  "reminderIntervalHours" INTEGER NOT NULL DEFAULT 48,
  "maxReminders" INTEGER NOT NULL DEFAULT 2,
  "errorStopThreshold" INTEGER NOT NULL DEFAULT 3,
  "nextSendAt" TIMESTAMP(3),
  "consecutiveErrors" INTEGER NOT NULL DEFAULT 0,
  "haltedAt" TIMESTAMP(3),
  "haltReason" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "broadcast_settings" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING;
