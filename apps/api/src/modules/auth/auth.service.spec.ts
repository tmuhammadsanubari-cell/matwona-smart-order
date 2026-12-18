import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcrypt';
import { ErrorCode } from 'shared';
import { AppException } from '../../common/app.exception.js';
import type { RefreshToken, User } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { AuthConfig, LOCKOUT_MS } from './auth.config.js';
import { AuthService, hashToken, isMfaOutcome } from './auth.service.js';
import type { AuthResult, LoginUser } from './auth.service.js';
import { totpAt, TOTP_PERIOD_SECONDS } from './totp.js';

const config: AuthConfig = {
  accessSecret: 'test-access-secret',
  accessExpiresIn: '15m',
  refreshSecret: 'test-refresh-secret',
  refreshExpiresIn: '7d',
  bcryptCost: 4,
  cookieSecure: false,
};

type Where = Record<string, unknown>;
const matches = (row: object, where: Where) =>
  Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v);

/** Prisma tiruan in-memory, cukup untuk query yang dipakai AuthService. */
function createFakePrisma(users: User[]) {
  const tokens: RefreshToken[] = [];
  const fake = {
    tokens,
    user: {
      findUnique: async ({ where }: { where: Where }) => users.find((u) => matches(u, where)) ?? null,
      update: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        const user = users.find((u) => matches(u, where))!;
        for (const [k, v] of Object.entries(data)) {
          const current = (user as unknown as Record<string, unknown>)[k];
          (user as unknown as Record<string, unknown>)[k] =
            v && typeof v === 'object' && 'increment' in v
              ? (current as number) + (v.increment as number)
              : v;
        }
        return user;
      },
    },
    refreshToken: {
      findUnique: async ({ where }: { where: Where }) => {
        const token = tokens.find((t) => matches(t, where));
        return token ? { ...token, user: users.find((u) => u.id === token.userId)! } : null;
      },
      create: async ({ data }: { data: Pick<RefreshToken, 'userId' | 'tokenHash' | 'expiresAt'> }) => {
        const token = { id: `rt-${tokens.length + 1}`, revokedAt: null, createdAt: new Date(), ...data };
        tokens.push(token);
        return token;
      },
      updateMany: async ({ where, data }: { where: Where; data: Partial<RefreshToken> }) => {
        const hits = tokens.filter((t) => matches(t, where));
        hits.forEach((t) => Object.assign(t, data));
        return { count: hits.length };
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fake),
  };
  return fake;
}

const PASSWORD = 'Kasir123!';
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, config.bcryptCost);
});

function makeUser(overrides: Partial<User> = {}): LoginUser {
  return {
    id: 'user-1',
    outletId: 'outlet-1',
    name: 'Kasir 1',
    email: 'kasir@matwona.local',
    passwordHash,
    pinHash: null,
    role: 'CASHIER',
    positionId: null,
    isActive: true,
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: null,
    mustChangePassword: false,
    totpSecret: null,
    totpEnabled: false,
    totpLastStep: null,
    totpRecoveryCodes: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as LoginUser;
}

function setup(user = makeUser(), extra: Partial<AuthConfig> = {}) {
  const prisma = createFakePrisma([user]);
  const service = new AuthService(prisma as unknown as PrismaService, new JwtService(), { ...config, ...extra });
  return { prisma, service, user };
}

/** Login tanpa 2FA → hasil sesi; gagal bila ternyata diminta 2FA. */
async function loginOk(service: AuthService, input: { email: string; password: string }, now?: Date): Promise<AuthResult> {
  const result = await service.login(input, now);
  if (isMfaOutcome(result)) throw new Error('tidak mengharapkan tantangan 2FA');
  return result;
}

async function expectAppError(promise: Promise<unknown>, code: ErrorCode) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppException);
  expect((error as AppException).code).toBe(code);
  return error as AppException;
}

