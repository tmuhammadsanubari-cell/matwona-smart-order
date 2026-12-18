'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatRupiah } from 'shared';
import type {
  PosSyncRowError,
  RecommendationSyncResultDto,
  TransactionDuplicateStrategy,
  TransactionOverlapStatus,
  TransactionPreviewDto,
} from 'shared';
import { Badge, Button, cx } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { downloadStaffFile } from '@/lib/staff-download';
import { AdminNotice } from './admin-notice';
import { useRefreshSyncHistory, useTransactionCoverage } from './use-pos-sync';

interface ImportResult {
  importedCount: number;
  updatedCount?: number;
  skippedCount: number;
  dateRange?: { from: string | null; to: string | null };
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

const shortDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const monthFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  month: 'short',
  year: 'numeric',
});

function formatYmd(ymd: string | null | undefined): string {
  if (!ymd) return '—';
  const parsed = new Date(`${ymd}T00:00:00+07:00`);
  if (Number.isNaN(parsed.getTime())) return ymd;
  return shortDateFormatter.format(parsed);
}

function formatMonth(ym: string): string {
  const parsed = new Date(`${ym}-01T00:00:00+07:00`);
  if (Number.isNaN(parsed.getTime())) return ym;
  return monthFormatter.format(parsed);
}

function formatDateSpan(from: string | null | undefined, to: string | null | undefined): string {
  if (!from && !to) return '—';
  if (from && to && from !== to) return `${formatYmd(from)} – ${formatYmd(to)}`;
  return formatYmd(from ?? to);
}

