-- Google-only customers may sign in with their verified email without a phone number.
ALTER TABLE "Customer" ALTER COLUMN "phone" DROP NOT NULL;
