'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { createPromoSchema, formatRupiah } from 'shared';
import type { MenuItemDto } from 'shared';
import { BottomSheet, Button, cx, Input, Textarea } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { shiftYmd, todayWib } from '@/lib/cashier-board';
import { staffFetch } from '@/lib/staff-api';
import { AdminNotice } from './admin-notice';

export interface AdminPromo {
  id: string;
  title: string;
  description: string | null;
  bannerUrl?: string | null;
  discountType: 'PERCENT' | 'NOMINAL';
  discountValue: number;
  minPurchase: number;
  maxQuantity: number | null;
  usedQuantity: number;
  activeDays: number[];
  /** ISO; hanya bagian tanggal yang berarti. */
  startsOn: string;
  endsOn: string;
  isActive: boolean;
  itemCount: number;
  menuItemIds?: string[];
}

/** Indeks 0 = Senin (nilai 1 di API) … 6 = Minggu (7). */
export const DAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const;

const SELECT =
  'min-h-12 w-full rounded-control border-[1.5px] border-line-strong bg-surface px-3.5 text-base text-ink focus:border-primary focus:outline-none';
const CHECK = 'size-5 shrink-0 accent-primary';

const toNumber = (text: string, empty: number) => (text.trim() === '' ? empty : Number(text));

export interface PromoFormSheetProps {
  /** null = promo baru. */
  promo: AdminPromo | null;
  onClose: () => void;
  onSaved: (title: string) => void;
}

