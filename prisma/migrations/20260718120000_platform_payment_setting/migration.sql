-- CreateTable
CREATE TABLE "PlatformPaymentSetting" (
    "id" TEXT NOT NULL DEFAULT 'platform',
    "gateway" TEXT NOT NULL DEFAULT 'ZARINPAL',
    "merchantId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "testMode" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformPaymentSetting_pkey" PRIMARY KEY ("id")
);
