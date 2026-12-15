import { Lobster } from 'next/font/google';

// Judul bergaya papan menu, hanya untuk halaman publik (BRAND.md).
const lobster = Lobster({ subsets: ['latin'], weight: '400', variable: '--font-lobster', display: 'swap' });

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return <div className={lobster.variable}>{children}</div>;
}
