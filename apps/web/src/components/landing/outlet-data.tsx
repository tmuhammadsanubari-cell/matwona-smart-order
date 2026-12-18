'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_LANDING_CONTENT, type LandingContentDto, type PublicOutletInfoDto } from 'shared';
import { apiFetch } from '@/lib/api';
import { buildOutletView, type OutletDisplayInfo } from '@/lib/outlet-info';

const LandingContentContext = createContext<LandingContentDto>(DEFAULT_LANDING_CONTENT);

/**
 * Memuat konten landing page yang dikelola admin dari `/public/outlets/:slug`.
 * Konten bawaan tampil langsung saat SSR/SEO, lalu diperbarui otomatis dengan data live dari server.
 */
export function OutletDataProvider({
  slug = process.env.NEXT_PUBLIC_OUTLET_SLUG || 'matwona',
  initial = DEFAULT_LANDING_CONTENT,
  children,
}: {
  slug?: string;
  initial?: LandingContentDto;
  children: ReactNode;
}) {
  const [content, setContent] = useState<LandingContentDto>(initial);

  useEffect(() => {
    let active = true;
    void apiFetch<PublicOutletInfoDto>(`/public/outlets/${encodeURIComponent(slug)}`, { cache: 'no-store' })
      .then((outlet) => {
        if (active && outlet.landingContent) {
          setContent({ ...DEFAULT_LANDING_CONTENT, ...outlet.landingContent });
        }
      })
      .catch(() => {
        /* Konten bawaan tetap ditampilkan bila API sedang tidak terjangkau. */
      });
    return () => {
      active = false;
    };
  }, [slug]);

  return <LandingContentContext.Provider value={content}>{children}</LandingContentContext.Provider>;
}

export const useLandingContent = () => useContext(LandingContentContext);

export function useOutletView(): OutletDisplayInfo {
  const content = useLandingContent();
  return useMemo(() => buildOutletView(content), [content]);
}
