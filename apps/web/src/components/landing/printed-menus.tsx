'use client';

import Image from 'next/image';
import { useState } from 'react';
import { BottomSheet } from '@/components/ui/bottom-sheet';

const PRINTED_MENUS = [
  { title: 'Olahan Tuna & Alacarte', src: '/menu/menu-tuna.webp', width: 1600, height: 1131 },
  { title: 'Bakmie, Nasi Telur & Camilan', src: '/menu/menu-bakmie-v2.webp', width: 1360, height: 961 },
  { title: 'Signature Coffee, Tea & Minuman', src: '/menu/menu-minuman-v2.webp', width: 721, height: 1020 },
];

export function PrintedMenus() {
  const [artwork, setArtwork] = useState<(typeof PRINTED_MENUS)[number] | null>(null);

  return (
    <>
      <details className="rounded-2xl border-2 border-primary bg-surface px-4">
        <summary className="min-h-14 cursor-pointer py-4 text-base font-extrabold">Lihat foto menu asli Matwona</summary>
        <p className="pb-3 text-sm">Ketuk gambar untuk memperbesar. Foto menu: materi Matwona.</p>
        <div className="grid gap-3.5 pb-4 sm:grid-cols-3">
          {PRINTED_MENUS.map((menu) => (
            <button
              key={menu.src}
              type="button"
              aria-label={`Lihat menu asli ${menu.title}`}
              onClick={() => setArtwork(menu)}
              className="overflow-hidden rounded-2xl border-2 border-primary"
            >
              <Image
                src={menu.src}
                alt={`Menu asli Matwona: ${menu.title}`}
                width={menu.width}
                height={menu.height}
                sizes="(max-width: 640px) 100vw, 360px"
                className="aspect-4/3 w-full object-cover object-top"
              />
            </button>
          ))}
        </div>
      </details>
      <BottomSheet
        open={artwork !== null}
        onClose={() => setArtwork(null)}
        title={artwork?.title ?? 'Menu asli'}
        footer={
          artwork && (
            <a href={artwork.src} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center rounded-control bg-primary px-4 text-sm font-bold text-cream">
              Buka gambar penuh untuk memperbesar ↗
            </a>
          )
        }
      >
        {artwork && (
          <Image src={artwork.src} alt={`Menu asli Matwona: ${artwork.title}`} width={artwork.width} height={artwork.height} sizes="(max-width: 448px) 100vw, 416px" className="h-auto w-full rounded-control" />
        )}
      </BottomSheet>
    </>
  );
}
