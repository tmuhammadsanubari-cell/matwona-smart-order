import { z } from 'zod';
import type { UserRole } from '../enums.js';

export const attendancePinSchema = z.string().trim().regex(/^\d{4,6}$/, 'PIN absensi harus 4–6 digit angka');

/**
 * Hak akses staf (FR-021): `NONE` = karyawan tanpa login (hanya absensi PIN, `users.role` NULL),
 * `CASHIER` = dashboard kasir, `ADMIN` = dashboard admin.
 */
export const STAFF_ACCESS_VALUES = ['NONE', 'CASHIER', 'ADMIN'] as const;
export const staffAccessSchema = z.enum(STAFF_ACCESS_VALUES);
export type StaffAccess = z.infer<typeof staffAccessSchema>;

export const STAFF_ACCESS_LABEL: Record<StaffAccess, string> = {
  NONE: 'Tanpa login',
  CASHIER: 'Kasir',
  ADMIN: 'Administrator',
};

/** Hak akses dari kolom `users.role` (NULL = tanpa login). */
export const accessOfRole = (role: UserRole | null): StaffAccess => role ?? 'NONE';

export const positionNameSchema = z
  .string()
  .trim()
  .min(2, 'Nama jabatan minimal 2 karakter')
  .max(60, 'Nama jabatan maksimal 60 karakter');

export const createPositionSchema = z.object({ name: positionNameSchema });
export const updatePositionSchema = z.object({ name: positionNameSchema });

export interface PositionDto {
  id: string;
  name: string;
  isActive: boolean;
  /** Jumlah staf yang memakai jabatan ini. */
  staffCount: number;
}

/**
 * Buat staf. `NONE` wajib jabatan + PIN dan tidak boleh membawa email/password;
 * `CASHIER`/`ADMIN` wajib email.
 */
export const createStaffSchema = z
  .object({
    name: z.string().min(2, 'Nama minimal 2 karakter').max(100),
    access: staffAccessSchema,
    email: z.string().email('Format email tidak valid').optional(),
    password: z.string().min(8, 'Password minimal 8 karakter').optional(),
    pin: attendancePinSchema.optional(),
    positionId: z.uuid('Jabatan tidak valid').optional(),
  })
  .superRefine((v, ctx) => {
    if (v.access === 'NONE') {
      if (v.email || v.password) {
        ctx.addIssue({ code: 'custom', path: ['email'], message: 'Karyawan tanpa login tidak memakai email atau password.' });
      }
      if (!v.pin) ctx.addIssue({ code: 'custom', path: ['pin'], message: 'PIN absensi wajib untuk karyawan tanpa login.' });
      if (!v.positionId) ctx.addIssue({ code: 'custom', path: ['positionId'], message: 'Jabatan wajib untuk karyawan tanpa login.' });
    } else if (!v.email) {
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'Email wajib untuk staf yang bisa login.' });
    }
  });

export const resetStaffPasswordSchema = z.object({
  password: z.string().min(8, 'Password baru minimal 8 karakter'),
});

export const setStaffPinSchema = z.object({
  pin: attendancePinSchema,
});

/** Ubah jabatan staf; `positionId: null` mengosongkan jabatan. */
export const setStaffPositionSchema = z.object({
  positionId: z.uuid('Jabatan tidak valid').nullable(),
});

/**
 * Ubah hak akses. Dari `NONE` ke `CASHIER`/`ADMIN` wajib `email` (password sementara opsional).
 * Ke `NONE` wajib staf sudah punya PIN, atau kirim `pin` di sini.
 */
export const changeStaffAccessSchema = z
  .object({
    access: staffAccessSchema,
    email: z.string().email('Format email tidak valid').optional(),
    password: z.string().min(8, 'Password minimal 8 karakter').optional(),
    pin: attendancePinSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.access === 'NONE' && (v.email || v.password)) {
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'Karyawan tanpa login tidak memakai email atau password.' });
    }
  });

export const attendanceClockSchema = z.object({
  userId: z.uuid('ID staf tidak valid'),
  pin: attendancePinSchema,
  action: z.enum(['IN', 'OUT']),
  note: z.string().trim().max(200).optional(),
});

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type ResetStaffPasswordInput = z.infer<typeof resetStaffPasswordSchema>;
export type SetStaffPinInput = z.infer<typeof setStaffPinSchema>;
export type SetStaffPositionInput = z.infer<typeof setStaffPositionSchema>;
export type ChangeStaffAccessInput = z.infer<typeof changeStaffAccessSchema>;
export type CreatePositionInput = z.infer<typeof createPositionSchema>;
export type UpdatePositionInput = z.infer<typeof updatePositionSchema>;
export type AttendanceClockInput = z.infer<typeof attendanceClockSchema>;

/** Akun staf untuk daftar admin (`/staff`). `role` NULL = tanpa login. */
export interface StaffDto {
  id: string;
  name: string;
  email: string | null;
  role: UserRole | null;
  access: StaffAccess;
  positionId: string | null;
  positionName: string | null;
  isActive: boolean;
  hasPin?: boolean;
  mfaEnabled?: boolean;
  mustChangePassword?: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface StaffPinOptionDto {
  id: string;
  name: string;
  /** NULL = karyawan tanpa login. */
  role: UserRole | null;
  positionName: string | null;
  hasPin: boolean;
  clockedIn: boolean;
  lastClockInAt: string | null;
}

export interface StaffAttendanceDto {
  id: string;
  userId: string;
  userName: string;
  /** NULL = karyawan tanpa login. */
  userRole: UserRole | null;
  userPositionName: string | null;
  clockInAt: string;
  clockOutAt: string | null;
  note: string | null;
}
