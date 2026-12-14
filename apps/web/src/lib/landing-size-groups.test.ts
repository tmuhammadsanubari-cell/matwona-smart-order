import { describe, expect, it } from 'vitest';
import type { CatalogItem } from 'shared';
import { groupBySize } from './landing-size-groups';

const item = (sku: string, name: string, price: number, extra: Partial<CatalogItem> = {}): CatalogItem => ({
  sku,
  name,
  price,
  description: `${name}.`,
  ...extra,
});

describe('groupBySize (FR-012)', () => {
  it('merges Reguler and Jumbo of the same dish into one entry, cheapest first', () => {
    const entries = groupBySize([
      item('J', 'Matwona Sambal Matah Jumbo', 29000),
      item('R', 'Matwona Sambal Matah Reguler', 19000, {
        description: 'Tuna suwir dengan nasi (porsi reguler).',
        imageUrl: '/menu/r.png',
        spicy: true,
      }),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      name: 'Matwona Sambal Matah',
      minPrice: 19000,
      spicy: true,
      imageUrl: '/menu/r.png',
      sizes: [
        { sku: 'R', label: 'Reguler', price: 19000 },
        { sku: 'J', label: 'Jumbo', price: 29000 },
      ],
    });
  });

  it('drops the portion hint so one description fits every size', () => {
    const [entry] = groupBySize([
      item('R', 'Matwona Mayo Reguler', 17000, { description: 'Tuna mayo (porsi reguler).' }),
      item('J', 'Matwona Mayo Jumbo', 26000),
    ]);

    expect(entry?.description).toBe('Tuna mayo.');
  });

  it('keeps items without a size suffix and different dishes apart, in order', () => {
    const entries = groupBySize([
      item('A', 'Matwona Lada Garam Reguler', 19000),
      item('B', 'Risol Tuna Melt', 10000),
      item('C', 'Matwona Mayo Reguler', 17000),
      item('D', 'Matwona Lada Garam Jumbo', 29000),
    ]);

    expect(entries.map((entry) => [entry.name, entry.sizes.length])).toEqual([
      ['Matwona Lada Garam', 2],
      ['Risol Tuna Melt', 1],
      ['Matwona Mayo', 1],
    ]);
    expect(entries[1]?.sizes[0]?.label).toBe('');
  });
});
