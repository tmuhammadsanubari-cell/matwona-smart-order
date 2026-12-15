import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicMenu } from 'shared';
import { apiFetch } from '@/lib/api';
import { MenuBook } from './menu-book';
import { MenuDataProvider } from './menu-data';

vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), apiFetch: vi.fn() }));

const book = () =>
  render(
    <MenuDataProvider>
      <MenuBook />
    </MenuDataProvider>,
  );

const item = (id: string, name: string, price: number, description = 'Enak.') => ({
  id,
  name,
  description,
  price,
  imageUrl: null,
  isAvailable: true,
});

const liveMenu: PublicMenu = {
  outlet: { id: '0192f0aa-1111-7000-8000-000000000001', slug: 'matwona', name: 'Matwona' },
  categories: [
    {
      id: 'tuna',
      name: 'Olahan Tuna',
      items: [
        item('1', 'Matwona Sambal Matah Reguler', 19000, 'Tuna suwir (porsi reguler).'),
        item('2', 'Matwona Sambal Matah Jumbo', 29000),
      ],
    },
    { id: 'kopi', name: 'Signature Coffee', items: [item('3', 'Kopi Musim Ini', 27000)] },
  ],
};

describe('MenuBook (FR-012)', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
  });

  it('keeps the printed menu readable when the API is down', () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error('offline'));
    book();

    expect(screen.getByRole('status').textContent).toBe('42 menu');
    expect(screen.getByRole('button', { name: /^Paket Nasi Telur Barendo Chilli Oil.*16K$/ })).toBeTruthy();
  });

  it('replaces it with the current names and prices from the API', async () => {
    vi.mocked(apiFetch).mockResolvedValue(liveMenu);
    book();

    expect(await screen.findByRole('button', { name: /Kopi Musim Ini.*27K/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Lada Garam/ })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('2 menu');
  });

  it('shows one row per dish and lets the visitor compare sizes in the detail', async () => {
    vi.mocked(apiFetch).mockResolvedValue(liveMenu);
    book();
    await screen.findByText('Kopi Musim Ini');

    fireEvent.click(screen.getByRole('button', { name: /^Matwona Sambal Matah.*Reguler 19K.*Jumbo 29K/ }));
    const dialog = screen.getByRole('dialog');
    const price = () => within(dialog).getByText('Harga').nextElementSibling?.textContent;
    expect(price()).toBe('19K');

    fireEvent.click(within(dialog).getByRole('button', { name: /Jumbo/ }));
    expect(price()).toBe('29K');
    expect(within(dialog).queryByRole('button', { name: /pesan|keranjang|tambah/i })).toBeNull();
  });

  it('filters by category and search, and recovers from an empty result', () => {
    vi.mocked(apiFetch).mockRejectedValue(new Error('offline'));
    book();

    fireEvent.click(screen.getByRole('button', { name: 'Nasi Telur' }));
    expect(screen.getByRole('status').textContent).toBe('4 menu');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Cari di buku menu' }), { target: { value: 'sushi' } });
    expect(screen.getByText('Menu tidak ditemukan')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }));
    expect(screen.getByRole('status').textContent).toBe('42 menu');
  });
});
