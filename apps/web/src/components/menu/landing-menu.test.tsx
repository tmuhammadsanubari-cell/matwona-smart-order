import { render, screen } from '@testing-library/react';
import type { PublicMenu } from 'shared';
import { apiFetch } from '@/lib/api';
import { LandingMenu } from './landing-menu';

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), apiFetch: vi.fn() }));

it('replaces the printed fallback with the current public menu and price', async () => {
  const menu: PublicMenu = {
    outlet: { id: '0192f0aa-1111-7000-8000-000000000001', slug: 'matwona', name: 'Matwona' },
    categories: [{ id: 'tuna', name: 'Olahan Tuna', items: [{
      id: '0192f0aa-1111-7000-8000-000000000002', name: 'Tuna Musim Ini',
      description: 'Menu baru', price: 27000, imageUrl: null, isAvailable: true,
    }] }],
  };
  vi.mocked(apiFetch).mockResolvedValue(menu);
  render(<LandingMenu />);
  expect(await screen.findByRole('button', { name: 'Lihat detail Tuna Musim Ini, Rp 27.000' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Lihat detail Matwona Sambal Matah Reguler/ })).toBeNull();
});
