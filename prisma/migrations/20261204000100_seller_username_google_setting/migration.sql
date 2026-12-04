-- Add optional unique seller username for legacy accounts; new seller registration requires it.
ALTER TABLE "User" ADD COLUMN "username" TEXT;
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- Storefront customer Google sign-in is opt-in and disabled for existing stores by default.
ALTER TABLE "StoreSettings" ADD COLUMN "googleLoginEnabled" BOOLEAN NOT NULL DEFAULT false;
