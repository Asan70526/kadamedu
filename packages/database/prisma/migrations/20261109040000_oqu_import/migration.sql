-- OQU agreed import tables (CSV/Excel). No portal credentials stored.

CREATE TABLE IF NOT EXISTS "oqu_organizations" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "oqu_organizations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "oqu_organizations_code_key" ON "oqu_organizations"("code");

CREATE TABLE IF NOT EXISTS "oqu_sync_runs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'csv',
    "fileName" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "rowsTotal" INTEGER NOT NULL DEFAULT 0,
    "rowsImported" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "oqu_sync_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "oqu_sync_runs_organizationId_createdAt_idx" ON "oqu_sync_runs"("organizationId", "createdAt");

CREATE TABLE IF NOT EXISTS "oqu_students" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "age" INTEGER,
    "groupName" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "enrolledAt" TIMESTAMP(3),
    "raw" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "oqu_students_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "oqu_students_organizationId_externalId_key" ON "oqu_students"("organizationId", "externalId");
CREATE INDEX IF NOT EXISTS "oqu_students_organizationId_status_idx" ON "oqu_students"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "oqu_groups" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "teacherName" TEXT NOT NULL DEFAULT '',
    "direction" TEXT NOT NULL DEFAULT '',
    "capacity" INTEGER,
    "enrolledCount" INTEGER,
    "raw" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "oqu_groups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "oqu_groups_organizationId_externalId_key" ON "oqu_groups"("organizationId", "externalId");
CREATE INDEX IF NOT EXISTS "oqu_groups_organizationId_idx" ON "oqu_groups"("organizationId");

CREATE TABLE IF NOT EXISTS "oqu_payments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "studentName" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(12,2) NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PAYMENT',
    "paidAt" TIMESTAMP(3),
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "oqu_payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "oqu_payments_organizationId_externalId_key" ON "oqu_payments"("organizationId", "externalId");
CREATE INDEX IF NOT EXISTS "oqu_payments_organizationId_paidAt_idx" ON "oqu_payments"("organizationId", "paidAt");

CREATE TABLE IF NOT EXISTS "oqu_attendance" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "groupName" TEXT NOT NULL DEFAULT '',
    "presentCount" INTEGER NOT NULL DEFAULT 0,
    "absentCount" INTEGER NOT NULL DEFAULT 0,
    "day" TIMESTAMP(3) NOT NULL,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "oqu_attendance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "oqu_attendance_organizationId_externalId_key" ON "oqu_attendance"("organizationId", "externalId");
CREATE INDEX IF NOT EXISTS "oqu_attendance_organizationId_day_idx" ON "oqu_attendance"("organizationId", "day");

DO $$ BEGIN
  ALTER TABLE "oqu_sync_runs" ADD CONSTRAINT "oqu_sync_runs_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "oqu_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "oqu_students" ADD CONSTRAINT "oqu_students_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "oqu_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "oqu_groups" ADD CONSTRAINT "oqu_groups_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "oqu_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "oqu_payments" ADD CONSTRAINT "oqu_payments_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "oqu_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "oqu_attendance" ADD CONSTRAINT "oqu_attendance_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "oqu_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

INSERT INTO "oqu_organizations" ("id", "code", "name", "address", "isActive", "createdAt", "updatedAt")
VALUES
  ('oqu_stepnoy4', 'stepnoy-4', 'ИП КАДАМ — Степной-4', 'Караганда, мкр. Степной-4, 20', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('oqu_karbysheva', 'karbysheva-15', 'ИП КАДАМ — Карбышева', 'Караганда, ул. Карбышева, 15, н.п. 2', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
