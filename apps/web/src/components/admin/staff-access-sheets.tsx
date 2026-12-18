'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { changeStaffAccessSchema, STAFF_ACCESS_VALUES } from 'shared';
import type { PositionDto, StaffAccess } from 'shared';
import { BottomSheet, Button, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { AdminNotice } from './admin-notice';
import type { StaffUser } from './staff-admin';

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

export const SELECT =
  'min-h-12 w-full rounded-control border-[1.5px] border-line-strong bg-surface px-3.5 text-base text-ink focus:border-primary focus:outline-none';

export const ACCESS_OPTION_LABEL: Record<StaffAccess, string> = {
  CASHIER: 'Kasir (pesanan & pembayaran)',
  ADMIN: 'Administrator (akses lengkap)',
  NONE: 'Tanpa login (hanya absen PIN)',
};

/** Password awal bila admin tidak mengisinya; harus sama dengan `defaultPasswordFor` di `StaffService`. */
export const DEFAULT_PASSWORD = { ADMIN: 'Admin123!', CASHIER: 'Kasir123!' } as const;

/** Jabatan aktif untuk dropdown. Kunci `['positions', 'active']` ikut dibatalkan saat jabatan berubah. */
export function useActivePositions() {
  return useQuery({ queryKey: ['positions', 'active'], queryFn: () => staffFetch<PositionDto[]>('/positions') });
}

export function ChangeAccessSheet({
  user,
  onClose,
  onDone,
}: {
  user: StaffUser;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const options = STAFF_ACCESS_VALUES.filter((a) => a !== user.access);
  const [access, setAccess] = useState<StaffAccess>(options[0] ?? 'CASHIER');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<Partial<Record<'email' | 'password' | 'pin' | 'form', string>>>({});

  const fromNone = user.access === 'NONE';
  const toNone = access === 'NONE';

  const change = useMutation({
    mutationFn: (body: object) => staffFetch(`/staff/${user.id}/access`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => onDone(`Hak akses ${user.name} diubah menjadi ${ACCESS_OPTION_LABEL[access].split(' (')[0]}.`),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (fromNone && !toNone && !email.trim()) found.email = 'Email wajib untuk staf yang bisa login.';
    if (toNone && !user.hasPin && !pin.trim()) found.pin = 'Atur PIN absensi agar karyawan tetap bisa absen.';
    if (toNone && !user.positionName) found.form = 'Atur jabatan dulu: karyawan tanpa login wajib punya jabatan.';

    const parsed = changeStaffAccessSchema.safeParse({
      access,
      email: fromNone && !toNone ? email.trim() || undefined : undefined,
      password: fromNone && !toNone ? password.trim() || undefined : undefined,
      pin: toNone ? pin.trim() || undefined : undefined,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'email' || key === 'password' || key === 'pin') found[key] ??= issue.message;
      }
    }
    setErrors(found);
    if (Object.keys(found).length > 0 || !parsed.success) return;
    change.mutate(parsed.data);
  };

  return (
    <BottomSheet open onClose={onClose} title={`Ubah hak akses ${user.name}`}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          Hak akses sekarang: <span className="font-bold text-ink">{ACCESS_OPTION_LABEL[user.access].split(' (')[0]}</span>
        </p>
        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          Hak akses baru
          <select
            value={access}
            onChange={(e) => {
              setAccess(e.target.value as StaffAccess);
              setErrors({});
            }}
            className={SELECT}
          >
            {options.map((a) => (
              <option key={a} value={a}>
                {ACCESS_OPTION_LABEL[a]}
              </option>
            ))}
          </select>
        </label>

        {fromNone && !toNone && (
          <>
            <Input
              label="Email Login"
              type="email"
              placeholder="nama@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={errors.email}
            />
            <Input
              label="Password Sementara (Opsional)"
              type="password"
              autoComplete="new-password"
              hint={`Staf wajib menggantinya saat login pertama. Bila dikosongkan: ${DEFAULT_PASSWORD[access as 'ADMIN' | 'CASHIER']}.`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={errors.password}
            />
          </>
        )}

        {toNone && (
          <>
            <p className="rounded-control bg-warning-soft p-3 text-sm font-semibold text-ink">
              Email, password, dan 2FA dihapus, dan {user.name} keluar dari semua perangkat. PIN absensi dan riwayat absensi tetap.
            </p>
            {!user.hasPin && (
              <Input
                label="PIN Absensi (4–6 digit)"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                error={errors.pin}
              />
            )}
          </>
        )}

        {!fromNone && !toNone && (
          <p className="text-sm text-muted">
            {access === 'CASHIER'
              ? `${user.name} tidak bisa lagi membuka dashboard admin dan perlu login ulang.`
              : `${user.name} mendapat akses ke dashboard admin.`}
          </p>
        )}

        {errors.form && <AdminNotice notice={{ tone: 'error', text: errors.form }} />}
        {change.isError && <AdminNotice notice={{ tone: 'error', text: errorText(change.error, 'Gagal mengubah hak akses.') }} />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" fullWidth loading={change.isPending}>
            Simpan Hak Akses
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}

export function ChangePositionSheet({
  user,
  onClose,
  onDone,
}: {
  user: StaffUser;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const positions = useActivePositions();
  const [positionId, setPositionId] = useState(user.positionId ?? '');

  const change = useMutation({
    mutationFn: (value: string) =>
      staffFetch(`/staff/${user.id}/position`, { method: 'PATCH', body: JSON.stringify({ positionId: value || null }) }),
    onSuccess: (_, value) => {
      const name = positions.data?.find((p) => p.id === value)?.name;
      onDone(name ? `Jabatan ${user.name} diubah menjadi ${name}.` : `Jabatan ${user.name} dikosongkan.`);
    },
  });

  // Jabatan saat ini bisa saja sudah nonaktif, tetap tampilkan agar pilihan awal tidak kosong.
  const list = positions.data ?? [];
  const showCurrent = user.positionId && !list.some((p) => p.id === user.positionId);

  return (
    <BottomSheet open onClose={onClose} title={`Ubah jabatan ${user.name}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate(positionId);
        }}
        className="flex flex-col gap-3"
      >
        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          Jabatan
          <select value={positionId} onChange={(e) => setPositionId(e.target.value)} className={SELECT} disabled={positions.isPending}>
            {user.access !== 'NONE' && <option value="">Tanpa jabatan</option>}
            {showCurrent && <option value={user.positionId ?? ''}>{user.positionName} (nonaktif)</option>}
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {user.access === 'NONE' && <p className="text-xs text-muted">Karyawan tanpa login wajib punya jabatan.</p>}
        {positions.isError && <AdminNotice notice={{ tone: 'error', text: errorText(positions.error, 'Daftar jabatan belum bisa dimuat.') }} />}
        {change.isError && <AdminNotice notice={{ tone: 'error', text: errorText(change.error, 'Gagal mengubah jabatan.') }} />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" fullWidth loading={change.isPending} disabled={positions.isPending}>
            Simpan Jabatan
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
