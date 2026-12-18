import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';
import { accessOfRole, attendancePinSchema, ErrorCode, STAFF_ACCESS_LABEL } from 'shared';
import type { ChangeStaffAccessInput, CreateStaffInput, StaffAccess, StaffDto } from 'shared';
import { AppException } from '../../common/app.exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';

function resolveBcryptCost(): number {
  const raw = Number(process.env.BCRYPT_COST ?? 12);
  if (!Number.isInteger(raw) || raw < 4 || raw > 15) return 12;
  return raw;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

const EMAIL_TAKEN = 'Email sudah digunakan oleh staf lain.';
const NO_LOGIN_ACCOUNT = 'Karyawan tanpa login tidak punya password maupun 2FA.';

/** Password sementara bila admin tidak mengisi; staf wajib menggantinya saat login pertama. */
const defaultPasswordFor = (access: Exclude<StaffAccess, 'NONE'>) => (access === 'ADMIN' ? 'Admin123!' : 'Kasir123!');

const staffSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  positionId: true,
  position: { select: { name: true } },
  isActive: true,
  pinHash: true,
  totpEnabled: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

const toStaffDto = (u: {
  id: string;
  name: string;
  email: string | null;
  role: 'ADMIN' | 'CASHIER' | null;
  positionId: string | null;
  position: { name: string } | null;
  isActive: boolean;
  pinHash?: string | null;
  totpEnabled?: boolean;
  mustChangePassword?: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}): StaffDto => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  access: accessOfRole(u.role),
  positionId: u.positionId,
  positionName: u.position?.name ?? null,
  isActive: u.isActive,
  hasPin: Boolean(u.pinHash),
  mfaEnabled: Boolean(u.totpEnabled),
  mustChangePassword: Boolean(u.mustChangePassword),
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
});

