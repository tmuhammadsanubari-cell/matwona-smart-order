'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  attendanceConfigSchema,
  DEFAULT_ATTENDANCE_CONFIG,
  formatRupiah,
  type AttendanceConfigDto,
  type AttendanceCorrectionInput,
  type AttendanceManualInput,
  type AttendanceMonthlySummaryDto,
  type AttendanceStatus,
  type ShiftSchedule,
  type StaffAttendanceDto,
  type StaffPinOptionDto,
} from 'shared';
import { ApiClientError } from '@/lib/api';
import { shiftYmd, todayWib } from '@/lib/cashier-board';
import { staffFetch } from '@/lib/staff-api';
import { downloadStaffFile } from '@/lib/staff-download';
import { Badge, Button, Card, cx, Input, type BadgeTone } from '@/components/ui';
import { AdminNotice, type Notice } from './admin-notice';

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

const formatWibTime = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));

const toWibHhmm = (iso: string): string => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h === '24' ? '00' : h}:${m}`;
};

function formatMinutes(minutes: number | null): string {
  if (minutes === null) return 'Sedang shift';
  if (minutes <= 0) return '-';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours > 0 ? `${hours}j ${mins}m` : `${mins}m`;
}

const STATUS_TONE: Record<AttendanceStatus, BadgeTone> = {
  PRESENT: 'success',
  LATE: 'warning',
  PERMIT: 'info',
  SICK: 'info',
  LEAVE: 'primary',
  ABSENT: 'danger',
};

const isWorkingStatus = (status: AttendanceStatus) => status === 'PRESENT' || status === 'LATE';

export function StaffPinButton({ userId, userName, onSaved }: { userId: string; userName: string; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (newPin: string) =>
      staffFetch(`/staff/${userId}/pin`, {
        method: 'PATCH',
        body: JSON.stringify({ pin: newPin }),
      }),
    onSuccess: () => {
      onSaved();
      setPin('');
      setErrorMsg(null);
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['attendance-staff-options'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Gagal menyimpan PIN.');
    },
  });

  const handleSubmit = () => {
    if (!/^\d{4,6}$/.test(pin)) {
      setErrorMsg('PIN harus berupa 4–6 digit angka.');
      return;
    }
    setErrorMsg(null);
    mutation.mutate(pin);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPin('');
          setErrorMsg(null);
          setOpen(true);
        }}
        className="min-h-11 cursor-pointer rounded-control border border-primary/30 bg-primary-soft/60 px-3 text-sm font-bold text-primary hover:bg-primary-soft"
      >
        Atur PIN
      </button>

      {open && (
        <div
          // Dirender di dalam sel aksi tabel staf yang `whitespace-nowrap`.
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 whitespace-normal"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`pin-dialog-${userId}`}
        >
          <div className="w-full max-w-sm rounded-sheet bg-surface p-5 text-left shadow-xl">
            <h3 id={`pin-dialog-${userId}`} className="text-base font-extrabold text-ink">
              Atur PIN Absensi · {userName}
            </h3>
            <p className="mt-1 text-xs text-muted">
              Staf memasukkan PIN 4–6 digit ini di dashboard kasir saat absen masuk &amp; pulang.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit();
              }}
              className="mt-4 space-y-4"
            >
              <Input
                label="PIN Baru (4–6 digit angka)"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="Contoh: 1234"
                value={pin}
                onChange={(e) => {
                  setErrorMsg(null);
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                }}
                error={errorMsg ?? undefined}
              />

              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                  Batal
                </Button>
                <Button type="submit" loading={mutation.isPending}>
                  Simpan PIN
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function ManualAttendanceModal({
  staff,
  shifts,
  onClose,
  onSaved,
}: {
  staff: Array<{ id: string; name: string }>;
  shifts: ShiftSchedule[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [userId, setUserId] = useState(staff[0]?.id ?? '');
  const [attendanceDate, setAttendanceDate] = useState(() => todayWib());
  const [status, setStatus] = useState<AttendanceStatus>('PERMIT');
  const [shiftId, setShiftId] = useState(shifts[0]?.id ?? '');
  const [clockInTime, setClockInTime] = useState(shifts[0]?.startTime ?? '10:00');
  const [clockOutTime, setClockOutTime] = useState(shifts[0]?.endTime ?? '16:00');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: AttendanceManualInput) =>
      staffFetch<StaffAttendanceDto>('/attendance/manual', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (created) => {
      onSaved(`Catatan ${ATTENDANCE_STATUS_LABELS[created.status]} untuk ${created.userName} berhasil disimpan.`);
    },
    onError: (err) => setErrorMsg(errorText(err, 'Gagal mencatat absensi manual.')),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!userId) {
      setErrorMsg('Pilih staf terlebih dahulu.');
      return;
    }
    setErrorMsg(null);
    const working = isWorkingStatus(status);
    mutation.mutate({
      userId,
      attendanceDate,
      status,
      ...(working && shiftId ? { shiftId } : {}),
      ...(working ? { clockInTime, ...(clockOutTime ? { clockOutTime } : {}) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-attendance-title"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-sheet bg-surface p-5 shadow-xl">
        <h3 id="manual-attendance-title" className="text-base font-extrabold text-ink">
          Catat Izin / Cuti / Shift Manual
        </h3>
        <p className="mt-1 text-xs text-muted">
          Catat izin, sakit, cuti, alpa, atau kehadiran manual jika staf lupa absen di kasir.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {errorMsg && <AdminNotice notice={{ tone: 'error', text: errorMsg }} />}

          <label className="flex flex-col gap-1 text-xs font-bold text-ink">
            Staf
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm font-semibold text-ink"
            >
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              Tanggal
              <input
                type="date"
                value={attendanceDate}
                onChange={(e) => setAttendanceDate(e.target.value)}
                className="min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm text-ink"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              Status Kehadiran
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as AttendanceStatus)}
                className="min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm font-semibold text-ink"
              >
                {ATTENDANCE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {ATTENDANCE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isWorkingStatus(status) && (
            <>
              <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                Shift
                <select
                  value={shiftId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setShiftId(id);
                    const picked = shifts.find((s) => s.id === id);
                    if (picked) {
                      setClockInTime(picked.startTime);
                      setClockOutTime(picked.endTime);
                    }
                  }}
                  className="min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm font-semibold text-ink"
                >
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.startTime}–{s.endTime})
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Jam Masuk (WIB)"
                  type="time"
                  value={clockInTime}
                  onChange={(e) => setClockInTime(e.target.value)}
                />
                <Input
                  label="Jam Pulang (WIB)"
                  type="time"
                  value={clockOutTime}
                  onChange={(e) => setClockOutTime(e.target.value)}
                />
              </div>
            </>
          )}

          <Input
            label="Catatan / Keterangan"
            placeholder="Contoh: Surat dokter / urusan keluarga"
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              Simpan Catatan
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CorrectAttendanceModal({
  record,
  onClose,
  onSaved,
}: {
  record: StaffAttendanceDto;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [date, setDate] = useState(record.attendanceDate);
  const [status, setStatus] = useState<AttendanceStatus>(record.status);
  const [clockInTime, setClockInTime] = useState(() => toWibHhmm(record.clockInAt));
  const [clockOutTime, setClockOutTime] = useState(() => (record.clockOutAt ? toWibHhmm(record.clockOutAt) : ''));
  const [note, setNote] = useState(record.note ?? '');
  const [editReason, setEditReason] = useState(record.editReason ?? '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: AttendanceCorrectionInput) =>
      staffFetch<StaffAttendanceDto>(`/attendance/${record.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      onSaved(`Catatan absensi ${updated.userName} (${updated.attendanceDate}) berhasil dikoreksi.`);
    },
    onError: (err) => setErrorMsg(errorText(err, 'Gagal menyimpan koreksi absensi.')),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (editReason.trim().length < 3) {
      setErrorMsg('Alasan koreksi wajib diisi (minimal 3 karakter).');
      return;
    }
    setErrorMsg(null);
    const working = isWorkingStatus(status);
    const clockInIso = working ? `${date}T${clockInTime}:00+07:00` : `${date}T09:00:00+07:00`;
    const clockOutIso = working && clockOutTime ? `${date}T${clockOutTime}:00+07:00` : null;

    mutation.mutate({
      status,
      clockInAt: clockInIso,
      clockOutAt: clockOutIso,
      note: note.trim() || null,
      editReason: editReason.trim(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="correct-attendance-title"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-sheet bg-surface p-5 shadow-xl">
        <h3 id="correct-attendance-title" className="text-base font-extrabold text-ink">
          Koreksi Absensi · {record.userName}
        </h3>
        <p className="mt-1 text-xs text-muted">
          Perubahan jam atau status akan mencatat nama admin dan alasan koreksi sebagai audit.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {errorMsg && <AdminNotice notice={{ tone: 'error', text: errorMsg }} />}

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              Tanggal
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              Status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as AttendanceStatus)}
                className="min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm font-semibold text-ink"
              >
                {ATTENDANCE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {ATTENDANCE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isWorkingStatus(status) && (
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Jam Masuk (WIB)"
                type="time"
                value={clockInTime}
                onChange={(e) => setClockInTime(e.target.value)}
              />
              <Input
                label="Jam Pulang (WIB)"
                type="time"
                value={clockOutTime}
                onChange={(e) => setClockOutTime(e.target.value)}
                hint="Kosongkan jika masih aktif."
              />
            </div>
          )}

          <Input
            label="Catatan Shift"
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          <Input
            label="Alasan Koreksi (Wajib)"
            placeholder="Contoh: Lupa absen pulang saat tutup kasir"
            maxLength={200}
            value={editReason}
            onChange={(e) => setEditReason(e.target.value)}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              Simpan Koreksi
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ShiftConfigPanel({
  initial,
  onSaved,
}: {
  initial: AttendanceConfigDto;
  onSaved: (updated: AttendanceConfigDto) => void;
}) {
  const [shifts, setShifts] = useState<ShiftSchedule[]>(initial.shifts);
  const [grace, setGrace] = useState(String(initial.lateGraceMinutes));
  const [notice, setNotice] = useState<Notice | null>(null);

  const saveMutation = useMutation({
    mutationFn: (payload: AttendanceConfigDto) =>
      staffFetch<AttendanceConfigDto>('/attendance/config', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      setShifts(updated.shifts);
      setGrace(String(updated.lateGraceMinutes));
      setNotice({ tone: 'success', text: 'Jadwal shift dan toleransi terlambat berhasil disimpan.' });
      onSaved(updated);
    },
    onError: (err) => setNotice({ tone: 'error', text: errorText(err, 'Gagal menyimpan jadwal shift.') }),
  });

  const addShift = () => {
    const num = shifts.length + 1;
    setShifts((prev) => [...prev, { id: `shift-${num}`, name: `Shift ${num}`, startTime: '10:00', endTime: '18:00' }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const payload = {
      shifts: shifts.map((s) => ({
        id: s.id.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '') || 'shift',
        name: s.name.trim(),
        startTime: s.startTime.trim(),
        endTime: s.endTime.trim(),
      })),
      lateGraceMinutes: Math.max(0, Number(grace) || 0),
    };
    const parsed = attendanceConfigSchema.safeParse(payload);
    if (!parsed.success) {
      setNotice({ tone: 'error', text: parsed.error.issues[0]?.message ?? 'Jadwal shift belum valid.' });
      return;
    }
    saveMutation.mutate(parsed.data);
  };

  return (
    <form onSubmit={handleSave} className="mt-4 space-y-4">
      {notice && <AdminNotice notice={notice} />}

      <div className="max-w-xs">
        <Input
          label="Toleransi Keterlambatan (Menit)"
          type="number"
          min={0}
          max={120}
          value={grace}
          onChange={(e) => setGrace(e.target.value)}
          hint="Lewat batas menit ini dari jam mulai shift otomatis ditandai Terlambat."
        />
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink">Daftar Jadwal Shift Outlet</h3>
          <Button type="button" variant="secondary" disabled={shifts.length >= 12} onClick={addShift}>
            + Tambah Shift
          </Button>
        </div>

        {shifts.map((shift, idx) => (
          <div key={`${shift.id}-${idx}`} className="grid gap-2.5 rounded-card border border-line bg-cream/40 p-3 sm:grid-cols-[120px_1fr_110px_110px_auto]">
            <Input
              label="ID Shift"
              value={shift.id}
              onChange={(e) => setShifts((prev) => prev.map((s, i) => (i === idx ? { ...s, id: e.target.value } : s)))}
            />
            <Input
              label="Nama Shift"
              value={shift.name}
              onChange={(e) => setShifts((prev) => prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)))}
            />
            <Input
              label="Mulai (WIB)"
              type="time"
              value={shift.startTime}
              onChange={(e) => setShifts((prev) => prev.map((s, i) => (i === idx ? { ...s, startTime: e.target.value } : s)))}
            />
            <Input
              label="Selesai (WIB)"
              type="time"
              value={shift.endTime}
              onChange={(e) => setShifts((prev) => prev.map((s, i) => (i === idx ? { ...s, endTime: e.target.value } : s)))}
            />
            <div className="flex items-end">
              <Button
                type="button"
                variant="danger-ghost"
                disabled={shifts.length <= 1}
                onClick={() => setShifts((prev) => prev.filter((_, i) => i !== idx))}
              >
                Hapus
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-end">
        <Button type="submit" loading={saveMutation.isPending}>
          Simpan Jadwal Shift
        </Button>
      </div>
    </form>
  );
}

type AttendanceTab = 'logs' | 'summary' | 'config';

export function StaffAttendanceCard({ staff }: { staff: Array<{ id: string; name: string }> }) {
  const queryClient = useQueryClient();
  const [today] = useState(() => todayWib());
  const [tab, setTab] = useState<AttendanceTab>('logs');
  const [from, setFrom] = useState(() => shiftYmd(todayWib(), -6));
  const [to, setTo] = useState(() => todayWib());
  const [month, setMonth] = useState(() => todayWib().slice(0, 7));
  const [userId, setUserId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<StaffAttendanceDto | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const pinStatusQuery = useQuery({
    queryKey: ['attendance-staff-options'],
    queryFn: () => staffFetch<StaffPinOptionDto[]>('/attendance/staff-options'),
    retry: false,
  });

  const configQuery = useQuery({
    queryKey: ['attendance-config'],
    queryFn: () => staffFetch<AttendanceConfigDto>('/attendance/config'),
    retry: false,
  });

  const logsQuery = useQuery({
    queryKey: ['admin-attendance-logs', from, to, userId, statusFilter],
    queryFn: () =>
      staffFetch<StaffAttendanceDto[]>(
        `/attendance?${new URLSearchParams({
          from,
          to,
          ...(userId ? { userId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
        })}`,
      ),
    retry: false,
  });

  const summaryQuery = useQuery({
    queryKey: ['admin-attendance-summary', month, userId],
    queryFn: () =>
      staffFetch<AttendanceMonthlySummaryDto>(
        `/attendance/summary?${new URLSearchParams({ month, ...(userId ? { userId } : {}) })}`,
      ),
    enabled: tab === 'summary',
    retry: false,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => staffFetch(`/attendance/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setNotice({ tone: 'success', text: 'Catatan absensi dihapus.' });
      void queryClient.invalidateQueries({ queryKey: ['admin-attendance-logs'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-attendance-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['attendance-staff-options'] });
    },
    onError: (err) => setNotice({ tone: 'error', text: errorText(err, 'Gagal menghapus catatan absensi.') }),
  });

  const exportMutation = useMutation({
    mutationFn: (type: 'logs' | 'summary') => {
      const qs =
        type === 'summary'
          ? new URLSearchParams({ type: 'summary', month, ...(userId ? { userId } : {}) })
          : new URLSearchParams({ type: 'logs', from, to, ...(userId ? { userId } : {}) });
      return downloadStaffFile(`/attendance/export.csv?${qs.toString()}`, {
        fallbackName: type === 'summary' ? `rekap-absensi-gaji-${month}.csv` : `log-absensi-${from}-${to}.csv`,
        errorMessage: 'Gagal mengunduh CSV absensi.',
      });
    },
    onError: (err) => setNotice({ tone: 'error', text: errorText(err, 'Gagal mengunduh CSV absensi.') }),
  });

  const pinStatusList = pinStatusQuery.data ?? [];
  const logs = logsQuery.data ?? [];
  const config = configQuery.data ?? DEFAULT_ATTENDANCE_CONFIG;

  const refreshAttendance = (msg: string) => {
    setNotice({ tone: 'success', text: msg });
    setManualOpen(false);
    setEditingRecord(null);
    void queryClient.invalidateQueries({ queryKey: ['admin-attendance-logs'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-attendance-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['attendance-staff-options'] });
  };

  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-ink">Absensi, Jadwal Shift &amp; Rekap Gaji</h2>
          <p className="mt-0.5 text-xs text-muted">
            Catat kehadiran PIN, izin/cuti, koreksi jam masuk/pulang, total bulanan, estimasi gaji, dan ekspor CSV. Riwayat tetap tersimpan walau akun staf dihapus.
          </p>
        </div>

        <div role="tablist" aria-label="Tab absensi" className="flex flex-wrap gap-1.5">
          {(
            [
              ['logs', 'Log Kehadiran'],
              ['summary', 'Rekap Bulanan & Gaji'],
              ['config', 'Jadwal Shift'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cx(
                'min-h-11 rounded-control px-3.5 text-xs font-bold transition-colors',
                tab === id
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-line bg-surface text-muted hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="mt-3">
          <AdminNotice notice={notice} />
        </div>
      )}

      {pinStatusList.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {pinStatusList.map((s) => (
            <Badge key={s.id} tone={s.clockedIn ? 'success' : s.hasPin ? 'neutral' : 'warning'}>
              {s.name}: {s.clockedIn ? `Sedang Shift${s.activeShiftName ? ` (${s.activeShiftName})` : ''}` : s.hasPin ? 'PIN Aktif' : 'Belum Set PIN'}
            </Badge>
          ))}
        </div>
      )}

      {tab === 'logs' && (
        <>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 font-bold text-muted">
                Staf
                <select
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink"
                >
                  <option value="">Semua staf</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 font-bold text-muted">
                Status
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink"
                >
                  <option value="">Semua status</option>
                  {ATTENDANCE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {ATTENDANCE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 font-bold text-muted">
                Dari
                <input
                  type="date"
                  value={from}
                  max={today}
                  onChange={(e) => e.target.value && setFrom(e.target.value)}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink"
                />
              </label>
              <label className="flex items-center gap-1.5 font-bold text-muted">
                Sampai
                <input
                  type="date"
                  value={to}
                  max={today}
                  onChange={(e) => e.target.value && setTo(e.target.value)}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" disabled={staff.length === 0} onClick={() => setManualOpen(true)}>
                + Catat Izin / Manual
              </Button>
              <Button
                type="button"
                variant="secondary"
                loading={exportMutation.isPending}
                onClick={() => exportMutation.mutate('logs')}
              >
                Unduh CSV Log
              </Button>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="py-2 pr-3 font-bold">Tanggal</th>
                  <th className="py-2 pr-3 font-bold">Nama Staf</th>
                  <th className="py-2 pr-3 font-bold">Shift</th>
                  <th className="py-2 pr-3 font-bold">Status</th>
                  <th className="py-2 pr-3 font-bold">Masuk</th>
                  <th className="py-2 pr-3 font-bold">Pulang</th>
                  <th className="py-2 pr-3 font-bold">Durasi</th>
                  <th className="py-2 pr-3 font-bold">Catatan</th>
                  <th className="py-2 text-right font-bold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {logsQuery.isLoading ? (
                  <tr>
                    <td colSpan={9} className="py-4 text-center text-muted">
                      Memuat log absensi...
                    </td>
                  </tr>
                ) : logsQuery.isError ? (
                  <tr>
                    <td colSpan={9} className="py-4 text-center">
                      <p role="alert" className="font-semibold text-danger">
                        {errorText(logsQuery.error, 'Log absensi belum bisa dimuat.')}
                      </p>
                      <Button variant="secondary" onClick={() => void logsQuery.refetch()}>
                        Coba lagi
                      </Button>
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-4 text-center text-muted">
                      Belum ada catatan absensi pada rentang tanggal ini.
                    </td>
                  </tr>
                ) : (
                  logs.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-3 font-mono text-ink whitespace-nowrap">{row.attendanceDate}</td>
                      <td className="py-2.5 pr-3 font-bold text-ink">
                        {row.userName}{' '}
                        <span className="font-normal text-muted">({row.userRole === 'ADMIN' ? 'Admin' : 'Kasir'})</span>
                        {row.isDeletedUser && (
                          <span className="ml-1 rounded bg-neutral-soft px-1.5 py-0.5 text-[10px] font-bold text-neutral">
                            Akun Dihapus
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-muted whitespace-nowrap">
                        {row.shiftName ?? '-'}
                        {row.scheduledStart && row.scheduledEnd ? (
                          <span className="block text-[10px]">
                            {row.scheduledStart}–{row.scheduledEnd}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>
                          {ATTENDANCE_STATUS_LABELS[row.status] ?? row.status}
                          {row.lateMinutes > 0 ? ` +${row.lateMinutes}m` : ''}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3 text-ink whitespace-nowrap">
                        {isWorkingStatus(row.status) ? `${formatWibTime(row.clockInAt)} WIB` : '-'}
                      </td>
                      <td className="py-2.5 pr-3 text-ink whitespace-nowrap">
                        {!isWorkingStatus(row.status) ? (
                          '-'
                        ) : row.clockOutAt ? (
                          `${formatWibTime(row.clockOutAt)} WIB`
                        ) : (
                          <Badge tone="success">Aktif</Badge>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-muted whitespace-nowrap">{formatMinutes(row.workMinutes)}</td>
                      <td className="py-2.5 pr-3 text-muted">
                        <span>{row.note || '-'}</span>
                        {row.editReason && (
                          <span className="mt-0.5 block text-[10px] font-semibold text-primary">
                            Dikoreksi{row.editedByName ? ` (${row.editedByName})` : ''}: {row.editReason}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingRecord(row)}
                            className="min-h-9 rounded-control border border-line-strong px-2.5 font-bold text-ink hover:bg-cream"
                          >
                            Koreksi
                          </button>
                          <button
                            type="button"
                            disabled={deleteMutation.isPending}
                            onClick={() => {
                              if (window.confirm(`Hapus catatan absensi ${row.userName} tanggal ${row.attendanceDate}?`)) {
                                deleteMutation.mutate(row.id);
                              }
                            }}
                            className="min-h-9 rounded-control px-2 font-bold text-danger hover:bg-danger-soft"
                          >
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'summary' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 font-bold text-muted">
                Bulan
                <input
                  type="month"
                  value={month}
                  onChange={(e) => e.target.value && setMonth(e.target.value)}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink"
                />
              </label>
              <label className="flex items-center gap-1.5 font-bold text-muted">
                Staf
                <select
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-2.5 text-xs text-ink"
                >
                  <option value="">Semua staf</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Button
              type="button"
              variant="secondary"
              loading={exportMutation.isPending}
              onClick={() => exportMutation.mutate('summary')}
            >
              Unduh CSV Rekap &amp; Gaji
            </Button>
          </div>

          {summaryQuery.isLoading ? (
            <p className="text-xs text-muted">Menghitung rekap bulanan dan estimasi gaji...</p>
          ) : summaryQuery.isError ? (
            <AdminNotice notice={{ tone: 'error', text: errorText(summaryQuery.error, 'Gagal memuat rekap bulanan.') }} />
          ) : summaryQuery.data ? (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-card border border-line bg-cream/50 p-3">
                  <p className="text-[11px] font-bold text-muted">Total Shift Kerja</p>
                  <p className="mt-0.5 text-lg font-black text-ink">{summaryQuery.data.totalShifts}</p>
                </div>
                <div className="rounded-card border border-line bg-cream/50 p-3">
                  <p className="text-[11px] font-bold text-muted">Total Jam Kerja</p>
                  <p className="mt-0.5 text-lg font-black text-ink">{formatMinutes(summaryQuery.data.totalWorkMinutes)}</p>
                </div>
                <div className="rounded-card border border-line bg-cream/50 p-3">
                  <p className="text-[11px] font-bold text-muted">Total Keterlambatan</p>
                  <p className="mt-0.5 text-lg font-black text-warning">{summaryQuery.data.totalLateMinutes} mnt</p>
                </div>
                <div className="rounded-card border border-primary/25 bg-success-soft p-3">
                  <p className="text-[11px] font-bold text-primary-hover">Total Estimasi Gaji</p>
                  <p className="mt-0.5 text-lg font-black text-primary">{formatRupiah(summaryQuery.data.totalEstimatedPay)}</p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th className="py-2 pr-3 font-bold">Nama Staf</th>
                      <th className="py-2 pr-2 text-right font-bold">Hadir</th>
                      <th className="py-2 pr-2 text-right font-bold">Telat</th>
                      <th className="py-2 pr-2 text-right font-bold">Izin/Sakit/Cuti/Alpa</th>
                      <th className="py-2 pr-3 text-right font-bold">Total Jam</th>
                      <th className="py-2 pr-3 text-right font-bold">Gaji Kotor</th>
                      <th className="py-2 pr-3 text-right font-bold">Pot. Telat</th>
                      <th className="py-2 text-right font-bold">Estimasi Bersih</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {summaryQuery.data.rows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-4 text-center text-muted">
                          Belum ada data absensi pada bulan ini.
                        </td>
                      </tr>
                    ) : (
                      summaryQuery.data.rows.map((r) => (
                        <tr key={r.key}>
                          <td className="py-2.5 pr-3 font-bold text-ink">
                            {r.userName}{' '}
                            <span className="font-normal text-muted">({r.userRole === 'ADMIN' ? 'Admin' : 'Kasir'})</span>
                            {r.isDeletedUser && (
                              <span className="ml-1 rounded bg-neutral-soft px-1.5 py-0.5 text-[10px] text-neutral">
                                Dihapus
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pr-2 text-right tabular-nums font-bold text-primary">{r.presentDays}</td>
                          <td className="py-2.5 pr-2 text-right tabular-nums text-warning">
                            {r.lateDays} ({r.totalLateMinutes}m)
                          </td>
                          <td className="py-2.5 pr-2 text-right tabular-nums text-muted">
                            {r.permitDays} / {r.sickDays} / {r.leaveDays} / {r.absentDays}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums text-ink">{formatMinutes(r.totalWorkMinutes)}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums text-ink">{formatRupiah(r.estimatedBasePay)}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums text-danger">
                            {r.lateDeduction > 0 ? `-${formatRupiah(r.lateDeduction)}` : '-'}
                          </td>
                          <td className="py-2.5 text-right tabular-nums font-extrabold text-primary">
                            {formatRupiah(r.estimatedNetPay)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-muted">
                Estimasi gaji dihitung dari Gaji Pokok + (Tarif/Shift × jumlah shift) + (Tarif/Jam × jam kerja) − potongan keterlambatan. Atur tarif tiap karyawan lewat tombol <strong>Shift &amp; Gaji</strong> pada daftar staf di atas.
              </p>
            </>
          ) : null}
        </div>
      )}

      {tab === 'config' && (
        <ShiftConfigPanel
          key={JSON.stringify(config)}
          initial={config}
          onSaved={(updated) => {
            queryClient.setQueryData(['attendance-config'], updated);
          }}
        />
      )}

      {manualOpen && (
        <ManualAttendanceModal
          staff={staff}
          shifts={config.shifts}
          onClose={() => setManualOpen(false)}
          onSaved={refreshAttendance}
        />
      )}

      {editingRecord && (
        <CorrectAttendanceModal
          record={editingRecord}
          onClose={() => setEditingRecord(null)}
          onSaved={refreshAttendance}
        />
      )}
    </Card>
  );
}
