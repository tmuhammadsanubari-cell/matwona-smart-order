'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Logo } from '@/components/ui/logo';
import { Awning } from './awning';
import { CloseIcon, MenuIcon } from './icons';
import { useLandingContent, useOutletView } from './outlet-data';

const LINKS = [
  { href: '/menu', label: 'Menu' },
  { href: '#pesan', label: 'Cara pesan' },
  { href: '#cerita', label: 'Cerita' },
  { href: '#lokasi', label: 'Lokasi' },
];

/** Menu navigasi layar penuh di HP. Dialog modal bawaan: Escape menutup dan fokus terjaga. */
function NavOverlay({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const content = useLandingContent();
  const outlet = useOutletView();

  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    // jsdom belum punya showModal.
    if (typeof dialog.showModal !== 'function') dialog.setAttribute('open', '');
    else if (!dialog.open) dialog.showModal();
    return () => {
      document.body.style.overflow = overflow;
      // preventScroll: setelah mengetuk tautan bagian, halaman tidak boleh melompat kembali ke atas.
      trigger?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label="Menu navigasi"
      onClose={onClose}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-y-auto bg-primary text-cream open:flex"
    >
      <div aria-hidden="true" className="h-9 shrink-0 bg-[repeating-linear-gradient(90deg,var(--color-cream)_0_2.5rem,var(--color-accent)_2.5rem_5rem)]" />
      <div className="flex items-center justify-between px-5 py-4">
        <Logo variant="light" width={132} />
        <button
          type="button"
          aria-label="Tutup menu navigasi"
          onClick={onClose}
          className="flex size-12 items-center justify-center rounded-xl border-2 border-cream"
        >
          <CloseIcon />
        </button>
      </div>
      <nav aria-label="Navigasi utama" className="flex flex-col px-5 pt-3">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            onClick={onClose}
            className="flex min-h-14 items-center justify-between border-b border-cream/25 text-xl font-extrabold"
          >
            {link.label}
            <span aria-hidden="true">→</span>
          </Link>
        ))}
      </nav>
      <div className="mx-5 mt-7 flex flex-col gap-1.5 rounded-2xl bg-cream p-4 text-primary">
        <p className="text-xs font-extrabold tracking-widest">JAM BUKA</p>
        <p className="text-xl font-extrabold">Senin – Minggu, {outlet.hours} WIB</p>
        <p className="text-sm">{outlet.shortAddress}. {content.infoStripNote}.</p>
      </div>
      <p className="mt-auto px-5 py-8 font-hand text-2xl leading-tight">
        {content.tagline}
      </p>
    </dialog>
  );
}

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const outlet = useOutletView();

  return (
    <>
      <Awning />
      <header className="mx-auto flex w-full max-w-6xl items-center gap-x-7 px-5 py-3 sm:px-6 md:py-4">
        <Link href="/" aria-label="Beranda Matwona" className="inline-flex min-h-11 items-center">
          <Logo variant="green" width={132} priority />
        </Link>
        <nav aria-label="Navigasi utama" className="hidden flex-1 gap-6 md:flex">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="inline-flex min-h-11 min-w-11 items-center justify-center text-[15px] font-bold hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
        <p className="hidden items-center gap-2 text-sm font-bold lg:flex">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
          Buka hari ini {outlet.hours}
        </p>
        <a
          href={outlet.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden min-h-11 items-center rounded-full bg-primary px-5 text-[15px] font-extrabold text-cream hover:bg-primary-hover md:inline-flex"
        >
          Chat WhatsApp
        </a>
        <button
          type="button"
          aria-label="Buka menu navigasi"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="ml-auto flex size-12 items-center justify-center rounded-xl border-2 border-primary md:hidden"
        >
          <MenuIcon />
        </button>
      </header>
      {open && <NavOverlay onClose={() => setOpen(false)} />}
    </>
  );
}
