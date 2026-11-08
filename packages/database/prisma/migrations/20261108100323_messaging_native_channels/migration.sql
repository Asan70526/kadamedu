-- AlterEnum
ALTER TYPE "ChannelStatus" ADD VALUE 'CONNECTING';

-- AlterEnum
ALTER TYPE "Language" ADD VALUE 'EN';

-- AlterTable
ALTER TABLE "ai_settings" ADD COLUMN     "systemPromptEn" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "channels" ADD COLUMN     "accountLabel" TEXT,
ADD COLUMN     "connectedByUserId" TEXT,
ALTER COLUMN "provider" SET DEFAULT 'baileys';

-- CreateIndex
CREATE INDEX "channels_connectedByUserId_idx" ON "channels"("connectedByUserId");

-- AddForeignKey
ALTER TABLE "channels" ADD CONSTRAINT "channels_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
