import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AuthUser } from 'shared';
import { staffFetch } from '@/lib/staff-api';
import { AccountSetupView } from './account-setup-form';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/account/setup',
  useSearchParams: () => ({ get: () => '/admin' }),
}));
vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
const staffFetchMock = vi.mocked(staffFetch);

const adminNeedsSetup: AuthUser = {
  id: 'u-admin',
  outletId: 'o1',
  name: 'Owner Matwona',
  email: 'admin@matwona.local',
  role: 'ADMIN',
  hasPin: true,
  mustChangePassword: true,
  emailChangeRequired: true,
  mfaEnabled: false,
  mfaSetupRequired: true,
};

function renderSetup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AccountSetupView />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  staffFetchMock.mockReset();
  replace.mockReset();
});

describe('AccountSetupView (setup keamanan login pertama & 2FA)', () => {
  it('menampilkan daftar wajib setup lalu mengirim pembaruan kredensial', async () => {
    const updatedUser: AuthUser = {
      ...adminNeedsSetup,
      email: 'owner@matwona.com',
      mustChangePassword: false,
      emailChangeRequired: false,
    };
    staffFetchMock.mockImplementation(async (path) => {
      if (path === '/auth/me') return adminNeedsSetup;
      if (path === '/auth/credentials') return { user: updatedUser, csrfToken: 'new-csrf' };
      throw new Error(`unexpected ${path}`);
    });

    renderSetup();
    expect(await screen.findByText('Selesaikan Pengaturan Keamanan Akun')).toBeTruthy();
    expect(screen.getByText('Ganti password sementara/default')).toBeTruthy();
    expect(screen.getByText('Ganti email placeholder ke email asli')).toBeTruthy();
    expect(screen.getByText('Aktifkan 2FA dengan aplikasi authenticator')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Password saat ini'), { target: { value: 'Admin123!' } });
    fireEvent.change(screen.getByLabelText('Email asli (wajib)'), { target: { value: 'owner@matwona.com' } });
    fireEvent.change(screen.getByLabelText('Password baru (wajib)'), { target: { value: 'MatwonaAman2026' } });
    fireEvent.change(screen.getByLabelText('Konfirmasi password baru'), { target: { value: 'MatwonaAman2026' } });
    fireEvent.change(screen.getByLabelText('PIN absensi baru'), { target: { value: '8392' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Kredensial' }));

    expect(await screen.findByText('Kredensial akun berhasil diperbarui.')).toBeTruthy();
    expect(staffFetchMock).toHaveBeenCalledWith('/auth/credentials', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: 'Admin123!',
        newPassword: 'MatwonaAman2026',
        email: 'owner@matwona.com',
        pin: '8392',
      }),
    });
  });

  it('memulai setup 2FA, menampilkan QR & mengaktifkan dengan kode 6 digit lalu menampilkan kode pemulihan', async () => {
    let mfaEnabled = false;
    staffFetchMock.mockImplementation(async (path) => {
      if (path === '/auth/me') {
        return {
          ...adminNeedsSetup,
          email: 'owner@matwona.com',
          mustChangePassword: false,
          emailChangeRequired: false,
          mfaEnabled,
          mfaSetupRequired: !mfaEnabled,
        };
      }
      if (path === '/auth/mfa/setup') {
        return {
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUrl: 'otpauth://totp/Matwona:owner@matwona.com?secret=JBSWY3DPEHPK3PXP',
          qrDataUrl: 'data:image/png;base64,AAA=',
        };
      }
      if (path === '/auth/mfa/enable') {
        mfaEnabled = true;
        return { recoveryCodes: ['aaaa-1111', 'bbbb-2222'] };
      }
      throw new Error(`unexpected ${path}`);
    });

    renderSetup();
    fireEvent.click(await screen.findByRole('button', { name: 'Mulai Setup 2FA' }));

    expect(await screen.findByAltText('QR Code 2FA Authenticator')).toBeTruthy();
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Kode 6 digit dari authenticator'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aktifkan 2FA' }));

    expect(await screen.findByText('aaaa-1111')).toBeTruthy();
    expect(screen.getByText('bbbb-2222')).toBeTruthy();

    const confirmBtn = screen.getByRole('button', { name: 'Konfirmasi Kode Tersimpan' }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Lanjut ke Dashboard' })).toBeTruthy());
  });
});
