'use client';

import { useState } from 'react';
import { cx } from '@/components/ui/cx';
import { filterAvailableSections, formatK, type MenuEntry } from '@/lib/landing-menu';
import { HeatPill } from './heat-pill';
import { SearchIcon } from './icons';
import { useMenuSections } from './menu-data';
import { MenuDetail } from './menu-detail';
import { useLandingContent } from './outlet-data';
import { PrintedMenus } from './printed-menus';

/** Daftar menu lengkap (hanya baca) dengan pencarian, chip kategori, dan detail. */
export function MenuBook() {
  const content = useLandingContent();
  const sections = filterAvailableSections(useMenuSections(), content.hideUnavailableOnLanding);
  const [query, setQuery] = useState('');
  // Disimpan sebagai nama, bukan id: id berubah saat data API menggantikan katalog cadangan.
  const [category, setCategory] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ entry: MenuEntry; category: string } | null>(null);

  const search = query.trim().toLocaleLowerCase('id');
  const total = sections.reduce((count, section) => count + section.entries.length, 0);
  const visible = sections
    .filter((section) => category === null || section.name === category)
    .map((section) => ({
      ...section,
      entries: section.entries.filter((entry) =>
        `${entry.name} ${entry.description} ${section.name} ${entry.sizes.map((size) => size.label).join(' ')}`
          .toLocaleLowerCase('id')
          .includes(search),
      ),
    }))
    .filter((section) => section.entries.length > 0);
  const shown = visible.reduce((count, section) => count + section.entries.length, 0);

  const chips = [{ label: 'Semua', value: null as string | null }].concat(
    sections.map((section) => ({ label: section.chipLabel, value: section.name })),
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 pt-2 pb-14 sm:px-6 md:pt-6 md:pb-20">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-2 sm:px-0">
        <h1 className="font-hand text-[42px] leading-none md:text-7xl">
          Papan menu<span className="max-md:sr-only"> lengkap</span>
        </h1>
        <p role="status" className="text-sm font-bold">
          {search ? `${shown} dari ${total} menu` : `${shown} menu`}
        </p>
      </div>
      <p className="max-w-xl px-2 text-sm leading-relaxed sm:px-0 md:text-lg">
        Harga dalam ribuan rupiah (19K = Rp 19.000). Ketuk menu untuk melihat detail. Pesan langsung di outlet
        lewat QR di meja, bayar di kasir.
      </p>

      <label className="flex min-h-12 max-w-md items-center gap-3 rounded-full border-2 border-primary bg-surface px-4">
        <SearchIcon />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Cari di buku menu"
          placeholder="Cari tuna, bakmie, kopi…"
          enterKeyHint="search"
          className="h-11 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted focus:outline-none"
        />
      </label>

      <div role="group" aria-label="Kategori menu" className="-mx-3 flex gap-2 overflow-x-auto px-3 py-1 [scrollbar-width:none] sm:mx-0 sm:px-0 md:flex-wrap">
        {chips.map((chip) => (
          <button
            key={chip.value ?? 'semua'}
            type="button"
            aria-pressed={category === chip.value}
            onClick={() => setCategory(chip.value)}
            className={cx(
              'min-h-11 shrink-0 rounded-full border-2 border-primary px-4 text-sm font-bold',
              category === chip.value ? 'bg-primary text-cream' : 'text-primary',
            )}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl border-3 border-dashed border-primary px-5 py-10 text-center">
          <p className="font-hand text-3xl">Menu tidak ditemukan</p>
          <p className="text-sm leading-relaxed">
            Tidak ada menu untuk &quot;{query.trim()}&quot;. Coba kata lain, misalnya tuna, bakmie, atau kopi.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory(null);
            }}
            className="min-h-11 rounded-full bg-primary px-5 text-sm font-extrabold text-cream"
          >
            Hapus pencarian
          </button>
        </div>
      ) : (
        <div className="grid items-start gap-4 md:gap-6 lg:grid-cols-2">
          {visible.map((section) => (
            <section key={section.id} aria-label={section.name} className="rounded-3xl bg-primary p-4 text-cream md:p-7">
              <div className="flex items-baseline justify-between gap-3 pb-2">
                <h2 className="font-hand text-3xl">{section.name}</h2>
                <span className="shrink-0 text-xs font-bold">{section.entries.length} menu</span>
              </div>
              {section.entries.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => setDetail({ entry, category: section.name })}
                  className={cx(
                    'flex min-h-11 w-full justify-between gap-4 border-t border-cream/25 py-3 text-left hover:bg-primary-hover',
                    !entry.available && 'opacity-75',
                  )}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-extrabold">
                      {entry.name}
                      <HeatPill heat={entry.heat} onDark />
                      {!entry.available && (
                        <span className="rounded-full bg-cream/20 px-2 py-0.5 text-[11px] font-extrabold tracking-wider text-cream">
                          HABIS
                        </span>
                      )}
                    </span>
                    {entry.best && <span className="text-[11px] font-extrabold tracking-wider">★ BEST RECOMMEND</span>}
                    <span className="text-sm leading-snug text-cream/90">{entry.description}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end text-[17px] font-extrabold whitespace-nowrap">
                    {entry.sizes.map((size) => (
                      <span key={size.sku}>
                        {entry.sizes.length > 1 ? `${size.label} ` : ''}
                        {formatK(size.price)}
                      </span>
                    ))}
                  </span>
                </button>
              ))}
            </section>
          ))}
        </div>
      )}

      <PrintedMenus />

      {detail && (
        <MenuDetail
          key={detail.entry.key}
          entry={detail.entry}
          category={detail.category}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
