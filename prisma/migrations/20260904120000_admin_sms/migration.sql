-- CreateEnum
CREATE TYPE "SmsBroadcastStatus" AS ENUM ('QUEUED', 'SENDING', 'DONE', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SmsRecipientStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "SmsBroadcast" (
    "id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'SELECTED',
    "status" "SmsBroadcastStatus" NOT NULL DEFAULT 'QUEUED',
    "total" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "parts" INTEGER NOT NULL DEFAULT 1,
    "provider" TEXT,
    "actorId" TEXT,
    "actorEmail" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SmsBroadcast_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsRecipient" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "tenantId" TEXT,
    "storeName" TEXT,
    "ownerName" TEXT,
    "status" "SmsRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "SmsRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SmsBroadcast_createdAt_idx" ON "SmsBroadcast"("createdAt");

-- CreateIndex
CREATE INDEX "SmsBroadcast_status_idx" ON "SmsBroadcast"("status");

-- CreateIndex
CREATE INDEX "SmsRecipient_broadcastId_idx" ON "SmsRecipient"("broadcastId");

-- CreateIndex
CREATE INDEX "SmsRecipient_status_idx" ON "SmsRecipient"("status");

-- AddForeignKey
ALTER TABLE "SmsRecipient" ADD CONSTRAINT "SmsRecipient_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "SmsBroadcast"("id") ON DELETE CASCADE ON UPDATE CASCADE;
