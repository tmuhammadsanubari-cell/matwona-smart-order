import type { PublicOrderDto, ServiceMode, StaffOrderDto } from 'shared';
import type { Order, OrderItem, Prisma } from '../../generated/prisma/client.js';
import { allowedNextStatuses, canMarkPaid } from './order-status.machine.js';

/** Relasi yang selalu dimuat untuk membentuk DTO pesanan. */
export const orderInclude = {
  items: { orderBy: { createdAt: 'asc' } },
  table: { select: { label: true } },
  outlet: { select: { serviceMode: true } },
} satisfies Prisma.OrderInclude;

export type OrderWithItems = Order & {
  items: OrderItem[];
  table: { label: string } | null;
  outlet?: { serviceMode: string } | null;
};

export function resolveOrderServiceMode(order: Pick<OrderWithItems, 'outlet'>): ServiceMode | undefined {
  const raw = order.outlet?.serviceMode;
  if (raw === 'SELF_PICKUP_PAGER' || raw === 'TABLE_SERVICE') return raw;
  return undefined;
}

export const toPublicOrderDto = (order: OrderWithItems): PublicOrderDto => {
  const serviceMode = resolveOrderServiceMode(order);
  return {
    orderCode: order.orderCode,
    table: order.table?.label ?? '',
    customerName: order.customerName,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    subtotalAmount: order.subtotalAmount,
    discountAmount: order.discountAmount,
    totalAmount: order.totalAmount,
    ...(order.pagerNumber !== undefined ? { pagerNumber: order.pagerNumber } : {}),
    ...(serviceMode ? { serviceMode } : {}),
    items: order.items.map((item) => ({
      menuItemId: item.menuItemId,
      name: item.itemNameSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountAmount: item.discountAmount,
      lineTotal: item.lineTotal,
      note: item.note,
    })),
    createdAt: order.createdAt.toISOString(),
  };
};

export const toStaffOrderDto = (order: OrderWithItems): StaffOrderDto => {
  const serviceMode = resolveOrderServiceMode(order);
  const snapshot = {
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    serviceMode,
  };
  return {
    ...toPublicOrderDto(order),
    id: order.id,
    customerPhone: order.customerPhone,
    cancelReason: order.cancelReason,
    paidAt: order.paidAt?.toISOString() ?? null,
    updatedAt: order.updatedAt.toISOString(),
    allowedNextStatuses: allowedNextStatuses(snapshot),
    canMarkPaid: canMarkPaid(snapshot),
  };
};
