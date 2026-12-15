import type { CatalogSection, PublicMenu } from 'shared';
import { groupBySize, type LandingEntry } from './landing-size-groups';

export type Heat = 'mild' | 'hot' | 'extra' | null;

export interface MenuEntry extends LandingEntry {
  heat: Heat;
  best: boolean;
}

export interface MenuSection {
  id: string;
  name: string;
  /** Nama pendek untuk chip kategori. */
  chipLabel: string;
  entries: MenuEntry[];
}

// Tanda "Our Best Recommend" di lembar menu mitra. Belum ada kolomnya di database, jadi dicocokkan
// lewat nama: menu yang diganti namanya kehilangan label ini.
const BEST_RECOMMEND = new Set(
  [
    'Matwona Sambal Matah',
    'Matwona Sambal Dabu-Dabu',
    'Bakmie Ayam Kampung Lada Garam',
    'Bakmie Tuna Lada Garam',
  ].map((name) => name.toLowerCase()),
);

const NON_SPICY_SECTION = /^non[\s-]?spicy$/i;
const TUNA_SECTION = /olahan tuna/i;

export function toCatalog(menu: PublicMenu): CatalogSection[] {
  return menu.categories.map((category) => ({
    id: category.id,
    name: category.name,
    items: category.items.map((item) => ({
      sku: item.id,
      name: item.name,
      price: item.price,
      description: item.description ?? '',
      ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
      ...(item.spiceLevel ? { spiceLevel: item.spiceLevel } : {}),
    })),
  }));
}

/** "Pedas Level 1" = satu api di lembar menu, level 2 ke atas = dua api. */
function heatOf(spiceLevel: string | undefined, spicy: boolean): Heat {
  const level = spiceLevel?.trim().toLowerCase();
  if (!level) return spicy ? 'hot' : null;
  if (/non|tidak/.test(level)) return 'mild';
  return Number(/\d+/.exec(level)?.[0] ?? 1) >= 2 ? 'extra' : 'hot';
}

/** Menyatukan "Non-Spicy" ke "Olahan Tuna" seperti di desain. */
function mergeNonSpicy(catalog: CatalogSection[]): CatalogSection[] {
  const nonSpicy = catalog.find((section) => NON_SPICY_SECTION.test(section.name));
  if (!nonSpicy || !catalog.some((section) => TUNA_SECTION.test(section.name))) return catalog;
  return catalog
    .filter((section) => section !== nonSpicy)
    .map((section) =>
      TUNA_SECTION.test(section.name)
        ? { ...section, items: [...section.items, ...nonSpicy.items] }
        : section,
    );
}

export function buildMenuSections(catalog: CatalogSection[]): MenuSection[] {
  return mergeNonSpicy(catalog).map((section) => {
    const name = /^alacarte/i.test(section.name) ? 'Alacarte' : section.name;
    const isTuna = TUNA_SECTION.test(section.name);
    return {
      id: section.id,
      name,
      chipLabel: /telur/i.test(name) ? 'Nasi Telur' : name,
      entries: groupBySize(section.items).map((entry) => {
        const heat = heatOf(entry.spiceLevel, entry.spicy);
        return {
          ...entry,
          // Label "Tidak pedas" hanya berguna di antara olahan tuna yang lain pedas.
          heat: heat === 'mild' && !isTuna ? null : heat,
          best: BEST_RECOMMEND.has(entry.name.toLowerCase()),
        };
      }),
    };
  });
}

const BOARD_PREFERENCE = [/olahan tuna/i, /bakmie/i, /coffee|kopi/i];
const ADD_ONS = /tambahan|alacarte/i;

/**
 * Tiga kategori untuk papan menu beranda: tuna, bakmie, kopi. Bila admin mengganti atau belum membuat
 * kategori itu, sisanya diisi kategori lain (bukan tambahan) supaya papan tidak bolong.
 */
export function boardSections(sections: MenuSection[]): MenuSection[] {
  const preferred = BOARD_PREFERENCE.map((pattern) => sections.find((section) => pattern.test(section.name))).filter(
    (section) => section !== undefined,
  );
  const others = sections.filter((section) => !preferred.includes(section) && !ADD_ONS.test(section.name));
  return [...preferred, ...others].slice(0, 3);
}

/** Harga porsi utama termurah (tuna, bakmie, nasi telur), bukan harga tambahan. */
export function startingPrice(sections: MenuSection[]): number | null {
  const prices = sections
    .filter((section) => /tuna|bakmie|telur/i.test(section.name))
    .flatMap((section) => section.entries.map((entry) => entry.minPrice));
  return prices.length ? Math.min(...prices) : null;
}

/** 19000 → "19K", gaya lembar menu. */
export function formatK(price: number): string {
  return `${(price / 1000).toLocaleString('id-ID')}K`;
}
