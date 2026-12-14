import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { OutletSettingsDto } from 'shared';
import { staffFetch } from '@/lib/staff-api';
import { CategoryFormSheet } from './category-form-sheet';
import { OutletSettingsAdmin } from './outlet-settings-admin';

vi.mock('@/lib/staff-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/staff-api')>()),
  staffFetch: vi.fn(),
}));
const fetchMock = vi.mocked(staffFetch);

const settings: OutletSettingsDto = {
  id: 'o1',
  slug: 'matwona',
  name: 'Matwona',
  qrisEnabled: false,
  serviceMode: 'SELF_PICKUP_PAGER',
  stockReminderHours: [14],
  telegramBotTokenConfigured: true,
  telegramBotTokenMasked: '1234••••',
  telegramChatId: '-100',
  whatsappWebhookUrl: null,
  whatsappWebhookUrlConfigured: false,
  whatsappWebhookUrlMasked: null,
  printerStations: [
    { id: 'cashier', name: 'Kasir Depan', type: 'BROWSER', isActive: true },
    { id: 'grill', name: 'Panggangan', type: 'BROWSER', isActive: true },
  ],
};

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => structuredClone(settings));
});

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return client;
}
const patches = () => fetchMock.mock.calls.filter((c) => c[1]?.method === 'PATCH').map((c) => JSON.parse(c[1]!.body as string));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Simpan Pengaturan Outlet' }));

describe('Pengaturan outlet (FR-024, FR-026, FR-028)', () => {
  it.each([false, true])('QRIS tersimpan %s tidak ditawarkan sebagai toggle dan tidak ikut tersimpan ulang', async (qrisEnabled) => {
    fetchMock.mockImplementation(async () => ({ ...structuredClone(settings), qrisEnabled }));
    renderWith(<OutletSettingsAdmin />);
    expect(await screen.findByText('Pembayaran di Kasir')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Aktifkan Pembayaran QRIS' })).toBeNull();
    expect(screen.queryByText('QRIS Aktif')).toBeNull();
    save();
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).not.toHaveProperty('qrisEnabled');
  });

  it('isian yang belum disimpan bertahan saat data diambil ulang', async () => {
    const client = renderWith(<OutletSettingsAdmin />);
    const chatId = await screen.findByLabelText<HTMLInputElement>('Telegram Chat ID');
    fireEvent.change(chatId, { target: { value: '-999' } });
    await act(() => client.refetchQueries());

    expect(screen.getByLabelText<HTMLInputElement>('Telegram Chat ID').value).toBe('-999');
  });

  it('mengetik lalu mengosongkan token tidak menghapus token tersimpan', async () => {
    renderWith(<OutletSettingsAdmin />);
    const token = await screen.findByLabelText('Telegram Bot Token');
    fireEvent.change(token, { target: { value: 'abc' } });
    fireEvent.change(token, { target: { value: '' } });
    save();

    expect(await screen.findByText('Pengaturan outlet berhasil disimpan.')).toBeTruthy();
    expect(patches()[0]).not.toHaveProperty('telegramBotToken');
  });

  it('tombol Hapus Token mengirim null', async () => {
    renderWith(<OutletSettingsAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hapus Token Tersimpan' }));
    save();
    await waitFor(() => expect(patches()[0]?.telegramBotToken).toBeNull());
  });

  it('input ID stasiun tidak diganti elemen baru saat diketik', async () => {
    renderWith(<OutletSettingsAdmin />);
    const station = await screen.findByRole('group', { name: 'Stasiun 2' });
    const input = within(station).getByLabelText('ID Stasiun');
    fireEvent.change(input, { target: { value: 'grill-2' } });
    expect(within(screen.getByRole('group', { name: 'Stasiun 2' })).getByLabelText('ID Stasiun')).toBe(input);
  });

  it('ID stasiun ganda ditolak sebelum dikirim', async () => {
    renderWith(<OutletSettingsAdmin />);
    const station = await screen.findByRole('group', { name: 'Stasiun 2' });
    fireEvent.change(within(station).getByLabelText('ID Stasiun'), { target: { value: 'cashier' } });
    save();

    expect(screen.getByRole('alert').textContent).toBe('ID stasiun printer tidak boleh sama.');
    expect(patches()).toHaveLength(0);
  });

  it('tes printer ditahan sampai perubahan koneksi stasiun disimpan', async () => {
    renderWith(<OutletSettingsAdmin />);
    const station = await screen.findByRole('group', { name: 'Stasiun 2' });
    fireEvent.change(within(station).getByRole('combobox'), { target: { value: 'NETWORK_LAN' } });
    fireEvent.click(within(station).getByRole('button', { name: 'Tes Cetak LAN' }));

    expect(screen.getByRole('alert').textContent).toBe('Simpan pengaturan dulu sebelum menguji stasiun ini.');
    expect(fetchMock.mock.calls.some((c) => c[0] === '/outlet/printers/test')).toBe(false);
  });

  it('stasiun yang masih dipakai kategori tidak bisa dihapus', async () => {
    fetchMock.mockImplementation(async (path: string) =>
      path === '/categories'
        ? [{ id: 'c1', name: 'Bakaran', sortOrder: 0, isActive: true, itemCount: 1, printerStation: 'grill' }]
        : structuredClone(settings),
    );
    const client = renderWith(<OutletSettingsAdmin />);
    const station = await screen.findByRole('group', { name: 'Stasiun 2' });
    await waitFor(() => expect(client.getQueryData(['admin', 'categories'])).toBeTruthy());
    fireEvent.click(within(station).getByRole('button', { name: 'Hapus' }));
    save();

    expect(screen.getByRole('alert').textContent).toContain('Bakaran (grill)');
    expect(patches()).toHaveLength(0);
  });

  it('form kategori memakai stasiun dari pengaturan outlet', async () => {
    renderWith(
      <CategoryFormSheet category={null} busy={false} serverError={null} onClose={() => {}} onCreate={() => {}} onUpdate={() => {}} />,
    );
    expect(await screen.findByRole('option', { name: 'Panggangan (grill)' })).toBeTruthy();
  });
});
