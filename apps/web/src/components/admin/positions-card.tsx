'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { createPositionSchema, updatePositionSchema } from 'shared';
import type { PositionDto } from 'shared';
import { Badge, BottomSheet, Button, Card, Input } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { AdminNotice, type Notice } from './admin-notice';

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

function RenameSheet({ position, onClose, onDone }: { position: PositionDto; onClose: () => void; onDone: (newName: string) => void }) {
  const [name, setName] = useState(position.name);
  const [invalid, setInvalid] = useState<string | undefined>();

  const rename = useMutation({
    mutationFn: (value: string) =>
      staffFetch(`/positions/${position.id}`, { method: 'PATCH', body: JSON.stringify({ name: value }) }),
    onSuccess: (_, value) => onDone(value),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = updatePositionSchema.safeParse({ name });
    if (!parsed.success) {
      setInvalid(parsed.error.issues[0]?.message);
      return;
    }
    setInvalid(undefined);
    rename.mutate(parsed.data.name);
  };

  return (
    <BottomSheet open onClose={onClose} title={`Ubah nama jabatan ${position.name}`}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Input label="Nama jabatan" value={name} onChange={(e) => setName(e.target.value)} error={invalid} />
        {rename.isError && <AdminNotice notice={{ tone: 'error', text: errorText(rename.error, 'Gagal mengubah nama jabatan.') }} />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" fullWidth loading={rename.isPending}>
            Simpan Nama
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}

/** Kelola jabatan karyawan (FR-021): tambah, ubah nama, aktif/nonaktif. Jabatan tidak pernah dihapus. */
export function PositionsCard() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['positions', 'all'],
    queryFn: () => staffFetch<PositionDto[]>('/positions?includeInactive=true'),
  });
  const [name, setName] = useState('');
  const [invalid, setInvalid] = useState<string | undefined>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [renaming, setRenaming] = useState<PositionDto | null>(null);

  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: ['positions'] });
    void queryClient.invalidateQueries({ queryKey: ['staff'] });
  };

  const create = useMutation({
    mutationFn: (value: string) => staffFetch<PositionDto>('/positions', { method: 'POST', body: JSON.stringify({ name: value }) }),
    onSuccess: (position) => {
      setName('');
      setNotice({ tone: 'success', text: `Jabatan ${position.name} ditambahkan.` });
      reload();
    },
    onError: (error) => setNotice({ tone: 'error', text: errorText(error, 'Gagal menambah jabatan.') }),
  });

  const toggle = useMutation({
    mutationFn: (position: PositionDto) => staffFetch<PositionDto>(`/positions/${position.id}/toggle`, { method: 'PATCH' }),
    onSuccess: (position) => {
      setNotice({ tone: 'success', text: `Jabatan ${position.name} ${position.isActive ? 'diaktifkan' : 'dinonaktifkan'}.` });
      reload();
    },
    onError: (error) => setNotice({ tone: 'error', text: errorText(error, 'Status jabatan gagal diubah.') }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = createPositionSchema.safeParse({ name });
    if (!parsed.success) {
      setInvalid(parsed.error.issues[0]?.message);
      return;
    }
    setInvalid(undefined);
    setNotice(null);
    create.mutate(parsed.data.name);
  };

  const positions = query.data ?? [];

  return (
    <Card>
      <div>
        <h2 className="text-base font-extrabold text-ink">Jabatan Karyawan</h2>
        <p className="mt-0.5 text-xs text-muted">
          Label posisi kerja (mis. Dapur, Bar, Waitress). Jabatan tidak memberi akses ke sistem; akses diatur terpisah di tiap
          staf. Jabatan yang sudah dipakai hanya bisa dinonaktifkan.
        </p>
      </div>

      <form onSubmit={submit} noValidate className="mt-3 flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <Input
            label="Nama jabatan baru"
            placeholder="Contoh: Waitress"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={invalid}
          />
        </div>
        <Button type="submit" className="mt-6" loading={create.isPending}>
          Tambah Jabatan
        </Button>
      </form>

      {notice && (
        <div className="mt-3">
          <AdminNotice notice={notice} />
        </div>
      )}

      {query.isError && (
        <div className="mt-3 flex flex-col items-start gap-2">
          <AdminNotice notice={{ tone: 'error', text: errorText(query.error, 'Daftar jabatan belum bisa dimuat.') }} />
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Coba lagi
          </Button>
        </div>
      )}

      {query.isPending ? (
        <p className="mt-3 text-sm font-semibold text-muted">Memuat jabatan...</p>
      ) : query.data && positions.length === 0 ? (
        <p className="mt-3 text-sm font-semibold text-muted">Belum ada jabatan.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {positions.map((p) => (
            <li key={p.id} aria-label={p.name} className="flex flex-wrap items-center gap-2 py-2.5">
              <span className="min-w-0 flex-1 basis-32 font-extrabold break-words text-ink">{p.name}</span>
              <Badge tone="neutral">{p.staffCount} staf</Badge>
              {!p.isActive && <Badge tone="warning">Nonaktif</Badge>}
              <Button variant="secondary" aria-label={`Ubah nama ${p.name}`} onClick={() => setRenaming(p)}>
                Ubah Nama
              </Button>
              <Button variant="secondary" aria-label={`${p.isActive ? 'Nonaktifkan' : 'Aktifkan'} jabatan ${p.name}`} disabled={toggle.isPending} onClick={() => toggle.mutate(p)}>
                {p.isActive ? 'Nonaktifkan' : 'Aktifkan'}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {renaming && (
        <RenameSheet
          position={renaming}
          onClose={() => setRenaming(null)}
          onDone={(newName) => {
            setNotice({ tone: 'success', text: `Jabatan ${renaming.name} diubah menjadi ${newName}.` });
            setRenaming(null);
            reload();
          }}
        />
      )}
    </Card>
  );
}
