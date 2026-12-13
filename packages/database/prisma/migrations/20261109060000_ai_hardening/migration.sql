-- AI hardening: spend caps, idempotent inbound receipts, retry outbox

ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "dailyRequestCap" INTEGER NOT NULL DEFAULT 800;
ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "dailyRequestCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "dailyRequestDate" TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS "ai_inbound_receipts" (
    "id" TEXT NOT NULL,
    "sourceMessageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_inbound_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ai_inbound_receipts_sourceMessageId_key" ON "ai_inbound_receipts"("sourceMessageId");
CREATE INDEX IF NOT EXISTS "ai_inbound_receipts_conversationId_idx" ON "ai_inbound_receipts"("conversationId");

CREATE TABLE IF NOT EXISTS "ai_outbox" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "sourceMessageId" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'RU',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_outbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ai_outbox_sourceMessageId_key" ON "ai_outbox"("sourceMessageId");
CREATE INDEX IF NOT EXISTS "ai_outbox_status_nextAttemptAt_idx" ON "ai_outbox"("status", "nextAttemptAt");

-- Bootstrap Luna defaults (no API key — still must be set in CRM / AI_API_KEY)
UPDATE "ai_settings"
SET
  "enabled" = true,
  "provider" = 'openai',
  "baseUrl" = CASE WHEN "baseUrl" = '' OR "baseUrl" IS NULL THEN 'https://api.openai.com/v1' ELSE "baseUrl" END,
  "model" = CASE WHEN "model" = '' OR "model" IS NULL OR "model" = 'gpt-4o-mini' THEN 'gpt-6-luna' ELSE "model" END,
  "defaultMode" = 'AUTO',
  "maxAutoMessages" = GREATEST("maxAutoMessages", 40)
WHERE "id" = 'singleton';
