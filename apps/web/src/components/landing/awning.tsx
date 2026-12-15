import { cx } from '@/components/ui/cx';

/** Atap tenda warung: garis dan lengkung hijau. `bottom` = lengkung menghadap ke atas (di atas footer). */
export function Awning({ edge = 'top', slim = false }: { edge?: 'top' | 'bottom'; slim?: boolean }) {
  return (
    <div aria-hidden="true" className="awning">
      {edge === 'top' ? (
        <>
          <div className={cx('awning-stripes', slim ? 'h-5 md:h-7' : 'h-9 md:h-13')} />
          {!slim && <div className="awning-scallop" />}
        </>
      ) : (
        <>
          <div className="awning-scallop [--scallop-y:100%]" />
          <div className="awning-stripes h-2 md:h-3" />
        </>
      )}
    </div>
  );
}
