import { fireEvent, render, screen, within } from '@testing-library/react';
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
  expect(await screen.findByRole('button', { name: /Tuna Musim Ini.*Rp 27.000/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Matwona Sambal Matah Reguler/ })).toBeNull();
});

it('shows one row per dish and lists sizes with prices in the detail sheet', async () => {
  const ids = ['0192f0aa-1111-7000-8000-000000000011', '0192f0aa-1111-7000-8000-000000000012'];
  const menu: PublicMenu = {
    outlet: { id: '0192f0aa-1111-7000-8000-000000000001', slug: 'matwona', name: 'Matwona' },
    categories: [{ id: 'tuna', name: 'Olahan Tuna', items: [
      { id: ids[0]!, name: 'Matwona Sambal Matah Reguler', description: 'Tuna suwir (porsi reguler).', price: 19000, imageUrl: null, isAvailable: true },
      { id: ids[1]!, name: 'Matwona Sambal Matah Jumbo', description: 'Tuna suwir porsi jumbo.', price: 29000, imageUrl: null, isAvailable: true },
    ] }],
  };
  vi.mocked(apiFetch).mockResolvedValue(menu);
  render(<LandingMenu />);

  await screen.findByText('Tuna suwir.');
  const row = screen.getByRole('button', { name: /^Matwona Sambal Matah(?! (Reguler|Jumbo)).*Mulai.*Rp 19.000.*2 ukuran/ });
  expect(screen.queryByRole('button', { name: /Matwona Sambal Matah Jumbo/ })).toBeNull();

  fireEvent.click(row);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('Reguler')).toBeTruthy();
  expect(within(dialog).getByText('Jumbo')).toBeTruthy();
  expect(within(dialog).getByText(/Rp 29.000/)).toBeTruthy();
});
