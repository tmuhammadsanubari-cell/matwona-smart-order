import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ErrorCode } from 'shared';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { RecommendationsAdmin } from './recommendations-admin';

vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
const fetchMock = vi.mocked(staffFetch);

const data = (path: string) => {
  if (path === '/recommendations/rules') {
    return [{ id: 'a', antecedentNames: ['Tuna Sambal Matah'], consequentName: 'Es Teh Manis', support: 0.12, confidence: 0.5, lift: 1.4 }];
  }
  if (path === '/recommendations/model-status') {
    return {
      activeModel: 'fpgrowth-1',
      algorithm: 'FP-Growth',
      trainedAt: '2026-12-09T20:00:00Z',
      trainingTransactions: 400,
      rulesCount: 1,
      hitRateAt3: 0.4,
      precisionAt3: 0.2,
      coveragePercent: 60,
    };
  }
  if (path.startsWith('/analytics/recommendation-performance?')) {
    return { impressions: 100, clicks: 10, addToCarts: 5, ctrPercent: 10, addToCartRatePercent: 5, attachRatePercent: 20, totalDigitalOrders: 10, ordersWithRecommendation: 2 };
  }
  if (path.startsWith('/recommendations/performance?')) {
    return { cartAssocImpressions: 60, popularImpressions: 40, topAddedItems: [{ name: 'Es Teh Manis', count: 5 }] };
  }
  if (path === '/recommendations/retrain') return { triggered: false, message: 'Reco service tidak dapat dijangkau.' };
  throw new Error(`unexpected ${path}`);
};

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async (path: string) => data(path));
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RecommendationsAdmin />
    </QueryClientProvider>,
  );
}

describe('Admin rekomendasi AI (FR-019, FR-022)', () => {
  it('aturan menampilkan support, confidence, lift; performa menampilkan attach rate', async () => {
    renderPage();
    const row = await screen.findByRole('row', { name: /Tuna Sambal Matah/ });
    expect(within(row).getByText('12%')).toBeTruthy();
    expect(within(row).getByText('50%')).toBeTruthy();
    expect(within(row).getByText('1.40×')).toBeTruthy();
    expect((await screen.findByRole('group', { name: 'Attach rate' })).textContent).toContain('20%');
  });

  it('API gagal → pesan error, tanpa angka model contoh', async () => {
    fetchMock.mockImplementation(async () => {
      throw new ApiClientError(500, { code: ErrorCode.INTERNAL_ERROR, message: 'Server sedang bermasalah.' });
    });
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Server sedang bermasalah.')).toHaveLength(4));
    expect(screen.queryByText(/v1\.2\.0|87%|92/)).toBeNull();
  });

  it('latih ulang yang ditolak ditampilkan sebagai error di halaman', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Latih Ulang Model Sekarang' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Reco service tidak dapat dijangkau.');
  });
});
