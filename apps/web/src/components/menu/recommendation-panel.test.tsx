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

const SECOND_ID = '0192f0aa-1111-7000-8000-000000000003';
function renderPanel(source: 'CART_ASSOCIATION' | 'POPULAR_NOW' = 'CART_ASSOCIATION', enabled = true, currentItemIds: string[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><RecommendationPanel
    outletId={OUTLET_ID} tableToken="meja-1" source={source} enabled={enabled} currentItemIds={currentItemIds}
    menuItems={new Map([[ITEM_ID, ITEM], [SECOND_ID, { ...ITEM, id: SECOND_ID, name: 'Lemon Tea' }]])}
  /></QueryClientProvider>);
}
function recordedEvents() {
  return fetchMock.mock.calls.filter(([path]) => path === '/public/recommendation-events')
    .map(([, init]) => JSON.parse(init!.body as string).events[0]);
}

it.each([
  ['CART_ASSOCIATION', 'POPULAR_NOW'], ['POPULAR_NOW', 'CART_ASSOCIATION'],
  ['CART_ASSOCIATION', 'CART_ASSOCIATION'], ['POPULAR_NOW', 'POPULAR_NOW'],
  ['CART_ASSOCIATION', undefined], ['POPULAR_NOW', undefined],
] as const)('panel %s preserves API item source %s for impression, click and addition', async (panelSource, itemSource) => {
  fetchMock.mockImplementation(async (path) => path.startsWith('/public/recommendations?')
    ? [{ ...ITEM, source: itemSource }] : { recorded: 1 });
  renderPanel(panelSource);
  fireEvent.click(await screen.findByRole('button', { name: 'Tambah rekomendasi Es Teh Manis' }));
  await waitFor(() => expect(recordedEvents()).toHaveLength(3));
  expect(recordedEvents()).toEqual(['IMPRESSION', 'CLICK', 'ADD_TO_CART'].map((eventType) => ({
    menuItemId: ITEM_ID, eventType, source: itemSource ?? panelSource,
  })));
});

it('mixed cart recommendations keep separate sources per item', async () => {
  fetchMock.mockImplementation(async (path) => path.startsWith('/public/recommendations?')
    ? [{ ...ITEM, source: 'POPULAR_NOW' }, { ...ITEM, id: SECOND_ID, name: 'Lemon Tea', source: 'CART_ASSOCIATION' }]
    : { recorded: 1 });
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'Tambah rekomendasi Es Teh Manis' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tambah rekomendasi Lemon Tea' }));
  expect(recordedEvents().filter((event) => event.menuItemId === ITEM_ID).every((event) => event.source === 'POPULAR_NOW')).toBe(true);
  expect(recordedEvents().filter((event) => event.menuItemId === SECOND_ID).every((event) => event.source === 'CART_ASSOCIATION')).toBe(true);
  expect(recordedEvents()).toHaveLength(6);
  expect(useCart.getState().lines).toHaveLength(2);
});

it('event API failures do not prevent cart additions', async () => {
  fetchMock.mockImplementation(async (path) => {
    if (path.startsWith('/public/recommendations?')) return [{ ...ITEM, source: 'POPULAR_NOW' }];
    throw new Error('Metrics unavailable');
  });
  renderPanel();
  fireEvent.click(await screen.findByRole('button', { name: 'Tambah rekomendasi Es Teh Manis' }));
  expect(useCart.getState().lines).toMatchObject([{ menuItemId: ITEM_ID, fromRecommendation: true }]);
});

it('blocked sessionStorage does not break ordering', async () => {
  const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
  try {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Tambah rekomendasi Es Teh Manis' }));
    expect(useCart.getState().lines).toHaveLength(1);
  } finally {
    getItem.mockRestore();
  }
});

it('closed cart does not fetch or record impressions', () => {
  renderPanel('CART_ASSOCIATION', false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('items already in the cart are excluded from impressions', async () => {
  renderPanel('CART_ASSOCIATION', true, [ITEM_ID]);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /Tambah rekomendasi/ })).toBeNull();
  expect(recordedEvents()).toEqual([]);
});
