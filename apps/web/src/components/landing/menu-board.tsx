'use client';

import Image from 'next/image';
import Link from 'next/link';
import { cx } from '@/components/ui/cx';
import {
  boardSections,
  filterAvailableSections,
  formatK,
  isNextImageOptimized,
  type MenuEntry,
  type MenuSection,
} from '@/lib/landing-menu';
import { HeatPill } from './heat-pill';
import { useMenuSections } from './menu-data';
import { useLandingContent } from './outlet-data';

function BoardCard({ section, photo, tilted = false }: { section: MenuSection; photo?: MenuEntry; tilted?: boolean }) {
  const hasSizes = section.entries.some((entry) => entry.sizes.length > 1);
  return (
    <article className={cx('flex flex-col rounded-3xl bg-cream p-4 text-primary md:p-6', tilted && 'lg:rotate-1')}>
      <div className="relative mb-3 aspect-16/10 overflow-hidden rounded-2xl bg-accent/16">
        {photo?.imageUrl && (
          <Image
            src={photo.imageUrl}
            alt={photo.name}
            fill
            sizes="(max-width: 1024px) 100vw, 380px"
            unoptimized={!isNextImageOptimized(photo.imageUrl)}
            className="object-cover"
          />
        )}
      </div>
      <h3 className="mb-1 font-hand text-3xl">{section.name}</h3>
      {hasSizes && (
        <p className="flex justify-between border-b-2 border-primary/18 py-1 text-xs font-extrabold tracking-wider">
          <span>MENU</span>
          <span>REG · JUMBO</span>
        </p>
      )}
      <ul>
        {section.entries.map((entry) => (
          <li
            key={entry.key}
            className={cx(
              'flex justify-between gap-3 border-b-2 border-primary/18 py-2.5 text-[15px] last:border-b-0',
              !entry.available && 'opacity-65',
            )}
          >
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {entry.name.replace(/^(matwona|bakmie)\s+/i, '')}
              <HeatPill heat={entry.heat} />
              {!entry.available && (
                <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-extrabold text-danger-strong">
                  Habis
                </span>
              )}
            </span>
            <strong className="whitespace-nowrap">{entry.sizes.map((size) => formatK(size.price)).join(' · ')}</strong>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** Ringkasan kategori favorit di beranda (tersinkron otomatis dari Kelola Menu); daftar lengkapnya di /menu. */
export function MenuBoard() {
  const content = useLandingContent();
  const filtered = filterAvailableSections(useMenuSections(), content.hideUnavailableOnLanding);
  const sections = boardSections(filtered, content.featuredCategoryIds);
  // Kartu pertama memakai foto kedua agar berbeda dari foto hero.
  const photoOf = (section: MenuSection, index: number) => {
    const withPhoto = section.entries.filter((entry) => entry.imageUrl);
    return (index === 0 ? withPhoto[1] : undefined) ?? withPhoto[0];
  };

  return (
    <section id="menu" className="scroll-mt-4 bg-primary py-14 text-cream md:py-20">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-3 sm:px-6 md:gap-10">
        <div className="flex flex-wrap items-end justify-between gap-4 px-2 sm:px-0">
          <div>
            <p className="text-xs font-extrabold tracking-widest md:text-sm">{content.menuBoardKicker || 'MENU FAVORIT'}</p>
            <h2 className="font-hand text-5xl md:text-6xl">{content.menuBoardHeading || 'Papan menu'}</h2>
          </div>
          <Link href="/menu" className="hidden min-h-11 items-center text-[17px] font-extrabold underline md:inline-flex">
            Lihat semua menu →
          </Link>
        </div>
        <div className="grid gap-4 md:gap-6 lg:grid-cols-3">
          {sections.map((section, index) => (
            <BoardCard key={section.id} section={section} photo={photoOf(section, index)} tilted={index === 1} />
          ))}
        </div>
        <Link href="/menu" className="flex min-h-12 items-center justify-center rounded-2xl bg-cream font-extrabold text-primary md:hidden">
          Lihat semua menu →
        </Link>
      </div>
    </section>
  );
}
