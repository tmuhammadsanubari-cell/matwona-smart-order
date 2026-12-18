'use client';

import Link from 'next/link';
import { Awning } from '@/components/landing/awning';
import { BackIcon } from '@/components/landing/icons';
import { useOutletView } from '@/components/landing/outlet-data';
import { Logo } from '@/components/ui/logo';

export function MenuPageHeader() {
  const outlet = useOutletView();
  return (
    <>
      <Awning slim />
      <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-3 py-2.5 sm:px-6 md:gap-7 md:py-4">
        <Link href="/" aria-label="Kembali ke beranda" className="inline-flex size-11 items-center justify-center gap-1 text-[15px] font-extrabold md:w-auto">
          <span className="md:hidden">
            <BackIcon />
          </span>
          <span className="max-md:hidden">← Beranda</span>
        </Link>
        <Logo variant="green" width={120} priority />
        <a
          href={outlet.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto hidden min-h-11 items-center rounded-full bg-primary px-5 text-[15px] font-extrabold text-cream hover:bg-primary-hover md:inline-flex"
        >
          Chat WhatsApp
        </a>
      </header>
    </>
  );
}

export function MenuPageFooter() {
  const outlet = useOutletView();
  return (
    <footer className="bg-primary py-8 text-cream">
      <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-5 text-sm sm:px-6">
        <p>
          {outlet.shortAddress} · Buka {outlet.hours}
        </p>
        <p>© 2026 {outlet.outletName} Kitchen Bandung</p>
      </div>
    </footer>
  );
}
