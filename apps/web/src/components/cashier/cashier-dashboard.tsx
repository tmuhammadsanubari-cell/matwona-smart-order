'use client';

import { AttendancePinModal } from './attendance-pin-modal';
import { StockCheckSheet, useCashierOperationalInfo } from './stock-check-sheet';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { PrintTicketsEvent, StaffOrderDto, StockReminderEvent } from 'shared';
import { useStaffSession } from '@/components/auth/use-staff-session';
import { Badge, Button, ConnectionBanner, cx, Logo, toast, Toaster, type BadgeTone } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { COLUMNS, groupByColumn, type ColumnId } from '@/lib/cashier-board';
import { readAutoPrintPreference, writeAutoPrintPreference } from '@/lib/print-preference';
import { printTicketTexts } from '@/lib/print-tickets';
import { playNewOrderSound, readSoundPreference, unlockSound, writeSoundPreference } from '@/lib/notification-sound';
import { CancelOrderSheet } from './cancel-order-sheet';
import { MarkPaidSheet } from './mark-paid-sheet';
import { OrderCard } from './order-card';
import { ThermalReceiptModal } from './thermal-receipt';
import { useCashierOrders, useOrderAction, type OrderAction } from './use-cashier-orders';
import { useWibClock } from './use-wib-clock';

/** Lama sorotan kartu pesanan baru. */
export const HIGHLIGHT_MS = 10_000;
const SEARCH_DEBOUNCE_MS = 300;

/** Warna penghitung kolom (desain K2): Baru merah, Diproses biru, Disajikan hijau, Selesai abu-abu. */
const COLUMN_TONE: Record<ColumnId, BadgeTone> = { new: 'danger-solid', process: 'info', served: 'primary', done: 'neutral' };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

function SoundIcon({ on }: { on: boolean }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M11 5L6 9H3v6h3l5 4z" />
      {on ? <path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" /> : <path d="M17 9l5 6M22 9l-5 6" />}
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-muted">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </svg>
  );
}

/** Tombol/label di header hijau (desain K2): latar cream transparan, teks cream. */
const HEADER_CHIP = 'inline-flex min-h-11 items-center gap-2 rounded-control bg-cream/10 px-3 text-[13px] font-bold text-cream';
const FIELD = 'min-h-11 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-base text-ink focus:border-primary focus:outline-none';

