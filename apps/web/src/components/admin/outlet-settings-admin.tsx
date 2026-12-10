'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DEFAULT_PRINTER_STATIONS, outletSettingsUpdateSchema } from 'shared';
import type {
  OutletSettingsDto,
  OutletSettingsUpdateInput,
  PrinterStationConfig,
  PrinterStationType,
  PrintStationResult,
  ServiceMode,
} from 'shared';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { Badge, Button, Card, Input, Switch } from '@/components/ui';
import { AdminNotice, type Notice } from './admin-notice';
import { useCategories } from './use-menu-admin';

interface NotificationTestResult {
  telegram: { configured: boolean; sent: boolean; message: string };
  whatsapp: { configured: boolean; sent: boolean; message: string };
}

const REMINDER_HOUR_CHOICES = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
/** Batas `stockReminderHours` di `outletSettingsUpdateSchema`. */
const MAX_REMINDER_HOURS = 12;

/** Kunci render tetap per baris; `id` stasiun bisa diketik ulang sehingga tidak bisa dipakai sebagai key. */
type StationRow = PrinterStationConfig & { key: string };
let stationKey = 0;
const toRows = (stations: PrinterStationConfig[]): StationRow[] =>
  (stations.length > 0 ? stations : DEFAULT_PRINTER_STATIONS).map((s) => ({ ...s, key: `station-row-${++stationKey}` }));

/** Umpan balik ditampilkan di kartu tempat aksinya dilakukan. */
type NoticeArea = 'printer' | 'reminder' | 'notification' | 'save';
const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

export function OutletSettingsAdmin() {
  const settingsQuery = useQuery({
    queryKey: ['admin-outlet-settings'],
    queryFn: () => staffFetch<OutletSettingsDto>('/outlet/settings'),
    retry: false,
  });

  if (settingsQuery.isLoading) {
    return (
      <Card>
        <p className="text-sm text-muted">Memuat pengaturan outlet...</p>
      </Card>
    );
  }

  if (settingsQuery.isError || !settingsQuery.data) {
    return (
      <Card>
        <p className="text-sm font-bold text-danger">Gagal memuat pengaturan outlet.</p>
        <Button type="button" variant="secondary" className="mt-3" onClick={() => void settingsQuery.refetch()}>
          Coba Lagi
        </Button>
      </Card>
    );
  }

  // Tanpa key: pengambilan ulang di latar tidak boleh menghapus isian yang belum disimpan.
  return <OutletSettingsForm initial={settingsQuery.data} />;
}

