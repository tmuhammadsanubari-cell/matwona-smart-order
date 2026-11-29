'use client';

import { useEffect, useMemo, useState } from 'react';
import type { OrderPricePreviewDto } from 'shared';
import type { CartLine } from '@/stores/cart';
import { apiFetch } from './api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read-only server pricing. Final price is still recalculated when the order is placed. */
export function useOrderPricePreview(outletId: string, tableToken: string, lines: CartLine[], enabled = true) {
  const itemKey = useMemo(
    () => JSON.stringify(lines.map((line) => [line.menuItemId, line.quantity, line.unitPrice])),
    [lines],
  );
  const [result, setResult] = useState<{ key: string; value: OrderPricePreviewDto } | null>(null);

  useEffect(() => {
    if (!enabled || !UUID.test(outletId) || lines.length === 0 || lines.some((line) => !UUID.test(line.menuItemId))) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void apiFetch<OrderPricePreviewDto>('/public/orders/preview', {
        method: 'POST',
        tableToken,
        signal: controller.signal,
        body: JSON.stringify({ items: lines.map((line) => ({
          menuItemId: line.menuItemId,
          quantity: line.quantity,
          expectedUnitPrice: line.unitPrice,
          fromRecommendation: line.fromRecommendation ?? false,
        })) }),
      }).then((value) => setResult({ key: itemKey, value })).catch(() => {
        // An unavailable preview falls back to the visible menu prices. Order creation rechecks prices.
      });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, itemKey, outletId, tableToken, lines]);

  return result?.key === itemKey ? result.value : null;
}
