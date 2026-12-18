import { z } from 'zod';

export const attendancePinSchema = z.string().trim().regex(/^\d{4,6}$/, 'PIN absensi harus 4–6 digit angka');

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'PERMIT', 'SICK', 'LEAVE', 'ABSENT'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Hadir',
  LATE: 'Terlambat',
  PERMIT: 'Izin',
  SICK: 'Sakit',
  LEAVE: 'Cuti',
  ABSENT: 'Alpa',
};

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
const ymdRegex = /^\d{4}-\d{2}-\d{2}$/;

export const shiftScheduleSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1, 'Nama shift wajib diisi').max(60),
  startTime: z.string().trim().regex(hhmmRegex, 'Jam mulai harus format HH:mm'),
  endTime: z.string().trim().regex(hhmmRegex, 'Jam selesai harus format HH:mm'),
});
export type ShiftSchedule = z.infer<typeof shiftScheduleSchema>;

export const attendanceConfigSchema = z.object({
  shifts: z.array(shiftScheduleSchema).min(1, 'Minimal 1 jadwal shift').max(12),
  lateGraceMinutes: z.number().int().min(0).max(120),
});
export type AttendanceConfigDto = z.infer<typeof attendanceConfigSchema>;

export const DEFAULT_ATTENDANCE_CONFIG: AttendanceConfigDto = {
  shifts: [
    { id: 'pagi', name: 'Shift Pagi', startTime: '10:00', endTime: '16:00' },
    { id: 'sore', name: 'Shift Sore', startTime: '15:00', endTime: '21:30' },
    { id: 'full', name: 'Full Shift', startTime: '10:30', endTime: '21:00' },
  ],
  lateGraceMinutes: 10,
};

export const createStaffSchema = z.object({
  name: z.string().min(2, 'Nama minimal 2 karakter').max(100),
  email: z.string().email('Format email tidak valid'),
  password: z.string().min(8, 'Password minimal 8 karakter').optional(),
  role: z.enum(['ADMIN', 'CASHIER']),
  pin: attendancePinSchema.optional(),
});

export const resetStaffPasswordSchema = z.object({
  password: z.string().min(8, 'Password baru minimal 8 karakter'),
});

export const setStaffPinSchema = z.object({
  pin: attendancePinSchema,
});

export const staffCompensationSchema = z.object({
  defaultShiftId: z.string().trim().max(40).nullable().optional(),
  hourlyRate: z.number().int().min(0).max(10_000_000).nullable().optional(),
  dailyRate: z.number().int().min(0).max(50_000_000).nullable().optional(),
  monthlySalary: z.number().int().min(0).max(500_000_000).nullable().optional(),
  latePenaltyPerMin: z.number().int().min(0).max(1_000_000).nullable().optional(),
});
export type StaffCompensationInput = z.infer<typeof staffCompensationSchema>;

export const attendanceClockSchema = z.object({
  userId: z.uuid('ID staf tidak valid'),
  pin: attendancePinSchema,
  action: z.enum(['IN', 'OUT']),
  shiftId: z.string().trim().max(40).optional(),
  note: z.string().trim().max(200).optional(),
});

/** Admin mencatat izin, sakit, cuti, alpa, atau shift manual untuk staf. */
export const attendanceManualSchema = z.object({
  userId: z.uuid('ID staf tidak valid'),
  attendanceDate: z.string().trim().regex(ymdRegex, 'Tanggal harus format YYYY-MM-DD'),
  status: z.enum(ATTENDANCE_STATUSES),
  shiftId: z.string().trim().max(40).optional(),
  clockInTime: z.string().trim().regex(hhmmRegex, 'Jam masuk harus format HH:mm').optional(),
  clockOutTime: z.string().trim().regex(hhmmRegex, 'Jam pulang harus format HH:mm').optional(),
  note: z.string().trim().max(200).optional(),
});
export type AttendanceManualInput = z.infer<typeof attendanceManualSchema>;

/** Admin mengoreksi jam masuk/pulang/status catatan absensi yang sudah ada. */
export const attendanceCorrectionSchema = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES).optional(),
    shiftName: z.string().trim().max(60).nullable().optional(),
    scheduledStart: z.string().trim().regex(hhmmRegex, 'Format HH:mm').nullable().optional(),
    scheduledEnd: z.string().trim().regex(hhmmRegex, 'Format HH:mm').nullable().optional(),
    clockInAt: z.string().datetime({ offset: true }).optional(),
    clockOutAt: z.string().datetime({ offset: true }).nullable().optional(),
    note: z.string().trim().max(200).nullable().optional(),
    editReason: z.string().trim().min(3, 'Alasan koreksi minimal 3 karakter').max(200),
  })
  .refine(
    (v) =>
      v.status !== undefined ||
      v.clockInAt !== undefined ||
      v.clockOutAt !== undefined ||
      v.note !== undefined ||
      v.shiftName !== undefined ||
      v.scheduledStart !== undefined ||
      v.scheduledEnd !== undefined,
    'Pilih minimal satu kolom yang ingin dikoreksi.',
  );
export type AttendanceCorrectionInput = z.infer<typeof attendanceCorrectionSchema>;

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type ResetStaffPasswordInput = z.infer<typeof resetStaffPasswordSchema>;
export type SetStaffPinInput = z.infer<typeof setStaffPinSchema>;
export type AttendanceClockInput = z.infer<typeof attendanceClockSchema>;

export interface StaffPinOptionDto {
  id: string;
  name: string;
  role: 'ADMIN' | 'CASHIER';
  hasPin: boolean;
  defaultShiftId?: string | null;
  clockedIn: boolean;
  lastClockInAt: string | null;
  activeShiftName?: string | null;
}

export interface StaffAttendanceDto {
  id: string;
  userId: string | null;
  userName: string;
  userRole: 'ADMIN' | 'CASHIER';
  isDeletedUser?: boolean;
  attendanceDate: string;
  status: AttendanceStatus;
  shiftName: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  lateMinutes: number;
  workMinutes: number | null;
  clockInAt: string;
  clockOutAt: string | null;
  note: string | null;
  editedByName: string | null;
  editedAt: string | null;
  editReason: string | null;
}

export interface AttendanceStaffSummaryRow {
  key: string;
  userId: string | null;
  userName: string;
  userRole: 'ADMIN' | 'CASHIER';
  isDeletedUser: boolean;
  defaultShiftId: string | null;
  presentDays: number;
  lateDays: number;
  permitDays: number;
  sickDays: number;
  leaveDays: number;
  absentDays: number;
  openShifts: number;
  totalWorkMinutes: number;
  totalLateMinutes: number;
  hourlyRate: number | null;
  dailyRate: number | null;
  monthlySalary: number | null;
  latePenaltyPerMin: number | null;
  estimatedBasePay: number;
  lateDeduction: number;
  estimatedNetPay: number;
}

export interface AttendanceMonthlySummaryDto {
  from: string;
  to: string;
  totalShifts: number;
  totalWorkMinutes: number;
  totalLateMinutes: number;
  totalEstimatedPay: number;
  rows: AttendanceStaffSummaryRow[];
}
