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

  it('menghitung keterlambatan otomatis sesuai jadwal shift & toleransi menit (WIB)', async () => {
    prisma.staffAttendance.create.mockImplementation(async ({ data }: any) => ({
      id: 'att-late',
      ...data,
      clockOutAt: null,
      user: { name: 'Kasir 1', role: 'CASHIER' },
    }));

    // Shift Pagi mulai 10:00 WIB (toleransi 10 mnt). 10:25 WIB = 03:25 UTC → terlambat 25 menit.
    const lateRes = await service.clock(
      outletId,
      { userId, pin: '1234', action: 'IN', shiftId: 'pagi' },
      new Date('2026-12-18T03:25:00Z'),
    );
    expect(lateRes.status).toBe('LATE');
    expect(lateRes.lateMinutes).toBe(25);
    expect(lateRes.shiftName).toBe('Shift Pagi');

    // 10:05 WIB = 03:05 UTC (masih dalam toleransi 10 mnt) → tepat waktu.
    const onTimeRes = await service.clock(
      outletId,
      { userId, pin: '1234', action: 'IN', shiftId: 'pagi' },
      new Date('2026-12-18T03:05:00Z'),
    );
    expect(onTimeRes.status).toBe('PRESENT');
    expect(onTimeRes.lateMinutes).toBe(0);
  });

  it('mencatat izin/cuti manual dan mengoreksi jam absensi dengan audit admin', async () => {
    const admin = { id: 'admin-1', outletId, name: 'Owner Matwona', email: 'owner@matwona.com', role: 'ADMIN' as const };
    prisma.staffAttendance.create.mockImplementation(async ({ data }: any) => ({
      id: 'att-permit',
      ...data,
      user: { name: 'Kasir 1', role: 'CASHIER' },
    }));

    const permit = await service.createManual(outletId, admin, {
      userId,
      attendanceDate: '2026-12-18',
      status: 'SICK',
      note: 'Demam, ada surat dokter',
    });
    expect(permit.status).toBe('SICK');
    expect(permit.workMinutes).toBe(0);
    expect(permit.editedByName).toBe('Owner Matwona');

    prisma.staffAttendance.findFirst.mockResolvedValueOnce({
      id: 'att-1',
      userId,
      staffNameSnapshot: 'Kasir 1',
      staffRoleSnapshot: 'CASHIER',
      attendanceDate: '2026-12-18',
      status: 'PRESENT',
      shiftName: 'Shift Pagi',
      scheduledStart: '10:00',
      scheduledEnd: '16:00',
      lateMinutes: 0,
      clockInAt: new Date('2026-12-18T03:00:00Z'),
      clockOutAt: null,
      note: null,
      user: { name: 'Kasir 1', role: 'CASHIER' },
    });
    prisma.staffAttendance.update.mockImplementationOnce(async ({ data }: any) => ({
      id: 'att-1',
      userId,
      staffNameSnapshot: 'Kasir 1',
      staffRoleSnapshot: 'CASHIER',
      ...data,
      user: { name: 'Kasir 1', role: 'CASHIER' },
    }));

    const corrected = await service.correctRecord(outletId, 'att-1', admin, {
      clockOutAt: '2026-12-18T16:30:00+07:00',
      editReason: 'Lupa absen pulang saat tutup',
    });
    expect(corrected.workMinutes).toBe(390);
    expect(corrected.editReason).toBe('Lupa absen pulang saat tutup');
    expect(corrected.editedByName).toBe('Owner Matwona');
  });

  it('menghitung rekap bulanan, estimasi gaji, menjaga arsip staf terhapus, dan ekspor CSV aman', async () => {
    prisma.user.findMany.mockResolvedValueOnce([
      {
        id: userId,
        name: 'Kasir 1',
        role: 'CASHIER',
        defaultShiftId: 'pagi',
        hourlyRate: 15_000,
        dailyRate: 50_000,
        monthlySalary: 1_000_000,
        latePenaltyPerMin: 1_000,
      },
    ]);
    prisma.staffAttendance.findMany.mockResolvedValueOnce([
      {
        id: 'a1',
        userId,
        staffNameSnapshot: 'Kasir 1',
        staffRoleSnapshot: 'CASHIER',
        attendanceDate: '2026-12-10',
        status: 'LATE',
        shiftName: 'Shift Pagi',
        scheduledStart: '10:00',
        scheduledEnd: '16:00',
        lateMinutes: 20,
        clockInAt: new Date('2026-12-10T03:20:00Z'),
        clockOutAt: new Date('2026-12-10T09:20:00Z'), // 6 jam = 360 mnt
        note: '=SUM(A1:A2)',
        user: { name: 'Kasir 1', role: 'CASHIER' },
      },
      {
        id: 'a2',
        userId: null, // Akun staf sudah dihapus, snapshot tetap utuh
        staffNameSnapshot: 'Eks Kasir',
        staffRoleSnapshot: 'CASHIER',
        attendanceDate: '2026-12-11',
        status: 'PRESENT',
        shiftName: 'Shift Sore',
        scheduledStart: '15:00',
        scheduledEnd: '21:30',
        lateMinutes: 0,
        clockInAt: new Date('2026-12-11T08:00:00Z'),
        clockOutAt: new Date('2026-12-11T14:00:00Z'), // 6 jam
        note: null,
        user: null,
      },
    ]);

    const summary = await service.getSummary(outletId, { month: '2026-12' });
    expect(summary.rows).toHaveLength(2);
    const kasirRow = summary.rows.find((r) => r.userId === userId)!;
    // base = 1_000_000 + 50_000*1 + 15_000*6 = 1_140_000; pot = 20*1_000 = 20_000; net = 1_120_000
    expect(kasirRow.estimatedBasePay).toBe(1_140_000);
    expect(kasirRow.lateDeduction).toBe(20_000);
    expect(kasirRow.estimatedNetPay).toBe(1_120_000);

    const deletedRow = summary.rows.find((r) => r.isDeletedUser)!;
    expect(deletedRow.userName).toBe('Eks Kasir');
    expect(deletedRow.presentDays).toBe(1);

    // Ekspor CSV log memastikan BOM + formula injection dinetralkan
    prisma.staffAttendance.findMany.mockResolvedValueOnce([
      {
        id: 'a1',
        userId,
        staffNameSnapshot: 'Kasir 1',
        staffRoleSnapshot: 'CASHIER',
        attendanceDate: '2026-12-10',
        status: 'LATE',
        shiftName: 'Shift Pagi',
        scheduledStart: '10:00',
        scheduledEnd: '16:00',
        lateMinutes: 20,
        clockInAt: new Date('2026-12-10T03:20:00Z'),
        clockOutAt: new Date('2026-12-10T09:20:00Z'),
        note: '=SUM(A1:A2)',
        user: { name: 'Kasir 1', role: 'CASHIER' },
      },
    ]);
    const csv = await service.exportCsv(outletId, { type: 'logs', from: '2026-12-01', to: '2026-12-31' });
    expect(csv.content.startsWith('\uFEFF')).toBe(true);
    expect(csv.content).toContain("'=SUM(A1:A2)");
  });
});
