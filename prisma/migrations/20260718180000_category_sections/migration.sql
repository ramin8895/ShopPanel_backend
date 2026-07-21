-- AlterTable
ALTER TABLE "HomeSection" ADD COLUMN "categoryId" TEXT;

-- CreateIndex
CREATE INDEX "HomeSection_categoryId_idx" ON "HomeSection"("categoryId");

-- AddForeignKey
ALTER TABLE "HomeSection" ADD CONSTRAINT "HomeSection_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;
