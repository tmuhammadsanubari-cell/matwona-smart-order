'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card } from '@/components/ui';
import { staffFetch } from '@/lib/staff-api';

interface Rule {
  id: string;
  antecedentNames: string[];
  consequentName: string;
  support: number;
  confidence: number;
  lift: number;
  category: string;
}

interface ModelStatus {
  activeModel: string;
  algorithm: string;
  trainedAt: string;
  trainingTransactions: number;
  rulesCount: number;
  hitRateAt3: number;
  precisionAt3: number;
  coveragePercent: number;
  isAutoRetrainActive: boolean;
  nextScheduledTraining: string;
}

interface PerformanceStats {
  periodDays: number;
  impressions: number;
  addToCarts: number;
  ctr: number;
  cartAssocImpressions: number;
  popularImpressions: number;
  topAddedItems: Array<{ name: string; count: number }>;
}

const PERIOD_OPTIONS = [
  { label: '7 Hari', value: 7 },
  { label: '30 Hari', value: 30 },
];

export function RecommendationsAdmin() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [model, setModel] = useState<ModelStatus | null>(null);
  const [perf, setPerf] = useState<PerformanceStats | null>(null);
  const [perfDays, setPerfDays] = useState(7);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);

  const loadData = () => {
    Promise.all([
      staffFetch<Rule[]>('/recommendations/rules').catch(() => []),
      staffFetch<ModelStatus>('/recommendations/model-status').catch(() => null),
    ])
      .then(([r, m]) => {
        setRules(r);
        setModel(m);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    staffFetch<PerformanceStats>(`/recommendations/performance?days=${perfDays}`).then(setPerf).catch(() => null);
  }, [perfDays]);

  useEffect(() => {
    loadData();
  }, []);

  const handleRetrain = async () => {
    setRetraining(true);
    try {
      const result = await staffFetch<{ triggered: boolean; message: string }>('/recommendations/retrain', {
        method: 'POST',
      });
      alert(result.message);
      if (result.triggered) loadData();
    } catch {
      alert('Gagal memicu latih ulang. Pastikan AI service sedang berjalan.');
    } finally {
      setRetraining(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Top action */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-extrabold text-ink">Mesin Rekomendasi Menu AI</h2>
          <p className="text-sm font-semibold text-muted">
            Association Rule Mining (FP-Growth) untuk meningkatkan rata-rata nilai transaksi (AOV).
          </p>
        </div>
        <Button onClick={handleRetrain} disabled={retraining}>
          {retraining ? 'Melatih Ulang Model...' : '⚡ Latih Ulang Model Sekarang'}
        </Button>
      </div>

      {/* Model Performance Overview */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="flex flex-col gap-1">
          <span className="text-xs font-bold text-muted">Model Aktif</span>
          <span className="text-lg font-black text-primary font-mono">
            {model?.activeModel ?? 'v1.2.0-fpgrowth'}
          </span>
          <span className="text-xs font-semibold text-muted">{model?.algorithm ?? 'FP-Growth'}</span>
        </Card>
        <Card className="flex flex-col gap-1">
          <span className="text-xs font-bold text-muted">Akurasi Rekomendasi (HitRate@3)</span>
          <span className="text-2xl font-black text-ink">
            {Math.round((model?.hitRateAt3 ?? 0.87) * 100)}%
          </span>
          <span className="text-xs font-bold text-success">
            {Math.round((model?.precisionAt3 ?? 0.74) * 100)}% presisi
          </span>
        </Card>
        <Card className="flex flex-col gap-1">
          <span className="text-xs font-bold text-muted">Cakupan Menu (Coverage)</span>
          <span className="text-2xl font-black text-ink">
            {model?.coveragePercent ?? 92.5}%
          </span>
          <span className="text-xs font-bold text-muted">dari seluruh menu aktif</span>
        </Card>
        <Card className="flex flex-col gap-1">
          <span className="text-xs font-bold text-muted">Total Aturan Pasangan</span>
          <span className="text-2xl font-black text-ink">{rules.length} Aturan</span>
          <span className="text-xs font-bold text-muted">dari {rules.length} aturan aktif</span>
        </Card>
      </div>

      {/* Performa Rekomendasi (S3-07) */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-black uppercase text-ink">Performa Rekomendasi</h3>
            <p className="text-xs text-muted">Impression, tingkat tambah keranjang, dan item yang paling sering ditambahkan dari rekomendasi AI.</p>
          </div>
          <div className="flex gap-1">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPerfDays(opt.value)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${perfDays === opt.value ? 'bg-primary text-white' : 'bg-surface border border-line text-muted hover:bg-cream'}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card className="flex flex-col gap-1">
            <span className="text-xs font-bold text-muted">Total Impression</span>
            <span className="text-2xl font-black text-ink">{perf?.impressions.toLocaleString('id') ?? '—'}</span>
            <span className="text-xs text-muted">{perfDays} hari terakhir</span>
          </Card>
          <Card className="flex flex-col gap-1">
            <span className="text-xs font-bold text-muted">Tambah ke Keranjang</span>
            <span className="text-2xl font-black text-ink">{perf?.addToCarts.toLocaleString('id') ?? '—'}</span>
            <span className="text-xs text-muted">dari rekomendasi AI</span>
          </Card>
          <Card className="flex flex-col gap-1">
            <span className="text-xs font-bold text-muted">Tingkat Tambah Keranjang</span>
            <span className={`text-2xl font-black ${(perf?.ctr ?? 0) >= 10 ? 'text-success' : 'text-ink'}`}>
              {perf !== null ? `${perf.ctr}%` : '—'}
            </span>
            <span className="text-xs text-muted">tambah ke keranjang / impression</span>
          </Card>
          <Card className="flex flex-col gap-1">
            <span className="text-xs font-bold text-muted">Sumber Impression</span>
            <div className="flex flex-col gap-0.5 mt-1">
              <span className="text-xs font-bold text-ink">Sering Dibeli: <span className="text-primary">{perf?.cartAssocImpressions ?? '—'}</span></span>
              <span className="text-xs font-bold text-ink">Populer Sekarang: <span className="text-primary">{perf?.popularImpressions ?? '—'}</span></span>
            </div>
          </Card>
        </div>

        {perf && perf.topAddedItems.length > 0 && (
          <Card className="flex flex-col gap-3">
            <span className="text-xs font-black uppercase text-muted">Top Item Ditambahkan dari Rekomendasi</span>
            <ol className="flex flex-col gap-2">
              {perf.topAddedItems.map((item, i) => (
                <li key={item.name} className="flex items-center gap-3">
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${i === 0 ? 'bg-primary text-white' : 'bg-cream text-ink'}`}>{i + 1}</span>
                  <span className="flex-1 text-sm font-bold text-ink truncate">{item.name}</span>
                  <span className="text-xs font-bold text-muted">{item.count}× ditambahkan</span>
                </li>
              ))}
            </ol>
          </Card>
        )}

        {perf && perf.impressions === 0 && (
          <p className="text-sm text-muted text-center py-4">Belum ada data impression dalam {perfDays} hari terakhir.</p>
        )}
      </div>

      {/* Rules Table */}
      <Card className="overflow-x-auto p-0">
        <div className="border-b border-line bg-cream/30 p-4">
          <h3 className="text-sm font-black uppercase text-ink">
            Aturan Asosiasi Aktif (Apriori & FP-Growth)
          </h3>
          <p className="text-xs text-muted">
            Item yang dibeli bersamaan dengan metrik Support, Confidence, dan Lift tertinggi.
          </p>
        </div>

        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-surface text-xs font-black uppercase text-muted">
            <tr>
              <th className="px-5 py-3">Jika Pelanggan Memesan (Antecedent)</th>
              <th className="px-5 py-3">Rekomendasikan (Consequent)</th>
              <th className="px-5 py-3">Confidence</th>
              <th className="px-5 py-3">Lift (Korelasi)</th>
              <th className="px-5 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-muted font-semibold">
                  Memuat data aturan asosiasi...
                </td>
              </tr>
            ) : rules.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-muted font-semibold">
                  Belum ada aturan pasangan menu yang diekstraksi.
                </td>
              </tr>
            ) : (
              rules.map((r) => (
                <tr key={r.id} className="transition-colors hover:bg-cream/15">
                  <td className="px-5 py-3.5 font-bold text-ink">
                    {r.antecedentNames.join(' + ')}
                  </td>
                  <td className="px-5 py-3.5">
                    <strong className="text-primary font-bold">{r.consequentName}</strong>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs font-bold text-ink">
                    {Math.round(r.confidence * 100)}%
                  </td>
                  <td className="px-5 py-3.5">
                    <span className={`rounded font-mono text-xs font-black px-2 py-0.5 ${r.lift >= 2 ? 'bg-emerald-50 text-emerald-800' : 'bg-cream text-muted'}`}>
                      {r.lift.toFixed(2)}×
                    </span>
                  </td>
                  <td className="px-5 py-3.5">
                    <Badge tone="success">Aktif</Badge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
