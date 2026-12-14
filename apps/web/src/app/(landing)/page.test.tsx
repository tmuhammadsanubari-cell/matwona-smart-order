import { fireEvent, render, screen } from '@testing-library/react';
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

  it('keeps the menu detail sheet read-only', () => {
    render(<LandingPage />);

    fireEvent.click(screen.getByRole('button', { name: /^Matwona Sambal Matah(?! (Reguler|Jumbo))/ }));

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(systemLinks()).toEqual([]);
  });

  it('shows the same opening hours everywhere', () => {
    render(<LandingPage />);

    const hours = document.body.textContent?.match(/\d{2}\.\d{2} – \d{2}\.\d{2} WIB/g);
    expect(hours).toHaveLength(3);
    expect(new Set(hours)).toEqual(new Set(['11.00 – 21.00 WIB']));
  });

  it('keeps the header for navigation and floats the WhatsApp button', () => {
    render(<LandingPage />);

    const header = document.querySelector('header')!;
    expect(header.querySelector('a[href^="https://wa.me/"]')).toBeNull();

    const button = screen.getByRole('link', { name: 'Chat WhatsApp' });
    expect(header.contains(button)).toBe(false);
    expect(button.getAttribute('href')).toContain('https://wa.me/');
  });

  it('sends every WhatsApp link to the outlet number', () => {
    render(<LandingPage />);

    const links = Array.from(document.querySelectorAll('a[href^="https://wa.me/"]'));
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/6285139839347(\?|$)/);
    }
    expect(screen.getByRole('link', { name: 'WhatsApp: +62 851-3983-9347' })).toBeTruthy();
  });

  it('shows the outlet address and links to it on Google Maps', () => {
    render(<LandingPage />);

    expect(document.body.textContent).toContain('Jl. Palasari No. 22');
    expect(document.body.textContent).not.toContain('Jl. Matwona No. 12');
    expect(screen.getByRole('link', { name: 'Buka di Google Maps' }).getAttribute('href')).toBe(
      'https://share.google/PHQMnkG4VfUNKFSx1',
    );
  });

  it('offers the location and WhatsApp calls to action', () => {
    render(<LandingPage />);

    expect(screen.getByRole('link', { name: 'Lihat Lokasi' }).getAttribute('href')).toBe('#outlet');
    expect(
      screen.getByRole('link', { name: 'Hubungi via WhatsApp' }).getAttribute('href'),
    ).toContain('https://wa.me/');
  });
});
