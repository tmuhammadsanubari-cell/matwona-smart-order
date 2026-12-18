'use client';

import Link from 'next/link';
import { cx } from '@/components/ui/cx';
import { useOutletView } from './outlet-data';

const BASE = 'flex min-h-12 items-center justify-center rounded-2xl text-[15px] font-extrabold';
const FILLED = cx(BASE, 'bg-cream text-primary');
const OUTLINE = cx(BASE, 'border-2 border-cream text-cream');

/** Aksi cepat yang menempel di bawah layar HP. `menu` = di halaman menu (tanpa tombol Menu). */
export function QuickBar({ page }: { page: 'home' | 'menu' }) {
  const outlet = useOutletView();
  const home = page === 'home';
  return (
    <nav
      aria-label="Aksi cepat"
      className={cx(
        'sticky bottom-0 z-20 grid gap-2 bg-primary px-3.5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-float md:hidden',
        home ? 'grid-cols-3' : 'grid-cols-2',
      )}
    >
      {home && (
        <Link href="/menu" className={FILLED}>
          Menu
        </Link>
      )}
      <a href={outlet.mapsUrl} target="_blank" rel="noopener noreferrer" className={home ? OUTLINE : FILLED}>
        {home ? 'Rute' : 'Rute ke outlet'}
      </a>
      <a href={outlet.whatsappUrl} target="_blank" rel="noopener noreferrer" className={OUTLINE}>
        WhatsApp
      </a>
    </nav>
  );
}
