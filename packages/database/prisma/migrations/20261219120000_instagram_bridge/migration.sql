-- Instagram через компьютер в офисе (ig-bridge). Только новая таблица, существующие данные не меняются.
CREATE TABLE IF NOT EXISTS "ig_bridge_settings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "hourlyLimit" INTEGER NOT NULL DEFAULT 30,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ig_bridge_settings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "ig_bridge_settings" ("id") VALUES ('default') ON CONFLICT ("id") DO NOTHING;
