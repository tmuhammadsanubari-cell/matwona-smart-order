import type { OrderStatus, PaymentStatus } from '../enums.js';
import type { StaffOrderDto } from './order.schema.js';
import type { SplitPrintTicket } from './outlet.schema.js';

// Sumber: PRD 4.3 "Event WebSocket" (namespace /realtime) & 4.4.

export const REALTIME_NAMESPACE = '/realtime';

/**
 * Data `auth` saat handshake Socket.IO.
 * - Staf (kasir/admin): cukup kirim cookie sesi (`withCredentials: true`), atau `token` (access token) untuk klien non-browser.
 * - Pelanggan: `tableToken` + `orderCode` pesanan miliknya.
 */
export interface RealtimeHandshakeAuth {
  token?: string;
  tableToken?: string;
  orderCode?: string;
  /** Identitas klien non-browser (mis. `'print-agent'` untuk agen cetak LAN lokal, FR-024 #139). */
  clientType?: 'web' | 'print-agent';
}

/** `order.created` → room kasir. Kartu pesanan lengkap. */
export type OrderCreatedEvent = StaffOrderDto;

/** `order.updated` → room kasir (dengan `order`) & room pesanan (tanpa `order`). */
export interface OrderUpdatedEvent {
  orderCode: string;
  status: OrderStatus;
  /** Hanya untuk room kasir. */
  order?: StaffOrderDto;
}

/** `payment.updated` → room kasir (dengan `order`) & room pesanan (tanpa `order`). */
export interface PaymentUpdatedEvent {
  orderCode: string;
  paymentStatus: PaymentStatus;
  /** Hanya untuk room kasir. */
  order?: StaffOrderDto;
}

/** `stock.reminder` → room kasir. Pengingat cek stok berkala atau notifikasi stok menipis. */
export interface StockReminderEvent {
  message: string;
  lowStockItems: Array<{ id: string; name: string; stock: number | null }>;
  triggeredAt: string;
}

export type PrintTicketTrigger = 'AUTO_PAID' | 'AUTO_CONFIRMED' | 'MANUAL' | 'TEST';

export interface PrintableStationTicket extends SplitPrintTicket {
  /** Payload biner ESC/POS ter-encode base64 untuk agen cetak lokal (FR-024, S3-20). */
  escPosBase64: string;
}

/** `print.tickets` → room kasir & agen cetak lokal. Dipancarkan otomatis saat lunas/dikonfirmasi atau cetak manual. */
export interface PrintTicketsEvent {
  orderId: string;
  orderCode: string;
  trigger: PrintTicketTrigger;
  tickets: PrintableStationTicket[];
  triggeredAt: string;
}
