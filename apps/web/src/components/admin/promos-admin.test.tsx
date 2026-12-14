import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ErrorCode } from 'shared';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { PromosAdmin } from './promos-admin';

vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
const fetchMock = vi.mocked(staffFetch);

const TUNA = '00000000-0000-4000-8000-000000000001';
const AYAM = '00000000-0000-4000-8000-000000000002';
const menu = [
  { id: TUNA, name: 'Tuna Sambal Matah', price: 45000 },
  { id: AYAM, name: 'Ayam Kampung Bakar', price: 40000 },
];
const promo = {
  id: 'p1',
  title: 'Jumat Tuna',
  description: null,
  bannerUrl: null,
  discountType: 'PERCENT',
  discountValue: 10,
  minPurchase: 25000,
  maxQuantity: null,
  usedQuantity: 3,
  activeDays: [5],
  startsOn: '2026-11-01T00:00:00.000Z',
  endsOn: '2099-12-31T00:00:00.000Z',
  isActive: true,
  itemCount: 1,
  menuItemIds: [TUNA],
};

let handler: (path: string, init?: RequestInit) => unknown;
beforeEach(() => {
  handler = () => undefined;
  fetchMock.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    const custom = handler(path, init);
    if (custom !== undefined) return custom;
    if (path === '/promos' && !init) return [promo];
    if (path === '/menu-items?archived=false') return menu;
    throw new Error(`unexpected ${path}`);
  });
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PromosAdmin />
    </QueryClientProvider>,
  );
}
const card = () => screen.findByRole('article', { name: 'Jumat Tuna' });
const fail = (message: string) => new ApiClientError(500, { code: ErrorCode.INTERNAL_ERROR, message });
const sentBody = (path: string) => JSON.parse(fetchMock.mock.calls.find((c) => c[0] === path && c[1]?.body)![1]!.body as string);

describe('Admin kelola promo (FR-020)', () => {
  it('API gagal → pesan error, tanpa promo contoh', async () => {
    handler = () => {
      throw fail('Server sedang bermasalah.');
    };
    renderPage();
    expect((await screen.findByRole('alert')).textContent).toBe('Server sedang bermasalah.');
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeTruthy();
  });

  it('kartu menampilkan periode, hari aktif, dan jumlah menu', async () => {
    renderPage();
    const c = await card();
    expect(within(c).getByText('1 Nov 2026 – 31 Des 2099')).toBeTruthy();
    expect(within(c).getByText('Jum')).toBeTruthy();
    expect(within(c).getByText('1 menu')).toBeTruthy();
  });

  it('gagal menonaktifkan → status tetap Aktif dan error tampil', async () => {
    handler = (path) => {
      if (path === '/promos/p1/toggle') throw fail('Gagal mengubah status.');
      return undefined;
    };
    renderPage();
    fireEvent.click(within(await card()).getByRole('button', { name: 'Nonaktifkan' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Gagal mengubah status.');
    expect(within(await card()).getByText('Aktif')).toBeTruthy();
  });

  it('promo baru: periode, hari, menu terkait, dan banner dikirim', async () => {
    handler = (path, init) => (path === '/promos' && init?.method === 'POST' ? promo : undefined);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '+ Buat Promo Baru' }));
    const sheet = screen.getByRole('dialog', { name: 'Buat Promo Baru' });
    const type = (label: string, value: string) => fireEvent.change(within(sheet).getByLabelText(label), { target: { value } });
    type('Judul Promo', 'Hemat Siang');
    type('Besar Potongan (Rp)', '5000');
    type('Mulai', '2026-12-01');
    type('Selesai', '2026-12-31');
    type('URL Banner (opsional)', 'https://res.cloudinary.com/x/banner.jpg');
    fireEvent.click(within(sheet).getByLabelText('Sen'));
    fireEvent.click(within(sheet).getByLabelText('Menu tertentu'));
    fireEvent.click(await within(sheet).findByLabelText(/Ayam Kampung Bakar/));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Promo' }));

    expect(await screen.findByText('Promo Hemat Siang disimpan.')).toBeTruthy();
    expect(sentBody('/promos')).toEqual({
      title: 'Hemat Siang',
      description: null,
      bannerUrl: 'https://res.cloudinary.com/x/banner.jpg',
      discountType: 'NOMINAL',
      discountValue: 5000,
      minPurchase: 0,
      maxQuantity: null,
      activeDays: [1],
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
      menuItemIds: [AYAM],
    });
  });

  it('validasi: banner non-HTTPS, tanggal terbalik, dan "Menu tertentu" tanpa pilihan ditolak', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '+ Buat Promo Baru' }));
    const sheet = screen.getByRole('dialog');
    const type = (label: string, value: string) => fireEvent.change(within(sheet).getByLabelText(label), { target: { value } });
    type('Judul Promo', 'Hemat');
    type('Besar Potongan (Rp)', '5000');
    type('Mulai', '2026-12-10');
    type('Selesai', '2026-12-01');
    type('URL Banner (opsional)', 'http://contoh.id/a.jpg');
    fireEvent.click(within(sheet).getByLabelText('Menu tertentu'));
    await within(sheet).findByLabelText(/Tuna Sambal Matah/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Promo' }));

    expect(within(sheet).getByText('URL banner harus berupa tautan HTTPS yang valid')).toBeTruthy();
    expect(within(sheet).getByText('Tanggal selesai tidak boleh sebelum tanggal mulai.')).toBeTruthy();
    expect(within(sheet).getByText(/Pilih minimal satu menu/)).toBeTruthy();
    expect(fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST')).toHaveLength(0);
  });

  it('ubah promo memakai PUT dengan nilai lama sudah terisi', async () => {
    handler = (path, init) => (path === '/promos/p1' && init?.method === 'PUT' ? promo : undefined);
    renderPage();
    fireEvent.click(within(await card()).getByRole('button', { name: 'Ubah' }));
    const sheet = screen.getByRole('dialog', { name: 'Ubah Promo' });
    expect((await within(sheet).findByLabelText<HTMLInputElement>(/Tuna Sambal Matah/)).checked).toBe(true);
    expect((within(sheet).getByLabelText('Mulai') as HTMLInputElement).value).toBe('2026-11-01');
    fireEvent.change(within(sheet).getByLabelText('Besar Potongan (%)'), { target: { value: '15' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Simpan Promo' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sentBody('/promos/p1')).toMatchObject({ discountValue: 15, activeDays: [5], menuItemIds: [TUNA] });
  });
});