function OutletSettingsForm({ initial }: { initial: OutletSettingsDto }) {
  const queryClient = useQueryClient();
  const categoriesQuery = useCategories();

  const [qrisEnabled, setQrisEnabled] = useState(initial.qrisEnabled);
  const [serviceMode, setServiceMode] = useState<ServiceMode>(initial.serviceMode);
  const [stockReminderHours, setStockReminderHours] = useState<number[]>(initial.stockReminderHours);
  const [printerStations, setPrinterStations] = useState<StationRow[]>(() => toRows(initial.printerStations));

  // Kosong = tidak diubah. Menghapus nilai tersimpan harus lewat tombol "Hapus", bukan dengan mengosongkan isian.
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [removeToken, setRemoveToken] = useState(false);
  const [telegramChatId, setTelegramChatId] = useState(initial.telegramChatId ?? '');
  const [whatsappWebhookUrl, setWhatsappWebhookUrl] = useState('');
  const [removeWebhook, setRemoveWebhook] = useState(false);
  const [notice, setNotice] = useState<(Notice & { area: NoticeArea }) | null>(null);
  const report = (area: NoticeArea, tone: Notice['tone'], text: string) => setNotice({ area, tone, text });
  const noticeFor = (area: NoticeArea) => notice?.area === area && <AdminNotice notice={notice} />;

  const [printerTestResult, setPrinterTestResult] = useState<PrintStationResult | null>(null);
  const [notifTestResult, setNotifTestResult] = useState<NotificationTestResult | null>(null);

  const saveMutation = useMutation({
    mutationFn: (payload: OutletSettingsUpdateInput) =>
      staffFetch<OutletSettingsDto>('/outlet/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['admin-outlet-settings'], updated);
      void queryClient.invalidateQueries({ queryKey: ['cashier-operational-info'] });
      setPrinterStations(toRows(updated.printerStations));
      setTelegramBotToken('');
      setRemoveToken(false);
      setWhatsappWebhookUrl('');
      setRemoveWebhook(false);
      report('save', 'success', 'Pengaturan outlet berhasil disimpan.');
    },
    onError: (err) => report('save', 'error', errorText(err, 'Gagal menyimpan pengaturan outlet.')),
  });

  const testPrinterMutation = useMutation({
    mutationFn: (stationId: string) =>
      staffFetch<PrintStationResult>('/outlet/printers/test', {
        method: 'POST',
        body: JSON.stringify({ stationId }),
      }),
    onSuccess: (res) => {
      setNotice(null);
      setPrinterTestResult(res);
    },
    onError: (err) => report('printer', 'error', errorText(err, 'Gagal menguji printer.')),
  });

  const testNotifMutation = useMutation({
    mutationFn: () => staffFetch<NotificationTestResult>('/outlet/notifications/test', { method: 'POST' }),
    onSuccess: (res) => {
      setNotice(null);
      setNotifTestResult(res);
    },
    onError: (err) => report('notification', 'error', errorText(err, 'Gagal mengirim tes notifikasi.')),
  });

  const pingReminderMutation = useMutation({
    mutationFn: () => staffFetch('/outlet/stock-reminder/ping', { method: 'POST' }),
    onSuccess: () => report('reminder', 'success', 'Pengingat cek stok dikirim ke dashboard kasir.'),
    onError: (err) => report('reminder', 'error', errorText(err, 'Gagal mengirim pengingat kasir.')),
  });

  const toggleHour = (hour: number) => {
    setStockReminderHours((prev) =>
      prev.includes(hour) ? prev.filter((h) => h !== hour) : [...prev, hour].sort((a, b) => a - b),
    );
  };

  const updateStation = (index: number, patch: Partial<PrinterStationConfig>) => {
    setPrinterStations((prev) =>
      prev.map((st, idx) => (idx === index ? { ...st, ...patch } : st)),
    );
  };

  const testStation = (station: StationRow) => {
    setPrinterTestResult(null);
    // Server menguji koneksi yang tersimpan, bukan isian di layar.
    const saved = initial.printerStations.find((s) => s.id === station.id);
    const unsaved =
      !saved ||
      saved.type !== station.type ||
      (saved.host ?? '') !== (station.host ?? '').trim() ||
      (saved.port ?? 9100) !== (station.port ?? 9100);
    if (unsaved) return report('printer', 'error', 'Simpan pengaturan dulu sebelum menguji stasiun ini.');
    setNotice(null);
    testPrinterMutation.mutate(station.id);
  };

  const addStation = () => {
    let suffix = printerStations.length + 1;
    while (printerStations.some((s) => s.id === `station-${suffix}`)) suffix += 1;
    setPrinterStations((prev) => [
      ...prev,
      {
        key: `station-row-${++stationKey}`,
        id: `station-${suffix}`,
        name: `Stasiun ${suffix}`,
        type: 'NETWORK_LAN',
        host: '192.168.1.201',
        port: 9100,
        brand: '',
        isActive: true,
      },
    ]);
  };

  const removeStation = (index: number) => {
    if (printerStations.length <= 1) {
      report('printer', 'error', 'Minimal harus ada satu stasiun printer.');
      return;
    }
    setPrinterStations((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSave = () => {
    const sanitizedStations = printerStations.map((s) => ({
      id: s.id.trim().toLowerCase().replace(/[^a-z0-9-_]/g, ''),
      name: s.name.trim(),
      type: s.type,
      host: s.type === 'NETWORK_LAN' ? (s.host?.trim() || null) : null,
      port: s.type === 'NETWORK_LAN' ? Number(s.port || 9100) : null,
      brand: s.brand?.trim() || null,
      isActive: s.isActive,
    }));

    const payload: OutletSettingsUpdateInput = {
      qrisEnabled,
      serviceMode,
      stockReminderHours,
      telegramChatId: telegramChatId.trim() || null,
      printerStations: sanitizedStations,
      ...(removeToken ? { telegramBotToken: null } : telegramBotToken.trim() ? { telegramBotToken: telegramBotToken.trim() } : {}),
      ...(removeWebhook
        ? { whatsappWebhookUrl: null }
        : whatsappWebhookUrl.trim()
          ? { whatsappWebhookUrl: whatsappWebhookUrl.trim() }
          : {}),
    };

    const ids = sanitizedStations.map((s) => s.id);
    if (ids.some((id) => !id) || sanitizedStations.some((s) => !s.name)) {
      return report('save', 'error', 'ID dan nama setiap stasiun printer wajib diisi.');
    }
    if (new Set(ids).size !== ids.length) return report('save', 'error', 'ID stasiun printer tidak boleh sama.');
    // Kategori yang stasiunnya hilang jatuh ke tiket cadangan tanpa printer, jadi tiketnya tidak sampai ke dapur.
    const removed = initial.printerStations.map((s) => s.id).filter((id) => id !== 'cashier' && !ids.includes(id));
    const orphaned = removed.length
      ? (categoriesQuery.data ?? []).filter((c) => removed.includes(c.printerStation ?? 'kitchen'))
      : [];
    if (orphaned.length > 0) {
      const names = orphaned.map((c) => `${c.name} (${c.printerStation ?? 'kitchen'})`).join(', ');
      return report('save', 'error', `Stasiun masih dipakai kategori: ${names}. Pindahkan stasiunnya di halaman Menu dulu.`);
    }
    const parsed = outletSettingsUpdateSchema.safeParse(payload);
    if (!parsed.success) return report('save', 'error', parsed.error.issues[0]?.message ?? 'Pengaturan belum valid.');
    setNotice(null);
    saveMutation.mutate(payload);
  };

  return (
    <div className="flex flex-col gap-5 pb-10">
      {/* 1. Mode Layanan & QRIS */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="text-base font-extrabold text-ink">Pembayaran & Alur Layanan</h2>
            <p className="mt-1 text-xs text-muted">
              Atur apakah pelanggan dapat langsung membayar via QRIS online atau wajib ke kasir (misal untuk pengambilan pager di Matwona).
            </p>
          </div>
          <Badge tone={qrisEnabled ? 'success' : 'warning'}>
            {qrisEnabled ? 'QRIS Aktif' : 'Kasir / Pager Saja'}
          </Badge>
        </div>

        <div className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-4 rounded-card border border-line bg-cream/60 p-3.5">
            <div>
              <p className="text-sm font-bold text-ink">Aktifkan Pembayaran QRIS Online (Midtrans)</p>
              <p className="text-xs text-muted">
                Nonaktifkan jika kasir harus menerima pembayaran dan menyerahkan pager langsung di meja kasir.
              </p>
            </div>
            <Switch
              checked={qrisEnabled}
              onChange={setQrisEnabled}
              aria-label="Aktifkan Pembayaran QRIS"
            />
          </div>

          <div>
            <label htmlFor="service-mode-select" className="text-sm font-bold text-ink">
              Mode Pengambilan Pesanan
            </label>
            <select
              id="service-mode-select"
              value={serviceMode}
              onChange={(e) => setServiceMode(e.target.value as ServiceMode)}
              className="mt-1.5 min-h-11 w-full rounded-control border-[1.5px] border-line-strong bg-surface px-3.5 text-sm font-semibold text-ink focus:border-primary focus:outline-none"
            >
              <option value="SELF_PICKUP_PAGER">
                Self-Pickup Pager (Pelanggan bayar & terima pager, ambil saat dipanggil)
              </option>
              <option value="TABLE_SERVICE">
                Antar ke Meja (Pelayan mengantar pesanan ke nomor meja)
              </option>
            </select>
          </div>
        </div>
      </Card>

      {/* 2. Pengaturan Split-Print Stasiun */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-ink">Stasiun Printer (Kasir, Dapur, Bar)</h2>
            <p className="mt-1 text-xs text-muted">
              Setiap kategori menu dapat diarahkan ke ID stasiun (`cashier`, `kitchen`, `bar`). Printer LAN mengirim ESC/POS langsung lewat TCP port 9100.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPrinterStations(toRows(DEFAULT_PRINTER_STATIONS))}
            >
              Reset Default
            </Button>
            <Button type="button" variant="secondary" onClick={addStation}>
              + Tambah Stasiun
            </Button>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {printerStations.map((st, idx) => (
            <div key={st.key} role="group" aria-label={`Stasiun ${idx + 1}`} className="rounded-card border border-line bg-cream/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
                <div className="flex items-center gap-2">
                  <Badge tone={st.isActive ? 'primary' : 'neutral'}>{st.id}</Badge>
                  <span className="text-sm font-bold text-ink">{st.name}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={st.isActive}
                    onChange={(next) => updateStation(idx, { isActive: next })}
                    aria-label={`Aktifkan stasiun ${st.name}`}
                  />
                  {st.type === 'NETWORK_LAN' && (
                    <Button
                      type="button"
                      variant="secondary"
                      loading={testPrinterMutation.isPending && testPrinterMutation.variables === st.id}
                      onClick={() => testStation(st)}
                    >
                      Tes Cetak LAN
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeStation(idx)}
                    className="min-h-11 px-2 text-xs font-bold text-danger hover:underline"
                  >
                    Hapus
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <Input
                  label="ID Stasiun"
                  value={st.id}
                  onChange={(e) => updateStation(idx, { id: e.target.value })}
                  hint="Cocokkan di form Kategori Menu."
                />
                <Input
                  label="Nama Tampilan"
                  value={st.name}
                  onChange={(e) => updateStation(idx, { name: e.target.value })}
                />
                <div>
                  <label className="text-sm font-bold text-ink">Koneksi Printer</label>
                  <select
                    value={st.type}
                    onChange={(e) => updateStation(idx, { type: e.target.value as PrinterStationType })}
                    className="mt-1.5 min-h-11 w-full rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-sm text-ink focus:border-primary focus:outline-none"
                  >
                    <option value="BROWSER">Browser / USB</option>
                    <option value="BLUETOOTH">Bluetooth Kasir</option>
                    <option value="NETWORK_LAN">Printer LAN (Ethernet TCP)</option>
                  </select>
                </div>
              </div>

              {st.type === 'NETWORK_LAN' ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <Input
                    label="IP Address Printer LAN"
                    placeholder="192.168.1.200"
                    value={st.host ?? ''}
                    onChange={(e) => updateStation(idx, { host: e.target.value })}
                  />
                  <Input
                    label="Port TCP"
                    inputMode="numeric"
                    value={String(st.port ?? 9100)}
                    onChange={(e) => updateStation(idx, { port: Number(e.target.value) || 9100 })}
                  />
                  <Input
                    label="Merk / Catatan"
                    placeholder="Silicon Thermal LAN"
                    value={st.brand ?? ''}
                    onChange={(e) => updateStation(idx, { brand: e.target.value })}
                  />
                </div>
              ) : (
                <div className="mt-3">
                  <Input
                    label="Merk / Catatan Perangkat (Opsional)"
                    placeholder="Contoh: Printer Bluetooth 58mm Kasir"
                    value={st.brand ?? ''}
                    onChange={(e) => updateStation(idx, { brand: e.target.value })}
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        {printerTestResult && (
          <p className={`mt-3 text-xs font-bold ${printerTestResult.success ? 'text-primary' : 'text-danger'}`}>
            Hasil tes {printerTestResult.stationName}: {printerTestResult.message}
          </p>
        )}
        <p className="mt-3 text-xs text-muted">Tes cetak memakai pengaturan yang sudah disimpan.</p>
        {noticeFor('printer')}
      </Card>

      {/* 3. Pengingat Cek Stok Harian Kasir */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-ink">Pengingat Cek Stok Kasir (WIB)</h2>
            <p className="mt-1 text-xs text-muted">
              Pilih jam operasional ketika dashboard kasir menampilkan pengingat otomatis untuk memperbarui stok menu.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            loading={pingReminderMutation.isPending}
            onClick={() => pingReminderMutation.mutate()}
          >
            Kirim Pengingat ke Kasir Sekarang
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {[...new Set([...REMINDER_HOUR_CHOICES, ...initial.stockReminderHours])].sort((a, b) => a - b).map((hour) => {
            const active = stockReminderHours.includes(hour);
            return (
              <button
                key={hour}
                type="button"
                aria-pressed={active}
                disabled={!active && stockReminderHours.length >= MAX_REMINDER_HOURS}
                onClick={() => toggleHour(hour)}
                className={`min-h-11 disabled:opacity-60 rounded-control border px-3 text-xs font-bold transition-colors ${
                  active
                    ? 'border-primary bg-primary text-cream'
                    : 'border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                {String(hour).padStart(2, '0')}:00
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted">Maksimal {MAX_REMINDER_HOURS} jam.</p>
        {noticeFor('reminder')}
      </Card>

      {/* 4. Notifikasi Eksternal Owner */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-ink">Notifikasi Telegram & WhatsApp</h2>
            <p className="mt-1 text-xs text-muted">
              Terima pesan otomatis saat ada pesanan masuk atau ketika stok menu menipis. Simpan pengaturan terlebih dahulu sebelum mengirim tes.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            loading={testNotifMutation.isPending}
            onClick={() => testNotifMutation.mutate()}
          >
            Kirim Tes Notifikasi
          </Button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <Input
              label="Telegram Bot Token"
              type="password"
              placeholder={
                initial.telegramBotTokenConfigured && !removeToken
                  ? `Tersimpan (${initial.telegramBotTokenMasked ?? '****'})`
                  : '123456:ABC-DEF...'
              }
              value={telegramBotToken}
              onChange={(e) => {
                setRemoveToken(false);
                setTelegramBotToken(e.target.value);
              }}
              hint="Token dari @BotFather. Biarkan kosong jika tidak ingin mengubah token tersimpan."
            />
            {initial.telegramBotTokenConfigured && (
              <button
                type="button"
                onClick={() => {
                  setTelegramBotToken('');
                  setRemoveToken((v) => !v);
                }}
                className="mt-1 min-h-11 text-xs font-bold text-danger hover:underline"
              >
                {removeToken ? 'Batal hapus token' : 'Hapus Token Tersimpan'}
              </button>
            )}
            {removeToken && <p className="text-xs font-semibold text-warning">Token akan dihapus setelah disimpan.</p>}
          </div>

          <Input
            label="Telegram Chat ID"
            placeholder="-1001234567890"
            value={telegramChatId}
            onChange={(e) => setTelegramChatId(e.target.value)}
            hint="ID grup atau chat Telegram penerima laporan."
          />
        </div>

        <div className="mt-3">
          <Input
            label="WhatsApp Webhook URL (Opsional, wajib HTTPS)"
            type="url"
            placeholder={
              initial.whatsappWebhookUrlConfigured && !removeWebhook
                ? `Tersimpan (${initial.whatsappWebhookUrlMasked ?? 'https://••••'})`
                : 'https://hook.example.com/wa-matwona'
            }
            value={whatsappWebhookUrl}
            onChange={(e) => {
              setRemoveWebhook(false);
              setWhatsappWebhookUrl(e.target.value);
            }}
            hint="Endpoint HTTPS publik POST JSON untuk relay gateway WhatsApp. Biarkan kosong jika tidak mengubah URL tersimpan."
          />
          {initial.whatsappWebhookUrlConfigured && (
            <button
              type="button"
              onClick={() => {
                setWhatsappWebhookUrl('');
                setRemoveWebhook((v) => !v);
              }}
              className="mt-1 min-h-11 text-xs font-bold text-danger hover:underline"
            >
              {removeWebhook ? 'Batal hapus webhook' : 'Hapus Webhook Tersimpan'}
            </button>
          )}
          {removeWebhook && <p className="text-xs font-semibold text-warning">Webhook akan dihapus setelah disimpan.</p>}
        </div>

        {noticeFor('notification')}
        {notifTestResult && (
          <div className="mt-3 space-y-1 rounded-card border border-line bg-cream/60 p-3 text-xs">
            <p className={notifTestResult.telegram.sent ? 'font-bold text-primary' : 'text-muted'}>
              Telegram: {notifTestResult.telegram.message}
            </p>
            <p className={notifTestResult.whatsapp.sent ? 'font-bold text-primary' : 'text-muted'}>
              WhatsApp: {notifTestResult.whatsapp.message}
            </p>
          </div>
        )}
      </Card>

      <div className="flex flex-col items-end gap-3">
        {noticeFor('save')}
        <Button type="button" size="lg" loading={saveMutation.isPending} onClick={handleSave}>
          Simpan Pengaturan Outlet
        </Button>
      </div>
    </div>
  );
}