const formOf = (file: File, duplicateStrategy?: TransactionDuplicateStrategy) => {
  const form = new FormData();
  form.append('file', file, file.name);
  if (duplicateStrategy) {
    form.append('duplicateStrategy', duplicateStrategy);
  }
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

function CoverageSummaryCard() {
  const coverage = useTransactionCoverage();

  if (coverage.isPending || coverage.isError || !coverage.data) {
    return null;
  }

  const data = coverage.data;
  return (
    <section aria-label="Cakupan data transaksi Olsera" className="flex flex-col gap-4 rounded-card border border-line bg-cream/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-ink">Data Olsera yang Sudah Tercatat (Akumulatif)</h3>
          <p className="text-xs text-muted">
            Setiap unggahan file baru akan menambah ke riwayat yang sudah ada — data lama tidak akan terhapus.
          </p>
        </div>
        <Badge tone={data.totalOlseraOrders > 0 ? 'success' : 'neutral'}>
          {data.totalOlseraOrders > 0 ? `${data.totalOlseraOrders.toLocaleString('id-ID')} transaksi` : 'Belum ada data Olsera'}
        </Badge>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-control border border-line bg-surface p-3">
          <dt className="text-xs font-bold text-muted">Periode Tercatat</dt>
          <dd className="mt-0.5 text-sm font-extrabold text-ink">{formatDateSpan(data.earliestDate, data.latestDate)}</dd>
        </div>
        <div className="rounded-control border border-line bg-surface p-3">
          <dt className="text-xs font-bold text-muted">Total Omzet Olsera</dt>
          <dd className="mt-0.5 text-sm font-extrabold text-primary">{formatRupiah(data.totalOlseraRevenue)}</dd>
        </div>
        <div className="rounded-control border border-line bg-surface p-3">
          <dt className="text-xs font-bold text-muted">Transaksi Smart Order (Digital)</dt>
          <dd className="mt-0.5 text-sm font-extrabold text-ink">{data.totalDigitalOrders.toLocaleString('id-ID')} pesanan lunas</dd>
        </div>
      </dl>

      {data.monthlyBreakdown.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-muted">Rekap per Bulan</span>
          <ul className="flex flex-wrap gap-2">
            {data.monthlyBreakdown.slice(0, 12).map((m) => (
              <li
                key={m.month}
                className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink"
              >
                <span className="font-extrabold">{formatMonth(m.month)}</span> · {m.orderCount.toLocaleString('id-ID')} trx ·{' '}
                <span className="text-primary">{formatRupiah(m.totalAmount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.recentUploads.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-bold text-muted">Unggahan Terakhir</span>
          <ul className="divide-y divide-line rounded-control border border-line bg-surface text-xs">
            {data.recentUploads.slice(0, 4).map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <span className="block font-mono font-bold break-all text-ink">{u.fileName ?? 'olsera_transactions.xlsx'}</span>
                  <span className="text-muted">
                    Periode: {formatDateSpan(u.dateFrom, u.dateTo)} · {dateTime.format(new Date(u.createdAt))} WIB · {u.userName}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="success">+{u.importedCount} baru</Badge>
                  {u.updatedCount > 0 && <Badge tone="warning">{u.updatedCount} diperbarui</Badge>}
                  {u.skippedCount > 0 && <Badge tone="neutral">{u.skippedCount} dilewati</Badge>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const OVERLAP_TITLE: Record<Exclude<TransactionOverlapStatus, 'ALL_NEW'>, string> = {
  ALL_DUPLICATE: 'Perhatian: Ini adalah Data Lama (Semua Sudah Tercatat)',
  PARTIAL_OVERLAP: 'Perhatian: Terdeteksi Data Lama yang Tumpang Tindih',
  OLDER_BACKFILL: 'Perhatian: File Berisi Data Periode Lebih Lama',
};

/** Impor riwayat penjualan Olsera (.xlsx / .csv) secara akumulatif untuk analitik & AI rekomendasi (FR-013, FR-017). */
export function TransactionImportPanel() {
  const queryClient = useQueryClient();
  const refreshHistory = useRefreshSyncHistory();
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [duplicateStrategy, setDuplicateStrategy] = useState<TransactionDuplicateStrategy>('skip');
  const [confirmedOldData, setConfirmedOldData] = useState(false);

  const preview = useMutation({
    mutationFn: (picked: File) =>
      staffFetch<TransactionPreviewDto>('/pos-sync/transactions/preview', { method: 'POST', body: formOf(picked) }),
    onSuccess: (data) => {
      setDuplicateStrategy('skip');
      setConfirmedOldData(false);
      if (data.overlapStatus === 'ALL_DUPLICATE') {
        setDuplicateStrategy('skip');
      }
    },
  });

  const importing = useMutation({
    mutationFn: ({ picked, strategy }: { picked: File; strategy: TransactionDuplicateStrategy }) =>
      staffFetch<ImportResult>('/pos-sync/transactions/import', {
        method: 'POST',
        body: formOf(picked, strategy),
      }),
    onSuccess: () => {
      setFile(null);
      setInputKey((k) => k + 1);
      setDuplicateStrategy('skip');
      setConfirmedOldData(false);
      preview.reset();
      refreshHistory();
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      void queryClient.invalidateQueries({ queryKey: ['reco'] });
    },
  });

  const cancel = () => {
    setFile(null);
    setInputKey((k) => k + 1);
    setDuplicateStrategy('skip');
    setConfirmedOldData(false);
    preview.reset();
    importing.reset();
  };

  const pick = (picked: File) => {
    importing.reset();
    setDuplicateStrategy('skip');
    setConfirmedOldData(false);
    setFile(picked);
    preview.mutate(picked);
  };

  const result = file ? preview.data : undefined;
  const overlapStatus: TransactionOverlapStatus =
    result?.overlapStatus ??
    (result && result.summary.duplicateOrders > 0
      ? result.summary.newOrders === 0
        ? 'ALL_DUPLICATE'
        : 'PARTIAL_OVERLAP'
      : 'ALL_NEW');
  const hasOldDataNotice = Boolean(result && (overlapStatus !== 'ALL_NEW' || result.overlapNotice));
  const requiresExplicitConfirm =
    overlapStatus === 'ALL_DUPLICATE' || overlapStatus === 'OLDER_BACKFILL' || duplicateStrategy === 'update';
  const actionableCount = result
    ? duplicateStrategy === 'update'
      ? result.summary.newOrders + result.summary.duplicateOrders
      : result.summary.newOrders
    : 0;
  const canImport = Boolean(result && actionableCount > 0 && (!requiresExplicitConfirm || confirmedOldData));

  const formatSuccessNotice = (res: ImportResult) => {
    const parts: string[] = [];
    parts.push(`${res.importedCount} transaksi diimpor`);
    if (res.updatedCount && res.updatedCount > 0) {
      parts.push(`${res.updatedCount} data lama diperbarui`);
    }
    if (res.skippedCount > 0 || !res.updatedCount) {
      parts.push(`${res.skippedCount} dilewati karena sudah ada`);
    }
    return `${parts.join(', ')}.`;
  };

  const importButtonLabel = (() => {
    if (!result) return 'Impor Transaksi';
    if (duplicateStrategy === 'update') {
      if (result.summary.newOrders > 0) {
        return `Tambah ${result.summary.newOrders} Baru & Perbarui ${result.summary.duplicateOrders} Lama`;
      }
      return `Perbarui ${result.summary.duplicateOrders} Transaksi Lama`;
    }
    return `Impor ${result.summary.newOrders} Transaksi`;
  })();

  return (
    <div className="flex flex-col gap-5">
      <CoverageSummaryCard />

      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted">
          Langsung unggah file ekspor Excel (<span className="font-mono font-bold text-ink">.xlsx</span>) dari Olsera
          (contoh: <em>Item Penjualan berdasarkan Tanggal</em>) atau file <span className="font-mono font-bold text-ink">.csv</span>.
          Data otomatis ditumpuk ke riwayat yang sudah ada dan langsung menyegarkan Analitik serta Rekomendasi AI.
        </p>
        <TemplateButton entity="transaction" label="Unduh Template Transaksi" />
      </div>

      <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
        File riwayat transaksi (.xlsx atau .csv)
        <input
          key={inputKey}
          type="file"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) pick(picked);
          }}
          className="min-h-11 w-full text-sm text-ink file:mr-3 file:min-h-11 file:rounded-control file:border-0 file:bg-primary-soft file:px-4 file:font-bold file:text-primary"
        />
      </label>

      {preview.isPending && <p className="text-sm text-muted">Membaca dan mencocokkan isi file Excel/CSV...</p>}
      {preview.isError && <AdminNotice notice={{ tone: 'error', text: errorText(preview.error, 'Pratinjau gagal dimuat.') }} />}
      {importing.isError && <AdminNotice notice={{ tone: 'error', text: errorText(importing.error, 'Impor gagal. Coba lagi.') }} />}
      {importing.data && (
        <>
          <AdminNotice
            notice={{
              tone: 'success',
              text: formatSuccessNotice(importing.data),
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
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-surface p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">{(result.fileFormat ?? (file.name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv')).toUpperCase()}</Badge>
              <span className="font-mono font-bold break-all text-ink">{result.fileName}</span>
            </div>
            {result.dateRange && (result.dateRange.from || result.dateRange.to) && (
              <span className="font-semibold text-muted">
                Periode file: <strong className="text-ink">{formatDateSpan(result.dateRange.from, result.dateRange.to)}</strong>
              </span>
            )}
          </div>

          {result.warnings && result.warnings.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-control bg-primary-soft/60 p-3 text-xs font-semibold text-primary-hover">
              {result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          {hasOldDataNotice && overlapStatus !== 'ALL_NEW' && (
            <div
              role="alert"
              aria-label="Notifikasi data lama"
              className="flex flex-col gap-3 rounded-card border-2 border-warning/40 bg-warning-soft p-4 text-sm text-warning"
            >
              <p className="font-extrabold">{OVERLAP_TITLE[overlapStatus]}</p>
              <p className="text-xs font-semibold leading-relaxed text-ink">
                {result.overlapNotice ??
                  `Ditemukan ${result.summary.duplicateOrders} transaksi yang sudah pernah tercatat sebelumnya.`}
              </p>

              {result.summary.duplicateOrders > 0 && (
                <fieldset className="flex flex-col gap-2 pt-1">
                  <legend className="text-xs font-extrabold text-ink">Pilih cara penanganan data lama:</legend>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-control border border-line bg-surface p-3 text-xs text-ink">
                    <input
                      type="radio"
                      name="olsera-duplicate-strategy"
                      value="skip"
                      checked={duplicateStrategy === 'skip'}
                      onChange={() => {
                        setDuplicateStrategy('skip');
                        setConfirmedOldData(false);
                      }}
                      className="mt-0.5 size-4 accent-primary"
                    />
                    <span>
                      <strong className="block font-extrabold">Tambahkan Data Baru Saja (Disarankan)</strong>
                      <span className="text-muted">
                        Hanya menambah {result.summary.newOrders} transaksi baru dan melewati {result.summary.duplicateOrders} transaksi yang sudah tercatat agar omzet tidak ganda.
                      </span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-control border border-line bg-surface p-3 text-xs text-ink">
                    <input
                      type="radio"
                      name="olsera-duplicate-strategy"
                      value="update"
                      checked={duplicateStrategy === 'update'}
                      onChange={() => {
                        setDuplicateStrategy('update');
                        setConfirmedOldData(false);
                      }}
                      className="mt-0.5 size-4 accent-primary"
                    />
                    <span>
                      <strong className="block font-extrabold">Tambahkan Baru &amp; Perbarui Data Lama</strong>
                      <span className="text-muted">
                        Menambah {result.summary.newOrders} transaksi baru serta memperbarui rincian {result.summary.duplicateOrders} transaksi lama yang cocok. Transaksi di luar file ini tidak terhapus.
                      </span>
                    </span>
                  </label>
                </fieldset>
              )}

              {requiresExplicitConfirm && actionableCount > 0 && (
                <label className="flex cursor-pointer items-center gap-2 rounded-control bg-surface/80 p-2.5 text-xs font-bold text-ink">
                  <input
                    type="checkbox"
                    checked={confirmedOldData}
                    onChange={(e) => setConfirmedOldData(e.target.checked)}
                    className="size-4 accent-primary"
                  />
                  <span>Ya, saya paham ini memuat data lama dan tetap ingin melanjutkan impor.</span>
                </label>
              )}
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure label="Transaksi baru" value={result.summary.newOrders} className="bg-success-soft text-primary-hover" />
            <Figure label="Sudah ada" value={result.summary.duplicateOrders} className="bg-neutral-soft text-neutral" />
            <Figure label="Baris error" value={result.summary.errorCount} className="bg-danger-soft text-danger-strong" />
            <Figure label="Total nilai" value={formatRupiah(result.summary.totalAmount)} className="bg-warning-soft text-warning" />
          </dl>

          {(result.summary.matchedActiveItems !== undefined || result.summary.unmatchedArchivedItems !== undefined) && (
            <p className="text-xs text-muted">
              Pencocokan item: <strong className="text-ink">{result.summary.matchedActiveItems ?? 0}</strong> baris terhubung ke menu katalog aktif
              {(result.summary.unmatchedArchivedItems ?? 0) > 0 && (
                <>
                  {' '}· <strong className="text-ink">{result.summary.unmatchedArchivedItems}</strong> baris non-menu/lama otomatis diarsipkan aman (tidak muncul di menu pelanggan)
                </>
              )}
              {(result.summary.skippedVoidRows ?? 0) > 0 && (
                <> · {result.summary.skippedVoidRows} baris batal/retur dilewati</>
              )}
              .
            </p>
          )}

          <RowErrors errors={result.errors} />

          {result.sampleOrders.length > 0 && (
            <div className="max-h-80 overflow-auto rounded-control border border-line">
              <table className="w-full min-w-[480px] text-left text-sm">
                <caption className="p-2 text-left text-xs text-muted">
                  Contoh {result.sampleOrders.length} dari {result.summary.totalOrders} transaksi ({result.summary.totalLines} baris item)
                </caption>
                <thead className="bg-cream text-xs font-bold text-muted">
                  <tr>
                    <th className="p-3">Referensi</th>
                    <th className="p-3">Waktu (WIB)</th>
                    <th className="p-3">Bayar</th>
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
                      <td className="p-3 text-xs font-bold text-muted">{order.paymentMethod === 'QRIS' ? 'QRIS' : 'Tunai/Kasir'}</td>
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
            <Button
              onClick={() => importing.mutate({ picked: file, strategy: duplicateStrategy })}
              disabled={!canImport}
              loading={importing.isPending}
            >
              {importButtonLabel}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
