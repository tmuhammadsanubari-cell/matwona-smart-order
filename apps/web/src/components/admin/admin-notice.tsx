import { cx } from '@/components/ui';

export interface Notice {
  tone: 'success' | 'error';
  text: string;
}

/** Umpan balik inline halaman admin (admin tidak memasang Toaster). */
export function AdminNotice({ notice }: { notice: Notice }) {
  return (
    <p
      role={notice.tone === 'error' ? 'alert' : 'status'}
      className={cx(
        'rounded-control p-3 text-sm font-semibold',
        notice.tone === 'error' ? 'bg-danger-soft text-danger-strong' : 'bg-primary-soft text-primary-hover',
      )}
    >
      {notice.text}
    </p>
  );
}
