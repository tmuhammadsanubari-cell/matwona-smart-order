import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Reveal } from './reveal';

let intersect: (isIntersecting: boolean) => void;
const disconnect = vi.fn();

function mockViewport(elementTop: number) {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    top: elementTop,
  } as DOMRect);
}

const block = () => screen.getByText('Isi');

describe('Reveal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    disconnect.mockClear();
  });

  it('hides a block below the screen and shows it once it scrolls into view', () => {
    mockViewport(window.innerHeight + 200);
    render(<Reveal delay={100}>Isi</Reveal>);

    expect(block().dataset.reveal).toBe('hidden');
    expect(block().style.getPropertyValue('--reveal-delay')).toBe('100ms');

    act(() => intersect(false));
    expect(block().dataset.reveal).toBe('hidden');

    act(() => intersect(true));
    expect(block().dataset.reveal).toBe('shown');
    expect(disconnect).toHaveBeenCalled();
  });

  it('leaves a block that is already on screen untouched', () => {
    mockViewport(0);
    render(<Reveal>Isi</Reveal>);

    expect(block().dataset.reveal).toBeUndefined();
  });

  it('keeps content visible without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<Reveal>Isi</Reveal>);

    expect(block().dataset.reveal).toBeUndefined();
  });
});
