'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { PublicMenu, PublicMenuItem } from 'shared';
import { CartBar } from '@/components/cart/cart-bar';
import { CartSheet } from '@/components/cart/cart-sheet';
import { BottomSheet, Button, cx, EmptyState, Logo, toast, Toaster } from '@/components/ui';
import { filterMenu, photoTonesByItem } from '@/lib/menu';
import { buildMenuDisplayEntries } from '@/lib/menu-groups';
import { activeOrderForTable, type PlacedOrder } from '@/lib/placed-orders';
import { loadCartForTable, summarizeCart, useCart } from '@/stores/cart';
import { CategoryTabs } from './category-tabs';
import { ActivePromos } from './active-promos';
import { isUuid, RecommendationPanel } from './recommendation-panel';
import { MenuDetailSheet } from './menu-detail-sheet';
import { MenuGroupCard } from './menu-group-card';
import { MenuItemCard } from './menu-item-card';
import { MenuVariantSheet, type MenuVariantGroupSelection } from './menu-variant-sheet';

export interface MenuViewProps {
  token: string;
  tableLabel: string;
  menu: PublicMenu;
}

export const ADDED_TO_CART = 'Ditambahkan ke keranjang';

const sectionId = (categoryId: string) => `kategori-${categoryId}`;

function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className="shrink-0 text-muted"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </svg>
  );
}

function TableIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 10h16M6 10v9M18 10v9M8 6h8" />
    </svg>
  );
}

/**
 * Menu digital pelanggan (FR-001…003, desain C1–C3): header logo + meja, pencarian, tab kategori,
 * kartu menu, sheet detail, keranjang.
 */
