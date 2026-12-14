'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import {
  disableMfaSchema,
  enableMfaSchema,
  needsAccountSetup,
  updateCredentialsSchema,
} from 'shared';
import type { AuthSession, AuthUser, MfaEnabledDto, MfaSetupDto } from 'shared';
import { Badge, Button, Card, Input, Logo } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { safeNextPath } from './login-form';
import { useStaffSession } from './use-staff-session';

const errMsg = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

function NoticeBox({ tone, text }: { tone: 'error' | 'success' | 'warning'; text: string }) {
  const styles = {
    error: 'border-danger/30 bg-danger-soft text-danger-strong',
    success: 'border-primary/25 bg-success-soft text-primary-hover',
    warning: 'border-warning/30 bg-warning-soft text-warning',
  }[tone];
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`rounded-control border p-3 text-sm font-semibold ${styles}`}>
      {text}
    </p>
  );
}

function CredentialsCard({ user, onUpdated }: { user: AuthUser; onUpdated: (nextUser: AuthUser) => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [email, setEmail] = useState(user.emailChangeRequired ? '' : user.email);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pin, setPin] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [savedText, setSavedText] = useState<string | null>(null);

  const credentialsRequired = Boolean(user.mustChangePassword || user.emailChangeRequired);
  const mutation = useMutation({
    mutationFn: (payload: { currentPassword: string; newPassword?: string; email?: string; pin?: string }) =>
      staffFetch<AuthSession>('/auth/credentials', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (session) => {
      onUpdated(session.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPin('');
      setEmail(session.user.email);
      setFieldErrors({});
      setSavedText('Kredensial akun berhasil diperbarui.');
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    setSavedText(null);
    const errors: Record<string, string> = {};

    if (user.mustChangePassword && !newPassword) {
      errors.newPassword = 'Password baru wajib diisi';
    }
    if (user.emailChangeRequired && !email.trim()) {
      errors.email = 'Email asli wajib diisi';
    }
    if (newPassword && newPassword !== confirmPassword) {
      errors.confirmPassword = 'Konfirmasi password tidak cocok';
    }

    const trimmedEmail = email.trim().toLowerCase();
    const emailChanged = trimmedEmail !== '' && trimmedEmail !== user.email.toLowerCase();
    const payload = {
      currentPassword,
      ...(newPassword ? { newPassword } : {}),
      ...(emailChanged || user.emailChangeRequired ? { email: trimmedEmail } : {}),
      ...(pin.trim() ? { pin: pin.trim() } : {}),
    };

    const parsed = updateCredentialsSchema.safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        errors[key] ??= issue.message;
      }
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    mutation.mutate(parsed.data!);
  }

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-ink">1. Kredensial Akun</h2>
          <p className="text-sm text-muted">Atur email asli, password pribadi, dan PIN absensi Anda.</p>
        </div>
        <Badge tone={credentialsRequired ? 'warning' : 'success'}>{credentialsRequired ? 'Wajib' : 'Selesai'}</Badge>
      </div>

      {savedText && <NoticeBox tone="success" text={savedText} />}
      {mutation.isError && <NoticeBox tone="error" text={errMsg(mutation.error, 'Gagal memperbarui kredensial.')} />}
      {fieldErrors.form && <NoticeBox tone="error" text={fieldErrors.form} />}

      <form onSubmit={submit} noValidate className="flex flex-col gap-3.5">
        <Input
          label="Password saat ini"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          error={fieldErrors.currentPassword}
        />
        <Input
          label={user.emailChangeRequired ? 'Email asli (wajib)' : 'Email'}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="nama@email.com"
          hint={
            user.emailChangeRequired
              ? `Email saat ini (${user.email}) adalah email contoh. Ganti ke email asli Anda.`
              : 'Kosongkan perubahan bila email tidak diganti.'
          }
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
        />
        <Input
          label={user.mustChangePassword ? 'Password baru (wajib)' : 'Password baru (opsional)'}
          type="password"
          autoComplete="new-password"
          hint="Minimal 10 karakter, mengandung huruf besar, huruf kecil, dan angka."
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          error={fieldErrors.newPassword}
        />
        <Input
          label="Konfirmasi password baru"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          error={fieldErrors.confirmPassword}
        />
        <Input
          label={user.mustChangePassword && user.hasPin ? 'PIN absensi baru' : 'PIN absensi baru (opsional)'}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          placeholder="4–6 digit angka"
          hint={
            user.mustChangePassword && user.hasPin
              ? 'Bila masih memakai PIN bawaan 1234, wajib diganti ke 4–6 digit unik.'
              : 'Opsional. 4–6 digit angka yang tidak mudah ditebak.'
          }
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          error={fieldErrors.pin}
        />
        <Button type="submit" size="lg" loading={mutation.isPending} className="mt-1">
          {mutation.isPending ? 'Menyimpan…' : 'Simpan Kredensial'}
        </Button>
      </form>
    </Card>
  );
}

function MfaCard({
  user,
  onMfaChanged,
  onRecoveryPending,
}: {
  user: AuthUser;
  onMfaChanged: () => Promise<void>;
  onRecoveryPending: (pending: boolean) => void;
}) {
  const [setupData, setSetupData] = useState<MfaSetupDto | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState<string | undefined>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [savedRecovery, setSavedRecovery] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  const [disabling, setDisabling] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disableErrors, setDisableErrors] = useState<Record<string, string>>({});

  const startSetup = useMutation({
    mutationFn: () => staffFetch<MfaSetupDto>('/auth/mfa/setup', { method: 'POST' }),
    onSuccess: (data) => {
      setSetupData(data);
      setOtpCode('');
      setOtpError(undefined);
    },
  });

  const confirmEnable = useMutation({
    mutationFn: (code: string) =>
      staffFetch<MfaEnabledDto>('/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ code }) }),
    onSuccess: async (data) => {
      setSetupData(null);
      setOtpCode('');
      setRecoveryCodes(data.recoveryCodes);
      setSavedRecovery(false);
      onRecoveryPending(true);
      await onMfaChanged();
    },
  });

  const disableMutation = useMutation({
    mutationFn: (payload: { password: string; code: string }) =>
      staffFetch('/auth/mfa/disable', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: async () => {
      setDisabling(false);
      setDisablePassword('');
      setDisableCode('');
      setDisableErrors({});
      await onMfaChanged();
    },
  });

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedText(label);
      setTimeout(() => setCopiedText(null), 2500);
    } catch {
      setCopiedText('Gagal menyalin otomatis. Salin secara manual.');
    }
  }

  function handleEnable(event: FormEvent) {
    event.preventDefault();
    const parsed = enableMfaSchema.safeParse({ code: otpCode });
    if (!parsed.success) {
      setOtpError(parsed.error.issues[0]?.message ?? 'Kode harus 6 digit');
      return;
    }
    setOtpError(undefined);
    confirmEnable.mutate(parsed.data.code);
  }

  function handleDisable(event: FormEvent) {
    event.preventDefault();
    const parsed = disableMfaSchema.safeParse({ password: disablePassword, code: disableCode });
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) errs[String(issue.path[0])] ??= issue.message;
      setDisableErrors(errs);
      return;
    }
    setDisableErrors({});
    disableMutation.mutate(parsed.data);
  }

  const badge = user.mfaEnabled
    ? { tone: 'success' as const, label: 'Aktif' }
    : user.mfaSetupRequired
      ? { tone: 'warning' as const, label: 'Wajib untuk Admin' }
      : { tone: 'neutral' as const, label: 'Opsional' };

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-ink">2. Autentikasi 2 Faktor (2FA)</h2>
          <p className="text-sm text-muted">
            Lindungi login dengan aplikasi authenticator (Google Authenticator, Authy, 1Password).
          </p>
        </div>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>

      {copiedText && <NoticeBox tone="success" text={copiedText} />}

      {recoveryCodes ? (
        <div className="flex flex-col gap-3.5">
          <NoticeBox
            tone="warning"
            text="Simpan 8 kode pemulihan di bawah ini sekarang. Kode hanya ditampilkan sekali dan dipakai jika HP Anda hilang."
          />
          <div className="grid grid-cols-2 gap-2 rounded-control border border-line bg-cream/40 p-3 font-mono text-sm font-bold text-ink">
            {recoveryCodes.map((code) => (
              <span key={code} className="rounded bg-surface px-2.5 py-1.5 text-center">
                {code}
              </span>
            ))}
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void copy(recoveryCodes.join('\n'), 'Semua kode pemulihan disalin.')}
          >
            Salin Semua Kode
          </Button>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm font-semibold text-ink">
            <input
              type="checkbox"
              checked={savedRecovery}
              onChange={(e) => setSavedRecovery(e.target.checked)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span>Saya sudah menyimpan kode pemulihan di tempat yang aman.</span>
          </label>
          <Button
            type="button"
            disabled={!savedRecovery}
            onClick={() => {
              setRecoveryCodes(null);
              onRecoveryPending(false);
            }}
          >
            Konfirmasi Kode Tersimpan
          </Button>
        </div>
      ) : user.mfaEnabled ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink">
            2FA aktif untuk akun ini. Setiap kali login, Anda akan diminta 6 digit kode dari aplikasi authenticator.
          </p>
          {user.role === 'ADMIN' ? (
            <p className="text-xs text-muted">
              2FA wajib untuk akun admin. Jika ganti HP, minta admin lain menekan &ldquo;Reset 2FA&rdquo; di menu Kelola Staf.
            </p>
          ) : !disabling ? (
            <div>
              <Button type="button" variant="secondary" onClick={() => setDisabling(true)}>
                Matikan 2FA
              </Button>
            </div>
          ) : (
            <form onSubmit={handleDisable} noValidate className="flex flex-col gap-3 rounded-control border border-line p-4">
              {disableMutation.isError && (
                <NoticeBox tone="error" text={errMsg(disableMutation.error, 'Gagal mematikan 2FA.')} />
              )}
              <Input
                label="Password"
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                error={disableErrors.password}
              />
              <Input
                label="Kode authenticator atau kode pemulihan"
                type="text"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                error={disableErrors.code}
              />
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setDisabling(false)}>
                  Batal
                </Button>
                <Button type="submit" variant="danger" loading={disableMutation.isPending}>
                  Konfirmasi Matikan 2FA
                </Button>
              </div>
            </form>
          )}
        </div>
      ) : setupData ? (
        <div className="flex flex-col gap-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink">
            <li>Buka Google Authenticator / Authy di HP Anda.</li>
            <li>Pindai QR di bawah atau masukkan kunci manual.</li>
            <li>Ketik 6 digit kode yang muncul untuk mengaktifkan 2FA.</li>
          </ol>
          <div className="flex flex-col items-center gap-3 rounded-control border border-line bg-surface p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={setupData.qrDataUrl}
              alt="QR Code 2FA Authenticator"
              width={220}
              height={220}
              className="rounded-lg border border-line bg-white p-2"
            />
            <div className="flex w-full flex-col items-center gap-1.5 text-center">
              <span className="text-xs font-bold text-muted">Kunci manual</span>
              <code className="max-w-full rounded bg-cream/60 px-3 py-1.5 font-mono text-xs font-bold break-all text-ink">
                {setupData.secret}
              </code>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void copy(setupData.secret, 'Kunci manual 2FA disalin.')}
              >
                Salin Kunci
              </Button>
            </div>
          </div>

          {confirmEnable.isError && (
            <NoticeBox tone="error" text={errMsg(confirmEnable.error, 'Gagal mengaktifkan 2FA.')} />
          )}
          <form onSubmit={handleEnable} noValidate className="flex flex-col gap-3">
            <Input
              label="Kode 6 digit dari authenticator"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              error={otpError}
            />
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => startSetup.mutate()} loading={startSetup.isPending}>
                Buat QR Baru
              </Button>
              <Button type="submit" fullWidth loading={confirmEnable.isPending}>
                Aktifkan 2FA
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {user.emailChangeRequired && (
            <p className="text-xs font-semibold text-muted">
              Tips: ganti email pada bagian 1 terlebih dahulu agar nama akun di aplikasi authenticator memakai email asli Anda.
            </p>
          )}
          {startSetup.isError && (
            <NoticeBox tone="error" text={errMsg(startSetup.error, 'Gagal memulai pendaftaran 2FA.')} />
          )}
          <div>
            <Button type="button" onClick={() => startSetup.mutate()} loading={startSetup.isPending}>
              Mulai Setup 2FA
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Halaman setup keamanan login pertama & pengelolaan password/2FA staf. */
export function AccountSetupView() {
  const session = useStaffSession(['ADMIN', 'CASHIER'], { allowDuringSetup: true });
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [recoveryPending, setRecoveryPending] = useState(false);

  if (session.status === 'loading') {
    return <main className="min-h-dvh" aria-busy="true" aria-label="Memuat pengaturan akun" />;
  }
  if (session.status === 'error') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-bold text-ink">Halaman belum bisa dimuat</h1>
        <Button onClick={session.retry}>Coba lagi</Button>
      </main>
    );
  }
  if (session.status === 'forbidden') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md items-center justify-center p-6 text-center">
        <h1 className="text-xl font-bold text-ink">Akses ditolak.</h1>
      </main>
    );
  }

  const { user, logout } = session;
  const setupStillNeeded = needsAccountSetup(user);
  const dashboardUrl = safeNextPath(params.get('next'), user.role === 'ADMIN' ? '/admin' : '/cashier');

  const pendingTasks: string[] = [];
  if (user.mustChangePassword) pendingTasks.push('Ganti password sementara/default');
  if (user.emailChangeRequired) pendingTasks.push('Ganti email placeholder ke email asli');
  if (user.mfaSetupRequired) pendingTasks.push('Aktifkan 2FA dengan aplikasi authenticator');

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="bg-primary px-4 py-3 sm:px-8">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Logo width={112} priority />
            <span className="rounded-md border border-cream/50 px-2 py-0.5 text-xs font-extrabold text-cream">
              Keamanan Akun
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!setupStillNeeded && !recoveryPending && (
              <Link
                href={dashboardUrl}
                className="inline-flex min-h-10 items-center rounded-control bg-cream/15 px-3 text-sm font-bold text-cream hover:bg-cream/25"
              >
                Dashboard
              </Link>
            )}
            <Button variant="inverse" onClick={() => void logout()}>
              Keluar
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6 pb-20 sm:px-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-extrabold text-primary">
            {setupStillNeeded ? 'Selesaikan Pengaturan Keamanan Akun' : 'Keamanan Akun'}
          </h1>
          <p className="text-sm text-muted">
            Masuk sebagai <strong className="text-ink">{user.name}</strong> ({user.email}) ·{' '}
            {user.role === 'ADMIN' ? 'Administrator' : 'Kasir'}
          </p>
        </div>

        {setupStillNeeded ? (
          <Card className="border-warning/35 bg-warning-soft">
            <p className="text-sm font-extrabold text-warning">Langkah wajib sebelum masuk dashboard:</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm font-semibold text-warning">
              {pendingTasks.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </Card>
        ) : !recoveryPending ? (
          <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/25 bg-success-soft">
            <p className="text-sm font-bold text-primary-hover">Pengaturan keamanan akun Anda sudah lengkap.</p>
            <Button onClick={() => router.replace(dashboardUrl)}>Lanjut ke Dashboard</Button>
          </Card>
        ) : null}

        <CredentialsCard
          user={user}
          onUpdated={(nextUser) => {
            queryClient.setQueryData(['me'], nextUser);
          }}
        />

        <MfaCard
          user={user}
          onMfaChanged={async () => {
            await queryClient.invalidateQueries({ queryKey: ['me'] });
          }}
          onRecoveryPending={setRecoveryPending}
        />
      </main>
    </div>
  );
}
