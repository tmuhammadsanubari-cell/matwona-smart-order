'use client';

import { useState, type FormEvent } from 'react';
import { formatRupiah, markPaidSchema } from 'shared';
import type { StaffOrderDto } from 'shared';
import { BottomSheet, Button, Input } from '@/components/ui';

export interface MarkPaidSheetProps {
  order: StaffOrderDto;
  busy: boolean;
  /** Pesan dari server bila gagal disimpan. */
  error?: string | null;
  onClose: () => void;
  onConfirm: (pagerNumber: string | undefined) => void;
}

/** Terima pembayaran pada mode ambil sendiri: nomor pager dicatat sekalian, boleh dikosongkan (FR-026). */
export function MarkPaidSheet({ order, busy, error, onClose, onConfirm }: MarkPaidSheetProps) {
  const [pager, setPager] = useState(order.pagerNumber ?? '');
  const [invalid, setInvalid] = useState<string | undefined>();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = markPaidSchema.safeParse({ pagerNumber: pager });
    if (!parsed.success) {
      setInvalid(parsed.error.issues[0]?.message);
      return;
    }
    setInvalid(undefined);
    onConfirm(parsed.data.pagerNumber || undefined);
  };

  return (
    <BottomSheet open onClose={onClose} title={`Tandai lunas ${order.orderCode}`}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          Meja {order.table} · {order.customerName} ·{' '}
          <span className="font-extrabold text-ink">{formatRupiah(order.totalAmount)}</span>
        </p>
        <Input
          label="Nomor pager (opsional)"
          placeholder="mis. P-12"
          hint="Berikan pager ke pelanggan setelah pembayaran diterima."
          maxLength={20}
          autoComplete="off"
          value={pager}
          onChange={(e) => setPager(e.target.value)}
          error={invalid}
        />
        {error && (
          <p role="alert" className="rounded-control bg-danger-soft p-3 text-sm font-semibold text-danger-strong">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Kembali
          </Button>
          <Button type="submit" variant="primary" fullWidth loading={busy}>
            Tandai lunas
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
