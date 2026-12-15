import { MATWONA_CATALOG } from 'shared';
import { OUTLET } from './outlet-info';

export const DEFAULT_SITE_URL = 'https://matwona.com';

export function getSiteUrl(raw = process.env.NEXT_PUBLIC_SITE_URL): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_SITE_URL;
  return trimmed.replace(/\/+$/, '');
}

export const SITE_TITLE = 'Matwona Bandung | Olahan Tuna Segar & Ayam Kampung Palasari';
export const SITE_DESCRIPTION =
  'Matwona Bandung di Jl. Palasari No. 22 menyajikan olahan tuna segar kualitas ekspor, ayam kampung, bakmie, dan kopi. Lihat daftar menu, harga, jam buka, lokasi, serta kontak WhatsApp.';

export const SITE_KEYWORDS = [
  'Matwona',
  'Matwona Bandung',
  'Matwona Palasari',
  'olahan tuna Bandung',
  'tuna sambal matah Bandung',
  'ayam kampung Bandung',
  'bakmie tuna Bandung',
  'kuliner Palasari Bandung',
  'rumah makan Lengkong Bandung',
  'nasi telur barendo Bandung',
];

export interface FaqEntry {
  question: string;
  answer: string;
}

export const MATWONA_FAQS: FaqEntry[] = [
  {
    question: 'Di mana lokasi outlet Matwona Bandung?',
    answer:
      'Matwona berlokasi di Jl. Palasari No. 22, Malabar, Kec. Lengkong, Kota Bandung, Jawa Barat 40262.',
  },
  {
    question: 'Jam berapa Matwona Bandung buka?',
    answer:
      'Matwona buka setiap hari Senin sampai Minggu, mulai pukul 11.00 hingga 21.00 WIB.',
  },
  {
    question: 'Menu andalan apa saja yang ada di Matwona?',
    answer:
      'Menu favorit kami antara lain olahan tuna segar kualitas ekspor (Sambal Matah, Sambal Dabu-Dabu, Lada Garam), Bakmie Tuna dan Ayam Kampung, Paket Nasi Telur Barendo, serta aneka kopi dan minuman mulai Rp 13.000 per porsi.',
  },
  {
    question: 'Bagaimana cara memesan di Matwona?',
    answer:
      'Datang langsung ke outlet kami di Jl. Palasari No. 22, scan kode QR yang ada di meja untuk memilih menu, lalu bayar di kasir sambil mengambil pager.',
  },
];

/** Structured data Schema.org Restaurant + Menu lengkap untuk SEO lokal Google. */
export function buildRestaurantJsonLd(siteUrl = getSiteUrl()) {
  const toUrl = (path: string) => new URL(path, `${siteUrl}/`).toString();
  return {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    '@id': `${siteUrl}/#restaurant`,
    name: 'Matwona',
    alternateName: ['Matwona Bandung', 'Matwona Kitchen Bandung', 'Ma-Two-Na'],
    description: SITE_DESCRIPTION,
    url: siteUrl,
    logo: toUrl('/icons/icon-512.png'),
    image: [
      toUrl('/og-matwona.png'),
      toUrl('/menu/tuna-matah-reguler.png'),
      toUrl('/menu/tuna-dabu-reguler.png'),
      toUrl('/menu/bakmie-tuna.png'),
    ],
    telephone: '+62 851-3983-9347',
    priceRange: 'Rp13.000 – Rp45.000',
    servesCuisine: ['Indonesian', 'Seafood', 'Olahan Tuna', 'Ayam Kampung', 'Bakmie'],
    sameAs: [OUTLET.instagramUrl],
    hasMap: 'https://share.google/PHQMnkG4VfUNKFSx1',
    areaServed: {
      '@type': 'City',
      name: 'Bandung',
    },
    address: {
      '@type': 'PostalAddress',
      streetAddress: 'Jl. Palasari No. 22, Malabar, Kec. Lengkong',
      addressLocality: 'Bandung',
      addressRegion: 'Jawa Barat',
      postalCode: '40262',
      addressCountry: 'ID',
    },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
        opens: '11:00',
        closes: '21:00',
      },
    ],
    hasMenu: {
      '@type': 'Menu',
      name: 'Buku Menu Matwona Bandung',
      url: `${siteUrl}/menu`,
      hasMenuSection: MATWONA_CATALOG.map((section) => ({
        '@type': 'MenuSection',
        name: section.name,
        hasMenuItem: section.items.map((item) => ({
          '@type': 'MenuItem',
          name: item.name,
          description: item.description,
          ...(item.imageUrl ? { image: toUrl(item.imageUrl) } : {}),
          offers: {
            '@type': 'Offer',
            price: item.price,
            priceCurrency: 'IDR',
            availability: 'https://schema.org/InStock',
          },
        })),
      })),
    },
  };
}

/** Structured data WebSite agar Google menampilkan nama situs "Matwona" secara konsisten. */
export function buildWebsiteJsonLd(siteUrl = getSiteUrl()) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl}/#website`,
    url: siteUrl,
    name: 'Matwona',
    alternateName: 'Matwona Bandung',
    inLanguage: 'id-ID',
  };
}

/** Structured data FAQPage untuk pertanyaan umum tentang lokasi, jam buka, menu, dan cara pesan. */
export function buildFaqJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: MATWONA_FAQS.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };
}

export const serializeJsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');
