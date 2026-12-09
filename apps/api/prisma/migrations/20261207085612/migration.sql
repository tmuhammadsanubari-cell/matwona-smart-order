-- AlterTable
ALTER TABLE "outlets" ALTER COLUMN "stock_reminder_hours" SET DEFAULT ARRAY[11, 15, 18]::SMALLINT[];
