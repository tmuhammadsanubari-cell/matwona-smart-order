import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ErrorCode, SocketEvent } from 'shared';
import type { PublicOrderDto } from 'shared';
import { ApiClientError, apiFetch } from '@/lib/api';
import { activeOrderForTable, rememberOrder } from '@/lib/placed-orders';
import { useCart } from '@/stores/cart';
import { connectRealtime } from '@/lib/socket';
import { OrderStatusView } from './order-status-view';

vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), apiFetch: vi.fn() }));
vi.mock('@/lib/socket', () => ({ connectRealtime: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
const fetchMock = vi.mocked(apiFetch);

/** Socket palsu: simpan handler agar test bisa memicu event server. */
function fakeSocket() {
  const handlers = new Map<string, (payload?: unknown) => void>();
  const socket = {
    on: vi.fn((event: string, handler: (payload?: unknown) => void) => {
      handlers.set(event, handler);
      return socket;
    }),
    disconnect: vi.fn(),
    emitFromServer: (event: string, payload?: unknown) => act(() => handlers.get(event)?.(payload)),
  };
  return socket;
}

const CODE = 'MTW-261105-0042';
const TOKEN = 'TokenMejaLima0000000000';
const ORDER: PublicOrderDto = {
  orderCode: CODE,
  table: '5',
  customerName: 'Rina',
  status: 'NEW',
  paymentMethod: 'CASHIER',
  paymentStatus: 'UNPAID',
  subtotalAmount: 98000,
  discountAmount: 0,
  totalAmount: 98000,
  items: [
    { menuItemId: 't1', name: 'Tuna Sambal Matah', quantity: 2, unitPrice: 45000, discountAmount: 0, lineTotal: 90000, note: 'pedas' },
    { menuItemId: 'm1', name: 'Es Teh Serai', quantity: 1, unitPrice: 8000, discountAmount: 0, lineTotal: 8000, note: null },
  ],
  createdAt: '2026-11-05T05:12:44Z',
};

let socket: ReturnType<typeof fakeSocket>;

function renderStatus() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OrderStatusView outlet="matwona" code={CODE} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  useCart.setState({ tableToken: null, lines: [] });
  push.mockReset();
  fetchMock.mockReset();
  socket = fakeSocket();
  vi.mocked(connectRealtime).mockReset().mockReturnValue(socket as never);
});

describe('Status pesanan (FR-007)', () => {
  it('bukan perangkat pemesan → pesan tidak ditemukan, tanpa memanggil API/socket', async () => {
    renderStatus();
    expect(await screen.findByText('Pesanan tidak ditemukan di perangkat ini')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(connectRealtime).not.toHaveBeenCalled();
  });

  it('memuat pesanan dengan token meja, menampilkan progres, pembayaran & rincian', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue(ORDER);
    renderStatus();

    expect(await screen.findByText('Pesananmu sudah masuk. Tunggu konfirmasi kasir ya.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(`/public/orders/${CODE}`, expect.objectContaining({ tableToken: TOKEN }));
    expect(connectRealtime).toHaveBeenCalledWith({ tableToken: TOKEN, orderCode: CODE });

    // Header (desain C6): kode, meja & nama; kalimat pendukung di bawah headline.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(`Pesanan ${CODE}`);
    expect(screen.getByText('Meja 5 · Rina')).toBeTruthy();
    expect(screen.getByText('Kasir akan mengecek pesananmu sebentar lagi.')).toBeTruthy();

    const steps = within(screen.getByRole('list', { name: 'Progres pesanan' })).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    ['Menunggu kasir', 'Diterima kasir', 'Sedang disiapkan', 'Disajikan'].forEach((label, i) =>
      expect(steps[i]!.textContent).toContain(label),
    );
    expect(steps[0]!.getAttribute('aria-current')).toBe('step');
    // Jam pesanan dibuat (WIB) di langkah pertama; langkah berikutnya "Sebentar lagi".
    expect(steps[0]!.textContent).toContain('12.12'); // format id-ID, sama dengan dashboard kasir
    expect(steps[1]!.textContent).toContain('Sebentar lagi');
    expect(screen.getByText('Belum bayar')).toBeTruthy();
    expect(screen.getByText(/Bayar di kasir sebesar Rp 98.000/)).toBeTruthy();
    expect(screen.getByText('Catatan: pedas')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Kembali ke menu' }).getAttribute('href')).toBe(`/m/matwona/t/${TOKEN}`);
  });

  it('event realtime memperbarui status & pembayaran tanpa refresh', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue(ORDER);
    renderStatus();
    await screen.findByText('Pesananmu sudah masuk. Tunggu konfirmasi kasir ya.');

    fetchMock.mockResolvedValue({ ...ORDER, status: 'CONFIRMED' });
    socket.emitFromServer(SocketEvent.ORDER_UPDATED, { orderCode: CODE, status: 'CONFIRMED' });
    // TanStack Query menjadwalkan render ulang secara asinkron.
    expect(await screen.findByText('Pesananmu sudah diterima kasir 🙌')).toBeTruthy();

    fetchMock.mockResolvedValue({ ...ORDER, status: 'CONFIRMED', paymentStatus: 'PAID' });
    socket.emitFromServer(SocketEvent.PAYMENT_UPDATED, { orderCode: CODE, paymentStatus: 'PAID' });
    expect(await screen.findByText('Lunas')).toBeTruthy();
    expect(screen.getByText('Sudah dibayar di kasir. Terima kasih!')).toBeTruthy();
  });

  it('koneksi putus → banner + polling; tersambung → banner hilang', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue(ORDER);
    renderStatus();
    await screen.findByText('Pesananmu sudah masuk. Tunggu konfirmasi kasir ya.');

    expect(screen.getByRole('status').textContent).toContain('Koneksi terputus');
    socket.emitFromServer('connect');
    expect(screen.queryByRole('status')).toBeNull();
    socket.emitFromServer('disconnect');
    expect(screen.getByRole('status').textContent).toContain('tiap 10 detik');
  });

  it('pesanan selesai → banner "pesanan aktif" di menu tidak muncul lagi', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, status: 'COMPLETED', paymentStatus: 'PAID' });
    renderStatus();
    await screen.findByText('Pesanan selesai. Terima kasih sudah makan di Matwona!');
    expect(activeOrderForTable(TOKEN)).toBeUndefined();
  });

  it('token tidak cocok (API 404) → pesan tidak ditemukan', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockRejectedValue(new ApiClientError(404, { code: ErrorCode.NOT_FOUND, message: 'Pesanan tidak ditemukan.' }));
    renderStatus();
    expect(await screen.findByText('Pesanan tidak ditemukan di perangkat ini')).toBeTruthy();
  });
});