describe('AuthService.login', () => {
  it('login sukses mengembalikan user, token, dan menyimpan hash refresh token', async () => {
    const { service, prisma, user } = setup(makeUser({ failedLoginCount: 2 }));
    const result = await loginOk(service, { email: 'KASIR@matwona.local', password: PASSWORD });

    expect(result.user).toEqual({
      id: 'user-1',
      outletId: 'outlet-1',
      name: 'Kasir 1',
      email: 'kasir@matwona.local',
      role: 'CASHIER',
      hasPin: false,
      mustChangePassword: false,
      emailChangeRequired: false,
      mfaEnabled: false,
      mfaSetupRequired: false,
    });
    expect(result.csrfToken.length).toBeGreaterThan(20);
    expect(prisma.tokens).toHaveLength(1);
    expect(prisma.tokens[0]!.tokenHash).toBe(hashToken(result.refreshToken));
    expect(prisma.tokens[0]!.tokenHash).not.toBe(result.refreshToken);
    expect(user.failedLoginCount).toBe(0);
    expect(user.lastLoginAt).toBeInstanceOf(Date);
  });

  it('access token berlaku 15 menit, refresh token 7 hari (NFR-006)', async () => {
    const { service } = setup();
    const before = Date.now();
    const result = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    const minutes = (d: Date) => Math.round((d.getTime() - before) / 60_000);
    expect(minutes(result.accessExpiresAt)).toBe(15);
    expect(minutes(result.refreshExpiresAt)).toBe(7 * 24 * 60);
  });

  it('email tidak terdaftar → UNAUTHORIZED dengan pesan umum', async () => {
    const { service } = setup();
    const error = await expectAppError(
      loginOk(service, { email: 'tidakada@matwona.local', password: PASSWORD }),
      ErrorCode.UNAUTHORIZED,
    );
    expect(error.message).toBe('Email atau password salah.');
  });

  it('gagal 5 kali berturut-turut mengunci akun selama 15 menit (FR-009)', async () => {
    const { service, user } = setup();
    const now = new Date('2026-10-30T05:00:00Z');
    const wrong = { email: user.email, password: 'salah-password' };

    for (let i = 1; i <= 4; i++) {
      await expectAppError(loginOk(service, wrong, now), ErrorCode.UNAUTHORIZED);
      expect(user.failedLoginCount).toBe(i);
    }
    await expectAppError(loginOk(service, wrong, now), ErrorCode.ACCOUNT_LOCKED);
    expect(user.lockedUntil).toEqual(new Date(now.getTime() + LOCKOUT_MS));

    // Selama terkunci, password benar pun ditolak.
    const during = new Date(now.getTime() + LOCKOUT_MS - 1000);
    await expectAppError(loginOk(service, { ...wrong, password: PASSWORD }, during), ErrorCode.ACCOUNT_LOCKED);

    // Setelah 15 menit bisa login lagi dan penghitung direset.
    const after = new Date(now.getTime() + LOCKOUT_MS + 1000);
    await expect(loginOk(service, { ...wrong, password: PASSWORD }, after)).resolves.toBeDefined();
    expect(user.lockedUntil).toBeNull();
    expect(user.failedLoginCount).toBe(0);
  });

  it('login sukses mereset penghitung gagal sehingga kegagalan tidak harus berturut-turut dihitung', async () => {
    const { service, user } = setup(makeUser({ failedLoginCount: 4 }));
    await loginOk(service, { email: user.email, password: PASSWORD });
    await expectAppError(
      loginOk(service, { email: user.email, password: 'salah-password' }),
      ErrorCode.UNAUTHORIZED,
    );
    expect(user.failedLoginCount).toBe(1);
  });

  it('akun nonaktif tidak bisa login dan refresh token-nya dicabut (FR-009)', async () => {
    const { service, prisma, user } = setup();
    await loginOk(service, { email: user.email, password: PASSWORD });
    user.isActive = false;

    const error = await expectAppError(
      loginOk(service, { email: user.email, password: PASSWORD }),
      ErrorCode.UNAUTHORIZED,
    );
    expect(error.message).toContain('dinonaktifkan');
    expect(prisma.tokens.every((t) => t.revokedAt !== null)).toBe(true);
  });
});

