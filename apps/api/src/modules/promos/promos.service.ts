import { Inject, Injectable } from '@nestjs/common';
import {
  createPromoSchema,
  ErrorCode,
  updatePromoSchema,
  type CreatePromoInput,
  type PublicPromoDto,
  type UpdatePromoInput,
} from 'shared';
import { AppException } from '../../common/app.exception.js';
import { wibDateOnly } from '../../common/wib.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface PromoDto {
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
  startsOn: Date;
  endsOn: Date;
  isActive: boolean;
  itemCount: number;
  /** Menu terkait (kosong = semua menu); hanya diisi oleh `list` untuk form ubah promo. */
  menuItemIds?: string[];
  createdAt: Date;
}

@Injectable()
export class PromosService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(outletId: string): Promise<PromoDto[]> {
    const promos = await this.prisma.promo.findMany({
      where: { outletId },
      include: {
        _count: { select: { items: true } },
        items: { select: { menuItemId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return promos.map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      bannerUrl: p.bannerUrl,
      discountType: p.discountType,
      discountValue: p.discountValue,
      minPurchase: p.minPurchase,
      maxQuantity: p.maxQuantity,
      usedQuantity: p.usedQuantity,
      activeDays: p.activeDays,
      startsOn: p.startsOn,
      endsOn: p.endsOn,
      isActive: p.isActive,
      itemCount: p._count.items,
      menuItemIds: p.items.map((i) => i.menuItemId),
      createdAt: p.createdAt,
    }));
  }

  async create(outletId: string, rawInput: CreatePromoInput): Promise<PromoDto> {
    const parsed = createPromoSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        parsed.error.issues[0]?.message ?? 'Data promo tidak valid.',
        { fields: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      );
    }
    const data = parsed.data;

    const startsOn = data.startsOn ? new Date(`${data.startsOn}T00:00:00Z`) : new Date();
    const endsOn = data.endsOn
      ? new Date(`${data.endsOn}T00:00:00Z`)
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const uniqueDays = [...new Set(data.activeDays ?? [])].sort((a, b) => a - b);
    const uniqueMenuItemIds = data.menuItemIds ? [...new Set(data.menuItemIds)] : [];

    if (uniqueMenuItemIds.length > 0) {
      const owned = await this.prisma.menuItem.findMany({
        where: { id: { in: uniqueMenuItemIds }, outletId, isArchived: false },
        select: { id: true },
      });
      if (owned.length !== uniqueMenuItemIds.length) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'Sebagian menu yang dipilih tidak ditemukan di outlet ini.');
      }
    }

    const promo = await this.prisma.promo.create({
      data: {
        outletId,
        title: data.title,
        description: data.description?.trim() || null,
        bannerUrl: data.bannerUrl ?? null,
        discountType: data.discountType,
        discountValue: data.discountValue,
        minPurchase: data.minPurchase,
        maxQuantity: data.maxQuantity ?? null,
        activeDays: uniqueDays,
        startsOn,
        endsOn,
        isActive: true,
        items: uniqueMenuItemIds.length
          ? {
              create: uniqueMenuItemIds.map((menuItemId) => ({
                menuItemId,
              })),
            }
          : undefined,
      },
      include: {
        _count: { select: { items: true } },
      },
    });

    return {
      id: promo.id,
      title: promo.title,
      description: promo.description,
      bannerUrl: promo.bannerUrl,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      minPurchase: promo.minPurchase,
      maxQuantity: promo.maxQuantity,
      usedQuantity: promo.usedQuantity,
      activeDays: promo.activeDays,
      startsOn: promo.startsOn,
      endsOn: promo.endsOn,
      isActive: promo.isActive,
      itemCount: promo._count.items,
      createdAt: promo.createdAt,
    };
  }

  /** Daftar promo aktif untuk landing page & menu digital (FR-012, FR-020; periode WIB + sisa kuota). */
  async listPublicActiveBySlug(slug: string, now = new Date()): Promise<PublicPromoDto[]> {
    const outlet = await this.prisma.outlet.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!outlet) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Outlet tidak ditemukan.');
    }

    const todayWib = wibDateOnly(now);
    const promos = await this.prisma.promo.findMany({
      where: {
        outletId: outlet.id,
        isActive: true,
        startsOn: { lte: todayWib },
        endsOn: { gte: todayWib },
      },
      include: {
        items: { select: { menuItemId: true } },
      },
      orderBy: [{ endsOn: 'asc' }, { createdAt: 'desc' }],
    });

    return promos
      .filter((p) => p.maxQuantity == null || p.usedQuantity < p.maxQuantity)
      .map((p) => ({
        id: p.id,
        title: p.title,
        description: p.description,
        bannerUrl: p.bannerUrl ?? null,
        discountType: p.discountType,
        discountValue: p.discountValue,
        minPurchase: p.minPurchase,
        remainingQuantity: p.maxQuantity != null ? Math.max(0, p.maxQuantity - p.usedQuantity) : null,
        activeDays: p.activeDays,
        startsOn: p.startsOn.toISOString().slice(0, 10),
        endsOn: p.endsOn.toISOString().slice(0, 10),
        menuItemIds: p.items.map((i) => i.menuItemId),
      }));
  }

  async update(outletId: string, promoId: string, rawInput: UpdatePromoInput): Promise<PromoDto> {
    const parsed = updatePromoSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        parsed.error.issues[0]?.message ?? 'Data perubahan promo tidak valid.',
        { fields: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      );
    }
    const existing = await this.prisma.promo.findFirst({
      where: { id: promoId, outletId },
    });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Promo tidak ditemukan.');
    }

    const data = parsed.data;
    const nextType = data.discountType ?? existing.discountType;
    const nextValue = data.discountValue ?? existing.discountValue;
    if (nextType === 'PERCENT' && nextValue > 100) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Diskon persentase tidak boleh lebih dari 100%.');
    }

    const nextStarts = data.startsOn ? new Date(`${data.startsOn}T00:00:00Z`) : existing.startsOn;
    const nextEnds = data.endsOn ? new Date(`${data.endsOn}T00:00:00Z`) : existing.endsOn;
    if (nextStarts > nextEnds) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Tanggal selesai tidak boleh sebelum tanggal mulai.');
    }

    let uniqueMenuItemIds: string[] | undefined;
    if (data.menuItemIds !== undefined) {
      uniqueMenuItemIds = [...new Set(data.menuItemIds)];
      if (uniqueMenuItemIds.length > 0) {
        const owned = await this.prisma.menuItem.findMany({
          where: { id: { in: uniqueMenuItemIds }, outletId, isArchived: false },
          select: { id: true },
        });
        if (owned.length !== uniqueMenuItemIds.length) {
          throw new AppException(
            ErrorCode.VALIDATION_ERROR,
            'Sebagian menu yang dipilih tidak ditemukan di outlet ini.',
          );
        }
      }
    }

    const updated = await this.prisma.promo.update({
      where: { id: promoId },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description?.trim() || null } : {}),
        ...(data.bannerUrl !== undefined ? { bannerUrl: data.bannerUrl } : {}),
        ...(data.discountType !== undefined ? { discountType: data.discountType } : {}),
        ...(data.discountValue !== undefined ? { discountValue: data.discountValue } : {}),
        ...(data.minPurchase !== undefined ? { minPurchase: data.minPurchase } : {}),
        ...(data.maxQuantity !== undefined ? { maxQuantity: data.maxQuantity } : {}),
        ...(data.activeDays !== undefined
          ? { activeDays: [...new Set(data.activeDays)].sort((a, b) => a - b) }
          : {}),
        ...(data.startsOn !== undefined ? { startsOn: nextStarts } : {}),
        ...(data.endsOn !== undefined ? { endsOn: nextEnds } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(uniqueMenuItemIds !== undefined
          ? {
              items: {
                deleteMany: {},
                ...(uniqueMenuItemIds.length > 0
                  ? { create: uniqueMenuItemIds.map((menuItemId) => ({ menuItemId })) }
                  : {}),
              },
            }
          : {}),
      },
      include: { _count: { select: { items: true } } },
    });

    return {
      id: updated.id,
      title: updated.title,
      description: updated.description,
      bannerUrl: updated.bannerUrl,
      discountType: updated.discountType,
      discountValue: updated.discountValue,
      minPurchase: updated.minPurchase,
      maxQuantity: updated.maxQuantity,
      usedQuantity: updated.usedQuantity,
      activeDays: updated.activeDays,
      startsOn: updated.startsOn,
      endsOn: updated.endsOn,
      isActive: updated.isActive,
      itemCount: updated._count.items,
      createdAt: updated.createdAt,
    };
  }

  async toggleActive(outletId: string, promoId: string): Promise<PromoDto> {
    const promo = await this.prisma.promo.findFirst({
      where: { id: promoId, outletId },
      include: { _count: { select: { items: true } } },
    });
    if (!promo) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Promo tidak ditemukan.');
    }

    const updated = await this.prisma.promo.update({
      where: { id: promoId },
      data: { isActive: !promo.isActive },
      include: { _count: { select: { items: true } } },
    });

    return {
      id: updated.id,
      title: updated.title,
      description: updated.description,
      bannerUrl: updated.bannerUrl,
      discountType: updated.discountType,
      discountValue: updated.discountValue,
      minPurchase: updated.minPurchase,
      maxQuantity: updated.maxQuantity,
      usedQuantity: updated.usedQuantity,
      activeDays: updated.activeDays,
      startsOn: updated.startsOn,
      endsOn: updated.endsOn,
      isActive: updated.isActive,
      itemCount: updated._count.items,
      createdAt: updated.createdAt,
    };
  }

  async deletePromo(outletId: string, promoId: string): Promise<void> {
    const promo = await this.prisma.promo.findFirst({
      where: { id: promoId, outletId },
    });
    if (!promo) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Promo tidak ditemukan.');
    }
    await this.prisma.promo.delete({ where: { id: promoId } });
  }
}
