'use client';

import { startingPrice } from '@/lib/landing-menu';
import { useMenuSections } from './menu-data';

/** Lencana "Mulai 13rb" di hero, mengikuti harga porsi utama termurah. */
export function StartingPrice() {
  const price = startingPrice(useMenuSections());
  if (price === null) return null;
  return (
    <div className="absolute -top-2 -right-1.5 flex size-23 rotate-10 flex-col items-center justify-center rounded-full bg-primary text-cream shadow-toast md:size-33">
      <span className="text-[11px] font-extrabold md:text-[13px]">MULAI</span>
      <span className="font-hand text-3xl leading-none md:text-[40px]">{(price / 1000).toLocaleString('id-ID')}rb</span>
      <span className="hidden text-xs font-bold md:block">/ porsi</span>
    </div>
  );
}
