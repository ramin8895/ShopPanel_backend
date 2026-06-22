-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "stockApplied" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "trackingCode" TEXT;
