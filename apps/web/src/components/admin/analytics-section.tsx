import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Button, Card, EmptyState } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { AdminNotice } from './admin-notice';

export interface SectionProps<T> {
  title: string;
  description?: string;
  query: UseQueryResult<T>;
  isEmpty: (data: T) => boolean;
  actions?: ReactNode;
  children: (data: T) => ReactNode;
}

/** Kartu analitik dengan keadaan memuat, gagal, dan kosong yang seragam; tidak pernah menampilkan angka contoh. */
export function Section<T>({ title, description, query, isEmpty, actions, children }: SectionProps<T>) {
  return (
    <Card role="region" aria-label={title} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-extrabold text-ink">{title}</h2>
          {description && <p className="text-xs text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {query.isPending ? (
        <p className="py-8 text-center text-sm text-muted">Memuat data...</p>
      ) : query.isError ? (
        <div className="flex flex-col items-start gap-2">
          <AdminNotice
            notice={{ tone: 'error', text: query.error instanceof ApiClientError ? query.error.message : 'Data belum bisa dimuat.' }}
          />
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Coba lagi
          </Button>
        </div>
      ) : isEmpty(query.data) ? (
        <EmptyState title="Belum ada data" description="Tidak ada transaksi pada rentang dan sumber yang dipilih." />
      ) : (
        children(query.data)
      )}
    </Card>
  );
}

/** Versi tabel dari sebuah grafik (aksesibilitas, NFR-014). */
export function DataTable({ columns, rows }: { columns: string[]; rows: Array<{ key: string; cells: ReactNode[] }> }) {
  return (
    <details>
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-bold text-primary">Lihat tabel</summary>
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-muted">
              {columns.map((column, i) => (
                <th key={column} scope="col" className={i === 0 ? 'py-2 pr-3 font-bold' : 'py-2 pr-3 text-right font-bold'}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => (
              <tr key={row.key}>
                {row.cells.map((cell, i) => (
                  <td key={i} className={i === 0 ? 'py-2 pr-3 font-semibold text-ink' : 'py-2 pr-3 text-right text-ink tabular-nums'}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
