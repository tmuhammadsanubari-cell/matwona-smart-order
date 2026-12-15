import { cx } from '@/components/ui/cx';
import type { Heat } from '@/lib/landing-menu';

const LABEL = { hot: 'PEDAS', extra: 'EXTRA PEDAS', mild: 'TIDAK PEDAS' } as const;

/** `onDark`: di atas kartu hijau. */
export function HeatPill({ heat, onDark = false }: { heat: Heat; onDark?: boolean }) {
  if (!heat) return null;
  const solid = onDark ? 'bg-cream text-primary' : 'bg-primary text-cream';
  const outline = cx('ring-[1.5px] ring-inset', onDark ? 'ring-cream' : 'ring-primary');
  return (
    <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-extrabold whitespace-nowrap', heat === 'mild' ? outline : solid)}>
      {LABEL[heat]}
    </span>
  );
}
