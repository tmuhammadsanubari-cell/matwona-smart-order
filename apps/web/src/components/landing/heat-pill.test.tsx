import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HeatPill } from './heat-pill';

afterEach(cleanup);

describe('HeatPill (FR-012)', () => {
  it('shows flames with a text alternative for spicy dishes', () => {
    render(
      <>
        <HeatPill heat="hot" />
        <HeatPill heat="extra" />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Pedas' }).getAttribute('src')).toContain('flame-1');
    expect(screen.getByRole('img', { name: 'Extra pedas' }).getAttribute('src')).toContain('flame-2');
  });

  it('keeps the written label for non-spicy dishes and shows nothing without a level', () => {
    const { container } = render(<HeatPill heat={null} />);
    expect(container.textContent).toBe('');

    render(<HeatPill heat="mild" />);
    expect(screen.getByText('TIDAK PEDAS')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
