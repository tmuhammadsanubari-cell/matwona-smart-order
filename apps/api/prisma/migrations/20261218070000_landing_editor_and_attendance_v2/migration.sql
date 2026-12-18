-- Non-destructive migration: Landing Page CMS config + Attendance v2 (shifts, late, leave, edits, payroll, retain history on staff delete).

ALTER TABLE "outlets"
  ADD COLUMN IF NOT EXISTS "landing_content" JSONB,
  ADD COLUMN IF NOT EXISTS "attendance_config" JSONB;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "default_shift_id" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "hourly_rate" INTEGER,
  ADD COLUMN IF NOT EXISTS "daily_rate" INTEGER,
  ADD COLUMN IF NOT EXISTS "monthly_salary" INTEGER,
  ADD COLUMN IF NOT EXISTS "late_penalty_per_min" INTEGER;

ALTER TABLE "staff_attendances"
  ALTER COLUMN "user_id" DROP NOT NULL;

ALTER TABLE "staff_attendances"
  ADD COLUMN IF NOT EXISTS "staff_name_snapshot" VARCHAR(100) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "staff_role_snapshot" "UserRole" NOT NULL DEFAULT 'CASHIER',
  ADD COLUMN IF NOT EXISTS "attendance_date" VARCHAR(10),
  ADD COLUMN IF NOT EXISTS "status" VARCHAR(20) NOT NULL DEFAULT 'PRESENT',
  ADD COLUMN IF NOT EXISTS "shift_name" VARCHAR(60),
  ADD COLUMN IF NOT EXISTS "scheduled_start" VARCHAR(5),
  ADD COLUMN IF NOT EXISTS "scheduled_end" VARCHAR(5),
  ADD COLUMN IF NOT EXISTS "late_minutes" SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "edited_by_user_id" UUID,
  ADD COLUMN IF NOT EXISTS "edited_by_name" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "edited_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "edit_reason" VARCHAR(200);

UPDATE "staff_attendances" sa
SET "staff_name_snapshot" = u."name",
    "staff_role_snapshot" = u."role"
FROM "users" u
WHERE sa."user_id" = u."id" AND sa."staff_name_snapshot" = '';

UPDATE "staff_attendances"
SET "attendance_date" = to_char("clock_in_at" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')
WHERE "attendance_date" IS NULL;

ALTER TABLE "staff_attendances" DROP CONSTRAINT IF EXISTS "staff_attendances_user_id_fkey";
ALTER TABLE "staff_attendances"
  ADD CONSTRAINT "staff_attendances_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP INDEX IF EXISTS "staff_attendances_one_open_shift_per_user";
CREATE UNIQUE INDEX "staff_attendances_one_open_shift_per_user"
  ON "staff_attendances" ("outlet_id", "user_id")
  WHERE "clock_out_at" IS NULL AND "user_id" IS NOT NULL AND "status" IN ('PRESENT', 'LATE');

CREATE INDEX IF NOT EXISTS "staff_attendances_outlet_id_attendance_date_idx"
  ON "staff_attendances" ("outlet_id", "attendance_date");
