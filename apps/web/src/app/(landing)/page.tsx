import type { Metadata } from 'next';
import { LandingHomeMain } from '@/components/landing/landing-home-sections';
import { OutletDataProvider } from '@/components/landing/outlet-data';
import { QuickBar } from '@/components/landing/quick-bar';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import {
  buildFaqJsonLd,
  buildRestaurantJsonLd,
  buildWebsiteJsonLd,
  getSiteUrl,
  serializeJsonLd,
  SITE_DESCRIPTION,
  SITE_TITLE,
} from '@/lib/seo';

export const revalidate = 300;

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  title: { absolute: SITE_TITLE },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: '/',
    languages: { 'id-ID': '/' },
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    type: 'website',
    locale: 'id_ID',
    siteName: 'Matwona',
    url: `${siteUrl}/`,
    images: [
      {
        url: `${siteUrl}/og-matwona.png`,
        width: 1200,
        height: 630,
        alt: 'Matwona Bandung — Olahan Tuna Segar & Ayam Kampung Jl. Palasari No. 22',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [`${siteUrl}/og-matwona.png`],
  },
};

const restaurant = buildRestaurantJsonLd(siteUrl);
const website = buildWebsiteJsonLd(siteUrl);
const faqSchema = buildFaqJsonLd();

export default function LandingPage() {
  return (
    <div
      data-type="place"
      data-site-kind="place"
      data-page-kind="place"
      className="flex min-h-screen flex-col bg-cream text-primary antialiased selection:bg-primary selection:text-cream"
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(restaurant) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(website) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqSchema) }} />

      <OutletDataProvider>
        <SiteHeader />
        <LandingHomeMain />
        <SiteFooter />
        <QuickBar page="home" />
      </OutletDataProvider>
    </div>
  );
}
