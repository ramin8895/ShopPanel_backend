-- Customer accounts must always have a verified/usable mobile number.
-- Fail explicitly rather than inventing phone numbers for any existing Google-only accounts.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Customer" WHERE "phone" IS NULL) THEN
    RAISE EXCEPTION 'Cannot require Customer.phone: populate a real phone number for every customer with a NULL phone, then rerun this migration.';
  END IF;
END $$;

ALTER TABLE "Customer" ALTER COLUMN "phone" SET NOT NULL;
