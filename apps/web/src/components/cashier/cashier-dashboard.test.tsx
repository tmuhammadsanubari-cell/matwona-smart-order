import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ErrorCode, SocketEvent } from 'shared';
import type { StaffOrderDto } from 'shared';
import { ApiClientError } from '@/lib/api';
import { playNewOrderSound } from '@/lib/notification-sound';
import { printTicketTexts } from '@/lib/print-tickets';
import { connectRealtime } from '@/lib/socket';
import { staffFetch } from '@/lib/staff-api';
import { CashierDashboard } from './cashier-dashboard';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }), usePathname: () => '/cashier' }));
vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
  refreshSession: vi.fn(),
}));
vi.mock('@/lib/socket', () => ({ connectRealtime: vi.fn() }));
vi.mock('@/lib/print-tickets', () => ({ printTicketTexts: vi.fn() }));
vi.mock('@/lib/notification-sound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notification-sound')>()),
  playNewOrderSound: vi.fn(),
  unlockSound: vi.fn(),
}));
const fetchMock = vi.mocked(staffFetch);

function fakeSocket() {
  const handlers = new Map<string, (payload?: unknown) => void>();
  const socket = {
    on: vi.fn((event: string, handler: (payload?: unknown) => void) => {
      handlers.set(event, handler);
      return socket;
    }),
    connect: vi.fn(),
    disconnect: vi.fn(),
    emitFromServer: (event: string, payload?: unknown) => act(() => handlers.get(event)?.(payload)),
  };
  return socket;
}

const USER = { id: 'u1', outletId: 'o1', name: 'Kasir 1', email: 'kasir@matwona.local', role: 'CASHIER' };
const order = (id: string, overrides: Partial<StaffOrderDto> = {}): StaffOrderDto => ({
  id,
  orderCode: `MTW-261105-000${id}`,
  table: '5',
  customerName: 'Rina',
  customerPhone: '081234567890',
  status: 'NEW',
  paymentMethod: 'CASHIER',
  paymentStatus: 'UNPAID',
  subtotalAmount: 98000,
  discountAmount: 0,
  totalAmount: 98000,
  items: [{ menuItemId: 't1', name: 'Tuna Sambal Matah', quantity: 2, unitPrice: 45000, discountAmount: 0, lineTotal: 90000, note: 'sambal dipisah' }],
  createdAt: '2026-11-05T05:12:44Z',
  updatedAt: '2026-11-05T05:12:44Z',
  cancelReason: null,
  paidAt: null,
  allowedNextStatuses: ['CONFIRMED', 'CANCELLED'],
  canMarkPaid: true,
  ...overrides,
});

let socket: ReturnType<typeof fakeSocket>;
let orders: StaffOrderDto[];

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CashierDashboard />
    </QueryClientProvider>,
  );
}

const column = (title: string) => screen.getByRole('region', { name: new RegExp(`^${title}`) });
const card = (code: string) => screen.getByRole('article', { name: `Pesanan ${code}` });

beforeEach(() => {
  localStorage.clear();
  replace.mockReset();
  vi.mocked(playNewOrderSound).mockReset();
  socket = fakeSocket();
  vi.mocked(connectRealtime).mockReset().mockReturnValue(socket as never);
  orders = [order('1')];
  fetchMock.mockReset().mockImplementation(async (path: string) => {
    if (path === '/auth/me') return USER;
    if (path.startsWith('/orders?')) return orders;
    throw new Error(`unexpected ${path}`);
  });
});

