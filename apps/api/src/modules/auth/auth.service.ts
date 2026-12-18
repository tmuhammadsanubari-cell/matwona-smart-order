import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcrypt';
import QRCode from 'qrcode';
import { DEFAULT_STAFF_PASSWORDS, ErrorCode } from 'shared';
import type {
  AuthUser,
  UserRole,
  DisableMfaInput,
  LoginInput,
  LoginMfaInput,
  MfaChallenge,
  MfaEnabledDto,
  MfaSetupDto,
  UpdateCredentialsInput,
} from 'shared';
import { AppException } from '../../common/app.exception.js';
import type { Prisma, User } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AUTH_CONFIG, LOCKOUT_MS, MAX_FAILED_LOGINS } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import {
  decryptSecret,
  deriveKey,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUrl,
  verifyTotp,
} from './totp.js';

interface AccessPayload {
  sub: string;
  role: string;
  outletId: string;
}

interface RefreshPayload {
  sub: string;
  jti: string;
}

interface MfaPayload {
  sub: string;
  purpose: 'mfa';
}

export interface IssuedTokens {
  accessToken: string;
  accessExpiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
  csrfToken: string;
}

export interface AuthResult extends IssuedTokens {
  user: AuthUser;
}

export type LoginOutcome = AuthResult | MfaChallenge;

export const isMfaOutcome = (r: LoginOutcome): r is MfaChallenge => 'mfaRequired' in r;

type Db = Pick<Prisma.TransactionClient, 'refreshToken'>;

const INVALID_CREDENTIALS = 'Email atau password salah.';
const SESSION_EXPIRED = 'Sesi berakhir. Silakan login kembali.';
const ACCOUNT_INACTIVE = 'Akun Anda sudah dinonaktifkan. Hubungi admin.';
const MFA_SESSION_EXPIRED = 'Waktu verifikasi habis. Silakan login ulang.';
const INVALID_MFA = 'Kode verifikasi salah atau sudah dipakai.';
/** Token tantangan 2FA hanya berlaku singkat. */
const MFA_TOKEN_TTL = '5m';
/** PIN bawaan seed yang wajib diganti saat setup akun. */
const SEED_DEFAULT_PIN = '1234';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Email contoh/placeholder yang tidak bisa menerima email sungguhan. */
export const isPlaceholderEmail = (email: string) =>
  /\.(local|localhost|test|example|invalid)$/i.test(email) || /@example\.(com|org|net)$/i.test(email);

/** Akun yang bisa login: email, password, dan role terisi. Karyawan tanpa login (FR-021) tidak pernah lolos. */
export type LoginUser = User & { email: string; passwordHash: string; role: UserRole };

export const isLoginUser = (user: User): user is LoginUser =>
  user.email !== null && user.passwordHash !== null && user.role !== null;

export const toAuthUser = (user: LoginUser, enforceSecurity = false): AuthUser => ({
  id: user.id,
  outletId: user.outletId,
  name: user.name,
  email: user.email,
  role: user.role,
  hasPin: Boolean(user.pinHash),
  mustChangePassword: Boolean(user.mustChangePassword),
  emailChangeRequired: enforceSecurity && isPlaceholderEmail(user.email),
  mfaEnabled: Boolean(user.totpEnabled),
  mfaSetupRequired: enforceSecurity && user.role === 'ADMIN' && !user.totpEnabled,
});

/** Login staf, rotasi refresh token, lockout, setup akun & 2FA TOTP (FR-009, NFR-006, PRD 4.4). */
@Injectable()
export class AuthService {
  /** Hash pembanding untuk email tak dikenal, agar waktu respons tidak membocorkan email terdaftar. */
  private dummyHash?: Promise<string>;
  private readonly enforce: boolean;
  private readonly totpKey: Buffer;
  /** Secret terpisah agar token tantangan 2FA tidak bisa dipakai sebagai access token. */
  private readonly mfaSecret: string;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {
    this.enforce = Boolean(config.enforceAccountSecurity);
    this.totpKey = deriveKey(config.totpEncryptionKey ?? `${config.accessSecret}:totp`);
    this.mfaSecret = `${config.accessSecret}:mfa-challenge`;
  }

  /** Akun tanpa login (hak akses dicabut) tidak boleh mendapat sesi. */
  private authUser(user: User): AuthUser {
    if (!isLoginUser(user)) throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    return toAuthUser(user, this.enforce);
  }

