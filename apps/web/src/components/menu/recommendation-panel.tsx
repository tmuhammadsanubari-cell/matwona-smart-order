'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { formatRupiah } from 'shared';
import type { PublicMenuItem, RecommendationEventItem } from 'shared';
import { apiFetch } from '@/lib/api';
import { uuidV4 } from '@/lib/uuid';
import { useCart } from '@/stores/cart';

export interface RecommendationItem {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  reason: string;
  source?: 'CART_ASSOCIATION' | 'POPULAR_NOW';
}

export interface RecommendationPanelProps {
  outletId: string;
  tableToken: string;
  currentItemIds: string[];
  menuItems: Map<string, PublicMenuItem>;
  source: 'POPULAR_NOW' | 'CART_ASSOCIATION';
  enabled?: boolean;
}

export const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function sessionId(tableToken: string): string {
  const key = `matwona-reco-session:${tableToken}`;
  const existing = sessionStorage.getItem(key);
  if (existing) return existing;
  const created = uuidV4();
  sessionStorage.setItem(key, created);
  return created;
}

async function recordEvent(outletId: string, tableToken: string, itemId: string, source: RecommendationPanelProps['source'], eventType: RecommendationEventItem['eventType']) {
  try {
    await apiFetch('/public/recommendation-events', {
      method: 'POST',
      body: JSON.stringify({ outletId, sessionId: sessionId(tableToken), events: [{ menuItemId: itemId, source, eventType }] }),
    });
  } catch {
    // Metrics must not interrupt ordering when the API is unavailable.
  }
}

/** Fetches live recommendations and records the customer's impression, click, and add events. */
export function RecommendationPanel({ outletId, tableToken, currentItemIds, menuItems, source, enabled = true }: RecommendationPanelProps) {
  const add = useCart((state) => state.add);
  const seen = useRef(new Set<string>());
  const itemIds = [...currentItemIds].sort().join(',');
  const query = useQuery({
    queryKey: ['recommendations', outletId, source, itemIds],
    queryFn: () => apiFetch<RecommendationItem[]>(`/public/recommendations?outletId=${encodeURIComponent(outletId)}&itemIds=${encodeURIComponent(itemIds)}`),
    enabled: enabled && isUuid(outletId),
    staleTime: 60_000,
    retry: 1,
  });
  const recommendations = useMemo(() => {
    const inCart = new Set(itemIds ? itemIds.split(',') : []);
    return (query.data ?? []).filter((item) => isUuid(item.id) && !inCart.has(item.id) && menuItems.get(item.id)?.isAvailable);
  }, [query.data, itemIds, menuItems]);

  useEffect(() => {
    if (!enabled) return;
    for (const item of recommendations) {
      const itemSource = item.source ?? source;
      const key = `${itemSource}:${item.id}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      recordEvent(outletId, tableToken, item.id, itemSource, 'IMPRESSION');
    }
  }, [enabled, recommendations, outletId, tableToken, source]);

  if (!enabled || recommendations.length === 0) return null;

  return (
    <section aria-label={source === 'POPULAR_NOW' ? 'Populer sekarang' : 'Sering dibeli bersama'} className="flex flex-col gap-2 pt-2">
      <div>
        <h2 className="text-base font-extrabold text-ink">
          {source === 'POPULAR_NOW' ? 'Populer sekarang' : 'Sering dibeli bersama'}
        </h2>
        <p className="text-xs font-semibold text-muted">
          {source === 'POPULAR_NOW' ? 'Pilihan yang tersedia untukmu' : 'Cocok dipadukan dengan pesananmu'}
        </p>
      </div>
      <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
        {recommendations.map((item) => (
          <article key={item.id} className="flex w-36 shrink-0 flex-col justify-between gap-2 rounded-control border border-line bg-surface p-2.5 shadow-xs">
            <div>
              <p className="line-clamp-2 text-xs font-extrabold text-ink">{item.name}</p>
              <p className="mt-1 text-xs font-extrabold text-primary">{formatRupiah(menuItems.get(item.id)!.price)}</p>
            </div>
            <button
              type="button"
              aria-label={`Tambah rekomendasi ${item.name}`}
              className="min-h-11 rounded-control border border-primary bg-surface px-2 text-xs font-extrabold text-primary"
              onClick={() => {
                const itemSource = item.source ?? source;
                recordEvent(outletId, tableToken, item.id, itemSource, 'CLICK');
                const latest = menuItems.get(item.id)!;
                add({ menuItemId: item.id, name: latest.name, unitPrice: latest.price, fromRecommendation: true }, 1);
                recordEvent(outletId, tableToken, item.id, itemSource, 'ADD_TO_CART');
              }}
            >
              + Tambah
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
