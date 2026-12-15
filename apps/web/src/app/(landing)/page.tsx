import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import { InstagramLink } from '@/components/landing/instagram-link';
import { MenuBoard } from '@/components/landing/menu-board';
import { MenuDataProvider } from '@/components/landing/menu-data';
import { QuickBar } from '@/components/landing/quick-bar';
import { Reveal } from '@/components/landing/reveal';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import { StartingPrice } from '@/components/landing/starting-price';
import { ActivePromos } from '@/components/menu/active-promos';
import { OUTLET } from '@/lib/outlet-info';
import {
  buildFaqJsonLd,
  buildRestaurantJsonLd,
  buildWebsiteJsonLd,
  getSiteUrl,
  MATWONA_FAQS,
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

const KITCHEN_STANDARDS = [
  { title: 'Tuna segar di atas es', text: 'Dipotong setiap pagi dari pemasok ekspor.' },
  { title: 'Panggangan arang', text: 'Aroma asap yang meresap ke serat daging.' },
  { title: 'Sambal ulek dadakan', text: 'Matah serai dan dabu-dabu diracik tiap sesi.' },
  { title: 'Telur barendo panas', text: 'Digoreng saat pesananmu masuk.' },
];

const ORDER_STEPS = [
  { title: 'Scan QR di meja', text: 'Pilih menu dan ukuran langsung dari HP kamu.' },
  { title: 'Bayar di kasir', text: 'Ambil pager sambil menunggu pesanan dimasak.' },
  { title: 'Ambil saat pager bunyi', text: 'Pesananmu siap diambil di dapur terbuka.' },
];

const NAME_STORY = [
  { word: 'Ma', text: 'Makan. Hangat dan akrab, seperti warung langganan dekat rumah.' },
  { word: 'Two', text: 'Dua dunia: tuna dari laut dan ayam kampung dari darat, di satu meja.' },
  { word: 'Twona', text: 'Olahan tuna untuk sehari-hari: segar, tinggi protein, harga terjangkau.' },
];

const KICKER = 'text-xs font-extrabold tracking-widest md:text-sm';
const HEADING = 'font-hand text-5xl md:text-6xl';
const SECTION = 'mx-auto max-w-6xl scroll-mt-4 px-5 py-14 sm:px-6 md:py-20';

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

      <SiteHeader />

      <main>
        <MenuDataProvider>
          <section className="mx-auto flex max-w-6xl flex-col gap-8 px-5 pt-3 pb-10 sm:px-6 md:pt-10 md:pb-20 lg:flex-row lg:items-center lg:gap-14">
            <div className="flex min-w-0 flex-col items-start gap-4 md:gap-6 lg:flex-[1.15]">
              <p className={KICKER}>DAPUR TERBUKA · PALASARI 22, BANDUNG</p>
              <h1 className="font-hand text-[54px] leading-none motion-safe:animate-[rise-in_600ms_ease-out_backwards] md:text-8xl xl:text-[108px]">
                Simply, makan tuna.
              </h1>
              <p className="text-base font-extrabold md:text-xl">Two worlds. One table. Simply, makan.</p>
              <p className="max-w-lg text-base leading-relaxed md:text-lg">
                Tuna kualitas ekspor dan ayam kampung, dimasak dekat dengan orang yang memakannya. Rasa warung
                langganan, harga sehari-hari.
              </p>
              {/* Di HP, Menu dan Rute sudah ada di bar bawah. */}
              <div className="hidden flex-wrap gap-3 md:flex">
                <Link href="/menu" className="inline-flex min-h-13 items-center rounded-full bg-primary px-6 font-extrabold text-cream hover:bg-primary-hover">
                  Lihat menu lengkap
                </Link>
                <a href={OUTLET.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-13 items-center rounded-full border-2 border-primary px-6 font-extrabold">
                  Rute ke warung
                </a>
              </div>
            </div>

            <div className="relative min-w-0 motion-safe:animate-[grow-in_800ms_ease-out_backwards] lg:flex-1 lg:p-3">
              <div className="-rotate-2 overflow-hidden rounded-3xl border-7 border-primary md:border-10">
                <div className="relative aspect-5/4 w-full bg-accent">
                  <Image
                    src="/menu/tuna-matah-reguler-hero.webp"
                    alt="Matwona Sambal Matah Reguler"
                    fill
                    sizes="(max-width: 1024px) 100vw, 540px"
                    priority
                    className="object-cover"
                  />
                </div>
              </div>
              <StartingPrice />
            </div>
          </section>

          {/* Teks putih di atas accent hanya lolos kontras sebagai teks besar (≥ 19px tebal). */}
          <section aria-label="Info singkat" className="bg-accent py-5 text-surface">
            <div className="mx-auto flex max-w-6xl flex-col gap-1.5 px-5 text-[19px] font-extrabold sm:px-6 md:flex-row md:flex-wrap md:justify-between md:gap-x-8">
              <p>Buka tiap hari {OUTLET.hours}</p>
              <p>{OUTLET.shortAddress}</p>
              <p>Pesan lewat QR di meja</p>
            </div>
          </section>

          <ActivePromos slug="matwona" />

          <MenuBoard />
        </MenuDataProvider>

        <section id="pesan" className={SECTION}>
          <p className={KICKER}>CARA PESAN DI OUTLET</p>
          <h2 className={HEADING}>Duduk, scan, makan.</h2>
          <ol className="mt-8 grid gap-4 md:grid-cols-3 md:gap-5">
            {ORDER_STEPS.map((step, index) => (
              <li key={step.title}>
                <Reveal delay={index * 100} className="flex h-full gap-4 rounded-3xl border-3 border-primary bg-surface p-5 md:flex-col md:gap-2.5 md:p-6">
                  <span aria-hidden="true" className="font-hand text-5xl leading-none text-accent md:text-6xl">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="text-lg font-extrabold md:text-xl">{step.title}</h3>
                    <p className="mt-1 text-[15px] leading-relaxed">{step.text}</p>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </section>

        <section id="cerita" className="scroll-mt-4 bg-primary py-14 text-cream md:py-20">
          <div className="mx-auto flex max-w-6xl flex-col gap-10 px-5 sm:px-6 lg:flex-row lg:gap-14">
            <div className="flex min-w-0 flex-1 flex-col gap-5">
              <p className={KICKER}>CERITA NAMA KAMI</p>
              <h2 className={HEADING}>Kenapa Ma-Two-Na?</h2>
              <dl className="flex flex-col gap-4">
                {NAME_STORY.map((part) => (
                  <div key={part.word} className="flex items-baseline gap-4">
                    <dt className="w-24 shrink-0 font-hand text-3xl md:w-30 md:text-4xl">{part.word}</dt>
                    <dd className="text-[15px] leading-relaxed md:text-[17px]">{part.text}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 md:gap-3.5">
              {KITCHEN_STANDARDS.map((standard) => (
                <div key={standard.title} className="rounded-2xl bg-cream p-4 text-primary md:p-5">
                  <h3 className="text-base font-extrabold md:text-lg">{standard.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed">{standard.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className={SECTION}>
          <p className={KICKER}>INFORMASI PENGUNJUNG</p>
          <h2 className={HEADING}>Pertanyaan Umum</h2>
          <div className="mt-8 flex max-w-3xl flex-col gap-3">
            {MATWONA_FAQS.map((faq) => (
              <details key={faq.question} className="group rounded-2xl border-3 border-primary bg-surface px-5">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-base font-extrabold">
                  <span>{faq.question}</span>
                  <span aria-hidden="true" className="shrink-0 text-2xl leading-none transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="border-t-2 border-primary/20 py-3 text-[15px] leading-relaxed">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="lokasi" data-place="visit" className="mx-auto flex max-w-6xl scroll-mt-4 flex-col gap-8 px-5 pb-14 sm:px-6 md:pb-20 lg:flex-row lg:gap-12">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <p className={KICKER}>MAMPIR KE WARUNG</p>
            <h2 className={HEADING}>Mampir, yuk.</h2>
            <p className="text-base leading-relaxed md:text-lg">{OUTLET.address}. Cari papan hijau bertulisan Matwona.</p>
            <p className="flex justify-between border-y-2 border-primary/25 py-3.5 text-[17px]">
              <span>Senin – Minggu</span>
              <strong>{OUTLET.hours} WIB</strong>
            </p>
            <div className="flex flex-wrap gap-3">
              <a href={OUTLET.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-13 items-center rounded-full bg-primary px-6 font-extrabold text-cream hover:bg-primary-hover">
                Buka Google Maps
              </a>
              <a href={OUTLET.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-13 items-center rounded-full border-2 border-primary px-6 font-extrabold">
                Chat WhatsApp
              </a>
            </div>
            <InstagramLink />
          </div>
          {/* Foto fasad outlet belum ada; bingkainya diisi peta. */}
          <div className="min-w-0 lg:flex-[1.3]">
            <div className="rotate-1 overflow-hidden rounded-3xl border-7 border-primary md:border-10">
              <iframe
                title="Peta lokasi Matwona di Google Maps"
                src={OUTLET.mapsEmbedUrl}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                className="block aspect-4/3 w-full border-0"
              />
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
      <QuickBar page="home" />
    </div>
  );
}
