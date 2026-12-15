import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import MenuPage, { metadata } from './page';

describe('MenuPage (FR-012)', () => {
  it('lists the menu read-only with its own canonical URL', () => {
    render(<MenuPage />);

    expect(metadata.alternates).toEqual({ canonical: '/menu' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Papan menu');
    const systemLinks = Array.from(document.querySelectorAll('a'))
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => /^\/(m|login|cashier|admin)(\/|$)/.test(href));
    expect(systemLinks).toEqual([]);
  });
});
