'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import type {
  RecommendationPerformanceResult,
  RecommendationSyncResultDto,
  RecommendationSyncStatusDto,
} from 'shared';
import { Badge, Button, Card, cx } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { shiftYmd, todayWib } from '@/lib/cashier-board';
import { staffFetch } from '@/lib/staff-api';
import { formatNumber, formatPercent, StatTile } from './analytics-charts';
import { Section } from './analytics-section';
import { AdminNotice, type Notice } from './admin-notice';

interface Rule {
  id: string;
  antecedentNames: string[];
  consequentName: string;
  support: number;
  confidence: number;
  lift: number;
}

interface ModelStatus {
  activeModel: string;
  algorithm: string;
  trainedAt: string | null;
  trainingTransactions: number;
  rulesCount: number;
  hitRateAt3: number;
  precisionAt3: number;
  coveragePercent: number;
}

interface SourceStats {
  cartAssocImpressions: number;
  popularImpressions: number;
  topAddedItems: Array<{ name: string; count: number }>;
}

const PERIODS = [7, 30] as const;

const trainedAtFormat = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** Rekomendasi AI: sinkronisasi dataset, status model, aturan asosiasi, dan performa (FR-019, FR-022, PRD 2.2.11). */
export function RecommendationsAdmin() {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(7);
  const [notice, setNotice] = useState<Notice | null>(null);
  const today = todayWib();
  const range = new URLSearchParams({ from: shiftYmd(today, 1 - days), to: today }).toString();

  const syncStatus = useQuery({
    queryKey: ['reco', 'sync-status'],
    queryFn: () => staffFetch<RecommendationSyncStatusDto>('/recommendations/sync-status'),
  });
  const rules = useQuery({ queryKey: ['reco', 'rules'], queryFn: () => staffFetch<Rule[]>('/recommendations/rules') });
  const model = useQuery({ queryKey: ['reco', 'model'], queryFn: () => staffFetch<ModelStatus>('/recommendations/model-status') });
  const performance = useQuery({
    queryKey: ['reco', 'performance', range],
    queryFn: () => staffFetch<RecommendationPerformanceResult>(`/analytics/recommendation-performance?${range}`),
  });
  const sources = useQuery({
    queryKey: ['reco', 'sources', days],
    queryFn: () => staffFetch<SourceStats>(`/recommendations/performance?days=${days}`),
  });

  const syncMutation = useMutation({
    mutationFn: () => staffFetch<RecommendationSyncResultDto>('/recommendations/sync', { method: 'POST' }),
    onMutate: () => setNotice(null),
    onSuccess: (result) => {
      setNotice({ tone: result.synced ? 'success' : 'error', text: result.message });
      if (result.synced) void queryClient.invalidateQueries({ queryKey: ['reco'] });
    },
    onError: (error) =>
      setNotice({ tone: 'error', text: error instanceof ApiClientError ? error.message : 'Gagal menyinkronkan data AI.' }),
  });

  const retrain = useMutation({
    mutationFn: () => staffFetch<{ triggered: boolean; message: string }>('/recommendations/retrain', { method: 'POST' }),
    onMutate: () => setNotice(null),
    onSuccess: (result) => {
      setNotice({ tone: result.triggered ? 'success' : 'error', text: result.message });
      if (result.triggered) void queryClient.invalidateQueries({ queryKey: ['reco'] });
    },
    onError: (error) =>
      setNotice({ tone: 'error', text: error instanceof ApiClientError ? error.message : 'Gagal memicu latih ulang model.' }),
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-extrabold text-ink">Mesin Rekomendasi Menu AI</h2>
          <p className="text-sm font-semibold text-muted">
            Sinkronisasi transaksi (pesanan digital &amp; impor Olsera) ke Association Rule Mining (FP-Growth).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => syncMutation.mutate()}
            loading={syncMutation.isPending}
          >
            Sinkronkan Data AI
          </Button>
          <Button onClick={() => retrain.mutate()} loading={retrain.isPending}>
            Latih Ulang Model Sekarang
          </Button>
        </div>
      </div>

      {notice && <AdminNotice notice={notice} />}

      {syncStatus.data && (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-ink">Status Sinkronisasi Data AI</h3>
              <p className="text-xs text-muted">
                Jendela data {syncStatus.data.windowDays} hari terakhir · otomatis disinkronkan saat impor riwayat Olsera dan jadwal harian 03:00 WIB.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={syncStatus.data.recoOnline ? 'success' : 'danger'}>
                {syncStatus.data.recoOnline ? 'Layanan AI Online' : 'Layanan AI Offline'}
              </Badge>
              <Badge tone={syncStatus.data.needsSync ? 'warning' : 'primary'}>
                {syncStatus.data.needsSync
                  ? `${formatNumber(syncStatus.data.unsyncedOrders)} transaksi belum disinkronkan`
                  : 'Data Tersinkron'}
              </Badge>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <StatTile
              label="Total transaksi lunas"
              value={formatNumber(syncStatus.data.totalPaidOrders)}
              note={`Digital ${formatNumber(syncStatus.data.digitalOrders)} · Olsera ${formatNumber(syncStatus.data.olseraImportOrders)}`}
            />
            <StatTile
              label="Keranjang latih (≥2 menu)"
              value={`${formatNumber(syncStatus.data.multiItemBaskets)} / ${syncStatus.data.minBasketsRequired}`}
              note={syncStatus.data.readyForFpGrowth ? 'Siap latih FP-Growth' : 'Belum cukup untuk FP-Growth'}
            />
            <StatTile
              label="Menu aktif terdaftar"
              value={formatNumber(syncStatus.data.activeMenuItems)}
              note={
                syncStatus.data.archivedOrderItemsCount > 0
                  ? `${formatNumber(syncStatus.data.archivedOrderItemsCount)} baris item terarsip diabaikan`
                  : 'Semua item transaksi cocok menu aktif'
              }
            />
            <StatTile
              label="Transaksi baru"
              value={formatNumber(syncStatus.data.unsyncedOrders)}
              note={syncStatus.data.needsSync ? 'Tekan Sinkronkan Data AI' : 'Sudah masuk model terakhir'}
            />
          </div>

          {!syncStatus.data.readyForFpGrowth && (
            <p className="text-xs text-muted">
              Belum cukup transaksi multi-item untuk FP-Growth (butuh minimal {syncStatus.data.minBasketsRequired} pesanan lunas dengan ≥2 menu aktif). Anda bisa{' '}
              <Link href="/admin/sync" className="font-bold text-primary underline">
                mengimpor riwayat transaksi Olsera
              </Link>{' '}
              agar model AI langsung terisi dan tersinkron otomatis.
            </p>
          )}
        </Card>
      )}

      <Section title="Model Aktif" query={model} isEmpty={() => false}>
        {(m) => (
          <>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <StatTile wide label="Versi model" value={m.activeModel} note={m.algorithm} />
              <StatTile label="HitRate@3" value={formatPercent(m.hitRateAt3 * 100)} note={`Precision@3 ${formatPercent(m.precisionAt3 * 100)}`} />
              <StatTile label="Cakupan menu" value={formatPercent(m.coveragePercent)} />
              <StatTile wide label="Jumlah aturan" value={formatNumber(m.rulesCount)} note={`${formatNumber(m.trainingTransactions)} transaksi latih`} />
            </div>
            <p className="text-xs text-muted">
              {m.trainedAt
                ? `Terakhir dilatih ${trainedAtFormat.format(new Date(m.trainedAt))} WIB.`
                : 'Model belum pernah dilatih. Impor riwayat transaksi atau tekan Sinkronkan Data AI.'}
            </p>
          </>
        )}
      </Section>

      <Section
        title="Performa Rekomendasi"
        description={`${days} hari terakhir, pesanan digital.`}
        query={performance}
        isEmpty={(d) => d.impressions === 0 && d.totalDigitalOrders === 0}
        actions={
          <div role="group" aria-label="Periode" className="flex gap-1">
            {PERIODS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={days === value}
                onClick={() => setDays(value)}
                className={cx(
                  'min-h-11 rounded-control px-3 text-sm font-bold',
                  days === value ? 'bg-primary text-primary-foreground' : 'border border-line bg-surface text-muted',
                )}
              >
                {value} Hari
              </button>
            ))}
          </div>
        }
      >
        {(d) => (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <StatTile label="Impresi" value={formatNumber(d.impressions)} />
            <StatTile label="CTR" value={formatPercent(d.ctrPercent)} note={`${formatNumber(d.clicks)} klik`} />
            <StatTile
              label="Rasio tambah keranjang"
              value={formatPercent(d.addToCartRatePercent)}
              note={`${formatNumber(d.addToCarts)} kali ditambahkan`}
            />
            <StatTile
              label="Attach rate"
              value={formatPercent(d.attachRatePercent)}
              note={`${formatNumber(d.ordersWithRecommendation)} dari ${formatNumber(d.totalDigitalOrders)} pesanan`}
            />
          </div>
        )}
      </Section>

      <Section
        title="Item dari Rekomendasi"
        description="Yang paling sering ditambahkan, dan asal impresinya."
        query={sources}
        isEmpty={(d) => d.topAddedItems.length === 0 && d.cartAssocImpressions + d.popularImpressions === 0}
      >
        {(d) => (
          <>
            <p className="text-sm text-ink">
              Impresi &quot;Sering dibeli bersama&quot;: <strong>{formatNumber(d.cartAssocImpressions)}</strong> · &quot;Populer
              sekarang&quot;: <strong>{formatNumber(d.popularImpressions)}</strong>
            </p>
            <ol className="flex flex-col gap-2">
              {d.topAddedItems.map((item, i) => (
                <li key={item.name} className="flex items-center gap-3 text-sm">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-cream text-xs font-extrabold text-ink">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-bold text-ink">{item.name}</span>
                  <span className="text-xs font-bold text-muted">{formatNumber(item.count)}× ditambahkan</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </Section>

      <Section
        title="Aturan Asosiasi"
        description="Support, confidence, dan lift tiap pasangan menu aktif."
        query={rules}
        isEmpty={(d) => d.length === 0}
      >
        {(d) => (
          <Card padding="none" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs font-black text-muted uppercase">
                <tr>
                  <th className="px-4 py-3">Jika memesan</th>
                  <th className="px-4 py-3">Rekomendasikan</th>
                  <th className="px-4 py-3 text-right">Support</th>
                  <th className="px-4 py-3 text-right">Confidence</th>
                  <th className="px-4 py-3 text-right">Lift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-bold text-ink">{r.antecedentNames.join(' + ')}</td>
                    <td className="px-4 py-3 font-bold text-primary">{r.consequentName}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatPercent(r.support * 100)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatPercent(r.confidence * 100)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.lift.toFixed(2)}×</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </Section>
    </div>
  );
}
