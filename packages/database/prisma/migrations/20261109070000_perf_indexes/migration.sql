-- Inbox / kanban performance indexes (safe additive)
CREATE INDEX IF NOT EXISTS "conversations_status_lastMessageAt_idx" ON "conversations"("status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "conversations_leadId_idx" ON "conversations"("leadId");
