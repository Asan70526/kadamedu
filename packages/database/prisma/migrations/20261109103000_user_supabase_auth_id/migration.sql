-- Auth Bridge: link CRM users (cuid) to Supabase Auth (UUID).
-- Nullable for existing rows. UNIQUE allows multiple NULLs in PostgreSQL.
-- DO NOT apply to production until explicitly approved.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "supabase_auth_id" UUID;

-- Prisma @unique naming convention
CREATE UNIQUE INDEX IF NOT EXISTS "users_supabase_auth_id_key" ON "users"("supabase_auth_id");
