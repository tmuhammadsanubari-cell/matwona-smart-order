'use client';

import { useEffect, useState } from 'react';
import { formatRupiah } from 'shared';
import { apiFetch } from '@/lib/api';

interface PublicPromo {
  id: string;
  title: string;
  description: string | null;
  discountType: 'PERCENT' | 'NOMINAL';
  discountValue: number;
  minPurchase: number;
  endsOn: string;
}

export function ActivePromos({ slug, compact = false }: { slug: string; compact?: boolean }) {
  const [promos, setPromos] = useState<PublicPromo[]>([]);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    void apiFetch<PublicPromo[]>(`/public/outlets/${encodeURIComponent(slug)}/promos`)
      .then((items) => { if (active) setPromos(items); })
      .catch(() => { if (active) setPromos([]); });
    return () => { active = false; };
  }, [slug]);

  if (promos.length === 0) return null;

  return (
    <section aria-label="Promo aktif" className={compact ? 'flex flex-col gap-2' : 'mx-auto max-w-6xl px-4 pb-16 sm:px-6'}>
      {!compact && <h2 className="mb-4 text-2xl font-extrabold text-primary">Promo yang sedang berlaku</h2>}
      <div className="flex flex-col gap-3 sm:grid sm:grid-cols-2">
        {promos.map((promo) => (
          <article key={promo.id} className="rounded-card bg-primary p-4 text-cream shadow-xs">
            <h3 className="text-base font-extrabold">{promo.title}</h3>
            {promo.description && <p className="mt-1 text-sm">{promo.description}</p>}
            <p className="mt-1 text-xs font-semibold">
              {promo.discountType === 'PERCENT' ? `Diskon ${promo.discountValue}%` : `Diskon ${formatRupiah(promo.discountValue)}`}
              {promo.minPurchase > 0 ? ` · Min. belanja ${formatRupiah(promo.minPurchase)}` : ''}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