/** Form tambah/ubah promo (FR-020): periode, hari aktif, menu terkait, kuota porsi, banner. */
export function PromoFormSheet({ promo, onClose, onSaved }: PromoFormSheetProps) {
  const [title, setTitle] = useState(promo?.title ?? '');
  const [description, setDescription] = useState(promo?.description ?? '');
  const [bannerUrl, setBannerUrl] = useState(promo?.bannerUrl ?? '');
  const [discountType, setDiscountType] = useState<'PERCENT' | 'NOMINAL'>(promo?.discountType ?? 'NOMINAL');
  const [discountValue, setDiscountValue] = useState(String(promo?.discountValue ?? ''));
  const [minPurchase, setMinPurchase] = useState(String(promo?.minPurchase ?? ''));
  const [maxQuantity, setMaxQuantity] = useState(String(promo?.maxQuantity ?? ''));
  const [startsOn, setStartsOn] = useState(() => promo?.startsOn.slice(0, 10) ?? todayWib());
  const [endsOn, setEndsOn] = useState(() => promo?.endsOn.slice(0, 10) ?? shiftYmd(todayWib(), 30));
  const [activeDays, setActiveDays] = useState<number[]>(promo?.activeDays ?? []);
  // Daftar kosong di server berarti "semua menu", jadi pilihannya dibuat eksplisit.
  const [scope, setScope] = useState<'all' | 'some'>(promo?.menuItemIds?.length ? 'some' : 'all');
  const [selectedIds, setSelectedIds] = useState<string[]>(promo?.menuItemIds ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const menuQuery = useQuery({
    queryKey: ['promo-menu-options'],
    queryFn: () => staffFetch<MenuItemDto[]>('/menu-items?archived=false'),
  });
  const menuItems = menuQuery.data ?? [];

  const save = useMutation({
    mutationFn: (payload: object) =>
      staffFetch(promo ? `/promos/${promo.id}` : '/promos', { method: promo ? 'PUT' : 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => onSaved(title.trim()),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Menu yang sudah diarsipkan ditolak server, jadi tidak ikut dikirim.
    const menuItemIds = scope === 'all' ? [] : selectedIds.filter((id) => menuItems.some((m) => m.id === id));
    const payload = {
      title: title.trim(),
      description: description.trim() || null,
      bannerUrl: bannerUrl.trim() || null,
      discountType,
      discountValue: toNumber(discountValue, Number.NaN),
      minPurchase: toNumber(minPurchase, 0),
      maxQuantity: maxQuantity.trim() === '' ? null : Number(maxQuantity),
      activeDays: [...activeDays].sort((a, b) => a - b),
      startsOn,
      endsOn,
      menuItemIds,
    };
    const parsed = createPromoSchema.safeParse(payload);
    const next: Record<string, string> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
    }
    if (scope === 'some' && menuItemIds.length === 0) {
      next.menuItemIds = menuQuery.data ? 'Pilih minimal satu menu, atau pilih "Semua menu".' : 'Daftar menu belum dimuat.';
    }
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate(payload);
  };

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={promo ? 'Ubah Promo' : 'Buat Promo Baru'}
      footer={
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form="promo-form" fullWidth loading={save.isPending}>
            Simpan Promo
          </Button>
        </div>
      }
    >
      <form id="promo-form" onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Input
          label="Judul Promo"
          placeholder="Contoh: Paket Hemat Siang"
          maxLength={80}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={errors.title}
        />
        <Textarea
          label="Deskripsi (opsional)"
          rows={2}
          maxLength={300}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={errors.description}
        />
        <Input
          label="URL Banner (opsional)"
          type="url"
          placeholder="https://…"
          hint="Gambar promo di landing page. Harus tautan HTTPS."
          value={bannerUrl}
          onChange={(e) => setBannerUrl(e.target.value)}
          error={errors.bannerUrl}
        />

        <label className="flex flex-col gap-1.5 text-sm font-bold text-ink">
          Tipe Potongan
          <select value={discountType} onChange={(e) => setDiscountType(e.target.value as 'PERCENT' | 'NOMINAL')} className={SELECT}>
            <option value="NOMINAL">Nominal (Rp per porsi)</option>
            <option value="PERCENT">Persentase (%)</option>
          </select>
        </label>
        <Input
          label={discountType === 'PERCENT' ? 'Besar Potongan (%)' : 'Besar Potongan (Rp)'}
          type="number"
          inputMode="numeric"
          min={1}
          value={discountValue}
          onChange={(e) => setDiscountValue(e.target.value)}
          error={errors.discountValue}
        />
        <Input
          label="Minimal Belanja (Rp)"
          type="number"
          inputMode="numeric"
          min={0}
          placeholder="0"
          value={minPurchase}
          onChange={(e) => setMinPurchase(e.target.value)}
          error={errors.minPurchase}
        />
        <Input
          label="Kuota Porsi (opsional)"
          type="number"
          inputMode="numeric"
          min={1}
          placeholder="Kosongkan untuk tanpa batas"
          value={maxQuantity}
          onChange={(e) => setMaxQuantity(e.target.value)}
          error={errors.maxQuantity}
        />

        <div className="grid grid-cols-2 gap-3">
          <Input label="Mulai" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} error={errors.startsOn} />
          <Input label="Selesai" type="date" min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} error={errors.endsOn} />
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-bold text-ink">Hari Aktif</legend>
          <div className="grid grid-cols-4 gap-2">
            {DAY_LABELS.map((label, index) => (
              <label
                key={label}
                className={cx(
                  'flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-control border-[1.5px] text-sm font-bold',
                  activeDays.includes(index + 1) ? 'border-primary bg-primary-soft text-primary' : 'border-line-strong text-ink',
                )}
              >
                <input
                  type="checkbox"
                  className={CHECK}
                  checked={activeDays.includes(index + 1)}
                  onChange={() => setActiveDays((days) => toggle(days, index + 1))}
                />
                {label}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted">Tidak memilih hari berarti berlaku setiap hari.</p>
        </fieldset>

        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-bold text-ink">Berlaku Untuk</legend>
          <div className="flex flex-wrap gap-x-5">
            {(['all', 'some'] as const).map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                <input type="radio" name="scope" className={CHECK} checked={scope === value} onChange={() => setScope(value)} />
                {value === 'all' ? 'Semua menu' : 'Menu tertentu'}
              </label>
            ))}
          </div>
          {scope === 'some' &&
            (menuQuery.isPending ? (
              <p className="text-sm text-muted">Memuat daftar menu...</p>
            ) : menuQuery.isError ? (
              <div className="flex flex-col items-start gap-2">
                <AdminNotice notice={{ tone: 'error', text: 'Daftar menu belum bisa dimuat.' }} />
                <Button type="button" variant="secondary" onClick={() => void menuQuery.refetch()}>
                  Coba lagi
                </Button>
              </div>
            ) : (
              <div className="max-h-56 divide-y divide-line overflow-y-auto rounded-card border border-line">
                {menuItems.map((item) => (
                  <label key={item.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm text-ink">
                    <input
                      type="checkbox"
                      className={CHECK}
                      checked={selectedIds.includes(item.id)}
                      onChange={() => setSelectedIds((ids) => toggle(ids, item.id))}
                    />
                    <span className="min-w-0 flex-1 font-semibold">{item.name}</span>
                    <span className="shrink-0 text-xs text-muted">{formatRupiah(item.price)}</span>
                  </label>
                ))}
              </div>
            ))}
          {errors.menuItemIds && (
            <p role="alert" className="text-xs font-semibold text-danger">
              {errors.menuItemIds}
            </p>
          )}
        </fieldset>

        {save.isError && (
          <AdminNotice
            notice={{ tone: 'error', text: save.error instanceof ApiClientError ? save.error.message : 'Gagal menyimpan promo.' }}
          />
        )}
      </form>
    </BottomSheet>
  );
}
