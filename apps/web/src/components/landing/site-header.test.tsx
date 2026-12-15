import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SiteHeader } from './site-header';

describe('SiteHeader (FR-012)', () => {
  it('opens the mobile navigation and closes it again', () => {
    render(<SiteHeader />);
    const toggle = screen.getByRole('button', { name: 'Buka menu navigasi' });
    expect(screen.queryByRole('dialog')).toBeNull();

    toggle.focus();
    fireEvent.click(toggle);
    const dialog = screen.getByRole('dialog', { name: 'Menu navigasi' });
    expect(within(dialog).getByRole('link', { name: 'Menu' }).getAttribute('href')).toBe('/menu');
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Tutup menu navigasi' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(toggle);
  });
});
