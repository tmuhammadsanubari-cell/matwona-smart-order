import { z } from 'zod';

const optionalHttpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((u) => {
    if (!u) return true;
    try {
      return new URL(u).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL banner harus berupa tautan HTTPS yang valid')
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

export const createPromoSchema = z
  .object({
    title: z.string().trim().min(2, 'Judul promo minimal 2 karakter').max(80, 'Judul promo maksimal 80 karakter'),
    description: z.string().trim().max(300, 'Deskripsi maksimal 300 karakter').nullable().optional(),
    bannerUrl: optionalHttpsUrl,
    discountType: z.enum(['PERCENT', 'NOMINAL']),
    discountValue: z
      .number({ message: 'Besar potongan wajib berupa angka' })
      .int('Besar potongan harus bilangan bulat')
      .positive('Besar potongan harus lebih dari 0'),
    minPurchase: z
      .number({ message: 'Minimal belanja harus berupa angka' })
      .int('Minimal belanja harus bilangan bulat')
      .min(0, 'Minimal belanja tidak boleh negatif')
      .default(0),
    maxQuantity: z
      .number({ message: 'Kuota promo harus berupa angka' })
      .int('Kuota promo harus bilangan bulat')
      .positive('Kuota promo minimal 1 porsi')
      .nullable()
      .optional(),
    activeDays: z
      .array(z.number().int().min(1, 'Hari aktif antara 1 (Senin) sampai 7 (Minggu)').max(7))
      .max(7)
      .optional()
      .default([]),
    startsOn: z.iso.date('Format tanggal mulai harus YYYY-MM-DD').optional(),
    endsOn: z.iso.date('Format tanggal selesai harus YYYY-MM-DD').optional(),
    menuItemIds: z.array(z.uuid('ID menu tidak valid')).max(100).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.discountType === 'PERCENT' && val.discountValue > 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountValue'],
        message: 'Diskon persentase tidak boleh lebih dari 100%.',
      });
    }
    if (val.startsOn && val.endsOn && val.startsOn > val.endsOn) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsOn'],
        message: 'Tanggal selesai tidak boleh sebelum tanggal mulai.',
      });
    }
  });

export type CreatePromoInput = z.infer<typeof createPromoSchema>;

export const updatePromoSchema = z
  .object({
    title: z.string().trim().min(2, 'Judul promo minimal 2 karakter').max(80, 'Judul promo maksimal 80 karakter'),
    description: z.string().trim().max(300, 'Deskripsi maksimal 300 karakter').nullable(),
    bannerUrl: optionalHttpsUrl,
    discountType: z.enum(['PERCENT', 'NOMINAL']),
    discountValue: z
      .number({ message: 'Besar potongan wajib berupa angka' })
      .int('Besar potongan harus bilangan bulat')
      .positive('Besar potongan harus lebih dari 0'),
    minPurchase: z
      .number({ message: 'Minimal belanja harus berupa angka' })
      .int('Minimal belanja harus bilangan bulat')
      .min(0, 'Minimal belanja tidak boleh negatif'),
    maxQuantity: z
      .number({ message: 'Kuota promo harus berupa angka' })
      .int('Kuota promo harus bilangan bulat')
      .positive('Kuota promo minimal 1 porsi')
      .nullable(),
    activeDays: z.array(z.number().int().min(1).max(7)).max(7),
    startsOn: z.iso.date('Format tanggal mulai harus YYYY-MM-DD'),
    endsOn: z.iso.date('Format tanggal selesai harus YYYY-MM-DD'),
    isActive: z.boolean(),
    menuItemIds: z.array(z.uuid('ID menu tidak valid')).max(100),
  })
  .partial()
  .superRefine((val, ctx) => {
    if (Object.keys(val).length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Tidak ada data promo yang diubah.' });
    }
    if (val.discountType === 'PERCENT' && val.discountValue !== undefined && val.discountValue > 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountValue'],
        message: 'Diskon persentase tidak boleh lebih dari 100%.',
      });
    }
    if (val.startsOn && val.endsOn && val.startsOn > val.endsOn) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsOn'],
        message: 'Tanggal selesai tidak boleh sebelum tanggal mulai.',
      });
    }
  });

export type UpdatePromoInput = z.infer<typeof updatePromoSchema>;

export interface PublicPromoDto {
  id: string;
  title: string;
  description: string | null;
  bannerUrl: string | null;
  discountType: 'PERCENT' | 'NOMINAL';
  discountValue: number;
  minPurchase: number;
  remainingQuantity: number | null;
  activeDays: number[];
  startsOn: string;
  endsOn: string;
  menuItemIds: string[];
}
