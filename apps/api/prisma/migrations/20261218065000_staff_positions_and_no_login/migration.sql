-- Jabatan karyawan + karyawan tanpa login (FR-021, FR-030, S3-28).
-- Jabatan (positions) = label bebas yang diatur admin; hak akses tetap users.role (ADMIN/CASHIER) atau NULL = tanpa login.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "position_id" UUID,
ALTER COLUMN "email" DROP NOT NULL,
ALTER COLUMN "password_hash" DROP NOT NULL,
ALTER COLUMN "role" DROP NOT NULL;

-- CreateTable
CREATE TABLE "positions" (
    "id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "positions_outlet_id_name_key" ON "positions"("outlet_id", "name");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_outlet_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "outlets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Email, password, dan role terisi bersamaan (bisa login) atau kosong bersamaan (tanpa login).
-- Banyak NULL pada kolom UNIQUE email diizinkan PostgreSQL, jadi beberapa karyawan tanpa login tidak bentrok.
ALTER TABLE "users" ADD CONSTRAINT "users_login_fields_consistent" CHECK (
  ("email" IS NULL AND "password_hash" IS NULL AND "role" IS NULL)
  OR ("email" IS NOT NULL AND "password_hash" IS NOT NULL AND "role" IS NOT NULL)
);

-- Jabatan awal untuk setiap outlet yang sudah ada.
INSERT INTO "positions" ("id", "outlet_id", "name", "updated_at")
SELECT gen_random_uuid(), o."id", p."name", CURRENT_TIMESTAMP
FROM "outlets" o
CROSS JOIN (VALUES ('Kasir'), ('Dapur'), ('Bar')) AS p("name");

-- Akun kasir yang sudah ada otomatis berjabatan "Kasir". Akun admin dibiarkan kosong, diisi admin bila perlu.
UPDATE "users" u
SET "position_id" = p."id"
FROM "positions" p
WHERE p."outlet_id" = u."outlet_id" AND p."name" = 'Kasir' AND u."role" = 'CASHIER';
