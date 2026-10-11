-- تیکت فروشنده (رشته‌ای) + اطلاعیه‌ها
-- CreateEnum
CREATE TYPE "TicketSource" AS ENUM ('ASSISTANT', 'SELLER');

-- CreateEnum
CREATE TYPE "TicketCategory" AS ENUM ('BUG', 'BILLING', 'QUESTION', 'FEATURE', 'OTHER');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('NORMAL', 'URGENT');

-- CreateEnum
CREATE TYPE "TicketAuthor" AS ENUM ('SELLER', 'ADMIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AnnouncementLevel" AS ENUM ('INFO', 'UPDATE', 'WARNING', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "AnnouncementStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- AlterTable
ALTER TABLE "SupportTicket" ADD COLUMN     "category" "TicketCategory" NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "priority" "TicketPriority" NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "source" "TicketSource" NOT NULL DEFAULT 'ASSISTANT',
ADD COLUMN     "unreadByAdmin" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "unreadBySeller" BOOLEAN NOT NULL DEFAULT false;

-- تیکت‌های قبلی: زمان آخرین فعالیت = زمان ساخت؛ حل‌شده‌ها «دیده‌شده»
UPDATE "SupportTicket" SET "lastMessageAt" = "createdAt";
UPDATE "SupportTicket" SET "unreadByAdmin" = false WHERE "status" <> 'OPEN';

-- CreateTable
CREATE TABLE "SupportTicketMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorType" "TicketAuthor" NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT,
    "body" TEXT NOT NULL,
    "attachments" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicketMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "level" "AnnouncementLevel" NOT NULL DEFAULT 'INFO',
    "status" "AnnouncementStatus" NOT NULL DEFAULT 'DRAFT',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "linkUrl" TEXT,
    "linkLabel" TEXT,
    "publishedAt" TIMESTAMP(3),
    "smsSentAt" TIMESTAMP(3),
    "smsBroadcastId" TEXT,
    "smsCount" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementRead" (
    "announcementId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnouncementRead_pkey" PRIMARY KEY ("announcementId","userId")
);

-- CreateIndex
CREATE INDEX "SupportTicket_lastMessageAt_idx" ON "SupportTicket"("lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportTicketMessage_ticketId_createdAt_idx" ON "SupportTicketMessage"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "Announcement_status_publishedAt_idx" ON "Announcement"("status", "publishedAt");

-- CreateIndex
CREATE INDEX "AnnouncementRead_userId_idx" ON "AnnouncementRead"("userId");

-- AddForeignKey
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRead" ADD CONSTRAINT "AnnouncementRead_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
