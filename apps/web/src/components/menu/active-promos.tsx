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

/** 5000 → "Rp 5rb" untuk lencana bulat; nominal tidak bulat ditulis lengkap. */
const shortRupiah = (value: number) => (value % 1000 === 0 ? `Rp ${value / 1000}rb` : formatRupiah(value));

/** Tampilan beranda publik: kupon bergaris putus dengan lencana potongan. */
function LandingPromos({ promos }: { promos: PublicPromo[] }) {
  return (
    <section aria-label="Promo aktif" className="mx-auto max-w-6xl px-5 py-12 sm:px-6 md:py-16">
      <p className="text-xs font-extrabold tracking-widest md:text-sm">PROMO</p>
      <h2 className="font-hand text-4xl md:text-6xl">Promo yang sedang berlaku</h2>
      <div className="mt-6 grid gap-4 md:grid-cols-2 md:gap-5">
        {promos.map((promo) => (
          <article key={promo.id} className="flex items-center gap-4 rounded-3xl border-3 border-dashed border-primary bg-surface p-5 md:p-6">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <h3 className="text-lg font-extrabold md:text-xl">{promo.title}</h3>
              {promo.description && <p className="text-[15px] leading-relaxed">{promo.description}</p>}
              <p className="text-sm font-bold">
                {promo.minPurchase > 0 ? `Min. belanja ${formatRupiah(promo.minPurchase)}` : 'Tanpa minimum belanja'}
              </p>
            </div>
            <p className="flex size-24 shrink-0 -rotate-6 flex-col items-center justify-center rounded-full bg-primary text-cream md:size-32">
              <span className="text-[11px] font-extrabold md:text-[13px]">
                {promo.discountType === 'PERCENT' ? 'DISKON' : 'POTONGAN'}
              </span>
              <span className="font-hand text-2xl leading-tight md:text-4xl">
                {promo.discountType === 'PERCENT' ? `${promo.discountValue}%` : shortRupiah(promo.discountValue)}
              </span>
            </p>
          </article>
        ))}
      </div>
    </section>
  );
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

  if (!compact) return <LandingPromos promos={promos} />;

  return (
    <section aria-label="Promo aktif" className="flex flex-col gap-2">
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
