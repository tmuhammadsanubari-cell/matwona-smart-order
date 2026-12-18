import type { CatalogItem } from 'shared';

export interface SizeOption {
  sku: string;
  label: string;
  price: number;
  imageUrl?: string;
  available: boolean;
}

/** One landing-menu row: a dish with one or more portion sizes. */
export interface LandingEntry {
  key: string;
  name: string;
  description: string;
  imageUrl?: string;
  spicy: boolean;
  spiceLevel?: string;
  available: boolean;
  sizes: SizeOption[];
  /** Lowest price across sizes, shown on the collapsed row. */
  minPrice: number;
}

// Order matters only for display: smaller portions first.
const SIZE_LABELS = ['Kecil', 'Small', 'Reguler', 'Regular', 'Medium', 'Sedang', 'Besar', 'Large', 'Jumbo'];
const SIZE_SUFFIX = new RegExp(`\\s+(${SIZE_LABELS.join('|')})$`, 'i');

function splitSize(name: string): { base: string; size: string | null } {
  const match = SIZE_SUFFIX.exec(name.trim());
  if (!match?.[1]) return { base: name.trim(), size: null };
  const size = SIZE_LABELS.find((label) => label.toLowerCase() === match[1]!.toLowerCase()) ?? match[1];
  return { base: name.trim().slice(0, match.index).trim(), size };
}

function sizeRank(label: string): number {
  const index = SIZE_LABELS.findIndex((size) => size.toLowerCase() === label.toLowerCase());
  return index === -1 ? SIZE_LABELS.length : index;
}

/** Drops portion hints such as "(porsi reguler)" so one description fits every size. */
function neutralDescription(description: string): string {
  return description.replace(/\s*\(porsi [^)]*\)/i, '').trim();
}

/**
 * Merges items in one category that differ only by a size suffix
 * ("... Reguler" / "... Jumbo") into a single entry, keeping the first
 * item's position. Items without a size suffix stay as single entries.
 */
export function groupBySize(items: CatalogItem[]): LandingEntry[] {
  const entries: LandingEntry[] = [];
  const byBase = new Map<string, LandingEntry>();

  for (const item of items) {
    const { base, size } = splitSize(item.name);
    const existing = size ? byBase.get(base.toLowerCase()) : undefined;
    const itemAvailable = item.isAvailable !== false;

    if (existing && size) {
      existing.sizes.push({
        sku: item.sku,
        label: size,
        price: item.price,
        available: itemAvailable,
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
      });
      existing.sizes.sort((a, b) => sizeRank(a.label) - sizeRank(b.label));
      existing.minPrice = Math.min(existing.minPrice, item.price);
      existing.spicy ||= Boolean(item.spicy);
      existing.available ||= itemAvailable;
      if (!existing.imageUrl && item.imageUrl) existing.imageUrl = item.imageUrl;
      if (!existing.spiceLevel && item.spiceLevel) existing.spiceLevel = item.spiceLevel;
      continue;
    }

    const entry: LandingEntry = {
      key: item.sku,
      name: size ? base : item.name,
      description: size ? neutralDescription(item.description) : item.description,
      ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
      spicy: Boolean(item.spicy),
      ...(item.spiceLevel ? { spiceLevel: item.spiceLevel } : {}),
      available: itemAvailable,
      sizes: [
        {
          sku: item.sku,
          label: size ?? '',
          price: item.price,
          available: itemAvailable,
          ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        },
      ],
      minPrice: item.price,
    };
    entries.push(entry);
    if (size) byBase.set(base.toLowerCase(), entry);
  }

  return entries;
}
