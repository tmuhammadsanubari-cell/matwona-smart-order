import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_LANDING_CONTENT } from 'shared';
import { staffFetch } from '@/lib/staff-api';
import { LandingAdmin } from './landing-admin';

vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
const fetchMock = vi.mocked(staffFetch);

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LandingAdmin />
    </QueryClientProvider>,
  );
}

describe('LandingAdmin (pengubahan landing page oleh admin)', () => {
  beforeEach(() => {
    fetchMock.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/outlet/landing' && (!init?.method || init.method === 'GET')) {
        return DEFAULT_LANDING_CONTENT;
      }
      if (path === '/categories' && (!init?.method || init.method === 'GET')) {
        return [
          { id: 'cat-tuna', name: 'Olahan Tuna', sortOrder: 0, isActive: true, itemCount: 6 },
          { id: 'cat-camilan', name: 'Camilan & Dessert', sortOrder: 1, isActive: true, itemCount: 3 },
        ];
      }
      if (path === '/outlet/landing' && init?.method === 'PATCH') {
        return JSON.parse(String(init.body));
      }
      throw new Error(`unexpected ${path}`);
    });
  });

  it('memuat konten landing page, mengubah judul hero & jam buka, lalu menyimpan ke server', async () => {
    renderEditor();

    const heroTitleInput = (await screen.findByLabelText('Judul Utama Hero')) as HTMLInputElement;
    expect(heroTitleInput.value).toBe(DEFAULT_LANDING_CONTENT.heroTitle);

    fireEvent.change(heroTitleInput, { target: { value: 'Makan Tuna Enak di Bandung.' } });
    fireEvent.change(screen.getByLabelText('Jam Buka (Tampilan)'), { target: { value: '10.00–22.00' } });
    fireEvent.click(await screen.findByLabelText(/Camilan & Dessert/));
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Perubahan Landing Page' }));

    expect(
      (await screen.findAllByText('Perubahan landing page berhasil disimpan dan langsung aktif di halaman publik.')).length,
    ).toBeGreaterThanOrEqual(1);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/outlet/landing',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('"featuredCategoryIds":["cat-camilan"]'),
        }),
      ),
    );
  });
});
