ALTER TABLE "User" ADD COLUMN "googleSubject" TEXT;
CREATE UNIQUE INDEX "User_googleSubject_key" ON "User"("googleSubject");
ALTER TABLE "Customer" ADD COLUMN "googleSubject" TEXT;
CREATE UNIQUE INDEX "Customer_tenantId_googleSubject_key" ON "Customer"("tenantId", "googleSubject");
CREATE UNIQUE INDEX "Customer_tenantId_email_key" ON "Customer"("tenantId", "email");
