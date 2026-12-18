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

const kasir = {
  id: 'u2',
  name: 'Kasir 1',
  email: 'kasir@matwona.local',
  role: 'CASHIER',
  access: 'CASHIER',
  positionId: '11111111-1111-4111-8111-111111111111',
  positionName: 'Kasir',
  isActive: true,
  hasPin: true,
  lastLoginAt: null,
  createdAt: '2026-11-01T00:00:00Z',
};
const budi = {
  id: 'u3',
  name: 'Budi Dapur',
  email: null,
  role: null,
  access: 'NONE',
  positionId: '22222222-2222-4222-8222-222222222222',
  positionName: 'Dapur',
  isActive: true,
  hasPin: true,
  lastLoginAt: null,
  createdAt: '2026-12-01T00:00:00Z',
};
const positions = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Kasir', isActive: true, staffCount: 1 },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Dapur', isActive: true, staffCount: 1 },
  { id: '33333333-3333-4333-8333-333333333333', name: 'Bar', isActive: false, staffCount: 0 },
];
const fail = (message: string) => new ApiClientError(400, { code: ErrorCode.VALIDATION_ERROR, message });

let handler: (path: string, init?: RequestInit) => unknown;

beforeEach(() => {
  handler = () => undefined;
  fetchMock.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    const custom = handler(path, init);
    if (custom !== undefined) return custom;
    if (path === '/staff') return [kasir];
    if (path === '/positions') return positions.filter((p) => p.isActive);
    if (path === '/positions?includeInactive=true') return positions;
    if (path === '/attendance/staff-options') return [];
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
const rowOf = (name: string) => screen.findByRole('row', { name });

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
      body: JSON.stringify({ name: 'Siti', access: 'CASHIER', email: 'siti@matwona.local' }),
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

  it('rekap absensi menampilkan jabatan, termasuk karyawan tanpa login (FR-030)', async () => {
    handler = (path) =>
      path.startsWith('/attendance?')
        ? [
            { id: 'a1', userId: 'u3', userName: 'Budi Dapur', userRole: null, userPositionName: 'Dapur', clockInAt: '2026-12-18T01:00:00Z', clockOutAt: null, note: null },
            { id: 'a2', userId: 'u2', userName: 'Kasir 1', userRole: 'CASHIER', userPositionName: null, clockInAt: '2026-12-18T02:00:00Z', clockOutAt: null, note: null },
          ]
        : undefined;
    renderPage();
    expect(await screen.findByText('(Dapur)')).toBeTruthy();
    expect(screen.getByText('(Kasir)')).toBeTruthy();
  });

  it('rekap absensi bisa disaring per staf (FR-030)', async () => {
    renderPage();
    await row();
    fireEvent.change(screen.getByLabelText('Staf'), { target: { value: 'u2' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/attendance\?.*userId=u2/)));
  });

  it('daftar menampilkan jabatan dan hak akses; karyawan tanpa login tidak punya Reset Password', async () => {
    handler = (path) => (path === '/staff' ? [kasir, budi] : undefined);
    renderPage();
    const kasirRow = await row();
    // Dua lencana: hak akses "Kasir" dan jabatan "Kasir".
    expect(within(kasirRow).getAllByText('Kasir')).toHaveLength(2);
    expect(within(kasirRow).getByRole('button', { name: 'Reset Password' })).toBeTruthy();

    const budiRow = await rowOf('Budi Dapur');
    expect(within(budiRow).getByText('Tanpa email (absen PIN saja)')).toBeTruthy();
    expect(within(budiRow).getByText('Tanpa login')).toBeTruthy();
    expect(within(budiRow).getByText('Dapur')).toBeTruthy();
    expect(within(budiRow).getByText('Tidak login')).toBeTruthy();
    expect(within(budiRow).queryByRole('button', { name: 'Reset Password' })).toBeNull();
  });

  describe('tambah karyawan tanpa login (FR-021)', () => {
    const openSheet = async () => {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: '+ Tambah Staf Baru' }));
      const sheet = screen.getByRole('dialog', { name: 'Tambah Staf Baru' });
      fireEvent.change(within(sheet).getByLabelText('Hak Akses'), { target: { value: 'NONE' } });
      return sheet;
    };

    it('memilih Tanpa login menyembunyikan email dan password, mewajibkan jabatan dan PIN', async () => {
      const sheet = await openSheet();
      expect(within(sheet).queryByLabelText('Email Login')).toBeNull();
      expect(within(sheet).queryByLabelText(/Password/)).toBeNull();

      fireEvent.change(within(sheet).getByLabelText('Nama Lengkap'), { target: { value: 'Budi Dapur' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Akun' }));

      expect(within(sheet).getByText('PIN absensi wajib untuk karyawan tanpa login.')).toBeTruthy();
      expect(within(sheet).getByText('Jabatan wajib untuk karyawan tanpa login.')).toBeTruthy();
      expect(fetchMock).not.toHaveBeenCalledWith('/staff', expect.objectContaining({ method: 'POST' }));
    });

    it('mengirim access NONE + jabatan + PIN tanpa email/password', async () => {
      handler = (path, init) => (path === '/staff' && init?.method === 'POST' ? budi : undefined);
      const sheet = await openSheet();

      fireEvent.change(within(sheet).getByLabelText('Nama Lengkap'), { target: { value: 'Budi Dapur' } });
      await waitFor(() => expect((within(sheet).getByLabelText('Jabatan') as HTMLSelectElement).disabled).toBe(false));
      fireEvent.change(within(sheet).getByLabelText('Jabatan'), { target: { value: '22222222-2222-4222-8222-222222222222' } });
      fireEvent.change(within(sheet).getByLabelText('PIN Absensi (4–6 digit)'), { target: { value: '43a21' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Akun' }));

      expect(await screen.findByText('Akun Budi Dapur dibuat.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/staff', {
        method: 'POST',
        body: JSON.stringify({ name: 'Budi Dapur', access: 'NONE', pin: '4321', positionId: '22222222-2222-4222-8222-222222222222' }),
      });
    });

    it('dropdown jabatan hanya berisi jabatan aktif', async () => {
      const sheet = await openSheet();
      await waitFor(() => expect(within(sheet).getByRole('option', { name: 'Dapur' })).toBeTruthy());
      expect(within(sheet).queryByRole('option', { name: 'Bar' })).toBeNull();
    });
  });

  describe('ubah hak akses', () => {
    it('menaikkan karyawan tanpa login ke Kasir butuh email, lalu mengirim email dan password sementara', async () => {
      handler = (path) => {
        if (path === '/staff') return [budi];
        if (path === '/staff/u3/access') return { ...budi, access: 'CASHIER' };
        return undefined;
      };
      renderPage();
      fireEvent.click(within(await rowOf('Budi Dapur')).getByRole('button', { name: 'Ubah hak akses Budi Dapur' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah hak akses Budi Dapur' });

      fireEvent.change(within(sheet).getByLabelText('Hak akses baru'), { target: { value: 'CASHIER' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Hak Akses' }));
      expect(within(sheet).getByText('Email wajib untuk staf yang bisa login.')).toBeTruthy();
      expect(fetchMock).not.toHaveBeenCalledWith('/staff/u3/access', expect.anything());

      fireEvent.change(within(sheet).getByLabelText('Email Login'), { target: { value: 'budi@matwona.id' } });
      fireEvent.change(within(sheet).getByLabelText('Password Sementara (Opsional)'), { target: { value: 'Sementara123' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Hak Akses' }));

      expect(await screen.findByText('Hak akses Budi Dapur diubah menjadi Kasir.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/staff/u3/access', {
        method: 'PATCH',
        body: JSON.stringify({ access: 'CASHIER', email: 'budi@matwona.id', password: 'Sementara123' }),
      });
    });

    it('menurunkan Kasir ke Tanpa login menampilkan peringatan dan tidak meminta PIN bila sudah ada', async () => {
      handler = (path) => (path === '/staff/u2/access' ? { ...kasir, access: 'NONE' } : undefined);
      renderPage();
      fireEvent.click(within(await row()).getByRole('button', { name: 'Ubah hak akses Kasir 1' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah hak akses Kasir 1' });

      fireEvent.change(within(sheet).getByLabelText('Hak akses baru'), { target: { value: 'NONE' } });
      expect(within(sheet).getByText(/Email, password, dan 2FA dihapus/)).toBeTruthy();
      expect(within(sheet).queryByLabelText('PIN Absensi (4–6 digit)')).toBeNull();

      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Hak Akses' }));
      expect(await screen.findByText('Hak akses Kasir 1 diubah menjadi Tanpa login.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/staff/u2/access', { method: 'PATCH', body: JSON.stringify({ access: 'NONE' }) });
    });

    it('menurunkan staf tanpa PIN meminta PIN dulu', async () => {
      handler = (path) => (path === '/staff' ? [{ ...kasir, hasPin: false }] : undefined);
      renderPage();
      fireEvent.click(within(await row()).getByRole('button', { name: 'Ubah hak akses Kasir 1' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah hak akses Kasir 1' });
      fireEvent.change(within(sheet).getByLabelText('Hak akses baru'), { target: { value: 'NONE' } });

      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Hak Akses' }));
      expect(within(sheet).getByText('Atur PIN absensi agar karyawan tetap bisa absen.')).toBeTruthy();
      expect(fetchMock).not.toHaveBeenCalledWith('/staff/u2/access', expect.anything());
    });

    it('menurunkan staf tanpa jabatan ditolak di form', async () => {
      handler = (path) => (path === '/staff' ? [{ ...kasir, positionId: null, positionName: null }] : undefined);
      renderPage();
      fireEvent.click(within(await row()).getByRole('button', { name: 'Ubah hak akses Kasir 1' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah hak akses Kasir 1' });
      fireEvent.change(within(sheet).getByLabelText('Hak akses baru'), { target: { value: 'NONE' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Hak Akses' }));

      expect(within(sheet).getByText(/wajib punya jabatan/)).toBeTruthy();
    });

    it('error dari server (mis. mengubah akses sendiri) tampil di sheet', async () => {
      handler = (path) => {
        if (path === '/staff/u2/access') throw fail('Tidak dapat mengubah hak akses akun sendiri.');
        return undefined;
      };
      renderPage();
      fireEvent.click(within(await row()).getByRole('button', { name: 'Ubah hak akses Kasir 1' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah hak akses Kasir 1' });
      fireEvent.change(within(sheet).getByLabelText('Hak akses baru'), { target: { value: 'ADMIN' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Hak Akses' }));

      expect((await within(sheet).findByRole('alert')).textContent).toContain('akun sendiri');
    });
  });

  describe('ubah jabatan staf', () => {
    it('memilih jabatan lain mengirim positionId', async () => {
      handler = (path) => (path === '/staff/u2/position' ? { ...kasir, positionId: '22222222-2222-4222-8222-222222222222', positionName: 'Dapur' } : undefined);
      renderPage();
      fireEvent.click(within(await row()).getByRole('button', { name: 'Ubah jabatan Kasir 1' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah jabatan Kasir 1' });
      await waitFor(() => expect(within(sheet).getByRole('option', { name: 'Dapur' })).toBeTruthy());

      fireEvent.change(within(sheet).getByLabelText('Jabatan'), { target: { value: '22222222-2222-4222-8222-222222222222' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Jabatan' }));

      expect(await screen.findByText('Jabatan Kasir 1 diubah menjadi Dapur.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/staff/u2/position', { method: 'PATCH', body: JSON.stringify({ positionId: '22222222-2222-4222-8222-222222222222' }) });
    });

    it('karyawan tanpa login tidak punya opsi "Tanpa jabatan"', async () => {
      handler = (path) => (path === '/staff' ? [budi] : undefined);
      renderPage();
      fireEvent.click(within(await rowOf('Budi Dapur')).getByRole('button', { name: 'Ubah jabatan Budi Dapur' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah jabatan Budi Dapur' });
      await waitFor(() => expect(within(sheet).getByRole('option', { name: 'Dapur' })).toBeTruthy());
      expect(within(sheet).queryByRole('option', { name: 'Tanpa jabatan' })).toBeNull();
    });
  });

  describe('kelola jabatan', () => {
    const card = async () => {
      renderPage();
      await row();
      return (await screen.findByRole('heading', { name: 'Jabatan Karyawan' })).closest('div')!.parentElement as HTMLElement;
    };

    it('menampilkan semua jabatan dengan jumlah staf dan status', async () => {
      const section = await card();
      expect(await within(section).findByRole('listitem', { name: 'Dapur' })).toBeTruthy();
      const bar = within(section).getByRole('listitem', { name: 'Bar' });
      expect(within(bar).getByText('Nonaktif')).toBeTruthy();
      expect(within(bar).getByText('0 staf')).toBeTruthy();
    });

    it('menambah jabatan: validasi nama dulu, lalu kirim ke server', async () => {
      handler = (path, init) =>
        path === '/positions' && init?.method === 'POST' ? { id: 'p-new', name: 'Waitress', isActive: true, staffCount: 0 } : undefined;
      const section = await card();

      fireEvent.change(within(section).getByLabelText('Nama jabatan baru'), { target: { value: 'W' } });
      fireEvent.click(within(section).getByRole('button', { name: 'Tambah Jabatan' }));
      expect(within(section).getByText('Nama jabatan minimal 2 karakter')).toBeTruthy();

      fireEvent.change(within(section).getByLabelText('Nama jabatan baru'), { target: { value: ' Waitress ' } });
      fireEvent.click(within(section).getByRole('button', { name: 'Tambah Jabatan' }));
      expect(await within(section).findByText('Jabatan Waitress ditambahkan.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/positions', { method: 'POST', body: JSON.stringify({ name: 'Waitress' }) });
    });

    it('nama kembar dari server tampil sebagai error', async () => {
      handler = (path, init) => {
        if (path === '/positions' && init?.method === 'POST') throw fail('Nama jabatan sudah dipakai.');
        return undefined;
      };
      const section = await card();
      fireEvent.change(within(section).getByLabelText('Nama jabatan baru'), { target: { value: 'dapur' } });
      fireEvent.click(within(section).getByRole('button', { name: 'Tambah Jabatan' }));
      expect((await within(section).findByRole('alert')).textContent).toBe('Nama jabatan sudah dipakai.');
    });

    it('menonaktifkan jabatan yang masih dipakai (tidak ada tombol hapus)', async () => {
      handler = (path) => (path === '/positions/22222222-2222-4222-8222-222222222222/toggle' ? { ...positions[1], isActive: false } : undefined);
      const section = await card();
      expect(within(section).queryByRole('button', { name: /hapus/i })).toBeNull();

      fireEvent.click(await within(section).findByRole('button', { name: 'Nonaktifkan jabatan Dapur' }));
      expect(await within(section).findByText('Jabatan Dapur dinonaktifkan.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/positions/22222222-2222-4222-8222-222222222222/toggle', { method: 'PATCH' });
    });

    it('mengubah nama jabatan', async () => {
      handler = (path, init) => (path === '/positions/22222222-2222-4222-8222-222222222222' && init?.method === 'PATCH' ? { ...positions[1], name: 'Dapur Utama' } : undefined);
      const section = await card();
      fireEvent.click(await within(section).findByRole('button', { name: 'Ubah nama Dapur' }));
      const sheet = screen.getByRole('dialog', { name: 'Ubah nama jabatan Dapur' });
      fireEvent.change(within(sheet).getByLabelText('Nama jabatan'), { target: { value: 'Dapur Utama' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Nama' }));

      expect(await within(section).findByText('Jabatan Dapur diubah menjadi Dapur Utama.')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledWith('/positions/22222222-2222-4222-8222-222222222222', { method: 'PATCH', body: JSON.stringify({ name: 'Dapur Utama' }) });
    });
  });
});
