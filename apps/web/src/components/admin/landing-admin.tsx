'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  DEFAULT_LANDING_CONTENT,
  landingContentSchema,
  type CategoryDto,
  type LandingContentDto,
} from 'shared';
import { Badge, Button, Card, Input, Textarea } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { staffFetch } from '@/lib/staff-api';
import { AdminNotice, type Notice } from './admin-notice';

const errorText = (error: unknown, fallback: string) => (error instanceof ApiClientError ? error.message : fallback);

export function LandingAdmin() {
  const query = useQuery({
    queryKey: ['admin-landing-content'],
    queryFn: () => staffFetch<LandingContentDto>('/outlet/landing'),
    retry: false,
  });

  if (query.isLoading) {
    return (
      <Card>
        <p className="text-sm text-muted">Memuat konten landing page...</p>
      </Card>
    );
  }

  if (query.isError || !query.data) {
    return (
      <Card>
        <p className="text-sm font-bold text-danger">
          {errorText(query.error, 'Gagal memuat konten landing page.')}
        </p>
        <Button type="button" variant="secondary" className="mt-3" onClick={() => void query.refetch()}>
          Coba Lagi
        </Button>
      </Card>
    );
  }

  return <LandingAdminForm initial={query.data} />;
}

function LandingAdminForm({ initial }: { initial: LandingContentDto }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<LandingContentDto>({ ...DEFAULT_LANDING_CONTENT, ...initial });
  const [notice, setNotice] = useState<Notice | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['admin-landing-categories'],
    queryFn: () => staffFetch<CategoryDto[]>('/categories'),
    retry: false,
  });
  const activeCategories = (Array.isArray(categoriesQuery.data) ? categoriesQuery.data : []).filter(
    (c) => c.isActive && c.itemCount > 0,
  );
  const totalActiveItems = activeCategories.reduce((sum, c) => sum + c.itemCount, 0);
  const selectedCategoryIds = form.featuredCategoryIds ?? [];

  const toggleFeaturedCategory = (categoryId: string) => {
    const exists = selectedCategoryIds.includes(categoryId);
    if (exists) {
      patch(
        'featuredCategoryIds',
        selectedCategoryIds.filter((id) => id !== categoryId),
      );
      return;
    }
    if (selectedCategoryIds.length >= 6) return;
    patch('featuredCategoryIds', [...selectedCategoryIds, categoryId]);
  };

  const saveMutation = useMutation({
    mutationFn: (payload: LandingContentDto) =>
      staffFetch<LandingContentDto>('/outlet/landing', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['admin-landing-content'], updated);
      setForm(updated);
      setNotice({
        tone: 'success',
        text: 'Perubahan landing page berhasil disimpan dan langsung aktif di halaman publik.',
      });
    },
    onError: (err) => setNotice({ tone: 'error', text: errorText(err, 'Gagal menyimpan perubahan landing page.') }),
  });

  const uploadHeroMutation = useMutation({
    mutationFn: (file: File) => {
      const data = new FormData();
      data.append('file', file, file.name);
      return staffFetch<{ heroImageUrl: string; landingContent: LandingContentDto }>('/outlet/landing/hero-image', {
        method: 'POST',
        body: data,
      });
    },
    onSuccess: (res) => {
      queryClient.setQueryData(['admin-landing-content'], res.landingContent);
      setForm((prev) => ({ ...prev, heroImageUrl: res.heroImageUrl }));
      setNotice({ tone: 'success', text: 'Foto hero berhasil diunggah dan dipasang di landing page.' });
    },
    onError: (err) => setNotice({ tone: 'error', text: errorText(err, 'Gagal mengunggah foto hero.') }),
  });

  const patch = <K extends keyof LandingContentDto>(key: K, value: LandingContentDto[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleHeroFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    uploadHeroMutation.mutate(file);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const parsed = landingContentSchema.safeParse(form);
    if (!parsed.success) {
      setNotice({
        tone: 'error',
        text: parsed.error.issues[0]?.message ?? 'Periksa kembali kolom yang wajib diisi.',
      });
      return;
    }
    saveMutation.mutate(parsed.data);
  };

  const resetDefaults = () => {
    setForm(DEFAULT_LANDING_CONTENT);
    setNotice({
      tone: 'success',
      text: 'Formulir diisi ulang dengan konten bawaan Matwona. Klik "Simpan Perubahan" untuk menerapkan.',
    });
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-muted">
            Ubah teks hero, foto utama, jam buka, alamat, kontak WhatsApp, sosial media, cerita brand, dan FAQ di halaman depan.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-control border border-line-strong bg-surface px-4 text-sm font-bold text-ink hover:bg-cream"
          >
            Lihat Halaman Publik ↗
          </a>
          <Button type="button" variant="secondary" onClick={resetDefaults}>
            Reset Bawaan
          </Button>
          <Button type="submit" loading={saveMutation.isPending}>
            Simpan Perubahan
          </Button>
        </div>
      </div>

      {notice && <AdminNotice notice={notice} />}

      {/* 1. Hero & Identitas */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-ink">1. Hero &amp; Identitas Brand</h2>
            <p className="text-xs text-muted">Bagian paling atas halaman utama yang pertama kali dilihat pengunjung.</p>
          </div>
          <Badge tone="primary">Beranda</Badge>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Nama Outlet"
            value={form.outletName}
            onChange={(e) => patch('outletName', e.target.value)}
          />
          <Input
            label="Label Atas Hero (Kicker)"
            value={form.heroKicker}
            onChange={(e) => patch('heroKicker', e.target.value)}
            placeholder="DAPUR TERBUKA · PALASARI 22, BANDUNG"
          />
          <Input
            label="Judul Utama Hero"
            value={form.heroTitle}
            onChange={(e) => patch('heroTitle', e.target.value)}
            placeholder="Simply, makan tuna."
          />
          <Input
            label="Tagline"
            value={form.tagline}
            onChange={(e) => patch('tagline', e.target.value)}
            placeholder="Two worlds. One table. Simply, makan."
          />
        </div>

        <Textarea
          label="Deskripsi Singkat Hero"
          rows={3}
          value={form.description}
          onChange={(e) => patch('description', e.target.value)}
        />

        <div className="grid gap-4 rounded-card border border-line bg-cream/40 p-4 sm:grid-cols-[180px_1fr]">
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={form.heroImageUrl || DEFAULT_LANDING_CONTENT.heroImageUrl}
              alt={form.heroImageAlt}
              className="aspect-5/4 w-full object-cover"
            />
          </div>
          <div className="flex flex-col gap-3">
            <Input
              label="URL Foto Hero"
              value={form.heroImageUrl}
              onChange={(e) => patch('heroImageUrl', e.target.value)}
              hint="Bisa berupa path lokal (/menu/...) atau URL HTTPS foto. Atau unggah langsung dari perangkat."
            />
            <Input
              label="Keterangan Foto (Alt SEO)"
              value={form.heroImageAlt}
              onChange={(e) => patch('heroImageAlt', e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-control border border-primary/30 bg-primary-soft/60 px-3.5 text-xs font-bold text-primary hover:bg-primary-soft">
                {uploadHeroMutation.isPending ? 'Mengunggah...' : 'Unggah Foto Hero (JPG/PNG/WebP)'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleHeroFile}
                  disabled={uploadHeroMutation.isPending}
                  className="sr-only"
                />
              </label>
              <Button
                type="button"
                variant="secondary"
                onClick={() => patch('heroImageUrl', DEFAULT_LANDING_CONTENT.heroImageUrl)}
              >
                Pakai Foto Bawaan
              </Button>
            </div>
          </div>
        </div>

        <Input
          label="Teks Info Singkat (Pita Hijau)"
          value={form.infoStripNote}
          onChange={(e) => patch('infoStripNote', e.target.value)}
          hint="Tampil di sebelah jam buka & alamat singkat (mis. Pesan lewat QR di meja)."
        />
      </Card>

      {/* 2. Lokasi, Jam Buka, Kontak & Sosial Media */}
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-extrabold text-ink">2. Lokasi, Jam Buka &amp; Kontak</h2>
          <p className="text-xs text-muted">Otomatis diperbarui di header, bar cepat HP, seksi lokasi, halaman /menu, dan footer.</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Jam Buka (Tampilan)"
            value={form.openingHoursLabel}
            onChange={(e) => patch('openingHoursLabel', e.target.value)}
            placeholder="11.00–21.00"
          />
          <Input
            label="Alamat Singkat"
            value={form.shortAddress}
            onChange={(e) => patch('shortAddress', e.target.value)}
            placeholder="Jl. Palasari No. 22, Bandung"
          />
        </div>

        <Input
          label="Alamat Lengkap"
          value={form.address}
          onChange={(e) => patch('address', e.target.value)}
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Judul Seksi Lokasi"
            value={form.locationHeading}
            onChange={(e) => patch('locationHeading', e.target.value)}
            placeholder="Mampir, yuk."
          />
          <Input
            label="Catatan Patokan Lokasi (Opsional)"
            value={form.locationNote}
            onChange={(e) => patch('locationNote', e.target.value)}
            placeholder="Cari papan hijau bertulisan Matwona."
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Nomor WhatsApp (Kode Negara)"
            value={form.whatsappNumber}
            onChange={(e) => patch('whatsappNumber', e.target.value)}
            placeholder="6285139839347"
            hint="Dipakai untuk link wa.me/..."
          />
          <Input
            label="Nomor WhatsApp (Format Tampilan)"
            value={form.whatsappDisplay}
            onChange={(e) => patch('whatsappDisplay', e.target.value)}
            placeholder="+62 851-3983-9347"
          />
        </div>

        <Input
          label="Pesan Awal WhatsApp"
          value={form.whatsappMessage}
          onChange={(e) => patch('whatsappMessage', e.target.value)}
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Tautan Google Maps"
            type="url"
            value={form.mapsUrl}
            onChange={(e) => patch('mapsUrl', e.target.value)}
          />
          <Input
            label="URL Embed Peta Google Maps (Opsional)"
            type="url"
            value={form.mapsEmbedUrl}
            onChange={(e) => patch('mapsEmbedUrl', e.target.value)}
            hint="Kosongkan untuk otomatis memakai peta dari alamat singkat."
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Handle Instagram"
            value={form.instagramHandle}
            onChange={(e) => patch('instagramHandle', e.target.value)}
            placeholder="@matwona_"
          />
          <Input
            label="URL Instagram"
            type="url"
            value={form.instagramUrl}
            onChange={(e) => patch('instagramUrl', e.target.value)}
            placeholder="https://www.instagram.com/matwona_/"
          />
          <Input
            label="Handle TikTok (Opsional)"
            value={form.tiktokHandle ?? ''}
            onChange={(e) => patch('tiktokHandle', e.target.value)}
            placeholder="@matwona"
          />
          <Input
            label="URL TikTok (Opsional)"
            type="url"
            value={form.tiktokUrl ?? ''}
            onChange={(e) => patch('tiktokUrl', e.target.value)}
            placeholder="https://www.tiktok.com/@matwona"
          />
        </div>
      </Card>

      {/* 3. Papan Menu di Landing Page (Tersinkron Otomatis dari Kelola Menu) */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-ink">3. Papan Menu di Landing Page</h2>
            <p className="text-xs text-muted">
              Daftar menu, harga, deskripsi, foto, dan status Habis di Beranda (<span className="font-mono">/</span>) dan Buku Menu (<span className="font-mono">/menu</span>) otomatis mengikuti data di halaman <strong>Kelola Menu</strong>.
            </p>
          </div>
          <Badge tone="success">
            {activeCategories.length > 0
              ? `Otomatis Tersinkron · ${activeCategories.length} kategori · ${totalActiveItems} menu`
              : 'Otomatis Tersinkron'}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-primary/25 bg-primary-soft/45 p-3.5">
          <p className="text-xs font-semibold text-ink">
            Mau tambah, ubah harga, ganti foto, atau tandai menu Habis? Edit langsung di <strong>Kelola Menu</strong> — perubahan otomatis tayang di landing page.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin/menu"
              className="inline-flex min-h-10 items-center rounded-control bg-primary px-3.5 text-xs font-extrabold text-cream hover:bg-primary-hover"
            >
              Kelola Daftar Menu &amp; Harga →
            </Link>
            <a
              href="/menu"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center rounded-control border border-line-strong bg-surface px-3.5 text-xs font-bold text-ink hover:bg-cream"
            >
              Lihat /menu Publik ↗
            </a>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Label Atas Papan Menu"
            value={form.menuBoardKicker ?? 'MENU FAVORIT'}
            onChange={(e) => patch('menuBoardKicker', e.target.value)}
            placeholder="MENU FAVORIT"
          />
          <Input
            label="Judul Papan Menu"
            value={form.menuBoardHeading ?? 'Papan menu'}
            onChange={(e) => patch('menuBoardHeading', e.target.value)}
            placeholder="Papan menu"
          />
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-ink">
              Kategori yang Tampil di Papan Menu Beranda ({selectedCategoryIds.length > 0 ? `${selectedCategoryIds.length} dipilih` : 'Otomatis 3 favorit'})
            </p>
            {selectedCategoryIds.length > 0 && (
              <button
                type="button"
                onClick={() => patch('featuredCategoryIds', [])}
                className="text-xs font-bold text-primary underline"
              >
                Reset ke otomatis
              </button>
            )}
          </div>
          <p className="text-xs text-muted">
            Kosongkan semua pilihan untuk otomatis menampilkan 3 kategori favorit (Olahan Tuna, Bakmie Series, Signature Coffee). Atau centang hingga 6 kategori dari Kelola Menu.
          </p>
          {activeCategories.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {activeCategories.map((cat) => {
                const orderIndex = selectedCategoryIds.indexOf(cat.id);
                const checked = orderIndex !== -1;
                return (
                  <label
                    key={cat.id}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-control border px-3 py-2 text-xs font-bold transition ${
                      checked
                        ? 'border-primary bg-primary-soft/60 text-primary'
                        : 'border-line bg-surface text-ink hover:bg-cream'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selectedCategoryIds.length >= 6}
                        onChange={() => toggleFeaturedCategory(cat.id)}
                        className="size-4 accent-primary"
                      />
                      <span>{cat.name}</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-semibold text-muted">
                      {checked ? `#${orderIndex + 1} · ` : ''}
                      {cat.itemCount} menu
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted">Kategori aktif dari Kelola Menu akan tampil di sini secara otomatis.</p>
          )}
        </div>

        <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-control border border-line bg-cream/40 p-3 text-xs text-ink">
          <input
            type="checkbox"
            checked={Boolean(form.hideUnavailableOnLanding)}
            onChange={(e) => patch('hideUnavailableOnLanding', e.target.checked)}
            className="mt-0.5 size-4 accent-primary"
          />
          <span>
            <strong className="block font-extrabold">Sembunyikan menu yang sedang Habis di Landing Page &amp; /menu</strong>
            <span className="text-muted">
              Jika tidak dicentang, menu yang ditandai Habis di Kelola Menu atau Kasir tetap tampil dengan label &ldquo;Habis&rdquo;.
            </span>
          </span>
        </label>
      </Card>

      {/* 4. Langkah Cara Pesan */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-ink">4. Seksi Cara Pesan di Outlet</h2>
            <p className="text-xs text-muted">Menjelaskan alur pemesanan QR di meja untuk pelanggan baru.</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={form.orderSteps.length >= 6}
            onClick={() => patch('orderSteps', [...form.orderSteps, { title: '', text: '' }])}
          >
            + Tambah Langkah
          </Button>
        </div>

        <Input
          label="Judul Seksi Cara Pesan"
          value={form.orderHeading}
          onChange={(e) => patch('orderHeading', e.target.value)}
        />

        <div className="space-y-3">
          {form.orderSteps.map((step, idx) => (
            <div key={idx} className="grid gap-3 rounded-card border border-line bg-cream/40 p-3.5 sm:grid-cols-[1fr_2fr_auto]">
              <Input
                label={`Judul Langkah ${idx + 1}`}
                value={step.title}
                onChange={(e) => {
                  const next = [...form.orderSteps];
                  next[idx] = { ...step, title: e.target.value };
                  patch('orderSteps', next);
                }}
              />
              <Input
                label="Penjelasan"
                value={step.text}
                onChange={(e) => {
                  const next = [...form.orderSteps];
                  next[idx] = { ...step, text: e.target.value };
                  patch('orderSteps', next);
                }}
              />
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="danger-ghost"
                  disabled={form.orderSteps.length <= 1}
                  onClick={() => patch('orderSteps', form.orderSteps.filter((_, i) => i !== idx))}
                >
                  Hapus
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* 5. Cerita Nama & Standar Dapur */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-ink">5. Cerita Brand &amp; Standar Dapur</h2>
            <p className="text-xs text-muted">Bagian hijau di tengah halaman yang menjelaskan cerita nama dan pilar kualitas dapur.</p>
          </div>
        </div>

        <Input
          label="Judul Seksi Cerita"
          value={form.storyHeading}
          onChange={(e) => patch('storyHeading', e.target.value)}
        />

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Arti Nama ({form.nameStory.length})</h3>
            <Button
              type="button"
              variant="secondary"
              disabled={form.nameStory.length >= 6}
              onClick={() => patch('nameStory', [...form.nameStory, { word: '', text: '' }])}
            >
              + Tambah Poin Cerita
            </Button>
          </div>
          {form.nameStory.map((part, idx) => (
            <div key={idx} className="grid gap-3 rounded-card border border-line bg-cream/40 p-3 sm:grid-cols-[150px_1fr_auto]">
              <Input
                label="Kata"
                value={part.word}
                onChange={(e) => {
                  const next = [...form.nameStory];
                  next[idx] = { ...part, word: e.target.value };
                  patch('nameStory', next);
                }}
              />
              <Input
                label="Makna"
                value={part.text}
                onChange={(e) => {
                  const next = [...form.nameStory];
                  next[idx] = { ...part, text: e.target.value };
                  patch('nameStory', next);
                }}
              />
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="danger-ghost"
                  disabled={form.nameStory.length <= 1}
                  onClick={() => patch('nameStory', form.nameStory.filter((_, i) => i !== idx))}
                >
                  Hapus
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2.5 pt-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Standar Dapur ({form.kitchenStandards.length})</h3>
            <Button
              type="button"
              variant="secondary"
              disabled={form.kitchenStandards.length >= 8}
              onClick={() => patch('kitchenStandards', [...form.kitchenStandards, { title: '', text: '' }])}
            >
              + Tambah Standar
            </Button>
          </div>
          {form.kitchenStandards.map((std, idx) => (
            <div key={idx} className="grid gap-3 rounded-card border border-line bg-cream/40 p-3 sm:grid-cols-[1fr_2fr_auto]">
              <Input
                label="Judul Standar"
                value={std.title}
                onChange={(e) => {
                  const next = [...form.kitchenStandards];
                  next[idx] = { ...std, title: e.target.value };
                  patch('kitchenStandards', next);
                }}
              />
              <Input
                label="Penjelasan"
                value={std.text}
                onChange={(e) => {
                  const next = [...form.kitchenStandards];
                  next[idx] = { ...std, text: e.target.value };
                  patch('kitchenStandards', next);
                }}
              />
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="danger-ghost"
                  disabled={form.kitchenStandards.length <= 1}
                  onClick={() => patch('kitchenStandards', form.kitchenStandards.filter((_, i) => i !== idx))}
                >
                  Hapus
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* 6. FAQ */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-ink">6. Pertanyaan Umum (FAQ)</h2>
            <p className="text-xs text-muted">Pertanyaan yang sering ditanyakan pengunjung di beranda.</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={form.faqs.length >= 12}
            onClick={() => patch('faqs', [...form.faqs, { question: '', answer: '' }])}
          >
            + Tambah FAQ
          </Button>
        </div>

        <div className="space-y-3">
          {form.faqs.map((faq, idx) => (
            <div key={idx} className="flex flex-col gap-3 rounded-card border border-line bg-cream/40 p-3.5">
              <div className="flex items-start gap-2">
                <div className="flex-1">
                  <Input
                    label={`Pertanyaan ${idx + 1}`}
                    value={faq.question}
                    onChange={(e) => {
                      const next = [...form.faqs];
                      next[idx] = { ...faq, question: e.target.value };
                      patch('faqs', next);
                    }}
                  />
                </div>
                <div className="pt-6">
                  <Button
                    type="button"
                    variant="danger-ghost"
                    disabled={form.faqs.length <= 1}
                    onClick={() => patch('faqs', form.faqs.filter((_, i) => i !== idx))}
                  >
                    Hapus
                  </Button>
                </div>
              </div>
              <Textarea
                label="Jawaban"
                rows={2}
                value={faq.answer}
                onChange={(e) => {
                  const next = [...form.faqs];
                  next[idx] = { ...faq, answer: e.target.value };
                  patch('faqs', next);
                }}
              />
            </div>
          ))}
        </div>
      </Card>

      <div className="flex flex-col items-end gap-3">
        {notice && <AdminNotice notice={notice} />}
        <Button type="submit" size="lg" loading={saveMutation.isPending}>
          Simpan Perubahan Landing Page
        </Button>
      </div>
    </form>
  );
}