/** Dashboard kasir realtime (FR-008, PRD 2.2.5). Hanya CASHIER & ADMIN. */
export function CashierDashboard({ embedded = false }: { embedded?: boolean } = {}) {
  const session = useStaffSession(['CASHIER', 'ADMIN']);
  const router = useRouter();
  const role = session.status === 'ready' ? session.user.role : null;
  const Root = embedded ? 'div' : 'main';
  const { today, hour: wibHour } = useWibClock();
  // null = "hari ini": ikut berganti saat dashboard melewati tengah malam.
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tab, setTab] = useState<ColumnId>('new');
  const [soundOn, setSoundOn] = useState(true);
  const [autoPrint, setAutoPrint] = useState(false);
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());
  const [cancelling, setCancelling] = useState<StaffOrderDto | null>(null);
  const [printingOrder, setPrintingOrder] = useState<StaffOrderDto | null>(null);
  const [stockSheetOpen, setStockSheetOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [payingOrder, setPayingOrder] = useState<StaffOrderDto | null>(null);
  const [dismissedStockSlot, setDismissedStockSlot] = useState<string | null>(null);
  /** Pengingat yang dikirim server (jadwal atau tombol admin); tampil sampai ditutup kasir. */
  const [serverReminder, setServerReminder] = useState<StockReminderEvent | null>(null);
  const operationalQuery = useCashierOperationalInfo(Boolean(session));
  const [actionError, setActionError] = useState<string | null>(null);
  const action = useOrderAction();

  useEffect(() => {
    // Preferensi dari localStorage hanya ada di browser; dibaca setelah mount agar render server = klien.
    const stored = readSoundPreference();
    const storedAutoPrint = readAutoPrintPreference();
    const timer = setTimeout(() => {
      setSoundOn(stored);
      setAutoPrint(storedAutoPrint);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!embedded && role === 'ADMIN') router.replace('/admin/cashier');
  }, [embedded, role, router]);

  const onNewOrder = useCallback(
    (order: StaffOrderDto) => {
      if (soundOn) playNewOrderSound();
      toast(`Pesanan baru dari Meja ${order.table}`);
      setHighlighted((s) => new Set(s).add(order.id));
      setTimeout(() => setHighlighted((s) => {
        const next = new Set(s);
        next.delete(order.id);
        return next;
      }), HIGHLIGHT_MS);
    },
    [soundOn],
  );

  /** Cetak otomatis dari server (FR-024): tiket LAN ditangani agen/server, sisanya dicetak perangkat ini bila diaktifkan. */
  const onPrintTickets = useCallback(
    (event: PrintTicketsEvent) => {
      if (event.trigger !== 'AUTO_PAID' && event.trigger !== 'AUTO_CONFIRMED') return;
      const local = autoPrint ? event.tickets.filter((t) => t.type !== 'NETWORK_LAN') : [];
      if (local.length > 0) printTicketTexts(local.map((t) => t.plainText));
      const sent = local.length > 0 || event.tickets.some((t) => t.type === 'NETWORK_LAN');
      // Agen cetak/printer tidak melapor balik, jadi jangan menyatakan tiket sudah tercetak.
      toast(sent ? `Cek printer: tiket ${event.orderCode} diteruskan` : `Tiket ${event.orderCode} siap dicetak`);
    },
    [autoPrint],
  );

  const ready = session.status === 'ready';
  const filters = { from: range?.from ?? today, to: range?.to ?? today, q: debouncedSearch };
  const pickDate = (patch: { from: string } | { to: string }) => {
    const next = { from: filters.from, to: filters.to, ...patch };
    setRange(next.from === today && next.to === today ? null : next);
  };
  const { query, connected } = useCashierOrders(filters, { enabled: ready, onNewOrder, onPrintTickets, onStockReminder: setServerReminder });

  const run = (order: StaffOrderDto, act: OrderAction, after?: () => void) => {
    setActionError(null);
    action.mutate(
      { id: order.id, action: act },
      {
        onSuccess: after,
        onError: (error) =>
          setActionError(error instanceof ApiClientError ? error.message : 'Gagal menyimpan. Periksa koneksi lalu coba lagi.'),
      },
    );
  };

  if (session.status === 'loading') {
    return <Root className="min-h-dvh" aria-busy="true" aria-label="Memuat dashboard kasir" />;
  }
  if (session.status === 'error') {
    return (
      <Root className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-bold text-ink">Dashboard belum bisa dimuat</h1>
        <Button onClick={session.retry}>Coba lagi</Button>
      </Root>
    );
  }
  if (session.status === 'forbidden') {
    return (
      <Root className="mx-auto flex min-h-dvh max-w-md items-center justify-center p-6 text-center">
        <h1 className="text-xl font-bold text-ink">Akun ini tidak punya akses ke dashboard kasir.</h1>
      </Root>
    );
  }
  if (!embedded && role === 'ADMIN') {
    return <Root className="min-h-dvh" aria-busy="true" aria-label="Membuka dashboard kasir admin" />;
  }

  const groups = groupByColumn(query.data ?? []);
  const toggleSound = () => {
    unlockSound();
    setSoundOn((on) => {
      writeSoundPreference(!on);
      return !on;
    });
  };

  const toggleAutoPrint = () => {
    writeAutoPrintPreference(!autoPrint);
    setAutoPrint(!autoPrint);
  };

  const totalOrders = query.data?.length ?? 0;
  const isToday = filters.from === today && filters.to === today;
  const lowStockCount = operationalQuery.data?.lowStockItems.length ?? 0;
  const isReminderHour = operationalQuery.data?.stockReminderHours.includes(wibHour) ?? false;
  const stockSlot = `${today} ${wibHour}`;

  return (
    // Interaksi pertama mengizinkan audio (kebijakan autoplay browser).
    <Root className="min-h-dvh pb-8" onPointerDown={unlockSound}>
      <Toaster />
      {!connected && <ConnectionBanner>Koneksi terputus, mencoba menyambung…</ConnectionBanner>}

      <header className="flex flex-wrap items-center gap-2 bg-primary px-4 py-3 sm:px-6">
        {!embedded && (
          <div className="mr-auto flex items-center gap-2.5">
            <Logo width={118} priority />
            <h1 className="border-l border-cream/40 pl-2.5 text-lg font-extrabold text-cream">Kasir</h1>
          </div>
        )}
        <Button type="button" variant="inverse" onClick={() => setStockSheetOpen(true)}>
          Cek Stok
          {operationalQuery.data && operationalQuery.data.lowStockItems.length > 0
            ? ` (${operationalQuery.data.lowStockItems.length})`
            : ''}
        </Button>
        <Button type="button" variant="inverse" onClick={() => setAttendanceOpen(true)}>
          Absensi (PIN)
        </Button>
        {connected && (
          <span className={cx(HEADER_CHIP, 'max-sm:hidden')}>
            <span aria-hidden="true" className="size-2.5 rounded-full bg-accent ring-3 ring-accent/30" />
            Terhubung
          </span>
        )}
        <button
          type="button"
          aria-pressed={soundOn}
          aria-label={`Suara notifikasi: ${soundOn ? 'Aktif' : 'Mati'}`}
          onClick={toggleSound}
          className={HEADER_CHIP}
        >
          <SoundIcon on={soundOn} />
          <span>
            <span className="max-sm:sr-only">Suara notifikasi: </span>
            {soundOn ? 'Aktif' : 'Mati'}
          </span>
        </button>
        <button
          type="button"
          aria-pressed={autoPrint}
          aria-label={`Cetak otomatis di perangkat ini: ${autoPrint ? 'Aktif' : 'Mati'}`}
          onClick={toggleAutoPrint}
          className={HEADER_CHIP}
        >
          <span>Cetak otomatis: {autoPrint ? 'Aktif' : 'Mati'}</span>
        </button>
        {!embedded && (
          <span className={HEADER_CHIP}>
            <span
              aria-hidden="true"
              className="flex size-6.5 items-center justify-center rounded-full bg-cream text-xs font-extrabold text-primary"
            >
              {initials(session.user.name)}
            </span>
            <span className="max-sm:sr-only">{session.user.name}</span>
          </span>
        )}
        {!embedded && (
          <Link
            href="/account/setup"
            className="inline-flex min-h-10 items-center rounded-control border border-cream/30 px-3 text-xs font-bold text-cream hover:bg-cream/15"
          >
            Keamanan
          </Link>
        )}
        {!embedded && (
          <Button variant="inverse" onClick={() => void session.logout()}>
            Keluar
          </Button>
        )}
      </header>

      <section
        aria-label="Filter pesanan"
        className="flex flex-wrap items-end gap-3 border-b border-line bg-surface px-4 py-3.5 sm:px-6"
      >
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-bold text-ink">
          Cari kode / meja
          <span className={cx(FIELD, 'flex items-center gap-2 px-3 focus-within:border-primary')}>
            <SearchIcon />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="mis. 0042 atau 5"
              className="min-w-0 flex-1 self-stretch bg-transparent font-normal focus:outline-none"
            />
          </span>
        </label>
        <div className="grid grid-cols-2 gap-3 max-sm:w-full">
        <label className="flex min-w-0 flex-col gap-1 text-sm font-bold text-ink">
          Dari
          <input
            type="date"
            value={filters.from}
            max={filters.to}
            onChange={(e) => e.target.value && pickDate({ from: e.target.value })}
            className={FIELD}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-bold text-ink">
          Sampai
          <input
            type="date"
            value={filters.to}
            min={filters.from}
            onChange={(e) => e.target.value && pickDate({ to: e.target.value })}
            className={FIELD}
          />
        </label>
        </div>
        {!isToday && (
          <Button variant="secondary" onClick={() => setRange(null)}>
            Hari ini
          </Button>
        )}
        <p className="flex min-h-11 items-center text-sm font-bold text-muted" aria-live="polite">
          {totalOrders} pesanan {isToday ? 'hari ini' : 'pada rentang ini'}
        </p>
      </section>

      {actionError && (
        <p
          role="alert"
          className="mx-4 mt-3 rounded-control border border-danger/30 bg-danger-soft p-3 text-sm font-semibold text-danger-strong sm:mx-6"
        >
          {actionError}
        </p>
      )}

      {/* Di bawah lg banner ikut alur halaman: kalau melayang, ia menimpa tombol di kartu pesanan. */}
      {(serverReminder || ((isReminderHour || lowStockCount > 0) && dismissedStockSlot !== stockSlot)) && (
        <div className={cx('mx-4 mt-3 flex items-center gap-3 rounded-card border border-warning/40 bg-warning-soft px-4 py-3 text-xs text-warning sm:mx-6 lg:fixed lg:bottom-4 lg:z-40 lg:m-0 lg:max-w-md lg:shadow-toast', embedded && 'lg:left-70')}>
          <div className="min-w-0 flex-1">
            <p className="font-extrabold">
              {isReminderHour
                ? `Pengingat Cek Stok (${String(wibHour).padStart(2, '0')}:00 WIB)`
                : serverReminder
                  ? 'Pengingat Cek Stok'
                  : `Stok Menipis (${lowStockCount} menu)`}
            </p>
            <p className="mt-0.5 text-ink">
              {serverReminder
                ? serverReminder.message
                : lowStockCount === 0
                ? 'Jadwal pengecekan stok harian aktif. Verifikasi ketersediaan menu.'
                : isReminderHour
                  ? `${lowStockCount} menu stok menipis atau habis. Pastikan status menu sesuai dapur.`
                  : 'Ada menu yang menipis atau habis. Pastikan status menu sesuai dapur.'}
            </p>
          </div>
          <Button type="button" variant="primary" onClick={() => setStockSheetOpen(true)}>
            Cek
          </Button>
          <button
            type="button"
            onClick={() => {
              setServerReminder(null);
              setDismissedStockSlot(stockSlot);
            }}
            className="inline-flex size-11 shrink-0 items-center justify-center font-bold text-muted hover:text-ink"
            aria-label="Tutup pengingat stok"
          >
            ✕
          </button>
        </div>
      )}

      {/* HP/tablet kecil: satu kolom per tab. Layar lebar: empat kolom. */}
      <nav aria-label="Kolom pesanan" className="flex gap-2 overflow-x-auto px-4 pt-3 lg:hidden">
        {COLUMNS.map((column) => (
          <button
            key={column.id}
            type="button"
            aria-current={tab === column.id || undefined}
            onClick={() => setTab(column.id)}
            className={cx(
              'min-h-11 shrink-0 rounded-full px-4 text-sm font-bold',
              tab === column.id ? 'bg-primary text-primary-foreground' : 'border border-line bg-surface text-ink',
            )}
          >
            {column.title} ({groups[column.id].length})
          </button>
        ))}
      </nav>

      {query.isPending ? (
        <p className="p-4 text-muted sm:px-6">Memuat pesanan…</p>
      ) : query.isError && !query.data ? (
        <div className="flex flex-col items-start gap-2 p-4 sm:px-6">
          <p className="font-semibold text-danger">Pesanan belum bisa dimuat.</p>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Coba lagi
          </Button>
        </div>
      ) : (
        <div className="grid items-start gap-4.5 p-4 sm:p-6 lg:grid-cols-4">
          {COLUMNS.map((column) => (
            <section
              key={column.id}
              aria-labelledby={`kolom-${column.id}`}
              className={cx(
                'flex flex-col gap-3 rounded-[18px] bg-line/70 p-3',
                tab !== column.id && 'hidden lg:flex',
              )}
            >
              <div className="flex items-center justify-between px-1.5 py-1">
                <h2 id={`kolom-${column.id}`} className="text-base font-extrabold text-ink">
                  {column.title}
                </h2>
                <Badge tone={COLUMN_TONE[column.id]} aria-label={`${groups[column.id].length} pesanan`}>
                  {groups[column.id].length}
                </Badge>
              </div>
              {groups[column.id].length === 0 ? (
                <p className="rounded-card border border-dashed border-line-strong p-4 text-center text-sm text-muted">
                  Belum ada pesanan.
                </p>
              ) : (
                groups[column.id].map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    highlighted={highlighted.has(order.id)}
                    busy={action.isPending && action.variables?.id === order.id}
                    onAdvance={(status) => run(order, { kind: 'status', status })}
                    onMarkPaid={() => {
                      if (order.serviceMode !== 'SELF_PICKUP_PAGER') return run(order, { kind: 'paid' });
                      setActionError(null);
                      setPayingOrder(order);
                    }}
                    onCancel={() => setCancelling(order)}
                    onPrint={() => setPrintingOrder(order)}
                  />
                ))
              )}
            </section>
          ))}
        </div>
      )}

      {printingOrder && (
        <ThermalReceiptModal
          order={printingOrder}
          onClose={() => setPrintingOrder(null)}
        />
      )}
      {stockSheetOpen && (
        <StockCheckSheet open={stockSheetOpen} onClose={() => setStockSheetOpen(false)} />
      )}
      {/* Dipasang hanya saat dibuka agar PIN dan catatan tidak tertinggal untuk staf berikutnya. */}
      {attendanceOpen && <AttendancePinModal open onClose={() => setAttendanceOpen(false)} />}
      {payingOrder && (
        <MarkPaidSheet
          order={payingOrder}
          busy={action.isPending && action.variables?.id === payingOrder.id}
          error={actionError}
          onClose={() => setPayingOrder(null)}
          onConfirm={(pagerNumber) => run(payingOrder, { kind: 'paid', pagerNumber }, () => setPayingOrder(null))}
        />
      )}

      <CancelOrderSheet
        order={cancelling}
        busy={action.isPending && action.variables?.id === cancelling?.id}
        onClose={() => setCancelling(null)}
        onConfirm={(reason) => cancelling && run(cancelling, { kind: 'cancel', reason }, () => setCancelling(null))}
      />
    </Root>
  );
}
