import { z } from 'zod';
import type { UserRole } from '../enums.js';

export const loginSchema = z.object({
  email: z.email('Email tidak valid'),
  password: z.string().min(8, 'Password minimal 8 karakter'),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Password default/contoh yang tidak boleh dipakai lagi setelah setup akun. */
export const DEFAULT_STAFF_PASSWORDS = ['Admin123!', 'Kasir123!'] as const;
/** PIN absensi yang terlalu mudah ditebak. */
export const WEAK_PINS = ['0000', '1111', '1234', '4321', '12345', '000000', '111111', '123456'] as const;

/** Aturan password baru staf: ≥10 karakter, ada huruf besar, huruf kecil, dan angka. */
export const newPasswordSchema = z
  .string()
  .min(10, 'Password minimal 10 karakter')
  .max(128, 'Password maksimal 128 karakter')
  .regex(/[a-z]/, 'Password harus mengandung huruf kecil')
  .regex(/[A-Z]/, 'Password harus mengandung huruf besar')
  .regex(/\d/, 'Password harus mengandung angka')
  .refine((v) => !(DEFAULT_STAFF_PASSWORDS as readonly string[]).includes(v), 'Password default tidak boleh dipakai');

export const newPinSchema = z
  .string()
  .trim()
  .regex(/^\d{4,6}$/, 'PIN harus 4–6 digit angka')
  .refine((v) => !(WEAK_PINS as readonly string[]).includes(v), 'PIN terlalu mudah ditebak');

/** POST /auth/credentials — ganti password / email / PIN milik sendiri (wajib saat setup akun). */
export const updateCredentialsSchema = z
  .object({
    currentPassword: z.string().min(1, 'Password saat ini wajib diisi'),
    newPassword: newPasswordSchema.optional(),
    email: z.email('Email tidak valid').optional(),
    pin: newPinSchema.optional(),
  })
  .refine((v) => v.newPassword !== undefined || v.email !== undefined || v.pin !== undefined, {
    message: 'Tidak ada perubahan yang dikirim',
  });
export type UpdateCredentialsInput = z.infer<typeof updateCredentialsSchema>;

export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Kode harus 6 digit');

/** Kode TOTP 6 digit atau kode pemulihan (xxxx-xxxx). */
export const mfaCodeSchema = z
  .string()
  .trim()
  .min(6, 'Kode wajib diisi')
  .max(20)
  .regex(/^(\d{6}|[0-9a-fA-F]{4}-?[0-9a-fA-F]{4})$/, 'Masukkan 6 digit kode atau kode pemulihan');

export const loginMfaSchema = z.object({
  mfaToken: z.string().min(1),
  code: mfaCodeSchema,
});
export type LoginMfaInput = z.infer<typeof loginMfaSchema>;

export const enableMfaSchema = z.object({ code: totpCodeSchema });
export type EnableMfaInput = z.infer<typeof enableMfaSchema>;

export const disableMfaSchema = z.object({
  password: z.string().min(1, 'Password wajib diisi'),
  code: mfaCodeSchema,
});
export type DisableMfaInput = z.infer<typeof disableMfaSchema>;

/** Data staf yang login, dikembalikan oleh /auth/login, /auth/refresh, /auth/me (FR-009). */
export interface AuthUser {
  id: string;
  outletId: string;
  name: string;
  email: string;
  role: UserRole;
  /** Punya PIN absensi. */
  hasPin?: boolean;
  /** Wajib ganti password sebelum memakai dashboard. */
  mustChangePassword?: boolean;
  /** Email masih placeholder (mis. @matwona.local) dan wajib diganti email asli. */
  emailChangeRequired?: boolean;
  /** 2FA (aplikasi authenticator) aktif. */
  mfaEnabled?: boolean;
  /** Admin wajib mengaktifkan 2FA sebelum memakai dashboard. */
  mfaSetupRequired?: boolean;
}

/** True bila staf masih harus menyelesaikan setup keamanan akun. */
export const needsAccountSetup = (u: AuthUser) =>
  Boolean(u.mustChangePassword || u.emailChangeRequired || u.mfaSetupRequired);

export interface AuthSession {
  user: AuthUser;
  /** Nilai untuk header X-CSRF-Token pada request staf yang mengubah data (PRD 4.4). */
  csrfToken: string;
}

/** Respons /auth/login bila akun memakai 2FA: lanjutkan ke POST /auth/login/mfa. */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export type LoginResponse = AuthSession | MfaChallenge;

export const isMfaChallenge = (r: LoginResponse): r is MfaChallenge =>
  (r as MfaChallenge).mfaRequired === true;

export interface MfaSetupDto {
  secret: string;
  otpauthUrl: string;
  /** Gambar QR (data URL PNG) untuk dipindai aplikasi authenticator. */
  qrDataUrl: string;
}

export interface MfaEnabledDto {
  /** Ditampilkan sekali. Simpan untuk masuk bila HP hilang. */
  recoveryCodes: string[];
}

export const AUTH_COOKIE = {
  ACCESS: 'mtw_access',
  REFRESH: 'mtw_refresh',
  CSRF: 'mtw_csrf',
} as const;

export const CSRF_HEADER = 'x-csrf-token';
