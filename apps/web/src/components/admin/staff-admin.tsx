'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  createStaffSchema,
  DEFAULT_ATTENDANCE_CONFIG,
  resetStaffPasswordSchema,
  staffCompensationSchema,
  type AttendanceConfigDto,
  type CreateStaffInput,
  type StaffCompensationInput,
} from 'shared';
import { Badge, BottomSheet, Button, Card, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { ConfirmSheet } from './confirm-sheet';
import { AdminNotice, type Notice } from './admin-notice';
import { StaffAttendanceCard, StaffPinButton } from './staff-attendance-card';

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'CASHIER';
  isActive: boolean;
  mfaEnabled?: boolean;
  mustChangePassword?: boolean;
  defaultShiftId?: string | null;
  hourlyRate?: number | null;
  dailyRate?: number | null;
  monthlySalary?: number | null;
  latePenaltyPerMin?: number | null;
  lastLoginAt: string | null;
  createdAt: string;
}

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

const formatLastLogin = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/** Password awal bila admin tidak mengisinya; harus sama dengan `StaffService.create` di API. */
const DEFAULT_PASSWORD = { ADMIN: 'Admin123!', CASHIER: 'Kasir123!' } as const;

const SELECT =
  'min-h-12 w-full rounded-control border-[1.5px] border-line-strong bg-surface px-3.5 text-base text-ink focus:border-primary focus:outline-none';

function AddStaffSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'CASHIER'>('CASHIER');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof CreateStaffInput, string>>>({});

  const create = useMutation({
    mutationFn: (input: CreateStaffInput) => staffFetch<StaffUser>('/staff', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (_, input) => onCreated(input.name),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = createStaffSchema.safeParse({
      name: name.trim(),
      email: email.trim(),
      password: password.trim() || undefined,
      role,
    });
    if (!parsed.success) {
      setFieldErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setFieldErrors({});
    create.mutate(parsed.data);
  };

  return (
    <BottomSheet open onClose={onClose} title="Tambah Staf Baru">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Input
          label="Nama Lengkap"
          placeholder="Contoh: Siti Rahmawati"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={fieldErrors.name}
        />
        <Input
          label="Email Login"
          type="email"
          placeholder="nama@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
        />
        <Input
          label="Password (Opsional)"
          type="password"
          autoComplete="new-password"
          hint={`Password sementara, staf wajib menggantinya saat login pertama. Bila dikosongkan: ${DEFAULT_PASSWORD[role]}.`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldErrors.password}
        />
        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          Peran / Hak Akses
          <select value={role} onChange={(e) => setRole(e.target.value as 'ADMIN' | 'CASHIER')} className={SELECT}>
            <option value="CASHIER">Kasir (pesanan &amp; pembayaran)</option>
            <option value="ADMIN">Administrator (akses lengkap)</option>
          </select>
        </label>
        {create.isError && <AdminNotice notice={{ tone: 'error', text: errorText(create.error, 'Gagal menambahkan staf.') }} />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" fullWidth loading={create.isPending}>
            Simpan Akun
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}

function ResetPasswordSheet({ user, onClose, onDone }: { user: StaffUser; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [invalid, setInvalid] = useState<string | undefined>();

  const reset = useMutation({
    mutationFn: (value: string) => staffFetch(`/staff/${user.id}/password`, { method: 'PATCH', body: JSON.stringify({ password: value }) }),
    onSuccess: onDone,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = resetStaffPasswordSchema.safeParse({ password });
    if (!parsed.success) {
      setInvalid(parsed.error.issues[0]?.message);
      return;
    }
    setInvalid(undefined);
    reset.mutate(parsed.data.password);
  };

  return (
    <BottomSheet open onClose={onClose} title={`Reset password ${user.name}`}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Input
          label="Password baru"
          type="password"
          autoComplete="new-password"
          hint="Password sementara. Staf keluar dari semua perangkat dan wajib menggantinya saat login."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={invalid}
        />
        {reset.isError && <AdminNotice notice={{ tone: 'error', text: errorText(reset.error, 'Gagal mereset password.') }} />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" fullWidth loading={reset.isPending}>
            Simpan Password
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}

function CompensationSheet({
  user,
  shifts,
  onClose,
  onDone,
}: {
  user: StaffUser;
  shifts: AttendanceConfigDto['shifts'];
  onClose: () => void;
  onDone: () => void;
}) {
  const [defaultShiftId, setDefaultShiftId] = useState(user.defaultShiftId ?? '');
  const [monthlySalary, setMonthlySalary] = useState(user.monthlySalary != null ? String(user.monthlySalary) : '');
  const [dailyRate, setDailyRate] = useState(user.dailyRate != null ? String(user.dailyRate) : '');
  const [hourlyRate, setHourlyRate] = useState(user.hourlyRate != null ? String(user.hourlyRate) : '');
  const [latePenaltyPerMin, setLatePenaltyPerMin] = useState(
    user.latePenaltyPerMin != null ? String(user.latePenaltyPerMin) : '',
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: StaffCompensationInput) =>
      staffFetch<StaffUser>(`/staff/${user.id}/compensation`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: onDone,
  });

  const toIntOrNull = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? Math.round(num) : NaN;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const payload = {
      defaultShiftId: defaultShiftId || null,
      monthlySalary: toIntOrNull(monthlySalary),
      dailyRate: toIntOrNull(dailyRate),
      hourlyRate: toIntOrNull(hourlyRate),
      latePenaltyPerMin: toIntOrNull(latePenaltyPerMin),
    };
    const parsed = staffCompensationSchema.safeParse(payload);
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Nilai tarif tidak valid.');
      return;
    }
    setValidationError(null);
    mutation.mutate(parsed.data);
  };

  return (
    <BottomSheet open onClose={onClose} title={`Shift & Tarif Gaji · ${user.name}`}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <p className="text-xs text-muted">
          Dipakai untuk menentukan shift bawaan saat absen PIN dan menghitung estimasi gaji di tab Rekap Bulanan. Isi skema yang berlaku (boleh kombinasi).
        </p>

        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          Jadwal Shift Bawaan
          <select
            value={defaultShiftId}
            onChange={(e) => setDefaultShiftId(e.target.value)}
            className={SELECT}
          >
            <option value="">Otomatis (sesuai jam absen)</option>
            {shifts.map((shift) => (
              <option key={shift.id} value={shift.id}>
                {shift.name} ({shift.startTime}–{shift.endTime} WIB)
              </option>
            ))}
          </select>
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Gaji Pokok / Bulan (Rp)"
            type="number"
            min={0}
            placeholder="0"
            value={monthlySalary}
            onChange={(e) => setMonthlySalary(e.target.value)}
          />
          <Input
            label="Tarif per Shift / Hari (Rp)"
            type="number"
            min={0}
            placeholder="0"
            value={dailyRate}
            onChange={(e) => setDailyRate(e.target.value)}
          />
          <Input
            label="Tarif per Jam (Rp)"
            type="number"
            min={0}
            placeholder="0"
            value={hourlyRate}
            onChange={(e) => setHourlyRate(e.target.value)}
          />
          <Input
            label="Potongan Telat / Menit (Rp)"
            type="number"
            min={0}
            placeholder="0"
            value={latePenaltyPerMin}
            onChange={(e) => setLatePenaltyPerMin(e.target.value)}
          />
        </div>

        {validationError && <AdminNotice notice={{ tone: 'error', text: validationError }} />}
        {mutation.isError && (
          <AdminNotice notice={{ tone: 'error', text: errorText(mutation.error, 'Gagal menyimpan shift & gaji.') }} />
        )}

        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" fullWidth loading={mutation.isPending}>
            Simpan Shift &amp; Gaji
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}

/** Kelola akun staf (FR-021) dan rekap absensi (FR-030). */
export function StaffAdmin() {
  const queryClient = useQueryClient();
  const staffQuery = useQuery({ queryKey: ['staff'], queryFn: () => staffFetch<StaffUser[]>('/staff') });
  const attendanceConfigQuery = useQuery({
    queryKey: ['attendance-config'],
    queryFn: () => staffFetch<AttendanceConfigDto>('/attendance/config'),
    retry: false,
  });
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<StaffUser | null>(null);
  const [configuringPay, setConfiguringPay] = useState<StaffUser | null>(null);
  const [deleting, setDeleting] = useState<StaffUser | null>(null);
  const [resettingMfa, setResettingMfa] = useState<StaffUser | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const reload = () => void queryClient.invalidateQueries({ queryKey: ['staff'] });

  const toggle = useMutation({
    mutationFn: (user: StaffUser) => staffFetch(`/staff/${user.id}/toggle`, { method: 'PATCH' }),
    onSuccess: (_, user) => {
      setNotice({ tone: 'success', text: `${user.name} ${user.isActive ? 'dinonaktifkan' : 'diaktifkan'}.` });
      reload();
    },
    onError: (error) => setNotice({ tone: 'error', text: errorText(error, 'Status staf gagal diubah. Coba lagi.') }),
  });

  const remove = useMutation({
    mutationFn: (user: StaffUser) => staffFetch(`/staff/${user.id}`, { method: 'DELETE' }),
    onSuccess: (_, user) => {
      setDeleting(null);
      setNotice({ tone: 'success', text: `Akun ${user.name} dihapus.` });
      reload();
    },
  });

  const resetMfa = useMutation({
    mutationFn: (user: StaffUser) => staffFetch(`/staff/${user.id}/mfa/reset`, { method: 'PATCH' }),
    onSuccess: (_, user) => {
      setResettingMfa(null);
      setNotice({ tone: 'success', text: `2FA ${user.name} direset. Staf mendaftar ulang saat login berikutnya.` });
      reload();
    },
  });

  const staff = staffQuery.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-extrabold text-ink">Daftar Staf &amp; Kasir</h2>
          <p className="text-sm font-semibold text-muted">Kelola hak akses kasir dan administrator outlet Matwona.</p>
        </div>
        <Button onClick={() => setAdding(true)}>+ Tambah Staf Baru</Button>
      </div>

      {notice && <AdminNotice notice={notice} />}

      {staffQuery.isError && (
        <div className="flex flex-col items-start gap-2">
          <AdminNotice notice={{ tone: 'error', text: errorText(staffQuery.error, 'Data staf belum bisa dimuat.') }} />
          <Button variant="secondary" onClick={() => void staffQuery.refetch()}>
            Coba lagi
          </Button>
        </div>
      )}

      {staffQuery.isPending ? (
        <p className="font-semibold text-muted">Memuat data staf...</p>
      ) : staffQuery.data && staff.length === 0 ? (
        <p className="font-semibold text-muted">Belum ada staf terdaftar.</p>
      ) : null}

      {staff.length > 0 && (
        <Card padding="none" className="overflow-x-auto">
          {/* Di bawah lg tiap baris ditumpuk supaya tombol aksi tidak tersembunyi di luar layar. */}
          <table className="block w-full text-left text-sm lg:table">
            <thead className="hidden border-b border-line bg-cream/30 text-xs font-black text-muted uppercase lg:table-header-group">
              <tr>
                <th className="px-5 py-3.5">Nama &amp; Email</th>
                <th className="px-5 py-3.5">Peran</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5">Terakhir Login</th>
                <th className="px-5 py-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-line lg:table-row-group">
              {staff.map((u) => (
                <tr key={u.id} aria-label={u.name} className="flex flex-wrap items-center gap-2 p-4 lg:table-row lg:p-0">
                  <td className="w-full min-w-0 break-words lg:w-auto lg:px-5 lg:py-4">
                    <p className="font-extrabold text-ink">{u.name}</p>
                    <p className="font-mono text-xs text-muted">{u.email}</p>
                  </td>
                  <td className="lg:px-5 lg:py-4">
                    <Badge tone={u.role === 'ADMIN' ? 'primary' : 'info'}>{u.role === 'ADMIN' ? 'Administrator' : 'Kasir / Staf'}</Badge>
                  </td>
                  <td className="flex flex-wrap gap-1.5 lg:table-cell lg:px-5 lg:py-4">
                    <Badge tone={u.isActive ? 'success' : 'neutral'}>{u.isActive ? 'Aktif' : 'Nonaktif'}</Badge>{' '}
                    {u.mfaEnabled && <Badge tone="primary">2FA</Badge>}{' '}
                    {u.mustChangePassword && <Badge tone="warning">Wajib ganti password</Badge>}
                  </td>
                  <td className="text-xs font-semibold whitespace-nowrap text-muted lg:px-5 lg:py-4">
                    {u.lastLoginAt ? formatLastLogin(u.lastLoginAt) : 'Belum pernah login'}
                  </td>
                  <td className="w-full lg:w-auto lg:px-5 lg:py-4">
                    <div className="flex flex-wrap items-center gap-2 whitespace-nowrap lg:justify-end">
                      <Button variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(u)}>
                        {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                      </Button>
                      <StaffPinButton
                        userId={u.id}
                        userName={u.name}
                        onSaved={() => setNotice({ tone: 'success', text: `PIN absensi ${u.name} diperbarui.` })}
                      />
                      <Button variant="secondary" onClick={() => setConfiguringPay(u)}>
                        Shift &amp; Gaji
                      </Button>
                      <Button variant="secondary" onClick={() => setResetting(u)}>
                        Reset Password
                      </Button>
                      {u.mfaEnabled && (
                        <Button variant="secondary" onClick={() => setResettingMfa(u)}>
                          Reset 2FA
                        </Button>
                      )}
                      <Button variant="danger-ghost" aria-label={`Hapus ${u.name}`} onClick={() => setDeleting(u)}>
                        Hapus
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <StaffAttendanceCard staff={staff} />

      {adding && (
        <AddStaffSheet
          onClose={() => setAdding(false)}
          onCreated={(name) => {
            setAdding(false);
            setNotice({ tone: 'success', text: `Akun ${name} dibuat.` });
            reload();
          }}
        />
      )}
      {resetting && (
        <ResetPasswordSheet
          user={resetting}
          onClose={() => setResetting(null)}
          onDone={() => {
            setNotice({ tone: 'success', text: `Password ${resetting.name} diperbarui.` });
            setResetting(null);
          }}
        />
      )}
      {configuringPay && (
        <CompensationSheet
          user={configuringPay}
          shifts={attendanceConfigQuery.data?.shifts ?? DEFAULT_ATTENDANCE_CONFIG.shifts}
          onClose={() => setConfiguringPay(null)}
          onDone={() => {
            setNotice({ tone: 'success', text: `Shift & tarif gaji ${configuringPay.name} diperbarui.` });
            setConfiguringPay(null);
            reload();
            void queryClient.invalidateQueries({ queryKey: ['admin-attendance-summary'] });
            void queryClient.invalidateQueries({ queryKey: ['attendance-staff-options'] });
          }}
        />
      )}
      <ConfirmSheet
        open={deleting !== null}
        title={`Hapus akun ${deleting?.name ?? ''}?`}
        confirmLabel="Hapus Akun"
        busy={remove.isPending}
        error={remove.isError ? errorText(remove.error, 'Gagal menghapus staf.') : null}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
      >
        <p className="text-sm">Akun yang dihapus tidak bisa dikembalikan, namun riwayat absensi tetap tersimpan sebagai arsip. Untuk menghentikan akses sementara, pakai Nonaktifkan.</p>
      </ConfirmSheet>
      <ConfirmSheet
        open={resettingMfa !== null}
        title={`Reset 2FA ${resettingMfa?.name ?? ''}?`}
        confirmLabel="Reset 2FA"
        busy={resetMfa.isPending}
        error={resetMfa.isError ? errorText(resetMfa.error, 'Gagal mereset 2FA.') : null}
        onConfirm={() => resettingMfa && resetMfa.mutate(resettingMfa)}
        onClose={() => {
          setResettingMfa(null);
          resetMfa.reset();
        }}
      >
        <p className="text-sm">Pakai bila HP staf hilang/ganti. Staf keluar dari semua perangkat dan harus memindai QR baru saat login.</p>
      </ConfirmSheet>
    </div>
  );
}
