import { Injectable, Logger } from '@nestjs/common';
import { SocketEvent, socketRoom } from 'shared';
import type {
  OrderCreatedEvent,
  OrderUpdatedEvent,
  PaymentUpdatedEvent,
  PrintTicketsEvent,
  StaffOrderDto,
  StockReminderEvent,
} from 'shared';
import type { Namespace } from 'socket.io';

/**
 * Pemancar event realtime (FR-007, FR-008, NFR-002). Dipanggil setelah transaksi DB commit.
 * Kegagalan emit hanya dicatat: request HTTP tidak boleh gagal karena WebSocket.
 * Room kasir menerima DTO staf lengkap; room pesanan pelanggan hanya status (tanpa data pribadi).
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger('Realtime');
  private server?: Namespace;

  /** Dipanggil RealtimeGateway setelah namespace siap. */
  attach(server: Namespace) {
    this.server = server;
  }

  orderCreated(outletId: string, order: StaffOrderDto) {
    this.emit(socketRoom.cashier(outletId), SocketEvent.ORDER_CREATED, order satisfies OrderCreatedEvent);
  }

  orderUpdated(outletId: string, order: StaffOrderDto) {
    const event: OrderUpdatedEvent = { orderCode: order.orderCode, status: order.status };
    this.emit(socketRoom.cashier(outletId), SocketEvent.ORDER_UPDATED, { ...event, order });
    this.emit(socketRoom.order(order.orderCode), SocketEvent.ORDER_UPDATED, event);
  }

  paymentUpdated(outletId: string, order: StaffOrderDto) {
    const event: PaymentUpdatedEvent = { orderCode: order.orderCode, paymentStatus: order.paymentStatus };
    this.emit(socketRoom.cashier(outletId), SocketEvent.PAYMENT_UPDATED, { ...event, order });
    this.emit(socketRoom.order(order.orderCode), SocketEvent.PAYMENT_UPDATED, event);
  }

  stockReminder(outletId: string, payload: StockReminderEvent) {
    this.emit(socketRoom.cashier(outletId), SocketEvent.STOCK_REMINDER, payload);
  }

  /** Pancarkan tiket cetak (ESC/POS base64 + plainText) ke kasir & agen cetak lokal (FR-024, S3-20/S3-21). */
  printTickets(outletId: string, payload: PrintTicketsEvent) {
    this.emit(socketRoom.cashier(outletId), SocketEvent.PRINT_TICKETS, payload);
  }

  /** Hitung jumlah agen cetak lokal (`tools/print-agent`) yang sedang tersambung ke outlet ini (#139). */
  async countPrintAgents(outletId: string): Promise<number> {
    if (!this.server) return 0;
    const room = socketRoom.printAgent(outletId);
    try {
      if (typeof this.server.in === 'function') {
        const sockets = await this.server.in(room).fetchSockets();
        return sockets.length;
      }
      return this.server.adapter?.rooms?.get(room)?.size ?? 0;
    } catch (error) {
      this.logger.warn(`Gagal memeriksa agen cetak di ${room}: ${(error as Error)?.message ?? error}`);
      return 0;
    }
  }

  private emit(room: string, event: SocketEvent, payload: unknown) {
    if (!this.server) return;
    try {
      this.server.to(room).emit(event, payload);
    } catch (error) {
      this.logger.warn(`Gagal memancarkan ${event} ke ${room}: ${(error as Error)?.message ?? error}`);
    }
  }
}
