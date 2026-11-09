-- امنیت: رویداد اسکنر، IP بلاک‌شده، IP مورد اعتماد
CREATE TABLE "SecurityEvent" (
    "id" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "host" TEXT,
    "method" TEXT,
    "path" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SecurityEvent_ip_createdAt_idx" ON "SecurityEvent"("ip", "createdAt");
CREATE INDEX "SecurityEvent_createdAt_idx" ON "SecurityEvent"("createdAt");

CREATE TABLE "BlockedIp" (
    "id" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "strikes" INTEGER NOT NULL DEFAULT 0,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "lastHitAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BlockedIp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BlockedIp_ip_key" ON "BlockedIp"("ip");
CREATE INDEX "BlockedIp_expiresAt_idx" ON "BlockedIp"("expiresAt");

CREATE TABLE "AllowedIp" (
    "id" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AllowedIp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AllowedIp_ip_key" ON "AllowedIp"("ip");
