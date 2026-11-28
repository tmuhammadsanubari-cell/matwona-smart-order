'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

export interface RevealProps {
  children: ReactNode;
  className?: string;
  /** Jeda sebelum animasi, untuk kartu yang muncul bergantian. */
  delay?: number;
}

/**
 * Fades a block up once when it scrolls into view (styles in globals.css).
 * The server output stays visible: only blocks still below the screen are hidden after mount,
 * so content never depends on JavaScript and nothing on the first screen flickers.
 */
export function Reveal({ children, className, delay = 0 }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    if (node.getBoundingClientRect().top < window.innerHeight) return;

    node.dataset.reveal = 'hidden';
    // No ratio threshold: tall blocks (the menu book on phones) may never reach it.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        node.dataset.reveal = 'shown';
        observer.disconnect();
      },
      { rootMargin: '0px 0px -10% 0px' },
    );
    observer.observe(node);

    return () => {
      observer.disconnect();
      delete node.dataset.reveal;
    };
  }, []);

  return (
    <div
      ref={ref}
      className={className}
      style={delay ? ({ '--reveal-delay': `${delay}ms` } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}
