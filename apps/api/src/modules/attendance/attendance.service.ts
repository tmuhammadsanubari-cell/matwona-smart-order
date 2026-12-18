import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';
import {
  ATTENDANCE_STATUS_LABELS,
  attendanceConfigSchema,
  DEFAULT_ATTENDANCE_CONFIG,
  ErrorCode,
} from 'shared';
import type {
  AttendanceClockInput,
  AttendanceConfigDto,
  AttendanceCorrectionInput,
  AttendanceManualInput,
  AttendanceMonthlySummaryDto,
  AttendanceStaffSummaryRow,
  AttendanceStatus,
  AuthUser,
  ShiftSchedule,
  StaffAttendanceDto,
  StaffPinOptionDto,
} from 'shared';
import { AppException } from '../../common/app.exception.js';
import { wibDate, wibDayRange } from '../../common/wib.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RateLimitService } from '../../redis/rate-limit.service.js';

/** Batas percobaan PIN absensi salah (FR-030, S3-25, NFR-006): 5× per 10 menit per staf. */
export const PIN_MAX_FAILED_ATTEMPTS = 5;
export const PIN_LOCK_WINDOW_SECONDS = 600;
export const pinRateLimitKey = (outletId: string, userId: string) => `rl:attendance:pin:${outletId}:${userId}`;

const WORKING_STATUSES: AttendanceStatus[] = ['PRESENT', 'LATE'];
const isWorkingStatus = (status: string): boolean => status === 'PRESENT' || status === 'LATE';
const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function wibMinutesOfDay(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return (hour === 24 ? 0 : hour) * 60 + minute;
}

export function computeLateMinutes(
  clockInAt: Date,
  scheduledStart: string | null | undefined,
  graceMinutes: number,
): number {
  if (!scheduledStart || !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduledStart)) return 0;
  const diff = wibMinutesOfDay(clockInAt) - hhmmToMinutes(scheduledStart);
  return diff > graceMinutes ? diff : 0;
}

export function computeWorkMinutes(status: string, clockInAt: Date, clockOutAt: Date | null): number | null {
  if (!isWorkingStatus(status)) return 0;
  if (!clockOutAt) return null;
  return Math.max(0, Math.round((clockOutAt.getTime() - clockInAt.getTime()) / 60_000));
}

