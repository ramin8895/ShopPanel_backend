-- Add optional customer username, unique within each storefront.
ALTER TABLE "Customer" ADD COLUMN "username" TEXT;
CREATE UNIQUE INDEX "Customer_tenantId_username_key" ON "Customer"("tenantId", "username");
