'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MATWONA_CATALOG, type CatalogSection, type PublicMenu } from 'shared';
import { apiFetch } from '@/lib/api';
import { buildMenuSections, toCatalog, type MenuSection } from '@/lib/landing-menu';

const FALLBACK = buildMenuSections(MATWONA_CATALOG);
const MenuSections = createContext<MenuSection[]>(FALLBACK);

/**
 * Menu publik dari data yang sama dengan menu digital (FR-012). Katalog cetak mitra tampil lebih dulu
 * (ikut di HTML untuk SEO) dan tetap dipakai bila API tidak bisa dihubungi.
 */
export function MenuDataProvider({
  slug = process.env.NEXT_PUBLIC_OUTLET_SLUG || 'matwona',
  children,
}: {
  slug?: string;
  children: ReactNode;
}) {
  const [catalog, setCatalog] = useState<CatalogSection[] | null>(null);

  useEffect(() => {
    let active = true;
    void apiFetch<PublicMenu>(`/public/outlets/${encodeURIComponent(slug)}/menu`, { cache: 'no-store' })
      .then((menu) => {
        if (active) setCatalog(toCatalog(menu));
      })
      .catch(() => {
        /* Katalog cadangan tetap tampil. */
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const sections = useMemo(() => (catalog ? buildMenuSections(catalog) : FALLBACK), [catalog]);
  return <MenuSections.Provider value={sections}>{children}</MenuSections.Provider>;
}

export const useMenuSections = () => useContext(MenuSections);
