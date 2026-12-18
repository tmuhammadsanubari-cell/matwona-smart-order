import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ErrorCode } from 'shared';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { StaffAdmin } from './staff-admin';

vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
const fetchMock = vi.mocked(staffFetch);

const kasir = { id: 'u2', name: 'Kasir 1', email: 'kasir@matwona.local', role: 'CASHIER', isActive: true, lastLoginAt: null, createdAt: '2026-11-01T00:00:00Z' };
const fail = (message: string) => new ApiClientError(400, { code: ErrorCode.VALIDATION_ERROR, message });

let handler: (path: string, init?: RequestInit) => unknown;

beforeEach(() => {
  handler = () => undefined;
  fetchMock.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    const custom = handler(path, init);
    if (custom !== undefined) return custom;
    if (path === '/staff') return [kasir];
    if (path === '/attendance/staff-options') return [];
    if (path === '/attendance/config') {
      return {
        shifts: [{ id: 'pagi', name: 'Shift Pagi', startTime: '10:00', endTime: '16:00' }],
        lateGraceMinutes: 10,
      };
    }
    if (path.startsWith('/attendance/summary?')) {
      return {
        from: '2026-12-01',
        to: '2026-12-31',
        totalShifts: 1,
        totalWorkMinutes: 360,
        totalLateMinutes: 15,
        totalEstimatedPay: 1_200_000,
        rows: [
          {
            key: 'u2',
            userId: 'u2',
            userName: 'Kasir 1',
            userRole: 'CASHIER',
            isDeletedUser: false,
            defaultShiftId: 'pagi',
            presentDays: 0,
            lateDays: 1,
            permitDays: 0,
            sickDays: 0,
            leaveDays: 0,
            absentDays: 0,
            openShifts: 0,
            totalWorkMinutes: 360,
            totalLateMinutes: 15,
            hourlyRate: null,
            dailyRate: null,
            monthlySalary: 1_200_000,
            latePenaltyPerMin: null,
            estimatedBasePay: 1_200_000,
            lateDeduction: 0,
            estimatedNetPay: 1_200_000,
          },
        ],
      };
    }
    if (path.startsWith('/attendance?')) return [];
    throw new Error(`unexpected ${path}`);
  });
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <StaffAdmin />
    </QueryClientProvider>,
  );
}
const row = () => screen.findByRole('row', { name: 'Kasir 1' });

describe('Admin kelola staf (FR-021)', () => {
  it('API gagal → pesan error dan coba lagi, tanpa data contoh', async () => {
    let down = true;
    handler = (path) => {
      if (path === '/staff' && down) throw fail('Server sedang bermasalah.');
      return undefined;
    };
    renderPage();
    expect((await screen.findByRole('alert')).textContent).toBe('Server sedang bermasalah.');
    expect(screen.queryByText('Owner Matwona')).toBeNull();

    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(await row()).toBeTruthy();
  });

  it('gagal menonaktifkan → status tidak berubah dan error ditampilkan', async () => {
    handler = (path) => {
      if (path === '/staff/u2/toggle') throw fail('Tidak dapat menonaktifkan akun sendiri.');
      return undefined;
    };
    renderPage();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Nonaktifkan' }));

    expect((await screen.findByRole('alert')).textContent).toContain('akun sendiri');
    expect(within(await row()).getByText('Aktif')).toBeTruthy();
  });

  it('tambah staf: validasi dulu, password kosong tidak dikirim', async () => {
    handler = (path, init) => (path === '/staff' && init?.method === 'POST' ? { ...kasir, id: 'u3' } : undefined);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '+ Tambah Staf Baru' }));
    const sheet = screen.getByRole('dialog', { name: 'Tambah Staf Baru' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Akun' }));
    expect(within(sheet).getByText('Nama minimal 2 karakter')).toBeTruthy();

    fireEvent.change(within(sheet).getByLabelText('Nama Lengkap'), { target: { value: 'Siti' } });
    fireEvent.change(within(sheet).getByLabelText('Email Login'), { target: { value: 'siti@matwona.local' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Akun' }));

    expect(await screen.findByText('Akun Siti dibuat.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/staff', {
      method: 'POST',
      body: JSON.stringify({ name: 'Siti', email: 'siti@matwona.local', role: 'CASHIER' }),
    });
  });

  it('reset password minimal 8 karakter lalu dikirim ke server', async () => {
    handler = (path) => (path === '/staff/u2/password' ? { message: 'ok' } : undefined);
    renderPage();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Reset Password' }));
    const sheet = screen.getByRole('dialog', { name: 'Reset password Kasir 1' });

    fireEvent.change(within(sheet).getByLabelText('Password baru'), { target: { value: 'pendek' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Password' }));
    expect(within(sheet).getByText('Password baru minimal 8 karakter')).toBeTruthy();

    fireEvent.change(within(sheet).getByLabelText('Password baru'), { target: { value: 'RahasiaBaru1' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Password' }));
    expect(await screen.findByText('Password Kasir 1 diperbarui.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/staff/u2/password', { method: 'PATCH', body: JSON.stringify({ password: 'RahasiaBaru1' }) });
  });

  it('hapus butuh konfirmasi', async () => {
    handler = (path, init) => (path === '/staff/u2' && init?.method === 'DELETE' ? { message: 'ok' } : undefined);
    renderPage();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Hapus Kasir 1' }));
    expect(fetchMock).not.toHaveBeenCalledWith('/staff/u2', { method: 'DELETE' });

    fireEvent.click(screen.getByRole('button', { name: 'Hapus Akun' }));
    expect(await screen.findByText('Akun Kasir 1 dihapus.')).toBeTruthy();
  });

  it('atur PIN menampilkan konfirmasi di halaman', async () => {
    handler = (path) => (path === '/staff/u2/pin' ? kasir : undefined);
    renderPage();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Atur PIN' }));
    fireEvent.change(screen.getByLabelText('PIN Baru (4–6 digit angka)'), { target: { value: '4321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan PIN' }));
    expect(await screen.findByText('PIN absensi Kasir 1 diperbarui.')).toBeTruthy();
  });

  it('rekap absensi bisa disaring per staf (FR-030)', async () => {
    renderPage();
    await row();
    fireEvent.change(screen.getByLabelText('Staf'), { target: { value: 'u2' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/attendance\?.*userId=u2/)));
  });

  it('admin bisa mengatur shift & gaji staf serta membuka tab Rekap Bulanan & Gaji', async () => {
    handler = (path, init) => (path === '/staff/u2/compensation' && init?.method === 'PATCH' ? kasir : undefined);
    renderPage();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Shift & Gaji' }));
    const sheet = screen.getByRole('dialog', { name: /Shift & Tarif Gaji/ });
    fireEvent.change(within(sheet).getByLabelText('Gaji Pokok / Bulan (Rp)'), { target: { value: '2500000' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Shift & Gaji' }));

    expect(await screen.findByText('Shift & tarif gaji Kasir 1 diperbarui.')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Rekap Bulanan & Gaji' }));
    expect(await screen.findByText('Total Estimasi Gaji')).toBeTruthy();
  });
});
