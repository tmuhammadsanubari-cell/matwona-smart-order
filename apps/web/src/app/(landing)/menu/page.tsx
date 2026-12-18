import type { Metadata } from 'next';
import { MenuBook } from '@/components/landing/menu-book';
import { MenuDataProvider } from '@/components/landing/menu-data';
import { MenuPageFooter, MenuPageHeader } from '@/components/landing/menu-page-chrome';
import { OutletDataProvider } from '@/components/landing/outlet-data';
import { QuickBar } from '@/components/landing/quick-bar';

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
      <OutletDataProvider>
        <MenuPageHeader />
        <main className="flex-1">
          <MenuDataProvider>
            <MenuBook />
          </MenuDataProvider>
        </main>
        <MenuPageFooter />
        <QuickBar page="menu" />
      </OutletDataProvider>
    </div>
  );
}
