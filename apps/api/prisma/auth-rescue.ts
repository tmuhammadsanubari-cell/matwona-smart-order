/**
 * Darurat akses akun staf (mis. admin satu-satunya kehilangan HP 2FA atau lupa password).
 * Dijalankan di server, bukan lewat web:
 *
 *   pnpm --filter api auth:rescue -- --email admin@contoh.com [--reset-mfa] [--reset-password]
 *
 * Di Docker produksi:
 *   docker compose --env-file .env.prod -f infra/docker-compose.prod.yml exec api \
 *     pnpm exec tsx prisma/auth-rescue.ts --email admin@contoh.com --reset-mfa --reset-password
 *
 * --reset-password membuat password sementara acak (dicetak sekali) dan staf wajib menggantinya.
 * Akun yang terkunci juga dibuka dan semua sesinya dicabut.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcrypt';
import { config } from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client.js';

config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  const email = value('email')?.trim().toLowerCase();
  const resetMfa = flag('reset-mfa');
  const resetPassword = flag('reset-password');
  if (!email || (!resetMfa && !resetPassword)) {
    console.error('Pakai: --email <email> [--reset-mfa] [--reset-password]');
    process.exit(1);
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      console.error(`Staf dengan email ${email} tidak ditemukan.`);
      process.exit(1);
    }

    let tempPassword: string | undefined;
    const data: Record<string, unknown> = { failedLoginCount: 0, lockedUntil: null };
    if (resetMfa) {
      Object.assign(data, { totpEnabled: false, totpSecret: null, totpLastStep: null, totpRecoveryCodes: [] });
    }
    if (resetPassword) {
      // Memenuhi aturan password: huruf besar, kecil, angka, ≥10 karakter.
      tempPassword = `Tmp${randomBytes(6).toString('hex')}9A`;
      const cost = Number(process.env.BCRYPT_COST ?? 12);
      Object.assign(data, { passwordHash: await bcrypt.hash(tempPassword, cost), mustChangePassword: true });
    }

    await prisma.user.update({ where: { id: user.id }, data });
    await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });

    console.log(`Akun ${email} dipulihkan.`);
    if (resetMfa) console.log('- 2FA direset: daftar ulang saat login berikutnya.');
    if (tempPassword) console.log(`- Password sementara: ${tempPassword}  (wajib diganti saat login)`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