export function MenuView({ token, tableLabel, menu }: MenuViewProps) {
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(menu.categories[0]?.id ?? null);
  const [cartReady, setCartReady] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeOrder, setActiveOrder] = useState<PlacedOrder | undefined>(undefined);
  const [detailItem, setDetailItem] = useState<PublicMenuItem | null>(null);
  const [variantGroup, setVariantGroup] = useState<MenuVariantGroupSelection | null>(null);
  const [categorySheetOpen, setCategorySheetOpen] = useState(false);
  const lines = useCart((s) => s.lines);
  const add = useCart((s) => s.add);
  const setQuantity = useCart((s) => s.setQuantity);
  const setNote = useCart((s) => s.setNote);

  const categories = useMemo(() => filterMenu(menu.categories, query), [menu.categories, query]);
  const resultCount = categories.reduce((n, c) => n + c.items.length, 0);
  const menuItems = useMemo(
    () => new Map<string, PublicMenuItem>(menu.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const))),
    [menu.categories],
  );
  const photoTones = useMemo(() => photoTonesByItem(menu.categories), [menu.categories]);
  const summary = summarizeCart(cartReady ? lines : [], menuItems);

  useEffect(() => {
    let cancelled = false;
    void loadCartForTable(token).then(() => {
      if (cancelled) return;
      // Harga & nama mengikuti menu terbaru; item habis ditandai di keranjang.
      useCart.getState().syncWithMenu(menuItems);
      setActiveOrder(activeOrderForTable(token));
      setCartReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [token, menuItems]);

  // Tab aktif mengikuti kategori yang sedang terlihat di bawah tab sticky.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.getAttribute('data-category-id'));
      },
      { rootMargin: '-72px 0px -60% 0px' },
    );
    for (const category of categories) {
      const el = document.getElementById(sectionId(category.id));
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [categories]);

  const quantityOf = (menuItemId: string) =>
    cartReady ? (lines.find((l) => l.menuItemId === menuItemId)?.quantity ?? 0) : 0;

  const addItem = (item: PublicMenuItem, quantity = 1, note?: string) => {
    add({ menuItemId: item.id, name: item.name, unitPrice: item.price }, quantity);
    if (note !== undefined) setNote(item.id, note);
    toast(ADDED_TO_CART);
  };

  const selectCategory = (id: string) => {
    setActiveId(id);
    document.getElementById(sectionId(id))?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  return (
    <main className="mx-auto min-h-dvh max-w-md pb-28">
      <Toaster />
      <header className="flex h-16 items-center justify-between gap-3 bg-primary px-4">
        <Logo priority />
        <h1 className="inline-flex items-center gap-1.5 rounded-full bg-cream px-3.5 py-2 text-sm font-extrabold whitespace-nowrap text-primary">
          <TableIcon />
          Meja {tableLabel}
        </h1>
      </header>

      <div className="flex flex-col gap-3.5 p-4">
        <label className="flex h-12 items-center gap-2.5 rounded-control border-[1.5px] border-line bg-surface px-3.5 focus-within:border-primary">
          <SearchIcon />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari menu..."
            aria-label="Cari menu"
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-muted focus:outline-none"
          />
        </label>

        {activeOrder && (
          <Link
            href={`/m/${menu.outlet.slug}/order/${activeOrder.code}`}
            aria-label={`Ada pesanan aktif ${activeOrder.code}, lihat status`}
            className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-primary/25 bg-primary-soft px-3.5 py-3 text-sm font-semibold text-primary-hover"
          >
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
              Ada pesanan aktif
            </span>
            <span className="font-extrabold whitespace-nowrap">
              Lihat status <span aria-hidden="true">→</span>
            </span>
          </Link>
        )}

        {!query && (
          <>
            <ActivePromos slug={menu.outlet.slug} compact />

            {cartReady && !query && isUuid(menu.outlet.id) && (
              <RecommendationPanel
                outletId={menu.outlet.id}
                tableToken={token}
                currentItemIds={[]}
                menuItems={menuItems}
                source="POPULAR_NOW"
              />
            )}
          </>
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {query ? `${resultCount} menu ditemukan` : ''}
      </p>

      <CategoryTabs
        categories={categories.map(({ id, name }) => ({ id, name }))}
        activeId={categories.some((c) => c.id === activeId) ? activeId : (categories[0]?.id ?? null)}
        onSelect={selectCategory}
      />

      {categories.length === 0 ? (
        <EmptyState
          title={query ? `Menu “${query}” tidak ditemukan` : 'Menu belum tersedia'}
          description={query ? 'Coba kata lain, mis. tuna atau ayam.' : 'Silakan hubungi kasir.'}
          icon={<SearchIcon />}
          action={
            query ? (
              <Button variant="secondary" onClick={() => setQuery('')}>
                Hapus pencarian
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-6 px-4 pt-4">
          {categories.map((category) => (
            <section
              key={category.id}
              id={sectionId(category.id)}
              data-category-id={category.id}
              aria-labelledby={`${sectionId(category.id)}-judul`}
              className="flex scroll-mt-18 flex-col gap-3"
            >
              <h2 id={`${sectionId(category.id)}-judul`} className="text-xl font-extrabold text-primary">
                {category.name}
              </h2>
              {buildMenuDisplayEntries(category.items).map((entry) =>
                entry.kind === 'group' ? (
                  <MenuGroupCard
                    key={entry.key}
                    name={entry.name}
                    description={entry.description}
                    imageUrl={entry.imageUrl}
                    minPrice={entry.minPrice}
                    maxPrice={entry.maxPrice}
                    items={entry.items}
                    isAvailable={entry.isAvailable}
                    photoTone={photoTones.get(entry.items[0]!.id) ?? 'none'}
                    totalInCart={entry.items.reduce((sum, v) => sum + quantityOf(v.id), 0)}
                    onSelect={() => setVariantGroup(entry)}
                  />
                ) : (
                  <MenuItemCard
                    key={entry.key}
                    item={entry.item}
                    photoTone={photoTones.get(entry.item.id) ?? 'none'}
                    quantity={quantityOf(entry.item.id)}
                    onAdd={() => addItem(entry.item)}
                    onQuantityChange={(qty) => setQuantity(entry.item.id, qty)}
                    onOpenDetail={() => setDetailItem(entry.item)}
                  />
                ),
              )}
            </section>
          ))}
        </div>
      )}

      {categories.length > 1 && (
        <div
          className={cx(
            'pointer-events-none fixed inset-x-0 z-15 flex justify-end px-4',
            cartReady && lines.length > 0 ? 'bottom-22' : 'bottom-5',
          )}
        >
          <div className="mx-auto flex w-full max-w-md justify-end">
            <button
              type="button"
              onClick={() => setCategorySheetOpen(true)}
              aria-label="Buka daftar kategori menu"
              className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-primary bg-cream px-4 py-2 text-xs font-extrabold text-primary shadow-float transition-transform hover:bg-primary-soft active:scale-95"
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                <path d="M4 7h16M4 12h16M4 17h10" />
              </svg>
              Kategori ({categories.length})
            </button>
          </div>
        </div>
      )}

      {cartReady && lines.length > 0 && (
        <CartBar itemCount={summary.itemCount} total={summary.total} onOpen={() => setCartOpen(true)} />
      )}
      <MenuVariantSheet
        group={variantGroup}
        photoTone={variantGroup?.items[0] ? (photoTones.get(variantGroup.items[0].id) ?? 'none') : 'none'}
        onClose={() => setVariantGroup(null)}
        onAdd={(selectedItem, quantity, note) => {
          addItem(selectedItem, quantity, note);
          setVariantGroup(null);
        }}
      />
      <BottomSheet
        open={categorySheetOpen}
        onClose={() => setCategorySheetOpen(false)}
        title="Pilih Kategori Menu"
      >
        <ul className="flex flex-col gap-2 pb-2">
          {categories.map((cat) => {
            const isCurrent = cat.id === activeId;
            return (
              <li key={cat.id}>
                <button
                  type="button"
                  onClick={() => {
                    setCategorySheetOpen(false);
                    selectCategory(cat.id);
                  }}
                  className={cx(
                    'flex min-h-12 w-full items-center justify-between rounded-control border-[1.5px] px-4 text-left text-sm font-bold transition-colors',
                    isCurrent
                      ? 'border-primary bg-primary-soft text-primary'
                      : 'border-line bg-surface text-ink hover:border-primary/50',
                  )}
                >
                  <span>{cat.name}</span>
                  <span className="text-xs font-semibold text-muted">{cat.items.length} menu</span>
                </button>
              </li>
            );
          })}
        </ul>
      </BottomSheet>
      <MenuDetailSheet
        item={detailItem}
        photoTone={detailItem ? (photoTones.get(detailItem.id) ?? 'none') : 'none'}
        existingNote={detailItem ? lines.find((l) => l.menuItemId === detailItem.id)?.note : undefined}
        onClose={() => setDetailItem(null)}
        onAdd={(quantity, note) => {
          if (detailItem) addItem(detailItem, quantity, note);
          setDetailItem(null);
        }}
      />
      <CartSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        tableLabel={tableLabel}
        outletId={menu.outlet.id}
        tableToken={token}
        menuItems={menuItems}
        photoTones={photoTones}
        checkoutHref={`/m/${menu.outlet.slug}/t/${encodeURIComponent(token)}/checkout`}
      />
    </main>
  );
}