describe('AuthService.refresh', () => {
  it('merotasi refresh token: token lama dicabut, token baru disimpan', async () => {
    const { service, prisma } = setup();
    const first = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    const second = await service.refresh(first.refreshToken);

    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(prisma.tokens).toHaveLength(2);
    expect(prisma.tokens[0]!.revokedAt).not.toBeNull();
    expect(prisma.tokens[1]!.revokedAt).toBeNull();
  });

  it('memakai ulang refresh token lama mencabut semua sesi user', async () => {
    const { service, prisma } = setup();
    const first = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    const second = await service.refresh(first.refreshToken);

    await expectAppError(service.refresh(first.refreshToken), ErrorCode.UNAUTHORIZED);
    expect(prisma.tokens.every((t) => t.revokedAt !== null)).toBe(true);
    await expectAppError(service.refresh(second.refreshToken), ErrorCode.UNAUTHORIZED);
  });

  it('akun nonaktif tidak bisa refresh dan token-nya dicabut (FR-009)', async () => {
    const { service, prisma, user } = setup();
    const session = await loginOk(service, { email: user.email, password: PASSWORD });
    user.isActive = false;

    await expectAppError(service.refresh(session.refreshToken), ErrorCode.UNAUTHORIZED);
    expect(prisma.tokens[0]!.revokedAt).not.toBeNull();
  });

  it('menolak token kosong, palsu, atau yang ditandatangani dengan secret access', async () => {
    const { service } = setup();
    const session = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    await expectAppError(service.refresh(undefined), ErrorCode.UNAUTHORIZED);
    await expectAppError(service.refresh('bukan-jwt'), ErrorCode.UNAUTHORIZED);
    await expectAppError(service.refresh(session.accessToken), ErrorCode.UNAUTHORIZED);
  });
});

describe('AuthService.logout', () => {
  it('mencabut refresh token sesi ini sehingga tidak bisa dipakai refresh (FR-009)', async () => {
    const { service, prisma } = setup();
    const session = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    await service.logout(session.refreshToken);

    expect(prisma.tokens[0]!.revokedAt).not.toBeNull();
    await expectAppError(service.refresh(session.refreshToken), ErrorCode.UNAUTHORIZED);
  });

  it('aman dipanggil tanpa token', async () => {
    const { service } = setup();
    await expect(service.logout(undefined)).resolves.toBeUndefined();
  });
});

describe('AuthService.verifyAccessToken', () => {
  it('mengembalikan data user terbaru dari DB', async () => {
    const { service, user } = setup();
    const session = await loginOk(service, { email: user.email, password: PASSWORD });
    user.role = 'ADMIN';
    await expect(service.verifyAccessToken(session.accessToken)).resolves.toMatchObject({
      id: user.id,
      role: 'ADMIN',
    });
  });

  it('menolak akun yang dinonaktifkan meski access token belum kedaluwarsa', async () => {
    const { service, user } = setup();
    const session = await loginOk(service, { email: user.email, password: PASSWORD });
    user.isActive = false;
    await expectAppError(service.verifyAccessToken(session.accessToken), ErrorCode.UNAUTHORIZED);
  });

  it('menolak refresh token yang dipakai sebagai access token', async () => {
    const { service } = setup();
    const session = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    await expectAppError(service.verifyAccessToken(session.refreshToken), ErrorCode.UNAUTHORIZED);
  });
});

describe('Keamanan akun (mode produksi)', () => {
  const enforced = { enforceAccountSecurity: true } satisfies Partial<AuthConfig>;

  it('login dengan password default menandai wajib ganti password', async () => {
    const { service, user } = setup(makeUser(), enforced);
    const result = await loginOk(service, { email: user.email, password: PASSWORD });
    expect(user.mustChangePassword).toBe(true);
    expect(result.user.mustChangePassword).toBe(true);
    expect(result.user.emailChangeRequired).toBe(true);
    expect(result.user.mfaSetupRequired).toBe(false); // kasir tidak wajib 2FA
  });

  it('admin tanpa 2FA wajib setup 2FA; di mode dev tidak', async () => {
    const admin = () => makeUser({ role: 'ADMIN', email: 'owner@matwona.com' });
    const prod = setup(admin(), enforced);
    expect((await loginOk(prod.service, { email: 'owner@matwona.com', password: PASSWORD })).user.mfaSetupRequired).toBe(true);
    const dev = setup(admin());
    expect((await loginOk(dev.service, { email: 'owner@matwona.com', password: PASSWORD })).user.mfaSetupRequired).toBe(false);
  });

  it('updateCredentials mengganti password+email, menghapus flag, dan mencabut sesi lama', async () => {
    const { service, user, prisma } = setup(makeUser(), enforced);
    const first = await loginOk(service, { email: user.email, password: PASSWORD });
    const result = await service.updateCredentials(user.id, {
      currentPassword: PASSWORD,
      newPassword: 'PasswordBaru2026',
      email: 'kasir.satu@matwona.com',
    });
    expect(result.user).toMatchObject({ email: 'kasir.satu@matwona.com', mustChangePassword: false, emailChangeRequired: false });
    expect(await bcrypt.compare('PasswordBaru2026', user.passwordHash)).toBe(true);
    expect(prisma.tokens.find((t) => t.tokenHash === hashToken(first.refreshToken))!.revokedAt).not.toBeNull();
  });

  it('updateCredentials menolak password saat ini yang salah dan email placeholder', async () => {
    const { service, user } = setup(makeUser({ mustChangePassword: true }), enforced);
    await expectAppError(
      service.updateCredentials(user.id, { currentPassword: 'salah', newPassword: 'PasswordBaru2026' }),
      ErrorCode.VALIDATION_ERROR,
    );
    const err = await expectAppError(
      service.updateCredentials(user.id, { currentPassword: PASSWORD, newPassword: 'PasswordBaru2026', email: 'x@toko.local' }),
      ErrorCode.VALIDATION_ERROR,
    );
    expect(err.message).toContain('email asli');
  });

  it('PIN default 1234 wajib diganti saat setup akun', async () => {
    const pinHash = await bcrypt.hash('1234', 4);
    const { service, user } = setup(makeUser({ mustChangePassword: true, pinHash, email: 'k@matwona.com' }), enforced);
    const err = await expectAppError(
      service.updateCredentials(user.id, { currentPassword: PASSWORD, newPassword: 'PasswordBaru2026' }),
      ErrorCode.VALIDATION_ERROR,
    );
    expect(err.message).toContain('PIN');
    await service.updateCredentials(user.id, { currentPassword: PASSWORD, newPassword: 'PasswordBaru2026', pin: '8264' });
    expect(await bcrypt.compare('8264', user.pinHash!)).toBe(true);
  });
});

