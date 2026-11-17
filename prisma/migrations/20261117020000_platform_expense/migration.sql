-- مخارج پلتفرم (سود و زیان در پنل سوپرادمین)
CREATE TYPE "ExpenseCategory" AS ENUM ('SERVER', 'SMS', 'MARKETING', 'SALARY', 'TOOLS', 'GATEWAY_FEE', 'TAX', 'OTHER');
CREATE TYPE "ExpenseRecurrence" AS ENUM ('NONE', 'MONTHLY');

CREATE TABLE "PlatformExpense" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "amount" DECIMAL(12,0) NOT NULL,
    "category" "ExpenseCategory" NOT NULL DEFAULT 'OTHER',
    "date" TIMESTAMP(3) NOT NULL,
    "recurrence" "ExpenseRecurrence" NOT NULL DEFAULT 'NONE',
    "endsAt" TIMESTAMP(3),
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PlatformExpense_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformExpense_date_idx" ON "PlatformExpense"("date");
CREATE INDEX "PlatformExpense_category_idx" ON "PlatformExpense"("category");