describe('Dashboard kasir (FR-008)', () => {
  it('admin yang membuka URL kasir lama diarahkan ke kasir dalam navigasi admin', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return { ...USER, role: 'ADMIN' };
      if (path.startsWith('/orders?')) return orders;
      throw new Error(`unexpected ${path}`);
    });
    renderDashboard();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/cashier'));
  });

  it('belum login → diarahkan ke /login?next=/cashier', async () => {
    fetchMock.mockImplementation(async () => {
      throw new ApiClientError(401, { code: ErrorCode.UNAUTHORIZED, message: 'x' });
    });
    renderDashboard();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?next=%2Fcashier'));
  });

  it('kolom Baru/Diproses/Disajikan/Selesai dan isi kartu lengkap', async () => {
    orders = [order('1'), order('2', { status: 'PREPARING', allowedNextStatuses: ['SERVED'], canMarkPaid: false, paymentStatus: 'PAID' })];
    renderDashboard();
    await screen.findByText('MTW-261105-0001');

    expect(within(column('Baru')).getByText('MTW-261105-0001')).toBeTruthy();
    expect(within(column('Diproses')).getByText('MTW-261105-0002')).toBeTruthy();
    expect(within(column('Disajikan')).getByText('Belum ada pesanan.')).toBeTruthy();

    const c = card('MTW-261105-0001');
    expect(within(c).getByText(/Masuk 12\.12/)).toBeTruthy();
    expect(within(c).getByText('Meja 5')).toBeTruthy();
    expect(within(c).getByText('Rina')).toBeTruthy();
    expect(within(c).getByText('2× Tuna Sambal Matah')).toBeTruthy();
    expect(within(c).getByText('Catatan: sambal dipisah')).toBeTruthy();
    expect(within(c).getByText('Rp 98.000')).toBeTruthy();
    expect(within(c).getByText('Belum bayar')).toBeTruthy();
    expect(within(c).getByText('Bayar di kasir')).toBeTruthy();
    // NFR-011: no. HP pelanggan disamarkan di dashboard.
    expect(within(c).getByText('0812****7890')).toBeTruthy();
    expect(within(c).queryByText(/081234567890/)).toBeNull();
    // Penghitung kolom & jumlah pesanan hari ini.
    expect(within(column('Baru')).getByLabelText('1 pesanan')).toBeTruthy();
    expect(screen.getByText('2 pesanan hari ini')).toBeTruthy();
  });

  it('pesanan baru via realtime masuk kolom Baru, disorot, dan berbunyi', async () => {
    orders = [];
    renderDashboard();
    await screen.findAllByText('Belum ada pesanan.');
    socket.emitFromServer(SocketEvent.ORDER_CREATED, order('7'));

    const c = await screen.findByRole('article', { name: 'Pesanan MTW-261105-0007' });
    expect(column('Baru').contains(c)).toBe(true);
    expect(c.className).toContain('ring-accent');
    expect(within(c).getByText('BARU')).toBeTruthy();
    expect(playNewOrderSound).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Pesanan baru dari Meja 5')).toBeTruthy();
  });

  it('suara bisa dimatikan dan preferensi disimpan', async () => {
    orders = [];
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Suara notifikasi: Aktif' }));
    expect(screen.getByRole('button', { name: 'Suara notifikasi: Mati' }).getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('matwona-cashier-sound')).toBe('off');
    socket.emitFromServer(SocketEvent.ORDER_CREATED, order('8'));
    await screen.findByText('MTW-261105-0008');
    expect(playNewOrderSound).not.toHaveBeenCalled();
  });

  it('Terima pesanan → PATCH status, kartu pindah ke Diproses', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/orders/1/status') return order('1', { status: 'CONFIRMED', allowedNextStatuses: ['PREPARING', 'CANCELLED'] });
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Terima pesanan' }));

    await waitFor(() => expect(within(column('Diproses')).queryByText('MTW-261105-0001')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith('/orders/1/status', { method: 'PATCH', body: JSON.stringify({ status: 'CONFIRMED' }) });
    expect(screen.getByRole('button', { name: 'Mulai siapkan' })).toBeTruthy();
  });

  it('Tandai lunas → POST mark-paid, badge Lunas', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/orders/1/mark-paid') return order('1', { paymentStatus: 'PAID', canMarkPaid: false });
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Tandai lunas' }));
    expect(await screen.findByText('Lunas')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tandai lunas' })).toBeNull();
  });

  it('Batalkan wajib alasan ≥ 5 karakter; berhasil → kolom Selesai dengan alasan', async () => {
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/orders/1/cancel') {
        const { reason } = JSON.parse(init!.body as string);
        return order('1', { status: 'CANCELLED', cancelReason: reason, allowedNextStatuses: [], canMarkPaid: false });
      }
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Batalkan' }));
    const sheet = screen.getByRole('dialog', { name: 'Batalkan pesanan MTW-261105-0001?' });
    expect(within(sheet).getByText('Stok item akan dikembalikan')).toBeTruthy();

    fireEvent.change(within(sheet).getByLabelText('Alasan pembatalan'), { target: { value: 'ga' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Batalkan Pesanan' }));
    expect(within(sheet).getByText('Alasan minimal 5 karakter')).toBeTruthy();

    fireEvent.change(within(sheet).getByLabelText('Alasan pembatalan'), { target: { value: 'Pelanggan batal pesan' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Batalkan Pesanan' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(column('Selesai')).getByText('Dibatalkan: Pelanggan batal pesan')).toBeTruthy();
  });

  it('aksi ditolak server → pesan error ditampilkan', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      throw new ApiClientError(409, { code: ErrorCode.INVALID_STATUS_TRANSITION, message: 'Pesanan baru saja diubah oleh pengguna lain.' });
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Terima pesanan' }));
    expect((await screen.findByRole('alert')).textContent).toContain('diubah oleh pengguna lain');
  });

  it('banner koneksi terputus; tersambung → banner hilang & data diambil ulang', async () => {
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    // Dua region status: banner koneksi & wadah toast.
    expect(screen.getByText('Koneksi terputus, mencoba menyambung…').getAttribute('role')).toBe('status');
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/orders?')).length;

    socket.emitFromServer('connect');
    expect(screen.queryByText('Koneksi terputus, mencoba menyambung…')).toBeNull();
    expect(screen.getByText('Terhubung')).toBeTruthy();
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/orders?')).length).toBeGreaterThan(before),
    );
  });

  it('pencarian kode/meja & rentang tanggal dikirim sebagai query', async () => {
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    fireEvent.change(screen.getByLabelText('Cari kode / meja'), { target: { value: '0042' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/q=0042/)));

    fireEvent.change(screen.getByLabelText('Dari'), { target: { value: '2026-11-01' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/from=2026-11-01/)));
  });
});

describe('Mode pager (FR-026)', () => {
  const pagerOrder = () => order('1', { serviceMode: 'SELF_PICKUP_PAGER', allowedNextStatuses: ['CANCELLED'] });

  function mockMarkPaid(result: (body: { pagerNumber?: string }) => StaffOrderDto) {
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/orders/1/mark-paid') return result(JSON.parse(init!.body as string));
      throw new Error(path);
    });
  }
  const paid = (pagerNumber?: string) =>
    order('1', {
      serviceMode: 'SELF_PICKUP_PAGER',
      paymentStatus: 'PAID',
      canMarkPaid: false,
      ...(pagerNumber ? { pagerNumber } : {}),
    });
  const openSheet = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Tandai lunas' }));
    return screen.getByRole('dialog', { name: 'Tandai lunas MTW-261105-0001' });
  };

  it('Tandai lunas meminta nomor pager lalu menampilkannya di kartu', async () => {
    orders = [pagerOrder()];
    mockMarkPaid((body) => paid(body.pagerNumber));
    renderDashboard();
    expect(await screen.findByText(/berikan pager/)).toBeTruthy();

    const sheet = await openSheet();
    fireEvent.change(within(sheet).getByLabelText('Nomor pager (opsional)'), { target: { value: ' P-12 ' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Tandai lunas' }));

    expect(await within(card('MTW-261105-0001')).findByText('Pager P-12')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/berikan pager/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('/orders/1/mark-paid', { method: 'POST', body: '{"pagerNumber":"P-12"}' });
  });

  it('nomor pager boleh dikosongkan', async () => {
    orders = [pagerOrder()];
    mockMarkPaid(() => paid());
    renderDashboard();
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Tandai lunas' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/orders/1/mark-paid', { method: 'POST', body: '{}' });
  });

  it('gagal disimpan → panel tetap terbuka dengan pesan server', async () => {
    orders = [pagerOrder()];
    mockMarkPaid(() => {
      throw new ApiClientError(400, { code: ErrorCode.VALIDATION_ERROR, message: 'Pesanan ini tidak bisa ditandai lunas.' });
    });
    renderDashboard();
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Tandai lunas' }));

    expect((await within(sheet).findByRole('alert')).textContent).toContain('tidak bisa ditandai lunas');
  });

  it('struk cadangan mencantumkan nomor pager', async () => {
    orders = [paid('P-7')];
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Cetak Struk' }));
    const receipt = screen.getByRole('dialog', { name: /Cetak Struk/ });
    expect(within(receipt).getByText('P-7')).toBeTruthy();
  });
});

describe('Jam berjalan di dashboard kasir (FR-008, FR-012)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const info = (lowStockItems: number, stockReminderHours = [14]) => ({
    qrisEnabled: false,
    serviceMode: 'SELF_PICKUP_PAGER',
    stockReminderHours,
    printerStations: [],
    lowStockItems: Array.from({ length: lowStockItems }, (_, i) => ({ id: `m${i}`, name: `Menu ${i}`, stock: 1, isAvailable: true })),
  });
  const mockInfo = (value: ReturnType<typeof info>) =>
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/outlet/cashier-info') return value;
      throw new Error(path);
    });
  /** Jam WIB = UTC+7. */
  const startAt = (utc: string) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(utc));
  };
  const passMinutes = (minutes: number) => act(() => vi.advanceTimersByTimeAsync(minutes * 60_000));

  it('pengingat cek stok muncul saat jam jadwal tiba tanpa muat ulang', async () => {
    startAt('2026-11-05T06:59:00Z');
    mockInfo(info(0));
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    expect(screen.queryByText(/Pengingat Cek Stok/)).toBeNull();

    await passMinutes(2);
    expect(screen.getByText('Pengingat Cek Stok (14:00 WIB)')).toBeTruthy();
  });

  it('event stock.reminder dari server tampil walau stok aman dan di luar jadwal, juga setelah ditutup', async () => {
    startAt('2026-11-05T03:30:00Z');
    mockInfo(info(0));
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    const remind = (triggeredAt: string) =>
      socket.emitFromServer(SocketEvent.STOCK_REMINDER, { message: 'Jangan lupa cek stok.', lowStockItems: [], triggeredAt });

    remind('2026-11-05T03:30:00Z');
    expect(screen.getByText('Pengingat Cek Stok')).toBeTruthy();
    expect(screen.getByText('Jangan lupa cek stok.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tutup pengingat stok' }));
    expect(screen.queryByText('Pengingat Cek Stok')).toBeNull();
    remind('2026-11-05T03:31:00Z');
    expect(screen.getByText('Pengingat Cek Stok')).toBeTruthy();
  });

  it('di luar jadwal judulnya "Stok Menipis"; setelah ditutup muncul lagi di jam berikutnya', async () => {
    startAt('2026-11-05T03:30:00Z');
    mockInfo(info(2));
    renderDashboard();
    expect(await screen.findByText('Stok Menipis (2 menu)')).toBeTruthy();
    expect(screen.queryByText(/Pengingat Cek Stok/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Tutup pengingat stok' }));
    expect(screen.queryByText('Stok Menipis (2 menu)')).toBeNull();
    await passMinutes(31);
    expect(screen.getByText('Stok Menipis (2 menu)')).toBeTruthy();
  });

  it('lewat tengah malam daftar "hari ini" pindah ke tanggal baru', async () => {
    startAt('2026-11-05T16:59:00Z');
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    expect((screen.getByLabelText('Dari') as HTMLInputElement).value).toBe('2026-11-05');

    await passMinutes(2);
    expect((screen.getByLabelText('Dari') as HTMLInputElement).value).toBe('2026-11-06');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/orders?from=2026-11-06&to=2026-11-06'));
  });

  it('rentang yang dipilih sendiri tidak bergeser saat tanggal berganti', async () => {
    startAt('2026-11-05T16:59:00Z');
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    fireEvent.change(screen.getByLabelText('Dari'), { target: { value: '2026-11-01' } });

    await passMinutes(2);
    expect((screen.getByLabelText('Dari') as HTMLInputElement).value).toBe('2026-11-01');
  });
});

