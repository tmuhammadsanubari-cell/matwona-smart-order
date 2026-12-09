import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PublicMenuItem } from 'shared';
import { apiFetch } from '@/lib/api';
import { useCart } from '@/stores/cart';
import { RecommendationPanel } from './recommendation-panel';

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), apiFetch: vi.fn() }));
const fetchMock = vi.mocked(apiFetch);
const OUTLET_ID = '0192f0aa-1111-7000-8000-000000000001';
const ITEM_ID = '0192f0aa-1111-7000-8000-000000000002';
const ITEM: PublicMenuItem = { id: ITEM_ID, name: 'Es Teh Manis', description: null, price: 8000, imageUrl: null, isAvailable: true };

beforeEach(() => {
  sessionStorage.clear();
  useCart.setState({ tableToken: 'meja-1', lines: [] });
  fetchMock.mockReset().mockImplementation(async (path) => {
    if (path.startsWith('/public/recommendations?')) {
      return [{ id: ITEM_ID, name: ITEM.name, price: ITEM.price, imageUrl: null, reason: 'Populer' }];
    }
    return { recorded: 1 };
  });
});

it('shows live recommendations, tracks events, and flags additions for order attribution', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RecommendationPanel
        outletId={OUTLET_ID}
        tableToken="meja-1"
        currentItemIds={[]}
        menuItems={new Map([[ITEM_ID, ITEM]])}
        source="POPULAR_NOW"
      />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole('button', { name: 'Tambah rekomendasi Es Teh Manis' });
  expect(screen.getByText('Rp 8.000')).toBeTruthy();
  await waitFor(() => expect(fetchMock.mock.calls.some(([path, init]) => path === '/public/recommendation-events' && JSON.parse(init!.body as string).events[0].eventType === 'IMPRESSION')).toBe(true));
  fireEvent.click(button);
  expect(useCart.getState().lines).toMatchObject([{ menuItemId: ITEM_ID, fromRecommendation: true }]);
  const events = fetchMock.mock.calls
    .filter(([path]) => path === '/public/recommendation-events')
    .map(([, init]) => JSON.parse(init!.body as string));
  expect(events.map((batch) => batch.events[0].eventType)).toEqual(['IMPRESSION', 'CLICK', 'ADD_TO_CART']);
  expect(new Set(events.map((batch) => batch.sessionId)).size).toBe(1);
});
