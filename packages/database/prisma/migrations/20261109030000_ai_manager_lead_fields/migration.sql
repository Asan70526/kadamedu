-- AI manager funnel: voucher column + payment/lost tracking

ALTER TYPE "LeadStatus" ADD VALUE IF NOT EXISTS 'AWAITING_VOUCHER';

DO $$ BEGIN
  CREATE TYPE "LeadPaymentPath" AS ENUM ('UNKNOWN', 'PAID', 'VOUCHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LeadLostReasonCode" AS ENUM ('EXPLICIT_REFUSAL', 'NO_RESPONSE_72H', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "leads"
  ADD COLUMN IF NOT EXISTS "paymentPath" "LeadPaymentPath" NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "lostReasonCode" "LeadLostReasonCode",
  ADD COLUMN IF NOT EXISTS "lastParentMessageAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "followUpSentAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "handoffAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "doNotContact" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "wonReasonCode" TEXT;
