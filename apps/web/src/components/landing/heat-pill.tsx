import Image from 'next/image';
import { cx } from '@/components/ui/cx';
import type { Heat } from '@/lib/landing-menu';

// Api yang sama dengan lembar menu mitra: satu untuk pedas, dua untuk extra pedas.
const FLAMES = {
  hot: { src: '/menu/flame-1.webp', width: 44, alt: 'Pedas' },
  extra: { src: '/menu/flame-2.webp', width: 67, alt: 'Extra pedas' },
} as const;

/** `onDark`: di atas kartu hijau. */
export function HeatPill({ heat, onDark = false }: { heat: Heat; onDark?: boolean }) {
  if (!heat) return null;
  if (heat !== 'mild') {
    const flame = FLAMES[heat];
    return <Image src={flame.src} alt={flame.alt} title={flame.alt} width={flame.width} height={64} className="h-6 w-auto shrink-0" />;
  }
  return (
    <span
      className={cx(
        'rounded-full px-2 py-0.5 text-[11px] font-extrabold whitespace-nowrap ring-[1.5px] ring-inset',
        onDark ? 'ring-cream' : 'ring-primary',
      )}
    >
      TIDAK PEDAS
    </span>
  );
}
