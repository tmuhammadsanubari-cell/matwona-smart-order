'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { categorySchema, categoryUpdateSchema, DEFAULT_PRINTER_STATIONS } from 'shared';
import type { CategoryDto, CategoryInput, CategoryUpdateInput, OutletSettingsDto } from 'shared';
import { BottomSheet, Button, Input } from '@/components/ui';
import { staffFetch } from '@/lib/staff-api';

export interface CategoryFormSheetProps {
  /** null = kategori baru. */
  category: CategoryDto | null;
  busy: boolean;
  serverError: string | null;
  onClose: () => void;
  onCreate: (input: CategoryInput) => void;
  onUpdate: (input: CategoryUpdateInput) => void;
}

/**
 * Form tambah/ubah kategori (FR-010). Dirender ulang (key) setiap dibuka sehingga state awal
 * selalu dari data terbaru.
 */
export function CategoryFormSheet({ category, busy, serverError, onClose, onCreate, onUpdate }: CategoryFormSheetProps) {
  const [name, setName] = useState(category?.name ?? '');
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const [printerStation, setPrinterStation] = useState(category?.printerStation ?? 'kitchen');
  const [error, setError] = useState<string | undefined>();

  // Stasiun diatur owner di Pengaturan Outlet; daftar bawaan dipakai selama belum termuat.
  const settingsQuery = useQuery({
    queryKey: ['admin-outlet-settings'],
    queryFn: () => staffFetch<OutletSettingsDto>('/outlet/settings'),
    retry: false,
  });
  const configured = settingsQuery.data?.printerStations;
  const stations = (configured?.length ? configured : DEFAULT_PRINTER_STATIONS).map(({ id, name }) => ({ id, name }));
  if (!stations.some((s) => s.id === printerStation)) stations.push({ id: printerStation, name: 'Tidak ada di pengaturan' });

  const submit = () => {
    if (!category) {
      const parsed = categorySchema.safeParse({
        name,
        isActive,
        ...(printerStation !== 'kitchen' ? { printerStation } : {}),
      });
      if (!parsed.success) return setError(parsed.error.issues[0]?.message);
      return onCreate(parsed.data);
    }
    const changes = {
      ...(name.trim() !== category.name ? { name } : {}),
      ...(isActive !== category.isActive ? { isActive } : {}),
      ...(printerStation !== (category.printerStation ?? 'kitchen') ? { printerStation } : {}),
    };
    if (Object.keys(changes).length === 0) return onClose();
    const parsed = categoryUpdateSchema.safeParse(changes);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    onUpdate(parsed.data);
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={category ? 'Ubah kategori' : 'Tambah kategori'}
      footer={
        <Button size="lg" fullWidth loading={busy} onClick={submit}>
          Simpan
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Input label="Nama kategori" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} error={error} />
        <div>
          <label htmlFor="category-printer-station" className="text-sm font-bold text-ink">
            Stasiun Cetak Tiket
          </label>
          <select
            id="category-printer-station"
            value={printerStation}
            onChange={(e) => setPrinterStation(e.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-control border-[1.5px] border-line-strong bg-surface px-3.5 text-sm font-semibold text-ink focus:border-primary focus:outline-none"
          >
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name} ({station.id})
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted">
            Tiket pesanan kategori ini otomatis dipisahkan ke stasiun printer tersebut.
          </p>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-ink">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="size-5 accent-primary"
          />
          Tampilkan di menu pelanggan
        </label>
        {serverError && (
          <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">
            {serverError}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
