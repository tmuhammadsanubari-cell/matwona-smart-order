import { describe, expect, it } from 'vitest';
import { MATWONA_CATALOG, type PublicMenu } from 'shared';
import {
  boardSections,
  buildMenuSections,
  filterAvailableSections,
  formatK,
  isNextImageOptimized,
  startingPrice,
  toCatalog,
} from './landing-menu';

const publicMenu = (categories: PublicMenu['categories']): PublicMenu => ({
  outlet: { id: '0192f0aa-1111-7000-8000-000000000001', slug: 'matwona', name: 'Matwona' },
  categories,
});

const item = (id: string, name: string, price: number, spiceLevel?: string) => ({
  id,
  name,
  price,
  description: null,
  imageUrl: null,
  isAvailable: true,
  ...(spiceLevel ? { spiceLevel } : {}),
});

describe('buildMenuSections (FR-012)', () => {
  it('shows the whole partner menu as 42 dishes with non-spicy tuna under Olahan Tuna', () => {
    const sections = buildMenuSections(MATWONA_CATALOG);

    expect(sections.reduce((count, section) => count + section.entries.length, 0)).toBe(42);
    expect(sections.map((section) => section.chipLabel)).toEqual([
      'Olahan Tuna',
      'Bakmie Series',
      'Nasi Telur',
      'Camilan & Dessert',
      'Alacarte',
      'Signature Coffee',
      'Signature Black Tea',
      'Minuman Segar',
    ]);
    expect(sections[0]!.entries.at(-1)).toMatchObject({ name: 'Matwona Mayo', heat: 'mild' });
  });

  it('labels spice from the data and the recommended dishes from the printed menu', () => {
    const [tuna, bakmie] = buildMenuSections(
      toCatalog(
        publicMenu([
          { id: 'a', name: 'Olahan Tuna', items: [item('1', 'Matwona Sambal Matah', 19000, 'Pedas Level 1')] },
          {
            id: 'b',
            name: 'Bakmie Series',
            items: [item('2', 'Bakmie Chilli Oil', 38000, 'Pedas Level 2'), item('3', 'Bakmie Polos', 30000, 'Non-Pedas')],
          },
        ]),
      ),
    );

    expect(tuna!.entries[0]).toMatchObject({ heat: 'hot', best: true });
    expect(bakmie!.entries.map((entry) => entry.heat)).toEqual(['extra', null]);
  });

  it('fills the home board with other categories when the preferred ones do not exist', () => {
    expect(boardSections(buildMenuSections(MATWONA_CATALOG)).map((section) => section.name)).toEqual([
      'Olahan Tuna',
      'Bakmie Series',
      'Signature Coffee',
    ]);

    const renamed = ['Olahan Tuna', 'Tambahan', 'Olahan Ayam Kampung', 'Minuman'].map((name, index) => ({
      id: String(index),
      name,
      items: [{ sku: String(index), name: `Menu ${name}`, price: 10000, description: '' }],
    }));
    expect(boardSections(buildMenuSections(renamed)).map((section) => section.name)).toEqual([
      'Olahan Tuna',
      'Olahan Ayam Kampung',
      'Minuman',
    ]);
  });

  it('takes the starting price from main dishes, not add-ons', () => {
    expect(startingPrice(buildMenuSections(MATWONA_CATALOG))).toBe(13000);
    expect(startingPrice([])).toBeNull();
  });

  it('formats prices the way the menu sheet does', () => {
    expect(formatK(19000)).toBe('19K');
    expect(formatK(27500)).toBe('27,5K');
  });

  it('respects admin-selected featuredCategoryIds and hideUnavailableOnLanding', () => {
    const sections = buildMenuSections(
      toCatalog(
        publicMenu([
          {
            id: 'cat-tuna',
            name: 'Olahan Tuna',
            items: [{ ...item('1', 'Tuna Matah', 19000), isAvailable: false }],
          },
          { id: 'cat-kopi', name: 'Signature Coffee', items: [item('2', 'Kopi Butter', 18000)] },
          { id: 'cat-camilan', name: 'Camilan', items: [item('3', 'Soft Cookies', 10000)] },
        ]),
      ),
    );

    expect(boardSections(sections, ['cat-camilan', 'cat-kopi']).map((s) => s.id)).toEqual([
      'cat-camilan',
      'cat-kopi',
    ]);
    expect(sections[0]!.entries[0]!.available).toBe(false);
    expect(filterAvailableSections(sections, true).map((s) => s.id)).toEqual(['cat-kopi', 'cat-camilan']);
    expect(isNextImageOptimized('/menu/tuna.png')).toBe(true);
    expect(isNextImageOptimized('/api/uploads/menu/1.webp')).toBe(false);
    expect(isNextImageOptimized('https://matwona.com/api/uploads/menu/1.webp')).toBe(false);
    expect(isNextImageOptimized('https://res.cloudinary.com/demo/image/upload/x.webp')).toBe(true);
  });
});