@Injectable()
export class StaffService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(outletId: string): Promise<StaffDto[]> {
    const users = await this.prisma.user.findMany({
      where: { outletId },
      select: staffSelect,
      orderBy: { createdAt: 'asc' },
    });
    return users.map(toStaffDto);
  }

  async create(outletId: string, data: CreateStaffInput): Promise<StaffDto> {
    if (data.pin !== undefined) {
      const check = attendancePinSchema.safeParse(data.pin);
      if (!check.success) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, check.error.issues[0]?.message ?? 'PIN absensi harus 4–6 digit angka.');
      }
    }
    if (data.positionId) await this.assertPositionUsable(outletId, data.positionId);

    const cost = resolveBcryptCost();
    const pinHash = data.pin ? await bcrypt.hash(data.pin.trim(), cost) : null;
    const base = {
      outletId,
      name: data.name.trim(),
      isActive: true,
      ...(pinHash ? { pinHash } : {}),
      ...(data.positionId ? { positionId: data.positionId } : {}),
    };

    if (data.access === 'NONE') {
      if (!data.positionId) throw new AppException(ErrorCode.VALIDATION_ERROR, 'Jabatan wajib untuk karyawan tanpa login.');
      if (!pinHash) throw new AppException(ErrorCode.VALIDATION_ERROR, 'PIN absensi wajib untuk karyawan tanpa login.');
      if (data.email || data.password) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'Karyawan tanpa login tidak memakai email atau password.');
      }
      const user = await this.prisma.user.create({ data: base, select: staffSelect });
      return toStaffDto(user);
    }

    if (!data.email) throw new AppException(ErrorCode.VALIDATION_ERROR, 'Email wajib untuk staf yang bisa login.');
    const email = data.email.toLowerCase().trim();
    await this.assertEmailFree(email);

    const passwordHash = await bcrypt.hash(data.password ?? defaultPasswordFor(data.access), cost);
    try {
      const user = await this.prisma.user.create({
        data: {
          ...base,
          email,
          passwordHash,
          role: data.access,
          // Password dari admin hanya sementara: staf wajib menggantinya saat login pertama.
          mustChangePassword: true,
        },
        select: staffSelect,
      });
      return toStaffDto(user);
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(ErrorCode.VALIDATION_ERROR, EMAIL_TAKEN);
      throw err;
    }
  }

  async toggleActive(outletId: string, userId: string, currentUserId: string): Promise<StaffDto> {
    if (userId === currentUserId) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Tidak dapat menonaktifkan akun sendiri.');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, outletId },
    });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    }

    const nextActiveState = !user.isActive;
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { isActive: nextActiveState },
      select: staffSelect,
    });

    // Revoke semua sesi aktif jika akun dinonaktifkan
    if (!nextActiveState) {
      await this.prisma.refreshToken.deleteMany({
        where: { userId },
      });
    }

    return toStaffDto(updated);
  }

  async resetPassword(outletId: string, userId: string, newPassword: string): Promise<{ message: string }> {
    if (!newPassword || newPassword.length < 8) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Password baru minimal 8 karakter.');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, outletId },
    });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    }
    if (!user.role) throw new AppException(ErrorCode.VALIDATION_ERROR, NO_LOGIN_ACCOUNT);

    const passwordHash = await bcrypt.hash(newPassword, resolveBcryptCost());
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null },
    });

    // Revoke semua refresh token lama agar pengguna harus login dengan password baru
    await this.prisma.refreshToken.deleteMany({
      where: { userId },
    });

    return { message: 'Password staf berhasil direset. Staf wajib menggantinya saat login berikutnya.' };
  }

  /** Reset 2FA staf (mis. HP hilang). Staf mendaftar ulang 2FA saat login berikutnya. */
  async resetMfa(outletId: string, userId: string, currentUserId: string): Promise<StaffDto> {
    if (userId === currentUserId) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Tidak dapat mereset 2FA akun sendiri. Minta admin lain.');
    }
    const user = await this.prisma.user.findFirst({ where: { id: userId, outletId } });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    }
    if (!user.role) throw new AppException(ErrorCode.VALIDATION_ERROR, NO_LOGIN_ACCOUNT);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: false, totpSecret: null, totpLastStep: null, totpRecoveryCodes: [] },
      select: staffSelect,
    });
    await this.prisma.refreshToken.deleteMany({ where: { userId } });
    return toStaffDto(updated);
  }

  async setPin(outletId: string, userId: string, pin: string): Promise<StaffDto> {
    if (!/^\d{4,6}$/.test(pin.trim())) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'PIN absensi harus 4–6 digit angka.');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, outletId },
    });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    }

    const pinHash = await bcrypt.hash(pin.trim(), resolveBcryptCost());
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { pinHash },
      select: staffSelect,
    });

    return toStaffDto(updated);
  }

  /** Ubah jabatan staf. `null` mengosongkan jabatan. Jabatan baru harus aktif. */
  async setPosition(outletId: string, userId: string, positionId: string | null): Promise<StaffDto> {
    const user = await this.prisma.user.findFirst({ where: { id: userId, outletId } });
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    if (positionId) await this.assertPositionUsable(outletId, positionId);
    if (!positionId && !user.role) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Karyawan tanpa login wajib punya jabatan.');
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { positionId },
      select: staffSelect,
    });
    return toStaffDto(updated);
  }

  /**
   * Ubah hak akses (S3-29). Naik dari "Tanpa login" butuh email (password sementara opsional).
   * Turun ke "Tanpa login" menghapus email, password, 2FA, dan semua sesi, tetapi PIN dan riwayat absensi tetap.
   * Menurunkan hak akses mencabut sesi lama; role selalu dibaca ulang dari DB oleh JwtAuthGuard.
   */
  async changeAccess(
    outletId: string,
    userId: string,
    input: ChangeStaffAccessInput,
    currentUserId: string,
  ): Promise<StaffDto> {
    if (userId === currentUserId) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Tidak dapat mengubah hak akses akun sendiri.');
    }
    const user = await this.prisma.user.findFirst({ where: { id: userId, outletId } });
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');

    const from = accessOfRole(user.role);
    const to = input.access;
    if (from === to) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, `Hak akses staf sudah ${STAFF_ACCESS_LABEL[to]}.`);
    }

    const cost = resolveBcryptCost();
    let revokeSessions = false;
    let data: Record<string, unknown>;

    if (to === 'NONE') {
      let pinHash = user.pinHash;
      if (input.pin) pinHash = await bcrypt.hash(input.pin.trim(), cost);
      if (!pinHash) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          'Atur PIN absensi dulu agar karyawan tetap bisa absen setelah login dicabut.',
        );
      }
      if (!user.positionId) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'Atur jabatan dulu karena karyawan tanpa login wajib punya jabatan.');
      }
      data = {
        email: null,
        passwordHash: null,
        role: null,
        pinHash,
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        totpSecret: null,
        totpEnabled: false,
        totpLastStep: null,
        totpRecoveryCodes: [],
      };
      revokeSessions = true;
    } else if (from === 'NONE') {
      if (!input.email) throw new AppException(ErrorCode.VALIDATION_ERROR, 'Email wajib untuk staf yang bisa login.');
      const email = input.email.toLowerCase().trim();
      await this.assertEmailFree(email);
      data = {
        email,
        passwordHash: await bcrypt.hash(input.password ?? defaultPasswordFor(to), cost),
        role: to,
        mustChangePassword: true,
        failedLoginCount: 0,
        lockedUntil: null,
      };
    } else {
      // ADMIN <-> CASHIER
      data = { role: to };
      revokeSessions = to === 'CASHIER';
    }

    let updated;
    try {
      updated = await this.prisma.user.update({ where: { id: userId }, data, select: staffSelect });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(ErrorCode.VALIDATION_ERROR, EMAIL_TAKEN);
      throw err;
    }
    if (revokeSessions) await this.prisma.refreshToken.deleteMany({ where: { userId } });
    return toStaffDto(updated);
  }

  async deleteStaff(outletId: string, userId: string, currentUserId: string): Promise<void> {
    if (userId === currentUserId) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Tidak dapat menghapus akun sendiri.');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, outletId },
    });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    }

    // Riwayat absensi ikut terhapus bila user dihapus (ON DELETE CASCADE), jadi staf berriwayat hanya boleh dinonaktifkan.
    const attendanceCount = await this.prisma.staffAttendance.count({ where: { userId } });
    if (attendanceCount > 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Staf ini punya riwayat absensi sehingga tidak bisa dihapus. Nonaktifkan saja.',
      );
    }

    await this.prisma.refreshToken.deleteMany({ where: { userId } });
    await this.prisma.user.delete({ where: { id: userId } });
  }

  private async assertEmailFree(email: string): Promise<void> {
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new AppException(ErrorCode.VALIDATION_ERROR, EMAIL_TAKEN);
  }

  private async assertPositionUsable(outletId: string, positionId: string): Promise<void> {
    const position = await this.prisma.position.findFirst({ where: { id: positionId, outletId } });
    if (!position) throw new AppException(ErrorCode.VALIDATION_ERROR, 'Jabatan tidak ditemukan.');
    if (!position.isActive) throw new AppException(ErrorCode.VALIDATION_ERROR, 'Jabatan sudah dinonaktifkan.');
  }
}
