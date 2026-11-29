import { render, screen } from '@testing-library/react';
import { apiFetch } from '@/lib/api';
import { ActivePromos } from './active-promos';

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), apiFetch: vi.fn() }));

it('shows only promotions returned as active by the API', async () => {
  vi.mocked(apiFetch).mockResolvedValue([{
    id: 'promo-1', title: 'Promo Tuna', description: 'Berlaku hari ini',
    discountType: 'PERCENT', discountValue: 10, minPurchase: 50000, endsOn: '2026-11-30',
  }]);
  render(<ActivePromos slug="matwona" />);
  expect(await screen.findByText('Promo Tuna')).toBeTruthy();
  expect(screen.getByText(/Min. belanja Rp 50.000/)).toBeTruthy();
  expect(apiFetch).toHaveBeenCalledWith('/public/outlets/matwona/promos');
});
