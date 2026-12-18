'use client';

import Image from 'next/image';
import { useState } from 'react';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { cx } from '@/components/ui/cx';
import { formatK, isNextImageOptimized, type MenuEntry } from '@/lib/landing-menu';
import { HeatPill } from './heat-pill';

/** Detail menu (hanya baca): bottom sheet di HP, popup di tengah pada layar lebar. */
export function MenuDetail({ entry, category, onClose }: { entry: MenuEntry; category: string; onClose: () => void }) {
  const [sizeIndex, setSizeIndex] = useState(0);
  const size = entry.sizes[sizeIndex] ?? entry.sizes[0]!;
  const imageUrl = size.imageUrl ?? entry.imageUrl;

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={entry.name}
      tone="cream"
      className="text-primary sm:max-w-xl sm:self-center sm:rounded-sheet"
      footer={
        <button type="button" onClick={onClose} className="mb-1 min-h-12 w-full rounded-2xl bg-primary font-extrabold text-cream">
          Tutup
        </button>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        {imageUrl ? (
          <Image
            src={imageUrl}
            alt={entry.name}
            width={640}
            height={400}
            sizes="(max-width: 640px) 100vw, 544px"
            unoptimized={!isNextImageOptimized(imageUrl)}
            className="aspect-16/10 w-full rounded-2xl object-cover sm:aspect-2/1"
          />
        ) : (
          <p className="flex aspect-16/7 items-center justify-center rounded-2xl bg-accent/16 text-sm font-bold">
            Foto menu belum tersedia
          </p>
        )}
        <p className="text-xs font-extrabold tracking-widest">{category}</p>
        {(entry.heat || entry.best || !size.available) && (
          <div className="flex flex-wrap items-center gap-2">
            <HeatPill heat={entry.heat} />
            {entry.best && <span className="text-xs font-extrabold tracking-wider">★ BEST RECOMMEND</span>}
            {!size.available && (
              <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-extrabold text-danger-strong">
                Sedang Habis
              </span>
            )}
          </div>
        )}
        <p className="text-base leading-relaxed">{entry.description}</p>
        {entry.sizes.length > 1 && (
          <div role="group" aria-label="Pilih ukuran" className="grid grid-cols-2 gap-2.5">
            {entry.sizes.map((option, index) => (
              <button
                key={option.sku}
                type="button"
                aria-pressed={option.sku === size.sku}
                onClick={() => setSizeIndex(index)}
                className={cx(
                  'flex min-h-16 flex-col items-start rounded-2xl border-2 border-primary px-3.5 py-2',
                  option.sku === size.sku ? 'bg-primary text-cream' : 'bg-surface text-primary',
                )}
              >
                <span className="text-sm font-bold">{option.label}</span>
                <span className="text-xl font-extrabold">{formatK(option.price)}</span>
              </button>
            ))}
          </div>
        )}
        <p className="flex items-baseline justify-between border-t-2 border-primary/20 pt-3">
          <span className="text-sm font-bold">Harga</span>
          <strong className="text-2xl">{formatK(size.price)}</strong>
        </p>
        <p className="text-sm">Pesan langsung di outlet lewat QR di meja.</p>
      </div>
    </BottomSheet>
  );
}