  async login({ email, password }: LoginInput, now = new Date()): Promise<LoginOutcome> {
    const found = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const user = found && isLoginUser(found) ? found : null;
    if (!user) {
      this.dummyHash ??= bcrypt.hash('matwona-dummy-password', this.config.bcryptCost);
      await bcrypt.compare(password, await this.dummyHash);
      throw new AppException(ErrorCode.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      throw this.lockedError(user.lockedUntil);
    }

    if (!(await bcrypt.compare(password, user.passwordHash))) {
      await this.registerFailure(user, now, ErrorCode.UNAUTHORIZED, INVALID_CREDENTIALS);
    }

    if (!user.isActive) {
      await this.revokeAllForUser(user.id, now);
      throw new AppException(ErrorCode.UNAUTHORIZED, ACCOUNT_INACTIVE);
    }

    const data: Prisma.UserUpdateInput = { failedLoginCount: 0, lockedUntil: null };
    // Password default/contoh di produksi → wajib ganti sebelum memakai dashboard.
    if (this.enforce && (DEFAULT_STAFF_PASSWORDS as readonly string[]).includes(password)) {
      data.mustChangePassword = true;
    }

    if (user.totpEnabled && user.totpSecret) {
      await this.prisma.user.update({ where: { id: user.id }, data });
      const mfaToken = await this.jwt.signAsync({ sub: user.id, purpose: 'mfa' } satisfies MfaPayload, {
        secret: this.mfaSecret,
        expiresIn: MFA_TOKEN_TTL,
      });
      return { mfaRequired: true, mfaToken };
    }

    const updated = await this.prisma.user.update({ where: { id: user.id }, data: { ...data, lastLoginAt: now } });
    const authUser = this.authUser(updated);
    return { user: authUser, ...(await this.issueTokens(this.prisma, authUser)) };
  }

  /** Langkah kedua login untuk akun ber-2FA: kode authenticator 6 digit atau kode pemulihan. */
  async loginMfa({ mfaToken, code }: LoginMfaInput, now = new Date()): Promise<AuthResult> {
    let payload: MfaPayload;
    try {
      payload = await this.jwt.verifyAsync<MfaPayload>(mfaToken, { secret: this.mfaSecret });
    } catch {
      throw new AppException(ErrorCode.UNAUTHORIZED, MFA_SESSION_EXPIRED);
    }
    if (payload.purpose !== 'mfa') throw new AppException(ErrorCode.UNAUTHORIZED, MFA_SESSION_EXPIRED);

    const found = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    const user = found && isLoginUser(found) ? found : null;
    if (!user || !user.totpEnabled || !user.totpSecret) {
      throw new AppException(ErrorCode.UNAUTHORIZED, MFA_SESSION_EXPIRED);
    }
    if (!user.isActive) {
      await this.revokeAllForUser(user.id, now);
      throw new AppException(ErrorCode.UNAUTHORIZED, ACCOUNT_INACTIVE);
    }
    if (user.lockedUntil && user.lockedUntil > now) throw this.lockedError(user.lockedUntil);

    const consumed = this.matchMfaCode(user, code, now);
    if (!consumed) await this.registerFailure(user, now, ErrorCode.INVALID_MFA_CODE, INVALID_MFA);

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { ...consumed, failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    const authUser = this.authUser(updated);
    return { user: authUser, ...(await this.issueTokens(this.prisma, authUser)) };
  }

  /**
   * Ganti password / email / PIN milik sendiri. Wajib dipakai saat setup akun pertama kali.
   * Semua sesi lama dicabut, lalu sesi baru diterbitkan untuk perangkat ini.
   */
  async updateCredentials(userId: string, input: UpdateCredentialsInput, now = new Date()): Promise<AuthResult> {
    const found = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!found || !found.isActive || !isLoginUser(found)) throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    const user = found;
    if (user.lockedUntil && user.lockedUntil > now) throw this.lockedError(user.lockedUntil);

    if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      await this.registerFailure(user, now, ErrorCode.VALIDATION_ERROR, 'Password saat ini salah.');
    }

    const current = this.authUser(user);
    if (current.mustChangePassword && !input.newPassword) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Password baru wajib diisi.');
    }
    if (current.emailChangeRequired && !input.email) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Ganti email ke email asli yang aktif.');
    }

    const data: Prisma.UserUpdateInput = { failedLoginCount: 0, lockedUntil: null };

    if (input.newPassword) {
      if (await bcrypt.compare(input.newPassword, user.passwordHash)) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'Password baru harus berbeda dari password lama.');
      }
      data.passwordHash = await bcrypt.hash(input.newPassword, this.config.bcryptCost);
      data.mustChangePassword = false;
    }

    if (input.email) {
      const email = input.email.trim().toLowerCase();
      if (this.enforce && isPlaceholderEmail(email)) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'Gunakan email asli yang bisa menerima email.');
      }
      if (email !== user.email) {
        const taken = await this.prisma.user.findUnique({ where: { email } });
        if (taken) throw new AppException(ErrorCode.VALIDATION_ERROR, 'Email sudah dipakai staf lain.');
        data.email = email;
      }
    }

    if (input.pin) {
      data.pinHash = await bcrypt.hash(input.pin.trim(), this.config.bcryptCost);
    } else if (this.enforce && current.mustChangePassword && user.pinHash) {
      if (await bcrypt.compare(SEED_DEFAULT_PIN, user.pinHash)) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'PIN absensi masih default (1234), wajib diganti.');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: user.id }, data });
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
      const authUser = this.authUser(updated);
      return { user: authUser, ...(await this.issueTokens(tx, authUser)) };
    });
  }

  /** Mulai pendaftaran 2FA: buat secret baru (belum aktif sampai dikonfirmasi lewat enableMfa). */
  async setupMfa(userId: string): Promise<MfaSetupDto> {
    const user = await this.requireUser(userId);
    if (user.totpEnabled) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, '2FA sudah aktif. Matikan dulu sebelum mendaftar ulang.');
    }
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpSecret: encryptSecret(secret, this.totpKey), totpLastStep: null },
    });
    const url = otpauthUrl(secret, user.email);
    const qrDataUrl = await QRCode.toDataURL(url, { margin: 1, width: 240 });
    return { secret, otpauthUrl: url, qrDataUrl };
  }

  /** Konfirmasi kode pertama dari aplikasi authenticator lalu aktifkan 2FA. */
  async enableMfa(userId: string, code: string, now = new Date()): Promise<MfaEnabledDto> {
    const user = await this.requireUser(userId);
    if (user.totpEnabled) throw new AppException(ErrorCode.VALIDATION_ERROR, '2FA sudah aktif.');
    if (!user.totpSecret) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Mulai pendaftaran 2FA terlebih dahulu.');
    }
    const step = verifyTotp(this.decrypt(user.totpSecret), code, now, user.totpLastStep);
    if (step === null) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Kode salah. Pastikan jam di HP sudah otomatis/sesuai.');
    }
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpEnabled: true, totpLastStep: step, totpRecoveryCodes: recoveryCodes.map(hashRecoveryCode) },
    });
    return { recoveryCodes };
  }

  /** Matikan 2FA sendiri (butuh password + kode). Admin tidak boleh bila keamanan akun dipaksakan. */
  async disableMfa(userId: string, { password, code }: DisableMfaInput, now = new Date()): Promise<void> {
    const user = await this.requireUser(userId);
    if (this.enforce && user.role === 'ADMIN') {
      throw new AppException(ErrorCode.FORBIDDEN, '2FA wajib untuk akun admin dan tidak bisa dimatikan.');
    }
    if (!user.totpEnabled || !user.totpSecret) return;
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Password salah.');
    }
    if (!this.matchMfaCode(user, code, now)) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, INVALID_MFA);
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpEnabled: false, totpSecret: null, totpLastStep: null, totpRecoveryCodes: [] },
    });
  }

  /** Tukar refresh token dengan pasangan token baru. Token lama langsung dicabut (rotasi). */
  async refresh(refreshToken: string | undefined, now = new Date()): Promise<AuthResult> {
    if (!refreshToken) throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);

    try {
      await this.jwt.verifyAsync<RefreshPayload>(refreshToken, { secret: this.config.refreshSecret });
    } catch {
      throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    }

    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: true },
    });
    if (!record || record.expiresAt <= now) {
      throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    }
    if (record.revokedAt) {
      // Token yang sudah dirotasi dipakai lagi → kemungkinan dicuri. Cabut semua sesi user ini.
      await this.revokeAllForUser(record.userId, now);
      throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    }
    if (!record.user.isActive) {
      await this.revokeAllForUser(record.userId, now);
      throw new AppException(ErrorCode.UNAUTHORIZED, ACCOUNT_INACTIVE);
    }
    // Hak akses sudah dicabut (jadi karyawan tanpa login): sesi lama tidak boleh diperpanjang.
    if (!isLoginUser(record.user)) {
      await this.revokeAllForUser(record.userId, now);
      throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    }

    const authUser = this.authUser(record.user);
    const tokens = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.refreshToken.updateMany({
        where: { id: record.id, revokedAt: null },
        data: { revokedAt: now },
      });
      // Request paralel dengan token yang sama: hanya satu yang boleh menang.
      if (count === 0) throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
      return this.issueTokens(tx, authUser);
    });
    return { user: authUser, ...tokens };
  }

  /** Cabut refresh token milik sesi ini. Aman dipanggil tanpa token. */
  async logout(refreshToken: string | undefined, now = new Date()): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: now },
    });
  }

  /** Dipakai saat akun dinonaktifkan (S2-12) dan saat deteksi pemakaian ulang refresh token. */
  async revokeAllForUser(userId: string, now = new Date()): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  /**
   * Validasi access token untuk JwtAuthGuard. Data user diambil ulang dari DB agar
   * penonaktifan akun & perubahan role berlaku seketika, tidak menunggu token kedaluwarsa.
   */
  async verifyAccessToken(accessToken: string): Promise<AuthUser> {
    let payload: AccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessPayload>(accessToken, {
        secret: this.config.accessSecret,
      });
    } catch {
      throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    }
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive || !isLoginUser(user)) {
      throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    }
    return this.authUser(user);
  }

  private async requireUser(userId: string): Promise<LoginUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || !isLoginUser(user)) throw new AppException(ErrorCode.UNAUTHORIZED, SESSION_EXPIRED);
    return user;
  }

  private decrypt(stored: string): string {
    try {
      return decryptSecret(stored, this.totpKey);
    } catch {
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        'Secret 2FA tidak bisa dibaca (kunci enkripsi berubah). Minta admin mereset 2FA akun ini.',
      );
    }
  }

  /** Cocokkan kode TOTP / pemulihan. Mengembalikan perubahan DB untuk "menghabiskan" kode, atau null. */
  private matchMfaCode(user: User, code: string, now: Date): Prisma.UserUpdateInput | null {
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) {
      const step = verifyTotp(this.decrypt(user.totpSecret!), trimmed, now, user.totpLastStep);
      return step === null ? null : { totpLastStep: step };
    }
    const hash = hashRecoveryCode(trimmed);
    if (!user.totpRecoveryCodes.includes(hash)) return null;
    return { totpRecoveryCodes: user.totpRecoveryCodes.filter((h) => h !== hash) };
  }

  /** Catat kegagalan (password/kode), kunci 15 menit setelah 5 kali, lalu lempar error. */
  private async registerFailure(user: User, now: Date, code: ErrorCode, message: string): Promise<never> {
    const { failedLoginCount } = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
    });
    if (failedLoginCount >= MAX_FAILED_LOGINS) {
      const lockedUntil = new Date(now.getTime() + LOCKOUT_MS);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil },
      });
      throw this.lockedError(lockedUntil);
    }
    throw new AppException(code, message);
  }

  private async issueTokens(db: Db, user: AuthUser): Promise<IssuedTokens> {
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, outletId: user.outletId } satisfies AccessPayload,
      { secret: this.config.accessSecret, expiresIn: this.config.accessExpiresIn },
    );
    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, jti: randomUUID() } satisfies RefreshPayload,
      { secret: this.config.refreshSecret, expiresIn: this.config.refreshExpiresIn },
    );
    const accessExpiresAt = this.expiryOf(accessToken);
    const refreshExpiresAt = this.expiryOf(refreshToken);

    await db.refreshToken.create({
      data: { userId: user.id, tokenHash: hashToken(refreshToken), expiresAt: refreshExpiresAt },
    });

    return {
      accessToken,
      accessExpiresAt,
      refreshToken,
      refreshExpiresAt,
      csrfToken: randomBytes(32).toString('base64url'),
    };
  }

  private expiryOf(token: string): Date {
    const { exp } = this.jwt.decode<{ exp: number }>(token);
    return new Date(exp * 1000);
  }

  private lockedError(lockedUntil: Date) {
    return new AppException(
      ErrorCode.ACCOUNT_LOCKED,
      'Akun terkunci karena terlalu banyak percobaan. Coba lagi dalam 15 menit.',
      { lockedUntil: lockedUntil.toISOString() },
    );
  }
}
