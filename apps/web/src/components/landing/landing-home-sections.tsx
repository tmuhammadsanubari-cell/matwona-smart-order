'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ActivePromos } from '@/components/menu/active-promos';
import { InstagramLink } from './instagram-link';
import { MenuBoard } from './menu-board';
import { MenuDataProvider } from './menu-data';
import { useLandingContent, useOutletView } from './outlet-data';
import { Reveal } from './reveal';
import { StartingPrice } from './starting-price';

const KICKER = 'text-xs font-extrabold tracking-widest md:text-sm';
const HEADING = 'font-hand text-5xl md:text-6xl';
const SECTION = 'mx-auto max-w-6xl scroll-mt-4 px-5 py-14 sm:px-6 md:py-20';

function isNextImageOptimized(url: string): boolean {
  if (url.startsWith('/')) return true;
  try {
    return new URL(url).hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
}

export function LandingHomeMain() {
  const content = useLandingContent();
  const outlet = useOutletView();
  const heroSrc = content.heroImageUrl?.trim() || '/menu/tuna-matah-reguler-hero.webp';

  return (
    <main>
      <MenuDataProvider>
        <section className="mx-auto flex max-w-6xl flex-col gap-8 px-5 pt-3 pb-10 sm:px-6 md:pt-10 md:pb-20 lg:flex-row lg:items-center lg:gap-14">
          <div className="flex min-w-0 flex-col items-start gap-4 md:gap-6 lg:flex-[1.15]">
            <p className={KICKER}>{content.heroKicker}</p>
            <h1 className="font-hand text-[54px] leading-none motion-safe:animate-[rise-in_600ms_ease-out_backwards] md:text-8xl xl:text-[108px]">
              {content.heroTitle}
            </h1>
            <p className="text-base font-extrabold md:text-xl">{content.tagline}</p>
            <p className="max-w-lg text-base leading-relaxed md:text-lg">{content.description}</p>
            {/* Di HP, Menu dan Rute sudah ada di bar bawah. */}
            <div className="hidden flex-wrap gap-3 md:flex">
              <Link href="/menu" className="inline-flex min-h-13 items-center rounded-full bg-primary px-6 font-extrabold text-cream hover:bg-primary-hover">
                Lihat menu lengkap
              </Link>
              <a href={outlet.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-13 items-center rounded-full border-2 border-primary px-6 font-extrabold">
                Rute ke warung
              </a>
            </div>
          </div>

          <div className="relative min-w-0 motion-safe:animate-[grow-in_800ms_ease-out_backwards] lg:flex-1 lg:p-3">
            <div className="-rotate-2 overflow-hidden rounded-3xl border-7 border-primary md:border-10">
              <div className="relative aspect-5/4 w-full bg-accent">
                <Image
                  src={heroSrc}
                  alt={content.heroImageAlt}
                  fill
                  sizes="(max-width: 1024px) 100vw, 540px"
                  priority
                  unoptimized={!isNextImageOptimized(heroSrc)}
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
            <p>Buka tiap hari {outlet.hours}</p>
            <p>{outlet.shortAddress}</p>
            <p>{content.infoStripNote}</p>
          </div>
        </section>

        <ActivePromos slug="matwona" />

        <MenuBoard />
      </MenuDataProvider>

      <section id="pesan" className={SECTION}>
        <p className={KICKER}>CARA PESAN DI OUTLET</p>
        <h2 className={HEADING}>{content.orderHeading}</h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-3 md:gap-5">
          {content.orderSteps.map((step, index) => (
            <li key={`${step.title}-${index}`}>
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
            <h2 className={HEADING}>{content.storyHeading}</h2>
            <dl className="flex flex-col gap-4">
              {content.nameStory.map((part, index) => (
                <div key={`${part.word}-${index}`} className="flex items-baseline gap-4">
                  <dt className="w-24 shrink-0 font-hand text-3xl md:w-30 md:text-4xl">{part.word}</dt>
                  <dd className="text-[15px] leading-relaxed md:text-[17px]">{part.text}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 md:gap-3.5">
            {content.kitchenStandards.map((standard, index) => (
              <div key={`${standard.title}-${index}`} className="rounded-2xl bg-cream p-4 text-primary md:p-5">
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
          {content.faqs.map((faq, index) => (
            <details key={`${faq.question}-${index}`} className="group rounded-2xl border-3 border-primary bg-surface px-5">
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
          <h2 className={HEADING}>{content.locationHeading}</h2>
          <p className="text-base leading-relaxed md:text-lg">
            {outlet.address}
            {content.locationNote ? `. ${content.locationNote}` : ''}
          </p>
          <p className="flex justify-between border-y-2 border-primary/25 py-3.5 text-[17px]">
            <span>Senin – Minggu</span>
            <strong>{outlet.hours} WIB</strong>
          </p>
          <div className="flex flex-wrap gap-3">
            <a href={outlet.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-13 items-center rounded-full bg-primary px-6 font-extrabold text-cream hover:bg-primary-hover">
              Buka Google Maps
            </a>
            <a href={outlet.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-13 items-center rounded-full border-2 border-primary px-6 font-extrabold">
              Chat WhatsApp
            </a>
          </div>
          <InstagramLink />
        </div>
        <div className="min-w-0 lg:flex-[1.3]">
          <div className="rotate-1 overflow-hidden rounded-3xl border-7 border-primary md:border-10">
            <iframe
              title={`Peta lokasi ${outlet.outletName} di Google Maps`}
              src={outlet.mapsEmbedUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="block aspect-4/3 w-full border-0"
            />
          </div>
        </div>
      </section>
    </main>
  );
}