describe('Absensi PIN di dashboard kasir', () => {
  it('PIN tidak tertinggal setelah panel ditutup', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/attendance/staff-options') return [{ id: 'u1', name: 'Kasir 1', role: 'CASHIER', hasPin: true, clockedIn: false }];
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Absensi (PIN)' }));
    fireEvent.change(await screen.findByLabelText('PIN Absensi (4–6 digit)'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));

    fireEvent.click(screen.getByRole('button', { name: 'Absensi (PIN)' }));
    expect(((await screen.findByLabelText('PIN Absensi (4–6 digit)')) as HTMLInputElement).value).toBe('');
  });

  it('karyawan tanpa login tampil dengan jabatannya dan bisa absen masuk dengan PIN (FR-021, FR-030)', async () => {
    const clock = vi.fn(() => ({
      id: 'att-1',
      userId: 'u9',
      userName: 'Budi Dapur',
      userRole: null,
      userPositionName: 'Dapur',
      clockInAt: '2026-12-18T01:00:00Z',
      clockOutAt: null,
      note: null,
    }));
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/attendance/staff-options') {
        return [
          { id: 'u1', name: 'Kasir 1', role: 'CASHIER', positionName: null, hasPin: true, clockedIn: false },
          { id: 'u9', name: 'Budi Dapur', role: null, positionName: 'Dapur', hasPin: true, clockedIn: false },
        ];
      }
      if (path === '/attendance/clock' && init?.method === 'POST') return clock();
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Absensi (PIN)' }));

    // Tanpa jabatan → jatuh ke hak akses; tanpa login → memakai jabatan.
    expect(await screen.findByRole('option', { name: 'Kasir 1 (Kasir)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Budi Dapur (Dapur)' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Pilih Nama Staf'), { target: { value: 'u9' } });
    fireEvent.change(screen.getByLabelText('PIN Absensi (4–6 digit)'), { target: { value: '4321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Absen Masuk' }));

    await waitFor(() => expect(clock).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith('/attendance/clock', {
      method: 'POST',
      body: JSON.stringify({ userId: 'u9', pin: '4321', action: 'IN' }),
    });
  });
});

describe('Cetak tiket station (FR-024)', () => {
  const ticket = (stationId: string, type: 'BROWSER' | 'NETWORK_LAN', plainText: string) => ({
    stationId,
    stationName: stationId === 'kitchen' ? 'Dapur' : 'Kasir Depan',
    type,
    orderCode: 'MTW-261105-0001',
    table: '5',
    customerName: 'Rina',
    createdAt: '2026-11-05T05:12:44Z',
    paymentMethod: 'CASHIER' as const,
    paymentStatus: 'PAID',
    serviceMode: 'SELF_PICKUP_PAGER' as const,
    items: [],
    plainText,
    escPosBase64: '',
  });
  const printEvent = (trigger: string) => ({
    orderId: '1',
    orderCode: 'MTW-261105-0001',
    trigger,
    tickets: [ticket('cashier', 'BROWSER', 'STRUK KASIR'), ticket('kitchen', 'NETWORK_LAN', 'TIKET DAPUR')],
    triggeredAt: '2026-11-05T05:13:00Z',
  });

  beforeEach(() => vi.mocked(printTicketTexts).mockReset());

  it('cetak otomatis dari server memberi tahu kasir, tanpa dialog bila opsi mati', async () => {
    renderDashboard();
    await screen.findByText('MTW-261105-0001');
    socket.emitFromServer(SocketEvent.PRINT_TICKETS, printEvent('AUTO_PAID'));

    expect(screen.getByText('Cek printer: tiket MTW-261105-0001 diteruskan')).toBeTruthy();
    expect(printTicketTexts).not.toHaveBeenCalled();
  });

  it('opsi aktif → hanya tiket non-LAN dicetak perangkat ini, preferensi disimpan', async () => {
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Cetak otomatis di perangkat ini: Mati' }));
    expect(localStorage.getItem('matwona-cashier-autoprint')).toBe('on');
    socket.emitFromServer(SocketEvent.PRINT_TICKETS, printEvent('AUTO_CONFIRMED'));
    expect(printTicketTexts).toHaveBeenCalledWith(['STRUK KASIR']);

    vi.mocked(printTicketTexts).mockClear();
    socket.emitFromServer(SocketEvent.PRINT_TICKETS, printEvent('MANUAL'));
    expect(printTicketTexts).not.toHaveBeenCalled();
  });

  it('cetak LAN bisa memilih jalur dan menampilkan hasil pengirimannya', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      if (path === '/orders/1/tickets') return [ticket('kitchen', 'NETWORK_LAN', 'TIKET DAPUR')];
      if (path === '/orders/1/print') {
        return [{ stationId: 'kitchen', stationName: 'Dapur', type: 'NETWORK_LAN', success: true, message: 'Terkirim.', dispatchedVia: 'PRINT_AGENT' }];
      }
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Cetak Struk' }));
    fireEvent.change(await screen.findByLabelText('Jalur cetak LAN'), { target: { value: 'agent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kirim ke Printer LAN' }));

    expect(await screen.findByText('Agen lokal')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/orders/1/print', { method: 'POST', body: '{"stationId":"kitchen","mode":"agent"}' });
  });

  it('memberi tahu kasir bila tiket stasiun gagal dimuat', async () => {
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/auth/me') return USER;
      if (path.startsWith('/orders?')) return orders;
      throw new Error(path);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Cetak Struk' }));

    expect(await screen.findByText(/Tiket dapur\/bar gagal dimuat/)).toBeTruthy();
  });
});
