-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "discounted_quantity" SMALLINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "pager_number" VARCHAR(20);

-- AlterTable
ALTER TABLE "outlets" ALTER COLUMN "stock_reminder_hours" SET DEFAULT ARRAY[11, 15, 18]::SMALLINT[];

-- Prevent concurrent double clock-in (at most one open shift per staff per outlet)
CREATE UNIQUE INDEX "staff_attendances_one_open_shift_per_user"
  ON "staff_attendances" ("outlet_id", "user_id")
  WHERE "clock_out_at" IS NULL;
