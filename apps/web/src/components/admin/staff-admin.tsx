'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { createStaffSchema, resetStaffPasswordSchema } from 'shared';
import type { CreateStaffInput, StaffAccess } from 'shared';
import { Badge, BottomSheet, Button, Card, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { ConfirmSheet } from './confirm-sheet';
import { AdminNotice, type Notice } from './admin-notice';
import { StaffAttendanceCard, StaffPinButton } from './staff-attendance-card';
import { PositionsCard } from './positions-card';
import {
  ACCESS_OPTION_LABEL,
  ChangeAccessSheet,
  ChangePositionSheet,
  DEFAULT_PASSWORD,
  SELECT,
  useActivePositions,
} from './staff-access-sheets';

export interface StaffUser {
  id: string;
  name: string;
  /** NULL = karyawan tanpa login. */
  email: string | null;
  role: 'ADMIN' | 'CASHIER' | null;
  access: StaffAccess;
  positionId: string | null;
  positionName: string | null;
  isActive: boolean;
  hasPin?: boolean;
  mfaEnabled?: boolean;
  mustChangePassword?: boolean;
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

function AddStaffSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [access, setAccess] = useState<StaffAccess>('CASHIER');
  const [pin, setPin] = useState('');
  const [positionId, setPositionId] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof CreateStaffInput, string>>>({});
  const positions = useActivePositions();
  const noLogin = access === 'NONE';

  const create = useMutation({
    mutationFn: (input: CreateStaffInput) => staffFetch<StaffUser>('/staff', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (_, input) => onCreated(input.name),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = createStaffSchema.safeParse({
      name: name.trim(),
      access,
      email: noLogin ? undefined : email.trim() || undefined,
      password: noLogin ? undefined : password.trim() || undefined,
      pin: pin.trim() || undefined,
      positionId: positionId || undefined,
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
        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          Hak Akses
          <select value={access} onChange={(e) => setAccess(e.target.value as StaffAccess)} className={SELECT}>
            <option value="CASHIER">{ACCESS_OPTION_LABEL.CASHIER}</option>
            <option value="ADMIN">{ACCESS_OPTION_LABEL.ADMIN}</option>
            <option value="NONE">{ACCESS_OPTION_LABEL.NONE}</option>
          </select>
        </label>
        {noLogin ? (
          <p className="rounded-control bg-primary-soft p-3 text-sm font-semibold text-primary-hover">
            Karyawan tanpa login tidak punya email atau password dan tidak bisa membuka dashboard. Ia hanya absen di perangkat kasir
            memakai PIN.
          </p>
        ) : (
          <>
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
              hint={`Password sementara, staf wajib menggantinya saat login pertama. Bila dikosongkan: ${DEFAULT_PASSWORD[access as 'ADMIN' | 'CASHIER']}.`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
            />
          </>
        )}
        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          {noLogin ? 'Jabatan' : 'Jabatan (Opsional)'}
          <select
            value={positionId}
            onChange={(e) => setPositionId(e.target.value)}
            disabled={positions.isPending}
            aria-invalid={Boolean(fieldErrors.positionId)}
            className={SELECT}
          >
            <option value="">{noLogin ? 'Pilih jabatan...' : 'Tanpa jabatan'}</option>
            {(positions.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {fieldErrors.positionId && <span className="text-sm font-semibold text-danger-strong">{fieldErrors.positionId}</span>}
        </label>
        <Input
          label={noLogin ? 'PIN Absensi (4–6 digit)' : 'PIN Absensi (Opsional)'}
          type="password"
          inputMode="numeric"
          maxLength={6}
          autoComplete="off"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          error={fieldErrors.pin}
        />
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

/** Kelola akun staf (FR-021) dan rekap absensi (FR-030). */
export function StaffAdmin() {
  const queryClient = useQueryClient();
  const staffQuery = useQuery({ queryKey: ['staff'], queryFn: () => staffFetch<StaffUser[]>('/staff') });
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<StaffUser | null>(null);
  const [deleting, setDeleting] = useState<StaffUser | null>(null);
  const [resettingMfa, setResettingMfa] = useState<StaffUser | null>(null);
  const [changingAccess, setChangingAccess] = useState<StaffUser | null>(null);
  const [changingPosition, setChangingPosition] = useState<StaffUser | null>(null);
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
          <h2 className="text-base font-extrabold text-ink">Daftar Karyawan &amp; Akun Staf</h2>
          <p className="text-sm font-semibold text-muted">Kelola jabatan dan hak akses karyawan outlet Matwona, termasuk yang hanya absen tanpa login.</p>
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
                <th className="px-5 py-3.5">Jabatan &amp; Akses</th>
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
                    <p className="font-mono text-xs text-muted">{u.email ?? 'Tanpa email (absen PIN saja)'}</p>
                  </td>
                  <td className="lg:px-5 lg:py-4">
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone={u.access === 'ADMIN' ? 'primary' : u.access === 'CASHIER' ? 'info' : 'neutral'}>
                        {u.access === 'ADMIN' ? 'Administrator' : u.access === 'CASHIER' ? 'Kasir' : 'Tanpa login'}
                      </Badge>
                      <Badge tone={u.positionName ? 'cream' : 'neutral'}>{u.positionName ?? 'Belum ada jabatan'}</Badge>
                    </div>
                  </td>
                  <td className="flex flex-wrap gap-1.5 lg:table-cell lg:px-5 lg:py-4">
                    <Badge tone={u.isActive ? 'success' : 'neutral'}>{u.isActive ? 'Aktif' : 'Nonaktif'}</Badge>{' '}
                    {u.mfaEnabled && <Badge tone="primary">2FA</Badge>}{' '}
                    {u.mustChangePassword && <Badge tone="warning">Wajib ganti password</Badge>}
                  </td>
                  <td className="text-xs font-semibold whitespace-nowrap text-muted lg:px-5 lg:py-4">
                    {u.access === 'NONE' ? 'Tidak login' : u.lastLoginAt ? formatLastLogin(u.lastLoginAt) : 'Belum pernah login'}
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
                      <Button variant="secondary" aria-label={`Ubah jabatan ${u.name}`} onClick={() => setChangingPosition(u)}>
                        Jabatan
                      </Button>
                      <Button variant="secondary" aria-label={`Ubah hak akses ${u.name}`} onClick={() => setChangingAccess(u)}>
                        Hak Akses
                      </Button>
                      {u.access !== 'NONE' && (
                        <Button variant="secondary" onClick={() => setResetting(u)}>
                          Reset Password
                        </Button>
                      )}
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

      <PositionsCard />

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
      {changingAccess && (
        <ChangeAccessSheet
          user={changingAccess}
          onClose={() => setChangingAccess(null)}
          onDone={(message) => {
            setChangingAccess(null);
            setNotice({ tone: 'success', text: message });
            reload();
            void queryClient.invalidateQueries({ queryKey: ['attendance-staff-options'] });
          }}
        />
      )}
      {changingPosition && (
        <ChangePositionSheet
          user={changingPosition}
          onClose={() => setChangingPosition(null)}
          onDone={(message) => {
            setChangingPosition(null);
            setNotice({ tone: 'success', text: message });
            reload();
            void queryClient.invalidateQueries({ queryKey: ['positions'] });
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
        <p className="text-sm">
          Akun yang dihapus tidak bisa dikembalikan. Staf yang sudah punya riwayat absensi tidak bisa dihapus; pakai Nonaktifkan untuk
          menghentikan akses.
        </p>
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
