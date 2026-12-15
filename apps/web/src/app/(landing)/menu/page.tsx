import Link from 'next/link';
import type { Metadata } from 'next';
import { Awning } from '@/components/landing/awning';
import { BackIcon } from '@/components/landing/icons';
import { MenuBook } from '@/components/landing/menu-book';
import { MenuDataProvider } from '@/components/landing/menu-data';
import { QuickBar } from '@/components/landing/quick-bar';
import { Logo } from '@/components/ui/logo';
import { OUTLET } from '@/lib/outlet-info';

export const revalidate = 300;

const description =
  'Daftar menu dan harga Matwona Bandung: olahan tuna, bakmie ayam kampung, nasi telur barendo, camilan, kopi, dan teh.';

export const metadata: Metadata = {
  title: 'Daftar Menu & Harga',
  description,
  alternates: { canonical: '/menu' },
  openGraph: {
    title: 'Daftar Menu & Harga · Matwona',
    description,
    url: '/menu',
    type: 'website',
    locale: 'id_ID',
    siteName: 'Matwona',
    images: ['/og-matwona.png'],
  },
};

export default function MenuPage() {
  return (
    <div
      data-page-kind="place"
      className="flex min-h-screen flex-col bg-cream text-primary antialiased selection:bg-primary selection:text-cream"
    >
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
          href={OUTLET.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto hidden min-h-11 items-center rounded-full bg-primary px-5 text-[15px] font-extrabold text-cream hover:bg-primary-hover md:inline-flex"
        >
          Chat WhatsApp
        </a>
      </header>

      <main className="flex-1">
        <MenuDataProvider>
          <MenuBook />
        </MenuDataProvider>
      </main>

      <footer className="bg-primary py-8 text-cream">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-5 text-sm sm:px-6">
          <p>
            {OUTLET.shortAddress} · Buka {OUTLET.hours}
          </p>
          <p>© 2026 Matwona Kitchen Bandung</p>
        </div>
      </footer>
      <QuickBar page="menu" />
    </div>
  );
}