describe('Status pesanan dibatalkan', () => {
  it('QRIS gagal restores items and opens checkout for a new payment choice', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, paymentMethod: 'QRIS', paymentStatus: 'FAILED', status: 'CANCELLED' });
    renderStatus();
    fireEvent.click(await screen.findByRole('button', { name: 'Pilih ulang metode pembayaran' }));
    expect(useCart.getState().lines).toMatchObject([
      { menuItemId: 't1', quantity: 2, note: 'pedas' },
      { menuItemId: 'm1', quantity: 1 },
    ]);
    expect(push).toHaveBeenCalledWith(`/m/matwona/t/${TOKEN}/checkout`);
    expect(fetchMock).not.toHaveBeenCalledWith(`/public/orders/${CODE}/pay`, expect.anything());
  });
  it('tanpa timeline, headline menyebut dibatalkan', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, status: 'CANCELLED' });
    renderStatus();
    expect(await screen.findByText(/Pesanan dibatalkan/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Progres pesanan' })).toBeNull();
  });
});

describe('Outlet service mode and pager (FR-026, QA F4)', () => {
  it.each(['SELF_PICKUP_PAGER', 'TABLE_SERVICE', undefined] as const)('unpaid instructions follow mode %s', async (serviceMode) => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, serviceMode });
    renderStatus();
    const instruction = await screen.findByText(/Bayar di kasir sebesar/);
    expect(instruction.textContent?.includes('pengambilan pager')).toBe(serviceMode === 'SELF_PICKUP_PAGER');
    expect(screen.queryByText('Nomor Pager')).toBeNull();
  });

  it.each(['SELF_PICKUP_PAGER', 'TABLE_SERVICE', undefined] as const)('paid pager display follows mode %s', async (serviceMode) => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, serviceMode, paymentStatus: 'PAID', pagerNumber: 'P-017' });
    renderStatus();
    await screen.findByText('Sudah dibayar di kasir. Terima kasih!');
    expect(Boolean(screen.queryByText('P-017'))).toBe(serviceMode === 'SELF_PICKUP_PAGER');
    expect(screen.queryByText(/pengambilan pager/)).toBeNull();
  });

  it.each([null, '', '   '])('does not render an empty pager: %s', async (pagerNumber) => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, serviceMode: 'SELF_PICKUP_PAGER', paymentStatus: 'PAID', pagerNumber });
    renderStatus();
    await screen.findByText('Sudah dibayar di kasir. Terima kasih!');
    expect(screen.queryByText('Nomor Pager')).toBeNull();
  });

  it('fetches the assigned pager after a payment event while the socket is connected', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, serviceMode: 'SELF_PICKUP_PAGER' });
    renderStatus();
    await screen.findByText(/pengambilan pager/);
    socket.emitFromServer('connect');
    fetchMock.mockResolvedValue({ ...ORDER, serviceMode: 'SELF_PICKUP_PAGER', paymentStatus: 'PAID', pagerNumber: 'P-018' });
    socket.emitFromServer(SocketEvent.PAYMENT_UPDATED, { orderCode: CODE, paymentStatus: 'PAID' });
    expect(await screen.findByText('P-018')).toBeTruthy();
    expect(screen.queryByText(/pengambilan pager/)).toBeNull();
  });

  it('cancelled orders do not ask the customer to pay or collect a pager', async () => {
    rememberOrder({ code: CODE, outlet: 'matwona', tableToken: TOKEN, createdAt: new Date().toISOString() });
    fetchMock.mockResolvedValue({ ...ORDER, serviceMode: 'SELF_PICKUP_PAGER', status: 'CANCELLED', pagerNumber: 'P-019' });
    renderStatus();
    await screen.findByText('Pesanan sudah dibatalkan.');
    expect(screen.queryByText(/Bayar di kasir sebesar/)).toBeNull();
    expect(screen.queryByText('Nomor Pager')).toBeNull();
  });
});
