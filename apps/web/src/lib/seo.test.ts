import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import {
  buildFaqJsonLd,
  buildRestaurantJsonLd,
  buildWebsiteJsonLd,
  DEFAULT_SITE_URL,
  getSiteUrl,
  MATWONA_FAQS,
} from './seo';

describe('SEO helpers & crawl routes', () => {
  it('getSiteUrl falls back to https://matwona.com and strips trailing slashes', () => {
    expect(getSiteUrl(undefined)).toBe(DEFAULT_SITE_URL);
    expect(getSiteUrl('')).toBe(DEFAULT_SITE_URL);
    expect(getSiteUrl('https://matwona.com///')).toBe('https://matwona.com');
  });

  it('robots.ts allows public root and disallows staff/internal/table paths', () => {
    const cfg = robots();
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [cfg.rules];
    expect(rules[0]?.allow).toBe('/');
    expect(rules[0]?.disallow).toEqual(
      expect.arrayContaining(['/admin/', '/cashier', '/login', '/account/', '/dev/', '/m/', '/api/']),
    );
    expect(cfg.sitemap).toMatch(/\/sitemap\.xml$/);
  });

  it('sitemap.ts exposes the homepage and the menu page', () => {
    const entries = sitemap();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ url: expect.stringMatching(/^https?:\/\/.+\/$/), priority: 1 });
    expect(entries[1]).toMatchObject({ url: expect.stringMatching(/\/menu$/) });
  });

  it('caches menu photos for a year but never the /menu page itself', async () => {
    const sources = (await nextConfig.headers!()).map((rule) => rule.source);
    expect(sources).toContain('/menu/:path+');
    expect(sources).not.toContain('/menu/:path*');
  });

  it('buildRestaurantJsonLd includes full menu catalog in IDR, opening hours, and map link', () => {
    const schema = buildRestaurantJsonLd('https://matwona.com');
    expect(schema['@type']).toBe('Restaurant');
    expect(schema.url).toBe('https://matwona.com');
    expect(schema.hasMap).toBe('https://share.google/PHQMnkG4VfUNKFSx1');
    expect(schema.hasMenu['@type']).toBe('Menu');
    const itemCount = schema.hasMenu.hasMenuSection.reduce((sum, s) => sum + s.hasMenuItem.length, 0);
    expect(itemCount).toBe(46);
    expect(schema.hasMenu.hasMenuSection[0]?.hasMenuItem[0]?.offers.priceCurrency).toBe('IDR');
  });

  it('buildWebsiteJsonLd and buildFaqJsonLd match Schema.org structure', () => {
    expect(buildWebsiteJsonLd('https://matwona.com')).toMatchObject({
      '@type': 'WebSite',
      name: 'Matwona',
      inLanguage: 'id-ID',
    });
    const faq = buildFaqJsonLd();
    expect(faq['@type']).toBe('FAQPage');
    expect(faq.mainEntity).toHaveLength(MATWONA_FAQS.length);
  });
});
