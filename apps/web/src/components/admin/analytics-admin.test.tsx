import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ErrorCode } from 'shared';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { downloadStaffFile } from '@/lib/staff-download';
import { AnalyticsAdmin } from './analytics-admin';
import { fillTrend } from './analytics-charts';

vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
vi.mock('@/lib/staff-download', () => ({ downloadStaffFile: vi.fn() }));
const fetchMock = vi.mocked(staffFetch);
const downloadMock = vi.mocked(downloadStaffFile);

const range = { from: '2026-11-11', to: '2026-12-10', source: 'all' };
const reports: Record<string, unknown> = {
  summary: {
    ...range,
    totalRevenue: 1_500_000,
    totalOrders: 20,
    paidOrders: 18,
    averageOrderValue: 83_333,
    digitalSharePercent: 75,
    comparison: {
      previousFrom: '2026-10-12',
      previousTo: '2026-11-10',
      previousRevenue: 1_000_000,
      previousOrders: 25,
      previousAverageOrderValue: 40_000,
      revenueGrowthPercent: 50,
      ordersGrowthPercent: -20,
    },
    paymentMethods: [{ method: 'CASHIER', count: 18, total: 1_500_000 }],
  },
  'sales-trend': { ...range, granularity: 'day', points: [{ period: '2026-12-01', revenue: 200_000, orders: 3, averageOrderValue: 66_667 }] },
  'top-items': { items: [{ id: 't1', name: 'Tuna Sambal Matah', categoryName: 'Tuna', quantity: 12, revenue: 540_000, sharePercent: 36 }] },
  'peak-hours': {
    ...range,
    byHour: [{ hour: 12, label: '12:00', orderCount: 9, revenue: 0 }],
    heatmap: [{ dayOfWeek: 5, dayLabel: 'Jumat', hour: 12, orderCount: 9, revenue: 0 }],
  },
  'menu-engineering': {
    ...range,
    thresholds: { avgQuantity: 8, avgRevenue: 300_000 },
    counts: { STAR: 1, PLOWHORSE: 0, PUZZLE: 0, DOG: 0 },
    items: [{ id: 't1', name: 'Tuna Sambal Matah', categoryName: 'Tuna', quantity: 12, revenue: 540_000, averagePrice: 45_000, quadrant: 'STAR' }],
  },
  'recommendation-performance': {
    ...range,
    impressions: 200,
    clicks: 30,
    addToCarts: 14,
    purchases: 5,
    ctrPercent: 15,
    addToCartRatePercent: 7,
    attachRatePercent: 25,
    totalDigitalOrders: 20,
    ordersWithRecommendation: 5,
    aovWithRecommendation: 90_000,
    aovWithoutRecommendation: 75_000,
    aovLiftPercent: 20,
    weeklyTrend: [{ weekStart: '2026-12-07', impressions: 200, clicks: 30, addToCarts: 14, ctrPercent: 15 }],
  },
};
const empty: Record<string, unknown> = {
  summary: { totalOrders: 0 },
  'sales-trend': { points: [] },
  'top-items': { items: [] },
  'peak-hours': { heatmap: [] },
  'menu-engineering': { items: [] },
  'recommendation-performance': { impressions: 0, totalDigitalOrders: 0 },
};
const reportName = (path: string) => path.slice('/analytics/'.length, path.indexOf('?'));

beforeAll(() => {
  // Recharts memakai ResizeObserver yang tidak ada di jsdom.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2026-12-10T05:00:00Z'));
  fetchMock.mockReset().mockImplementation(async (path: string) => reports[reportName(path)]);
  downloadMock.mockReset().mockResolvedValue('x.csv');
});
afterEach(() => {
  vi.useRealTimers();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AnalyticsAdmin />
    </QueryClientProvider>,
  );
}
const section = (name: string) => within(screen.getByRole('region', { name }));

describe('Dashboard analitik (FR-017, FR-018, FR-019)', () => {
  it('default 30 hari terakhir WIB, semua sumber, memanggil keenam laporan', async () => {
    renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
    expect(fetchMock.mock.calls.map((c) => reportName(c[0])).sort()).toEqual(Object.keys(reports).sort());
    for (const [path] of fetchMock.mock.calls) expect(path).toContain('from=2026-11-11&to=2026-12-10&source=all');
  });

  it('ringkasan menampilkan indikator naik/turun dari periode sebelumnya', async () => {
    renderPage();
    expect(await screen.findByText('Rp 1.500.000', { selector: 'p' })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Omzet' })).getByText(/Naik 50%/)).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Pesanan' })).getByText(/Turun 20%/)).toBeTruthy();
  });

  it('menu engineering dan jam ramai tampil dari data server', async () => {
    renderPage();
    expect(await screen.findByText('12:00 WIB')).toBeTruthy();
    expect(section('Jam Ramai').getByTitle('Jum 12:00, 9 pesanan').textContent).toBe('9');
    expect(await section('Menu Engineering').findByText('1 menu')).toBeTruthy();
    expect(section('Performa Rekomendasi').getByRole('group', { name: 'Attach rate' }).textContent).toContain('25%');
  });

  it('filter sumber dan rentang titik dikirim ke server', async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('Sumber data'), { target: { value: 'digital' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/summary\?.*source=digital/)));
    fireEvent.change(screen.getByLabelText('Rentang titik'), { target: { value: 'week' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/sales-trend\?.*granularity=week/)));
  });

  it('tanpa transaksi → keadaan kosong, tidak ada angka contoh', async () => {
    fetchMock.mockImplementation(async (path: string) => empty[reportName(path)]);
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Belum ada data')).toHaveLength(6));
    expect(screen.queryByText(/Tuna/)).toBeNull();
  });

  it('API gagal → pesan error per bagian', async () => {
    fetchMock.mockImplementation(async () => {
      throw new ApiClientError(500, { code: ErrorCode.INTERNAL_ERROR, message: 'Server sedang bermasalah.' });
    });
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Server sedang bermasalah.')).toHaveLength(6));
  });

  it('tanggal terbalik tidak dikirim ke server', async () => {
    renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
    fireEvent.change(screen.getByLabelText('Dari'), { target: { value: '2026-12-31' } });
    expect(screen.getByRole('alert').textContent).toContain('Tanggal awal harus sebelum');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('unduh CSV memakai filter yang aktif', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Menu Terlaris' }));
    await waitFor(() =>
      expect(downloadMock).toHaveBeenCalledWith(
        '/analytics/export.csv?from=2026-11-11&to=2026-12-10&source=all&report=top-items',
        expect.objectContaining({ fallbackName: 'analitik-top-items-2026-11-11_2026-12-10.csv' }),
      ),
    );
  });
});

describe('fillTrend', () => {
  it('mengisi hari, minggu, dan bulan tanpa transaksi dengan 0', () => {
    const point = { period: '2026-12-02', revenue: 10, orders: 1, averageOrderValue: 10 };
    expect(fillTrend([point], '2026-12-01', '2026-12-03', 'day').map((p) => p.revenue)).toEqual([0, 10, 0]);
    expect(fillTrend([], '2026-12-01', '2026-12-14', 'week').map((p) => p.period)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    expect(fillTrend([], '2026-11-15', '2026-12-01', 'month').map((p) => p.period)).toEqual(['2026-11', '2026-12']);
  });
});