describe('2FA TOTP', () => {
  const t0 = new Date('2026-12-14T10:00:00Z');
  const later = (steps: number) => new Date(t0.getTime() + steps * TOTP_PERIOD_SECONDS * 1000);

  async function enrolled() {
    const ctx = setup(makeUser({ role: 'ADMIN', email: 'owner@matwona.com' }), { enforceAccountSecurity: true });
    const { secret } = await ctx.service.setupMfa(ctx.user.id);
    const { recoveryCodes } = await ctx.service.enableMfa(ctx.user.id, totpAt(secret, t0), t0);
    return { ...ctx, secret, recoveryCodes };
  }

  it('setup menyimpan secret terenkripsi dan enable butuh kode yang benar', async () => {
    const { service, user } = setup(makeUser({ role: 'ADMIN' }));
    const dto = await service.setupMfa(user.id);
    expect(dto.otpauthUrl).toContain('otpauth://totp/');
    expect(dto.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(user.totpSecret).not.toContain(dto.secret);
    await expectAppError(service.enableMfa(user.id, '000000', t0), ErrorCode.VALIDATION_ERROR);
    const { recoveryCodes } = await service.enableMfa(user.id, totpAt(dto.secret, t0), t0);
    expect(recoveryCodes).toHaveLength(8);
    expect(user.totpEnabled).toBe(true);
  });

  it('login akun ber-2FA mengembalikan tantangan tanpa token, lalu loginMfa menerbitkan sesi', async () => {
    const { service, user, secret, prisma } = await enrolled();
    const challenge = await service.login({ email: user.email, password: PASSWORD }, later(2));
    expect(isMfaOutcome(challenge)).toBe(true);
    expect(prisma.tokens).toHaveLength(0);
    if (!isMfaOutcome(challenge)) return;

    const session = await service.loginMfa({ mfaToken: challenge.mfaToken, code: totpAt(secret, later(2)) }, later(2));
    expect(session.user).toMatchObject({ mfaEnabled: true, mfaSetupRequired: false });
    expect(prisma.tokens).toHaveLength(1);
  });

  it('kode TOTP yang sama tidak bisa dipakai ulang (anti-replay)', async () => {
    const { service, user, secret } = await enrolled();
    const now = later(4);
    const code = totpAt(secret, now);
    const c1 = await service.login({ email: user.email, password: PASSWORD }, now);
    if (!isMfaOutcome(c1)) throw new Error('harus 2FA');
    await service.loginMfa({ mfaToken: c1.mfaToken, code }, now);
    const c2 = await service.login({ email: user.email, password: PASSWORD }, now);
    if (!isMfaOutcome(c2)) throw new Error('harus 2FA');
    await expectAppError(service.loginMfa({ mfaToken: c2.mfaToken, code }, now), ErrorCode.INVALID_MFA_CODE);
  });

  it('kode pemulihan bisa dipakai sekali', async () => {
    const { service, user, recoveryCodes } = await enrolled();
    const c1 = await service.login({ email: user.email, password: PASSWORD }, later(1));
    if (!isMfaOutcome(c1)) throw new Error('harus 2FA');
    await service.loginMfa({ mfaToken: c1.mfaToken, code: recoveryCodes[0]! }, later(1));
    expect(user.totpRecoveryCodes).toHaveLength(7);
    await expectAppError(service.loginMfa({ mfaToken: c1.mfaToken, code: recoveryCodes[0]! }, later(1)), ErrorCode.INVALID_MFA_CODE);
  });

  it('5 kode salah mengunci akun', async () => {
    const { service, user } = await enrolled();
    const c = await service.login({ email: user.email, password: PASSWORD }, later(1));
    if (!isMfaOutcome(c)) throw new Error('harus 2FA');
    for (let i = 0; i < 4; i++) {
      await expectAppError(service.loginMfa({ mfaToken: c.mfaToken, code: '111111' }, later(1)), ErrorCode.INVALID_MFA_CODE);
    }
    await expectAppError(service.loginMfa({ mfaToken: c.mfaToken, code: '111111' }, later(1)), ErrorCode.ACCOUNT_LOCKED);
  });

  it('token tantangan 2FA tidak bisa dipakai sebagai access token', async () => {
    const { service, user } = await enrolled();
    const c = await service.login({ email: user.email, password: PASSWORD }, later(1));
    if (!isMfaOutcome(c)) throw new Error('harus 2FA');
    await expectAppError(service.verifyAccessToken(c.mfaToken), ErrorCode.UNAUTHORIZED);
  });

  it('admin tidak boleh mematikan 2FA di mode produksi', async () => {
    const { service, user, secret } = await enrolled();
    await expectAppError(
      service.disableMfa(user.id, { password: PASSWORD, code: totpAt(secret, later(3)) }, later(3)),
      ErrorCode.FORBIDDEN,
    );
  });
});

describe('Karyawan tanpa login (FR-021, S3-32)', () => {
  /** Meniru hasil pencabutan hak akses: email, password, role dikosongkan. */
  const demote = (user: User) => Object.assign(user, { email: null, passwordHash: null, role: null });

  it('login ditolak untuk akun yang email/password-nya sudah dikosongkan, dengan pesan yang sama', async () => {
    const { service, user } = setup();
    demote(user);

    await expectAppError(service.login({ email: 'kasir@matwona.local', password: PASSWORD }), ErrorCode.UNAUTHORIZED);
  });

  it('login ditolak bila password kosong walau email masih tersisa (pertahanan berlapis)', async () => {
    const { service } = setup(makeUser({ passwordHash: null } as unknown as Partial<User>));

    const error = await expectAppError(
      service.login({ email: 'kasir@matwona.local', password: PASSWORD }),
      ErrorCode.UNAUTHORIZED,
    );
    expect(error.message).toBe('Email atau password salah.');
  });

  it('access token lama langsung tidak berlaku setelah hak akses dicabut', async () => {
    const { service, user } = setup();
    const { accessToken } = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });
    await expect(service.verifyAccessToken(accessToken)).resolves.toMatchObject({ role: 'CASHIER' });

    demote(user);

    await expectAppError(service.verifyAccessToken(accessToken), ErrorCode.UNAUTHORIZED);
  });

  it('refresh token lama ditolak dan seluruh sesinya dicabut setelah hak akses dicabut', async () => {
    const { service, prisma, user } = setup();
    const { refreshToken } = await loginOk(service, { email: 'kasir@matwona.local', password: PASSWORD });

    demote(user);

    await expectAppError(service.refresh(refreshToken), ErrorCode.UNAUTHORIZED);
    expect(prisma.tokens.every((t) => t.revokedAt !== null)).toBe(true);
  });

  it('akun tanpa login tidak bisa mengganti kredensial atau memulai 2FA', async () => {
    const { service, user } = setup();
    demote(user);

    await expectAppError(
      service.updateCredentials(user.id, { currentPassword: PASSWORD, newPassword: 'PasswordBaru2026' }),
      ErrorCode.UNAUTHORIZED,
    );
    await expectAppError(service.setupMfa(user.id), ErrorCode.UNAUTHORIZED);
  });
});