function monthDateBounds(month: string): { from: string; to: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (!match) {
    throw new AppException(ErrorCode.VALIDATION_ERROR, 'Format bulan harus YYYY-MM (contoh: 2026-12).');
  }
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (monthNum < 1 || monthNum > 12) {
    throw new AppException(ErrorCode.VALIDATION_ERROR, 'Bulan tidak valid.');
  }
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  return {
    from: `${year}-${String(monthNum).padStart(2, '0')}-01`,
    to: `${year}-${String(monthNum).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = raw == null ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function formatWibClock(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

interface RawAttendanceRow {
  id: string;
  userId: string | null;
  staffNameSnapshot?: string | null;
  staffRoleSnapshot?: 'ADMIN' | 'CASHIER' | null;
  attendanceDate?: string | null;
  status?: string | null;
  shiftName?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  lateMinutes?: number | null;
  clockInAt: Date;
  clockOutAt: Date | null;
  note: string | null;
  editedByName?: string | null;
  editedAt?: Date | null;
  editReason?: string | null;
  user?: { name: string; role: 'ADMIN' | 'CASHIER' } | null;
}

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RateLimitService) private readonly rateLimit: RateLimitService,
  ) {}

  async getConfig(outletId: string): Promise<AttendanceConfigDto> {
    const outlet = this.prisma.outlet?.findUnique
      ? await this.prisma.outlet.findUnique({
          where: { id: outletId },
          select: { attendanceConfig: true },
        })
      : null;

    const parsed = attendanceConfigSchema.safeParse(outlet?.attendanceConfig);
    return parsed.success ? parsed.data : DEFAULT_ATTENDANCE_CONFIG;
  }

  async updateConfig(outletId: string, input: AttendanceConfigDto): Promise<AttendanceConfigDto> {
    const ids = input.shifts.map((s) => s.id.trim().toLowerCase());
    if (new Set(ids).size !== ids.length) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'ID setiap jadwal shift harus unik.');
    }
    const normalized: AttendanceConfigDto = {
      shifts: input.shifts.map((s) => ({
        id: s.id.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '') || 'shift',
        name: s.name.trim(),
        startTime: s.startTime.trim(),
        endTime: s.endTime.trim(),
      })),
      lateGraceMinutes: input.lateGraceMinutes,
    };
    await this.prisma.outlet.update({
      where: { id: outletId },
      data: { attendanceConfig: JSON.parse(JSON.stringify(normalized)) },
    });
    return normalized;
  }

  private pickShift(
    config: AttendanceConfigDto,
    requestedShiftId: string | undefined,
    defaultShiftId: string | null | undefined,
    now: Date,
  ): ShiftSchedule | null {
    if (config.shifts.length === 0) return null;
    if (requestedShiftId) {
      const exact = config.shifts.find((s) => s.id === requestedShiftId);
      if (exact) return exact;
    }
    if (defaultShiftId) {
      const assigned = config.shifts.find((s) => s.id === defaultShiftId);
      if (assigned) return assigned;
    }
    const nowMin = wibMinutesOfDay(now);
    let best = config.shifts[0]!;
    let bestDiff = Math.abs(nowMin - hhmmToMinutes(best.startTime));
    for (const shift of config.shifts.slice(1)) {
      const diff = Math.abs(nowMin - hhmmToMinutes(shift.startTime));
      if (diff < bestDiff) {
        best = shift;
        bestDiff = diff;
      }
    }
    return best;
  }

  async listStaffOptions(outletId: string): Promise<StaffPinOptionDto[]> {
    const [users, openShifts] = await Promise.all([
      this.prisma.user.findMany({
        where: { outletId, isActive: true },
        select: { id: true, name: true, role: true, pinHash: true, defaultShiftId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.staffAttendance.findMany({
        where: {
          outletId,
          clockOutAt: null,
          userId: { not: null },
          status: { in: WORKING_STATUSES },
        },
        select: { userId: true, clockInAt: true, shiftName: true },
        orderBy: { clockInAt: 'desc' },
      }),
    ]);

    const openByUser = new Map<string, { clockInAt: Date; shiftName: string | null }>();
    for (const s of openShifts) {
      if (s.userId && !openByUser.has(s.userId)) {
        openByUser.set(s.userId, { clockInAt: s.clockInAt, shiftName: s.shiftName ?? null });
      }
    }

    return users.map((u) => {
      const open = openByUser.get(u.id);
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        hasPin: Boolean(u.pinHash),
        defaultShiftId: u.defaultShiftId ?? null,
        clockedIn: Boolean(open),
        lastClockInAt: open?.clockInAt.toISOString() ?? null,
        activeShiftName: open?.shiftName ?? null,
      };
    });
  }

  async clock(outletId: string, input: AttendanceClockInput, now = new Date()): Promise<StaffAttendanceDto> {
    const user = await this.prisma.user.findFirst({
      where: { id: input.userId, outletId, isActive: true },
      select: { id: true, name: true, role: true, pinHash: true, defaultShiftId: true },
    });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf aktif tidak ditemukan.');
    }
    if (!user.pinHash) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'PIN absensi untuk staf ini belum diatur oleh Admin.');
    }

    const rlKey = pinRateLimitKey(outletId, user.id);
    const priorFailures = await this.rateLimit.getCount(rlKey);
    if (priorFailures >= PIN_MAX_FAILED_ATTEMPTS) {
      throw new AppException(
        ErrorCode.RATE_LIMITED,
        'Terlalu banyak percobaan PIN salah (maks. 5× dalam 10 menit). Silakan coba lagi nanti.',
      );
    }

    const ok = await bcrypt.compare(input.pin.trim(), user.pinHash);
    if (!ok) {
      const stillAllowed = await this.rateLimit.hit(rlKey, PIN_MAX_FAILED_ATTEMPTS, PIN_LOCK_WINDOW_SECONDS);
      if (!stillAllowed) {
        throw new AppException(
          ErrorCode.RATE_LIMITED,
          'Terlalu banyak percobaan PIN salah (maks. 5× dalam 10 menit). Silakan coba lagi nanti.',
        );
      }
      throw new AppException(ErrorCode.UNAUTHORIZED, 'PIN absensi salah. Silakan coba lagi.');
    }

    await this.rateLimit.reset(rlKey);
    const config = await this.getConfig(outletId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const open = await tx.staffAttendance.findFirst({
          where: {
            outletId,
            userId: user.id,
            clockOutAt: null,
            status: { in: WORKING_STATUSES },
          },
          orderBy: { clockInAt: 'desc' },
        });

        if (input.action === 'IN') {
          if (open) {
            throw new AppException(
              ErrorCode.VALIDATION_ERROR,
              `${user.name} sudah melakukan absen masuk dan belum absen pulang.`,
            );
          }

          const shift = this.pickShift(config, input.shiftId, user.defaultShiftId, now);
          const lateMinutes = computeLateMinutes(now, shift?.startTime, config.lateGraceMinutes);
          const status: AttendanceStatus = lateMinutes > 0 ? 'LATE' : 'PRESENT';

          const created = await tx.staffAttendance.create({
            data: {
              outletId,
              userId: user.id,
              staffNameSnapshot: user.name,
              staffRoleSnapshot: user.role,
              attendanceDate: wibDate(now),
              status,
              shiftName: shift?.name ?? null,
              scheduledStart: shift?.startTime ?? null,
              scheduledEnd: shift?.endTime ?? null,
              lateMinutes,
              clockInAt: now,
              note: input.note?.trim() || null,
            },
            include: { user: { select: { name: true, role: true } } },
          });
          return this.toDto(created);
        }

        if (!open) {
          throw new AppException(ErrorCode.VALIDATION_ERROR, `${user.name} belum melakukan absen masuk.`);
        }

        const updated = await tx.staffAttendance.update({
          where: { id: open.id },
          data: {
            clockOutAt: now,
            ...(input.note ? { note: input.note.trim() } : {}),
          },
          include: { user: { select: { name: true, role: true } } },
        });
        return this.toDto(updated);
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          `${user.name} sudah melakukan absen masuk dan belum absen pulang.`,
        );
      }
      throw err;
    }
  }

  /** Admin mencatat Izin, Sakit, Cuti, Alpa, atau shift manual untuk staf. */
  async createManual(outletId: string, admin: AuthUser, input: AttendanceManualInput): Promise<StaffAttendanceDto> {
    const user = await this.prisma.user.findFirst({
      where: { id: input.userId, outletId },
      select: { id: true, name: true, role: true, defaultShiftId: true },
    });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Staf tidak ditemukan.');
    }

    const config = await this.getConfig(outletId);
    const shift = input.shiftId
      ? config.shifts.find((s) => s.id === input.shiftId) ?? null
      : user.defaultShiftId
        ? config.shifts.find((s) => s.id === user.defaultShiftId) ?? null
        : null;

    const working = isWorkingStatus(input.status);
    let clockInAt: Date;
    let clockOutAt: Date | null = null;
    let lateMinutes = 0;
    let status: AttendanceStatus = input.status;

    if (working) {
      const startHhmm = input.clockInTime ?? shift?.startTime ?? '10:00';
      clockInAt = new Date(`${input.attendanceDate}T${startHhmm}:00+07:00`);
      if (input.clockOutTime) {
        clockOutAt = new Date(`${input.attendanceDate}T${input.clockOutTime}:00+07:00`);
        if (clockOutAt <= clockInAt) {
          throw new AppException(ErrorCode.VALIDATION_ERROR, 'Jam pulang harus lebih akhir daripada jam masuk.');
        }
      }
      lateMinutes = computeLateMinutes(clockInAt, shift?.startTime, config.lateGraceMinutes);
      if (status === 'PRESENT' && lateMinutes > 0) status = 'LATE';
    } else {
      clockInAt = new Date(`${input.attendanceDate}T09:00:00+07:00`);
      clockOutAt = null;
      lateMinutes = 0;
    }

    const created = await this.prisma.staffAttendance.create({
      data: {
        outletId,
        userId: user.id,
        staffNameSnapshot: user.name,
        staffRoleSnapshot: user.role,
        attendanceDate: input.attendanceDate,
        status,
        shiftName: shift?.name ?? null,
        scheduledStart: shift?.startTime ?? null,
        scheduledEnd: shift?.endTime ?? null,
        lateMinutes,
        clockInAt,
        clockOutAt,
        note: input.note?.trim() || null,
        editedByUserId: admin.id,
        editedByName: admin.name,
        editedAt: new Date(),
        editReason: working ? 'Shift dicatat manual oleh admin' : `Status ${ATTENDANCE_STATUS_LABELS[status]} dicatat admin`,
      },
      include: { user: { select: { name: true, role: true } } },
    });

    return this.toDto(created);
  }

  /** Admin mengoreksi jam masuk/pulang/status absensi dengan rekam jejak audit. */
  async correctRecord(
    outletId: string,
    attendanceId: string,
    admin: AuthUser,
    input: AttendanceCorrectionInput,
  ): Promise<StaffAttendanceDto> {
    const existing = await this.prisma.staffAttendance.findFirst({
      where: { id: attendanceId, outletId },
      include: { user: { select: { name: true, role: true } } },
    });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Catatan absensi tidak ditemukan.');
    }

    const config = await this.getConfig(outletId);
    const nextStatus = (input.status ?? existing.status ?? 'PRESENT') as AttendanceStatus;
    const nextClockIn = input.clockInAt ? new Date(input.clockInAt) : existing.clockInAt;
    const nextClockOut =
      input.clockOutAt !== undefined
        ? input.clockOutAt === null
          ? null
          : new Date(input.clockOutAt)
        : existing.clockOutAt;
    const nextScheduledStart = input.scheduledStart !== undefined ? input.scheduledStart : existing.scheduledStart;
    const nextScheduledEnd = input.scheduledEnd !== undefined ? input.scheduledEnd : existing.scheduledEnd;
    const nextShiftName = input.shiftName !== undefined ? input.shiftName : existing.shiftName;

    if (isWorkingStatus(nextStatus) && nextClockOut && nextClockOut <= nextClockIn) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Jam pulang harus lebih akhir daripada jam masuk.');
    }

    let finalStatus: AttendanceStatus = nextStatus;
    let lateMinutes = 0;
    if (isWorkingStatus(nextStatus)) {
      lateMinutes = computeLateMinutes(nextClockIn, nextScheduledStart, config.lateGraceMinutes);
      if (input.status === undefined) {
        finalStatus = lateMinutes > 0 ? 'LATE' : 'PRESENT';
      }
    }

    const updated = await this.prisma.staffAttendance.update({
      where: { id: existing.id },
      data: {
        status: finalStatus,
        attendanceDate: wibDate(nextClockIn),
        clockInAt: nextClockIn,
        clockOutAt: isWorkingStatus(finalStatus) ? nextClockOut : null,
        shiftName: nextShiftName,
        scheduledStart: nextScheduledStart,
        scheduledEnd: nextScheduledEnd,
        lateMinutes,
        ...(input.note !== undefined ? { note: input.note?.trim() || null } : {}),
        editedByUserId: admin.id,
        editedByName: admin.name,
        editedAt: new Date(),
        editReason: input.editReason.trim(),
      },
      include: { user: { select: { name: true, role: true } } },
    });

    return this.toDto(updated);
  }

  async deleteRecord(outletId: string, attendanceId: string): Promise<void> {
    const existing = await this.prisma.staffAttendance.findFirst({
      where: { id: attendanceId, outletId },
      select: { id: true },
    });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Catatan absensi tidak ditemukan.');
    }
    await this.prisma.staffAttendance.delete({ where: { id: existing.id } });
  }

  async listLogs(
    outletId: string,
    from?: string,
    to?: string,
    userId?: string,
    status?: string,
    limit = 1000,
  ): Promise<StaffAttendanceDto[]> {
    const today = wibDate(new Date());
    const defaultFrom = wibDate(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
    const range = wibDayRange(from ?? defaultFrom, to ?? today);

    const rows = await this.prisma.staffAttendance.findMany({
      where: {
        outletId,
        clockInAt: range,
        ...(userId ? { userId } : {}),
        ...(status ? { status } : {}),
      },
      include: { user: { select: { name: true, role: true } } },
      orderBy: { clockInAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => this.toDto(r));
  }

  /** Rekap bulanan / rentang tanggal: total hadir, terlambat, izin/cuti, jam kerja & estimasi gaji. */
  async getSummary(
    outletId: string,
    params: { month?: string; from?: string; to?: string; userId?: string },
  ): Promise<AttendanceMonthlySummaryDto> {
    const bounds = params.month
      ? monthDateBounds(params.month)
      : {
          from: params.from ?? wibDate(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000)),
          to: params.to ?? wibDate(new Date()),
        };
    const range = wibDayRange(bounds.from, bounds.to);

    const [users, rows] = await Promise.all([
      this.prisma.user.findMany({
        where: { outletId, ...(params.userId ? { id: params.userId } : {}) },
        select: {
          id: true,
          name: true,
          role: true,
          defaultShiftId: true,
          hourlyRate: true,
          dailyRate: true,
          monthlySalary: true,
          latePenaltyPerMin: true,
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.staffAttendance.findMany({
        where: {
          outletId,
          clockInAt: range,
          ...(params.userId ? { userId: params.userId } : {}),
        },
        include: { user: { select: { name: true, role: true } } },
        orderBy: { clockInAt: 'asc' },
      }),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const summaryMap = new Map<string, AttendanceStaffSummaryRow>();

    for (const u of users) {
      summaryMap.set(u.id, {
        key: u.id,
        userId: u.id,
        userName: u.name,
        userRole: u.role,
        isDeletedUser: false,
        defaultShiftId: u.defaultShiftId ?? null,
        presentDays: 0,
        lateDays: 0,
        permitDays: 0,
        sickDays: 0,
        leaveDays: 0,
        absentDays: 0,
        openShifts: 0,
        totalWorkMinutes: 0,
        totalLateMinutes: 0,
        hourlyRate: u.hourlyRate ?? null,
        dailyRate: u.dailyRate ?? null,
        monthlySalary: u.monthlySalary ?? null,
        latePenaltyPerMin: u.latePenaltyPerMin ?? null,
        estimatedBasePay: 0,
        lateDeduction: 0,
        estimatedNetPay: 0,
      });
    }

    for (const raw of rows) {
      const dto = this.toDto(raw);
      const key = dto.userId ?? `deleted:${dto.userName}`;
      let entry = summaryMap.get(key);
      if (!entry) {
        const u = dto.userId ? userMap.get(dto.userId) : undefined;
        entry = {
          key,
          userId: dto.userId,
          userName: dto.userName,
          userRole: dto.userRole,
          isDeletedUser: !dto.userId,
          defaultShiftId: u?.defaultShiftId ?? null,
          presentDays: 0,
          lateDays: 0,
          permitDays: 0,
          sickDays: 0,
          leaveDays: 0,
          absentDays: 0,
          openShifts: 0,
          totalWorkMinutes: 0,
          totalLateMinutes: 0,
          hourlyRate: u?.hourlyRate ?? null,
          dailyRate: u?.dailyRate ?? null,
          monthlySalary: u?.monthlySalary ?? null,
          latePenaltyPerMin: u?.latePenaltyPerMin ?? null,
          estimatedBasePay: 0,
          lateDeduction: 0,
          estimatedNetPay: 0,
        };
        summaryMap.set(key, entry);
      }

      switch (dto.status) {
        case 'PRESENT':
          entry.presentDays++;
          break;
        case 'LATE':
          entry.lateDays++;
          break;
        case 'PERMIT':
          entry.permitDays++;
          break;
        case 'SICK':
          entry.sickDays++;
          break;
        case 'LEAVE':
          entry.leaveDays++;
          break;
        case 'ABSENT':
          entry.absentDays++;
          break;
      }

      if (isWorkingStatus(dto.status)) {
        if (dto.workMinutes === null) entry.openShifts++;
        else entry.totalWorkMinutes += dto.workMinutes;
        entry.totalLateMinutes += dto.lateMinutes;
      }
    }

    let totalShifts = 0;
    let totalWorkMinutes = 0;
    let totalLateMinutes = 0;
    let totalEstimatedPay = 0;

    const resultRows = Array.from(summaryMap.values()).map((row) => {
      const workedShifts = row.presentDays + row.lateDays;
      const baseFromMonthly = row.monthlySalary ?? 0;
      const baseFromDaily = (row.dailyRate ?? 0) * workedShifts;
      const baseFromHourly = Math.round(((row.hourlyRate ?? 0) * row.totalWorkMinutes) / 60);
      const estimatedBasePay = baseFromMonthly + baseFromDaily + baseFromHourly;
      const lateDeduction = row.totalLateMinutes * (row.latePenaltyPerMin ?? 0);
      const estimatedNetPay = Math.max(0, estimatedBasePay - lateDeduction);

      totalShifts += workedShifts;
      totalWorkMinutes += row.totalWorkMinutes;
      totalLateMinutes += row.totalLateMinutes;
      totalEstimatedPay += estimatedNetPay;

      return { ...row, estimatedBasePay, lateDeduction, estimatedNetPay };
    });

    return {
      from: bounds.from,
      to: bounds.to,
      totalShifts,
      totalWorkMinutes,
      totalLateMinutes,
      totalEstimatedPay,
      rows: resultRows,
    };
  }

  /** Ekspor CSV UTF-8 BOM (log detail atau rekap bulanan + estimasi gaji). */
  async exportCsv(
    outletId: string,
    params: { type?: 'logs' | 'summary'; month?: string; from?: string; to?: string; userId?: string },
  ): Promise<{ fileName: string; content: string }> {
    const reportType = params.type === 'summary' ? 'summary' : 'logs';

    if (reportType === 'summary') {
      const summary = await this.getSummary(outletId, params);
      const header = [
        'Periode',
        'Nama Staf',
        'Peran',
        'Status Akun',
        'Hadir Tepat Waktu',
        'Terlambat (Hari)',
        'Total Terlambat (Menit)',
        'Izin',
        'Sakit',
        'Cuti',
        'Alpa',
        'Total Jam Kerja',
        'Total Menit Kerja',
        'Estimasi Gaji Kotor (Rp)',
        'Potongan Terlambat (Rp)',
        'Estimasi Gaji Bersih (Rp)',
      ];
      const lines = [
        header.map(escapeCsvCell).join(','),
        ...summary.rows.map((r) =>
          [
            `${summary.from} s/d ${summary.to}`,
            r.userName,
            r.userRole === 'ADMIN' ? 'Admin' : 'Kasir',
            r.isDeletedUser ? 'Akun Dihapus' : 'Aktif',
            r.presentDays,
            r.lateDays,
            r.totalLateMinutes,
            r.permitDays,
            r.sickDays,
            r.leaveDays,
            r.absentDays,
            (r.totalWorkMinutes / 60).toFixed(2),
            r.totalWorkMinutes,
            r.estimatedBasePay,
            r.lateDeduction,
            r.estimatedNetPay,
          ]
            .map(escapeCsvCell)
            .join(','),
        ),
      ];
      return {
        fileName: `rekap-absensi-gaji-${summary.from}-${summary.to}.csv`,
        content: `\uFEFF${lines.join('\r\n')}`,
      };
    }

    const bounds = params.month
      ? monthDateBounds(params.month)
      : {
          from: params.from ?? wibDate(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000)),
          to: params.to ?? wibDate(new Date()),
        };
    const logs = await this.listLogs(outletId, bounds.from, bounds.to, params.userId, undefined, 5000);
    const header = [
      'Tanggal (WIB)',
      'Nama Staf',
      'Peran',
      'Shift',
      'Jadwal',
      'Status',
      'Jam Masuk (WIB)',
      'Jam Pulang (WIB)',
      'Durasi (Menit)',
      'Terlambat (Menit)',
      'Catatan',
      'Dikoreksi Oleh',
      'Alasan Koreksi',
    ];
    const lines = [
      header.map(escapeCsvCell).join(','),
      ...logs.map((row) =>
        [
          row.attendanceDate,
          row.userName,
          row.userRole === 'ADMIN' ? 'Admin' : 'Kasir',
          row.shiftName ?? '-',
          row.scheduledStart && row.scheduledEnd ? `${row.scheduledStart}-${row.scheduledEnd}` : '-',
          ATTENDANCE_STATUS_LABELS[row.status] ?? row.status,
          isWorkingStatus(row.status) ? formatWibClock(row.clockInAt) : '-',
          isWorkingStatus(row.status) ? formatWibClock(row.clockOutAt) : '-',
          row.workMinutes ?? '',
          row.lateMinutes,
          row.note ?? '',
          row.editedByName ?? '',
          row.editReason ?? '',
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];

    return {
      fileName: `log-absensi-${bounds.from}-${bounds.to}.csv`,
      content: `\uFEFF${lines.join('\r\n')}`,
    };
  }

  private toDto(row: RawAttendanceRow): StaffAttendanceDto {
    const status = ((row.status as AttendanceStatus) || 'PRESENT') as AttendanceStatus;
    const userName = row.user?.name || row.staffNameSnapshot || 'Staf Terhapus';
    const userRole = row.user?.role || row.staffRoleSnapshot || 'CASHIER';
    return {
      id: row.id,
      userId: row.userId ?? null,
      userName,
      userRole,
      isDeletedUser: !row.userId,
      attendanceDate: row.attendanceDate || wibDate(row.clockInAt),
      status,
      shiftName: row.shiftName ?? null,
      scheduledStart: row.scheduledStart ?? null,
      scheduledEnd: row.scheduledEnd ?? null,
      lateMinutes: row.lateMinutes ?? 0,
      workMinutes: computeWorkMinutes(status, row.clockInAt, row.clockOutAt),
      clockInAt: row.clockInAt.toISOString(),
      clockOutAt: row.clockOutAt?.toISOString() ?? null,
      note: row.note,
      editedByName: row.editedByName ?? null,
      editedAt: row.editedAt?.toISOString() ?? null,
      editReason: row.editReason ?? null,
    };
  }
}
