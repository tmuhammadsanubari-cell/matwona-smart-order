/* eslint-disable @typescript-eslint/no-explicit-any */
import bcrypt from 'bcrypt';
import { ErrorCode } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppException } from '../../common/app.exception.js';
import { AttendanceService, PIN_MAX_FAILED_ATTEMPTS, pinRateLimitKey } from './attendance.service.js';

describe('AttendanceService (Absensi Staf PIN)', () => {
  const outletId = '11111111-1111-1111-1111-111111111111';
  const userId = '22222222-2222-2222-2222-222222222222';
  let service: AttendanceService;
  let prisma: any;
  let rateLimit: any;
  let failCounts: Map<string, number>;

  beforeEach(async () => {
    failCounts = new Map();
    rateLimit = {
      getCount: vi.fn(async (key: string) => failCounts.get(key) ?? 0),
      hit: vi.fn(async (key: string, limit: number) => {
        const next = (failCounts.get(key) ?? 0) + 1;
        failCounts.set(key, next);
        return next <= limit;
      }),
      reset: vi.fn(async (key: string) => {
        failCounts.delete(key);
      }),
    };
    const pinHash = await bcrypt.hash('1234', 4);
    prisma = {
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: userId, name: 'Kasir 1', role: 'CASHIER', pinHash },
        ]),
        findFirst: vi.fn().mockResolvedValue({
          id: userId,
          name: 'Kasir 1',
          role: 'CASHIER',
          pinHash,
        }),
      },
      staffAttendance: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: any) => ({
          id: 'att-1',
          userId: data.userId,
          clockInAt: new Date(),
          clockOutAt: null,
          note: data.note,
          user: { name: 'Kasir 1', role: 'CASHIER' },
        })),
        update: vi.fn(async ({ data }: any) => ({
          id: 'att-1',
          userId,
          clockInAt: new Date(Date.now() - 3600_000),
          clockOutAt: data.clockOutAt,
          note: data.note ?? null,
          user: { name: 'Kasir 1', role: 'CASHIER' },
        })),
      },
      $transaction: vi.fn(async (fn: any) => fn(prisma)),
    };
    service = new AttendanceService(prisma, rateLimit);
  });

  it('menolak PIN yang salah', async () => {
    await expect(
      service.clock(outletId, { userId, pin: '9999', action: 'IN' }),
    ).rejects.toThrow(AppException);
  });

  it('mencatat absen masuk ketika PIN benar', async () => {
    const res = await service.clock(outletId, { userId, pin: '1234', action: 'IN', note: 'Shift pagi' });
    expect(res.userName).toBe('Kasir 1');
    expect(res.clockOutAt).toBeNull();
    expect(prisma.staffAttendance.create).toHaveBeenCalledTimes(1);
  });

  it('mencegah absen masuk ganda sebelum absen pulang', async () => {
    prisma.staffAttendance.findFirst.mockResolvedValue({ id: 'att-open', clockOutAt: null });
    await expect(
      service.clock(outletId, { userId, pin: '1234', action: 'IN' }),
    ).rejects.toThrow(/sudah melakukan absen masuk/);
  });

  it('mencatat absen pulang pada shift aktif', async () => {
    prisma.staffAttendance.findFirst.mockResolvedValue({ id: 'att-open', clockOutAt: null });
    const res = await service.clock(outletId, { userId, pin: '1234', action: 'OUT' });
    expect(res.clockOutAt).toBeTruthy();
    expect(prisma.staffAttendance.update).toHaveBeenCalledTimes(1);
  });

  it('mengunci percobaan PIN setelah 5× gagal berturut-turut dan menolak walau PIN benar (QA #108, S3-25)', async () => {
    for (let i = 0; i < PIN_MAX_FAILED_ATTEMPTS; i++) {
      await expect(
        service.clock(outletId, { userId, pin: '9999', action: 'IN' }),
      ).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });
    }

    await expect(
      service.clock(outletId, { userId, pin: '1234', action: 'IN' }),
    ).rejects.toMatchObject({ code: ErrorCode.RATE_LIMITED });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('mereset penghitung gagal PIN saat login PIN berhasil', async () => {
    await expect(
      service.clock(outletId, { userId, pin: '9999', action: 'IN' }),
    ).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });
    expect(failCounts.get(pinRateLimitKey(outletId, userId))).toBe(1);

    await service.clock(outletId, { userId, pin: '1234', action: 'IN' });
    expect(rateLimit.reset).toHaveBeenCalledWith(pinRateLimitKey(outletId, userId));
    expect(failCounts.get(pinRateLimitKey(outletId, userId))).toBeUndefined();
  });

  it('menerjemahkan pelanggaran partial unique index (P2002) saat double clock-in paralel menjadi VALIDATION_ERROR', async () => {
    prisma.staffAttendance.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    await expect(
      service.clock(outletId, { userId, pin: '1234', action: 'IN' }),
    ).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_ERROR,
      message: expect.stringMatching(/sudah melakukan absen masuk/),
    });
  });

  describe('Karyawan tanpa login & jabatan (FR-021, S3-32)', () => {
    const dapurId = '33333333-3333-3333-3333-333333333333';

    it('staff-options memuat karyawan tanpa login beserta jabatannya', async () => {
      const pinHash = await bcrypt.hash('4321', 4);
      prisma.user.findMany.mockResolvedValue([
        { id: userId, name: 'Kasir 1', role: 'CASHIER', position: { name: 'Kasir' }, pinHash },
        { id: dapurId, name: 'Budi', role: null, position: { name: 'Dapur' }, pinHash },
      ]);
      prisma.staffAttendance.findMany.mockResolvedValue([{ userId: dapurId, clockInAt: new Date('2026-12-18T01:00:00Z') }]);

      const options = await service.listStaffOptions(outletId);

      expect(options).toEqual([
        expect.objectContaining({ id: userId, role: 'CASHIER', positionName: 'Kasir', clockedIn: false }),
        expect.objectContaining({
          id: dapurId,
          role: null,
          positionName: 'Dapur',
          hasPin: true,
          clockedIn: true,
          lastClockInAt: '2026-12-18T01:00:00.000Z',
        }),
      ]);
    });

    it('karyawan tanpa login (jabatan Dapur) bisa absen masuk dan pulang dengan PIN', async () => {
      const pinHash = await bcrypt.hash('4321', 4);
      prisma.user.findFirst.mockResolvedValue({ id: dapurId, name: 'Budi', pinHash });
      prisma.staffAttendance.create.mockImplementation(async ({ data }: any) => ({
        id: 'att-2',
        userId: data.userId,
        clockInAt: new Date(),
        clockOutAt: null,
        note: null,
        user: { name: 'Budi', role: null, position: { name: 'Dapur' } },
      }));

      const masuk = await service.clock(outletId, { userId: dapurId, pin: '4321', action: 'IN' });

      expect(masuk).toMatchObject({ userName: 'Budi', userRole: null, userPositionName: 'Dapur', clockOutAt: null });
      // Query tidak lagi mensyaratkan role, jadi akun tanpa login tidak tersaring.
      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ id: dapurId, outletId, isActive: true });
    });

    it('rekap absensi memuat jabatan, bukan hanya role', async () => {
      prisma.staffAttendance.findMany.mockResolvedValue([
        {
          id: 'att-3',
          userId: dapurId,
          clockInAt: new Date('2026-12-18T01:00:00Z'),
          clockOutAt: new Date('2026-12-18T09:00:00Z'),
          note: 'Shift pagi',
          user: { name: 'Budi', role: null, position: { name: 'Dapur' } },
        },
      ]);

      const [row] = await service.listLogs(outletId, '2026-12-18', '2026-12-18');

      expect(row).toMatchObject({ userName: 'Budi', userRole: null, userPositionName: 'Dapur', note: 'Shift pagi' });
    });

    it('menolak karyawan tanpa PIN walau tanpa login', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: dapurId, name: 'Budi', pinHash: null });
      await expect(service.clock(outletId, { userId: dapurId, pin: '1234', action: 'IN' })).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
      });
    });
  });
});
