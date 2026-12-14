/**
 * Audit & pembersihan item asing aktif yang pernah terbuat otomatis oleh impor transaksi Olsera sebelum fix #137.
 *
 * Pemakaian:
 * - Cek saja (read-only): `pnpm --filter api audit:imported-menu`
 * - Arsipkan otomatis   : `pnpm --filter api audit:imported-menu -- --fix`
 * - Cek staging DB      : `DATABASE_URL="postgresql://..." pnpm --filter api audit:imported-menu`
 */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';
import { OrderSource, PrismaClient } from '../src/generated/prisma/client.js';

if (!process.env.DATABASE_URL) {
  config({ path: path.resolve(import.meta.dirname, '../../../.env') });
}

const shouldFix = process.argv.includes('--fix');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL belum diatur.');
    process.exit(1);
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  try {
    const [activeCount, archivedCount, importedOrderCount, suspects] = await Promise.all([
      prisma.menuItem.count({ where: { isArchived: false } }),
      prisma.menuItem.count({ where: { isArchived: true } }),
      prisma.order.count({ where: { source: OrderSource.OLSERA_IMPORT } }),
      prisma.menuItem.findMany({
        where: {
          isArchived: false,
          lastSyncedAt: null,
          description: null,
          imageUrl: null,
          variantGroup: null,
          orderItems: {
            some: {
              order: { source: OrderSource.OLSERA_IMPORT },
            },
          },
        },
        select: {
          id: true,
          name: true,
          sku: true,
          price: true,
          isAvailable: true,
          outlet: { select: { slug: true } },
          category: { select: { name: true } },
          _count: { select: { orderItems: true } },
        },
        orderBy: [{ outletId: 'asc' }, { name: 'asc' }],
      }),
    ]);

    console.log(
      `Ringkasan DB: ${activeCount} menu aktif, ${archivedCount} menu terarsip, ${importedOrderCount} pesanan OLSERA_IMPORT.`,
    );

    if (suspects.length === 0) {
      console.log('OK: Tidak ditemukan item asing hasil impor transaksi yang aktif di menu pelanggan.');
      return;
    }

    console.warn(`Ditemukan ${suspects.length} kandidat item asing aktif dari impor transaksi:`);
    for (const item of suspects) {
      console.warn(
        `- [${item.outlet.slug}] ${item.name} (id=${item.id}, sku=${item.sku ?? '-'}, kategori=${item.category.name}, harga=${item.price}, tersedia=${item.isAvailable}, orderItems=${item._count.orderItems})`,
      );
    }

    if (!shouldFix) {
      console.warn('Jalankan dengan flag `-- --fix` untuk mengarsipkan item di atas secara aman.');
      process.exitCode = 2;
      return;
    }

    const ids = suspects.map((s) => s.id);
    const updated = await prisma.menuItem.updateMany({
      where: { id: { in: ids }, isArchived: false },
      data: { isArchived: true, isAvailable: false },
    });
    console.log(
      `SELESAI: ${updated.count} item telah diarsipkan (isArchived=true, isAvailable=false). Cache menu publik akan segar otomatis maks. 60 detik.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Audit gagal:', err);
  process.exit(1);
});
