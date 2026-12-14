'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatRupiah } from 'shared';
import { Badge, Button, Card, type BadgeTone } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { todayWib } from '@/lib/cashier-board';
import { staffFetch } from '@/lib/staff-api';
import { AdminNotice, type Notice } from './admin-notice';
import { ConfirmSheet } from './confirm-sheet';
import { DAY_LABELS, PromoFormSheet, type AdminPromo } from './promo-form-sheet';

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

const dateFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const formatDate = (iso: string) => dateFormat.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

/** Status yang dirasakan pelanggan: sakelar aktif saja belum tentu berarti promo sedang berjalan. */
function promoStatus(promo: AdminPromo, today: string): { label: string; tone: BadgeTone } {
  if (!promo.isActive) return { label: 'Nonaktif', tone: 'neutral' };
  if (promo.endsOn.slice(0, 10) < today) return { label: 'Berakhir', tone: 'neutral' };
  if (promo.maxQuantity !== null && promo.usedQuantity >= promo.maxQuantity) return { label: 'Kuota habis', tone: 'warning' };
  if (promo.startsOn.slice(0, 10) > today) return { label: 'Terjadwal', tone: 'info' };
  return { label: 'Aktif', tone: 'primary' };
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

/** Kelola promo (FR-020). */
export function PromosAdmin() {
  const queryClient = useQueryClient();
  const promosQuery = useQuery({ queryKey: ['promos'], queryFn: () => staffFetch<AdminPromo[]>('/promos') });
  /** undefined = form tertutup, null = promo baru. */
  const [editing, setEditing] = useState<AdminPromo | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<AdminPromo | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const reload = () => void queryClient.invalidateQueries({ queryKey: ['promos'] });

  const toggle = useMutation({
    mutationFn: (promo: AdminPromo) => staffFetch(`/promos/${promo.id}/toggle`, { method: 'PATCH' }),
    onSuccess: (_, promo) => {
      setNotice({ tone: 'success', text: `${promo.title} ${promo.isActive ? 'dinonaktifkan' : 'diaktifkan'}.` });
      reload();
    },
    onError: (error) => setNotice({ tone: 'error', text: errorText(error, 'Status promo gagal diubah. Coba lagi.') }),
  });

  const remove = useMutation({
    mutationFn: (promo: AdminPromo) => staffFetch(`/promos/${promo.id}`, { method: 'DELETE' }),
    onSuccess: (_, promo) => {
      setDeleting(null);
      setNotice({ tone: 'success', text: `Promo ${promo.title} dihapus.` });
      reload();
    },
  });

  const promos = promosQuery.data ?? [];
  const today = todayWib();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-extrabold text-ink">Manajemen Diskon &amp; Promo</h2>
          <p className="text-sm font-semibold text-muted">Potongan harga diterapkan otomatis saat pelanggan checkout dari meja.</p>
        </div>
        <Button onClick={() => setEditing(null)}>+ Buat Promo Baru</Button>
      </div>

      {notice && <AdminNotice notice={notice} />}

      {promosQuery.isError && (
        <div className="flex flex-col items-start gap-2">
          <AdminNotice notice={{ tone: 'error', text: errorText(promosQuery.error, 'Daftar promo belum bisa dimuat.') }} />
          <Button variant="secondary" onClick={() => void promosQuery.refetch()}>
            Coba lagi
          </Button>
        </div>
      )}

      {promosQuery.isPending ? (
        <p className="font-semibold text-muted">Memuat daftar promo...</p>
      ) : promosQuery.data && promos.length === 0 ? (
        <p className="font-semibold text-muted">Belum ada promo. Buat promo pertama lewat tombol di atas.</p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {promos.map((p) => {
          const status = promoStatus(p, today);
          return (
            <Card key={p.id} role="article" aria-label={p.title} className="flex flex-col justify-between gap-4">
              <div className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-extrabold break-words text-ink">{p.title}</h3>
                  <Badge tone={status.tone}>{status.label}</Badge>
                </div>
                {p.description && <p className="text-xs leading-relaxed text-muted">{p.description}</p>}
                <div className="mt-2 flex flex-col gap-1 rounded-control bg-cream/40 p-2.5 text-xs font-semibold text-ink">
                  <Row
                    label="Potongan"
                    value={p.discountType === 'PERCENT' ? `${p.discountValue}%` : `${formatRupiah(p.discountValue)} / porsi`}
                  />
                  <Row label="Min. belanja" value={formatRupiah(p.minPurchase)} />
                  <Row label="Periode" value={`${formatDate(p.startsOn)} – ${formatDate(p.endsOn)}`} />
                  <Row
                    label="Hari"
                    value={p.activeDays.length ? p.activeDays.map((d) => DAY_LABELS[d - 1]).join(', ') : 'Setiap hari'}
                  />
                  <Row label="Menu" value={p.itemCount ? `${p.itemCount} menu` : 'Semua menu'} />
                  <Row
                    label="Kuota terpakai"
                    value={p.maxQuantity !== null ? `${p.usedQuantity} / ${p.maxQuantity}` : `${p.usedQuantity} (tanpa batas)`}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <Button variant="secondary" onClick={() => setEditing(p)}>
                  Ubah
                </Button>
                <Button variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(p)}>
                  {p.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                </Button>
                <Button variant="danger-ghost" className="ml-auto" aria-label={`Hapus ${p.title}`} onClick={() => setDeleting(p)}>
                  Hapus
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {editing !== undefined && (
        <PromoFormSheet
          promo={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(title) => {
            setEditing(undefined);
            setNotice({ tone: 'success', text: `Promo ${title} disimpan.` });
            reload();
          }}
        />
      )}
      <ConfirmSheet
        open={deleting !== null}
        title={`Hapus promo ${deleting?.title ?? ''}?`}
        confirmLabel="Hapus Promo"
        busy={remove.isPending}
        error={remove.isError ? errorText(remove.error, 'Gagal menghapus promo.') : null}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
      >
        <p className="text-sm">Promo yang dihapus tidak bisa dikembalikan. Untuk menghentikannya sementara, pakai Nonaktifkan.</p>
      </ConfirmSheet>
    </div>
  );
}
