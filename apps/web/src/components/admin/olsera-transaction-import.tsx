'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatRupiah } from 'shared';
import type { PosSyncRowError, RecommendationSyncResultDto, TransactionPreviewDto } from 'shared';
import { Badge, Button, cx } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { downloadStaffFile } from '@/lib/staff-download';
import { AdminNotice } from './admin-notice';
import { useRefreshSyncHistory } from './use-pos-sync';

interface ImportResult {
  importedCount: number;
  skippedCount: number;
  errors: PosSyncRowError[];
  aiSync?: RecommendationSyncResultDto;
}

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

const dateTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const formOf = (file: File) => {
  const form = new FormData();
  form.append('file', file, file.name);
  return form;
};

export function TemplateButton({ entity, label }: { entity: 'product' | 'transaction'; label: string }) {
  const download = useMutation({
    mutationFn: () =>
      downloadStaffFile(`/pos-sync/template?entity=${entity}`, {
        fallbackName: `template_${entity}.csv`,
        errorMessage: 'Gagal mengunduh template CSV.',
      }),
  });
  return (
    <div className="flex flex-col items-start gap-2">
      <Button type="button" variant="secondary" loading={download.isPending} onClick={() => download.mutate()}>
        {label}
      </Button>
      {download.isError && <AdminNotice notice={{ tone: 'error', text: errorText(download.error, 'Gagal mengunduh template CSV.') }} />}
    </div>
  );
}

function RowErrors({ errors }: { errors: PosSyncRowError[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-control bg-danger-soft p-4 text-sm text-danger-strong">
      <p className="font-extrabold">{errors.length} baris dilewati</p>
      <ul aria-label="Baris error" className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {errors.map((err) => (
          <li key={`${err.row}-${err.reason}`}>
            <span className="font-mono font-bold">Baris {err.row}:</span> {err.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Figure({ label, value, className }: { label: string; value: string | number; className: string }) {
  return (
    <div className={cx('flex flex-col rounded-card p-4', className)}>
      <dt className="text-xs font-bold">{label}</dt>
      <dd className="text-2xl font-black break-words">{value}</dd>
    </div>
  );
}

/** Impor riwayat penjualan Olsera (CSV) untuk analitik dan data latih rekomendasi (FR-013, FR-017). */
export function TransactionImportPanel() {
  const queryClient = useQueryClient();
  const refreshHistory = useRefreshSyncHistory();
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const preview = useMutation({
    mutationFn: (picked: File) =>
      staffFetch<TransactionPreviewDto>('/pos-sync/transactions/preview', { method: 'POST', body: formOf(picked) }),
  });
  const importing = useMutation({
    mutationFn: (picked: File) => staffFetch<ImportResult>('/pos-sync/transactions/import', { method: 'POST', body: formOf(picked) }),
    onSuccess: () => {
      setFile(null);
      setInputKey((k) => k + 1);
      preview.reset();
      refreshHistory();
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      void queryClient.invalidateQueries({ queryKey: ['reco'] });
    },
  });

  const cancel = () => {
    setFile(null);
    setInputKey((k) => k + 1);
    preview.reset();
    importing.reset();
  };

  const pick = (picked: File) => {
    importing.reset();
    setFile(picked);
    preview.mutate(picked);
  };

  const result = file ? preview.data : undefined;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted">
        Unggah riwayat penjualan dari Olsera. Judul kolom harus sesuai template. Transaksi yang sudah pernah diimpor dilewati.
      </p>
      <TemplateButton entity="transaction" label="Unduh Template Transaksi" />

      <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
        File riwayat transaksi (.csv)
        <input
          key={inputKey}
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) pick(picked);
          }}
          className="min-h-11 w-full text-sm text-ink file:mr-3 file:min-h-11 file:rounded-control file:border-0 file:bg-primary-soft file:px-4 file:font-bold file:text-primary"
        />
      </label>

      {preview.isPending && <p className="text-sm text-muted">Membaca file...</p>}
      {preview.isError && <AdminNotice notice={{ tone: 'error', text: errorText(preview.error, 'Pratinjau gagal dimuat.') }} />}
      {importing.isError && <AdminNotice notice={{ tone: 'error', text: errorText(importing.error, 'Impor gagal. Coba lagi.') }} />}
      {importing.data && (
        <>
          <AdminNotice
            notice={{
              tone: 'success',
              text: `${importing.data.importedCount} transaksi diimpor, ${importing.data.skippedCount} dilewati karena sudah ada.`,
            }}
          />
          {importing.data.aiSync && (
            <AdminNotice
              notice={{
                tone: importing.data.aiSync.synced ? 'success' : 'error',
                text: `Sinkronisasi AI: ${importing.data.aiSync.message}`,
              }}
            />
          )}
          <RowErrors errors={importing.data.errors} />
        </>
      )}

      {result && file && (
        <section aria-label="Pratinjau transaksi" className="flex flex-col gap-4 border-t border-line pt-5">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure label="Transaksi baru" value={result.summary.newOrders} className="bg-success-soft text-primary-hover" />
            <Figure label="Sudah ada" value={result.summary.duplicateOrders} className="bg-neutral-soft text-neutral" />
            <Figure label="Baris error" value={result.summary.errorCount} className="bg-danger-soft text-danger-strong" />
            <Figure label="Total nilai" value={formatRupiah(result.summary.totalAmount)} className="bg-warning-soft text-warning" />
          </dl>
          <RowErrors errors={result.errors} />
          {result.sampleOrders.length > 0 && (
            <div className="max-h-80 overflow-auto rounded-control border border-line">
              <table className="w-full min-w-[480px] text-left text-sm">
                <caption className="p-2 text-left text-xs text-muted">
                  Contoh {result.sampleOrders.length} dari {result.summary.totalOrders} transaksi
                </caption>
                <thead className="bg-cream text-xs font-bold text-muted">
                  <tr>
                    <th className="p-3">Referensi</th>
                    <th className="p-3">Waktu (WIB)</th>
                    <th className="p-3">Item</th>
                    <th className="p-3">Total</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {result.sampleOrders.map((order) => (
                    <tr key={order.externalRef}>
                      <td className="p-3 font-mono font-bold text-ink">{order.externalRef}</td>
                      <td className="p-3 whitespace-nowrap">{dateTime.format(new Date(order.occurredAt))}</td>
                      <td className="p-3">{order.itemCount}</td>
                      <td className="p-3 font-bold">{formatRupiah(order.total)}</td>
                      <td className="p-3">
                        <Badge tone={order.isDuplicate ? 'neutral' : 'success'}>{order.isDuplicate ? 'Sudah ada' : 'Baru'}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={cancel} disabled={importing.isPending}>
              Batal
            </Button>
            <Button onClick={() => importing.mutate(file)} disabled={result.summary.newOrders === 0} loading={importing.isPending}>
              Impor {result.summary.newOrders} Transaksi
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
