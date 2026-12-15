import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LandingPage, { metadata, revalidate } from './page';

const SYSTEM_PATHS = /^\/(m|login|cashier|admin)(\/|$)/;

function systemLinks() {
  return Array.from(document.querySelectorAll('a'))
    .map((link) => link.getAttribute('href') ?? '')
    .filter((href) => SYSTEM_PATHS.test(href));
}

describe('LandingPage (FR-012)', () => {
  it('renders ISR metadata and Restaurant structured data for the outlet', () => {
    render(<LandingPage />);
    expect(revalidate).toBe(300);
    expect(metadata.title).toEqual({ absolute: 'Matwona Bandung | Olahan Tuna Segar & Ayam Kampung Palasari' });
    const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((el) =>
      JSON.parse(el.textContent!),
    );
    expect(scripts).toHaveLength(3);
    const [structured, website, faq] = scripts;
    expect(structured).toMatchObject({ '@type': 'Restaurant', name: 'Matwona', telephone: '+62 851-3983-9347' });
    expect(structured.address.streetAddress).toContain('Jl. Palasari No. 22');
    expect(structured.hasMenu.hasMenuSection.length).toBeGreaterThanOrEqual(9);
    expect(website).toMatchObject({ '@type': 'WebSite', name: 'Matwona' });
    expect(faq).toMatchObject({ '@type': 'FAQPage' });
    expect(faq.mainEntity.length).toBeGreaterThanOrEqual(4);
  });
  it('does not link to the ordering system or staff pages', () => {
    render(<LandingPage />);

    expect(systemLinks()).toEqual([]);
  });

  it('summarises the menu and sends visitors to the full list', () => {
    render(<LandingPage />);

    expect(screen.getByRole('heading', { name: 'Papan menu' })).toBeTruthy();
    for (const name of ['Olahan Tuna', 'Bakmie Series', 'Signature Coffee']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
    expect(screen.getByRole('link', { name: 'Lihat menu lengkap' }).getAttribute('href')).toBe('/menu');
  });

  it('carries the official tagline and the Instagram account', () => {
    render(<LandingPage />);

    expect(screen.getAllByText('Two worlds. One table. Simply, makan.').length).toBeGreaterThanOrEqual(2);
    for (const link of screen.getAllByRole('link', { name: /Instagram/ })) {
      expect(link.getAttribute('href')).toBe('https://www.instagram.com/matwona_/');
    }
  });

  it('shows the same opening hours everywhere', () => {
    render(<LandingPage />);

    const hours = document.body.textContent?.match(/\d{2}\.\d{2}\s?–\s?\d{2}\.\d{2}/g) ?? [];
    expect(hours.length).toBeGreaterThanOrEqual(3);
    expect(new Set(hours.map((value) => value.replace(/\s/g, '')))).toEqual(new Set(['11.00–21.00']));
  });

  it('sends every WhatsApp link to the outlet number', () => {
    render(<LandingPage />);

    const links = Array.from(document.querySelectorAll('a[href^="https://wa.me/"]'));
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const link of links) {
      expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/6285139839347(\?|$)/);
    }
  });

  it('shows the address, an embedded map, and a Google Maps link', () => {
    render(<LandingPage />);

    expect(document.body.textContent).toContain('Jl. Palasari No. 22');
    expect(screen.getByTitle('Peta lokasi Matwona di Google Maps').getAttribute('src')).toContain('output=embed');
    expect(screen.getByRole('link', { name: 'Buka Google Maps' }).getAttribute('href')).toBe(
      'https://share.google/PHQMnkG4VfUNKFSx1',
    );
  });
});
