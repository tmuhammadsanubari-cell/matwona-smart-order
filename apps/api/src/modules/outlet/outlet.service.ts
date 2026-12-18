import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  DEFAULT_LANDING_CONTENT,
  DEFAULT_PRINTER_STATIONS,
  ErrorCode,
  landingContentSchema,
  MENU_IMAGE_MAX_BYTES,
} from 'shared';
import type {
  LandingContentDto,
  LandingContentUpdateInput,
  OutletSettingsDto,
  OutletSettingsUpdateInput,
  PrinterStationConfig,
  PrintStationResult,
  PublicOutletInfoDto,
  ServiceMode,
} from 'shared';
import { AppException } from '../../common/app.exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { detectImageType, IMAGE_STORAGE, type ImageStorage } from '../menu/image-storage.js';
import { PublicMenuService } from '../menu/public-menu.service.js';
import { NotificationsService, type NotificationTestResult } from '../notifications/notifications.service.js';
import { PrintService } from '../orders/print.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';

export interface CashierOperationalInfo {
  qrisEnabled: boolean;
  serviceMode: ServiceMode;
  stockReminderHours: number[];
  printerStations: PrinterStationConfig[];
  lowStockItems: Array<{ id: string; name: string; stock: number | null; isAvailable: boolean }>;
}

const maskSecret = (val: string | null) => {
  if (!val) return null;
  if (val.length <= 8) return '********';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
};

/** Samarkan path/query token di URL webhook sambil mempertahankan origin host (fix QA #106). */
export const maskWebhookUrl = (val: string | null): string | null => {
  if (!val) return null;
  try {
    const u = new URL(val);
    const tail = val.length > u.origin.length + 6 ? val.slice(-4) : '';
    return `${u.origin}/••••${tail}`;
  } catch {
    return maskSecret(val);
  }
};

@Injectable()
export class OutletService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PublicMenuService) private readonly publicMenu: PublicMenuService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(PrintService) private readonly printService: PrintService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Optional() @Inject(IMAGE_STORAGE) private readonly imageStorage?: ImageStorage,
  ) {}

  resolveLandingContent(outlet: {
    name?: string | null;
    tagline?: string | null;
    description?: string | null;
    address?: string | null;
    phoneWhatsapp?: string | null;
    socialLinks?: unknown;
    landingContent?: unknown;
  }): LandingContentDto {
    const raw =
      outlet.landingContent && typeof outlet.landingContent === 'object' && !Array.isArray(outlet.landingContent)
        ? (outlet.landingContent as Record<string, unknown>)
        : {};
    const social =
      outlet.socialLinks && typeof outlet.socialLinks === 'object' && !Array.isArray(outlet.socialLinks)
        ? (outlet.socialLinks as Record<string, unknown>)
        : {};

    const candidate = {
      ...DEFAULT_LANDING_CONTENT,
      ...(outlet.name ? { outletName: outlet.name } : {}),
      ...(outlet.tagline ? { tagline: outlet.tagline } : {}),
      ...(outlet.address ? { address: outlet.address } : {}),
      ...(outlet.phoneWhatsapp ? { whatsappNumber: outlet.phoneWhatsapp.replace(/\D/g, '') || DEFAULT_LANDING_CONTENT.whatsappNumber } : {}),
      ...(typeof social.instagramHandle === 'string' ? { instagramHandle: social.instagramHandle } : {}),
      ...(typeof social.instagramUrl === 'string' ? { instagramUrl: social.instagramUrl } : {}),
      ...(typeof social.tiktokHandle === 'string' ? { tiktokHandle: social.tiktokHandle } : {}),
      ...(typeof social.tiktokUrl === 'string' ? { tiktokUrl: social.tiktokUrl } : {}),
      ...raw,
    };

    const parsed = landingContentSchema.safeParse(candidate);
    return parsed.success ? parsed.data : { ...DEFAULT_LANDING_CONTENT };
  }

  async getPublicBySlug(slug: string): Promise<PublicOutletInfoDto> {
    const outlet = await this.prisma.outlet.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        name: true,
        tagline: true,
        description: true,
        address: true,
        phoneWhatsapp: true,
        latitude: true,
        longitude: true,
        openingHours: true,
        socialLinks: true,
        landingContent: true,
        qrisEnabled: true,
        serviceMode: true,
      },
    });
    if (!outlet) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Outlet tidak ditemukan.');
    }
    const landingContent = this.resolveLandingContent(outlet);
    return {
      id: outlet.id,
      slug: outlet.slug,
      name: outlet.name,
      tagline: outlet.tagline ?? landingContent.tagline,
      description: outlet.description ?? landingContent.description,
      address: outlet.address,
      phoneWhatsapp: outlet.phoneWhatsapp ?? landingContent.whatsappNumber,
      latitude: outlet.latitude != null ? Number(outlet.latitude) : null,
      longitude: outlet.longitude != null ? Number(outlet.longitude) : null,
      openingHours: (outlet.openingHours as Record<string, unknown>) ?? {},
      socialLinks: (outlet.socialLinks as Record<string, unknown> | null) ?? null,
      landingContent,
      qrisEnabled: outlet.qrisEnabled,
      serviceMode: (outlet.serviceMode as ServiceMode) || 'SELF_PICKUP_PAGER',
    };
  }

  async getLandingContent(outletId: string): Promise<LandingContentDto> {
    const outlet = await this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } });
    return this.resolveLandingContent(outlet);
  }

  async updateLandingContent(outletId: string, input: LandingContentUpdateInput): Promise<LandingContentDto> {
    const outlet = await this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } });
    const current = this.resolveLandingContent(outlet);
    const merged = { ...current, ...input };
    const parsed = landingContentSchema.safeParse(merged);
    if (!parsed.success) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        parsed.error.issues[0]?.message ?? 'Konten landing page tidak valid.',
      );
    }

    const next = parsed.data;
    const normalizedWa = next.whatsappNumber.replace(/\D/g, '');
    const cleanedWa = normalizedWa.startsWith('0') ? `62${normalizedWa.slice(1)}` : normalizedWa;
    const finalContent: LandingContentDto = {
      ...next,
      whatsappNumber: cleanedWa || DEFAULT_LANDING_CONTENT.whatsappNumber,
    };

    const existingSocial =
      outlet.socialLinks && typeof outlet.socialLinks === 'object' && !Array.isArray(outlet.socialLinks)
        ? (outlet.socialLinks as Record<string, unknown>)
        : {};

    await this.prisma.outlet.update({
      where: { id: outletId },
      data: {
        name: finalContent.outletName,
        tagline: finalContent.tagline,
        description: finalContent.description,
        address: finalContent.address,
        phoneWhatsapp: finalContent.whatsappNumber,
        socialLinks: {
          ...existingSocial,
          instagramHandle: finalContent.instagramHandle,
          instagramUrl: finalContent.instagramUrl,
          tiktokHandle: finalContent.tiktokHandle ?? '',
          tiktokUrl: finalContent.tiktokUrl ?? '',
          mapsUrl: finalContent.mapsUrl,
        },
        landingContent: JSON.parse(JSON.stringify(finalContent)),
      },
    });

    await this.publicMenu.invalidate(outletId);
    return finalContent;
  }

  async uploadLandingHeroImage(
    outletId: string,
    file: { buffer: Buffer; size: number } | undefined,
  ): Promise<{ heroImageUrl: string; landingContent: LandingContentDto }> {
    if (!file || !file.buffer?.length) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'File gambar belum dipilih.');
    }
    if (file.size > MENU_IMAGE_MAX_BYTES) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Ukuran gambar maksimal 5 MB.');
    }
    const type = detectImageType(file.buffer);
    if (!type) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Format gambar harus JPEG, PNG, atau WebP.');
    }
    if (!this.imageStorage) {
      throw new AppException(ErrorCode.IMAGE_UPLOAD_FAILED, 'Penyimpanan foto belum dikonfigurasi.');
    }

    const uploaded = await this.imageStorage.upload({ buffer: file.buffer, type }, `matwona/${outletId}/landing-hero`);
    const landingContent = await this.updateLandingContent(outletId, { heroImageUrl: uploaded.url });
    return { heroImageUrl: uploaded.url, landingContent };
  }

  async getSettings(outletId: string): Promise<OutletSettingsDto> {
    const outlet = await this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } });
    return this.toDto(outlet);
  }

  async updateSettings(outletId: string, input: OutletSettingsUpdateInput): Promise<OutletSettingsDto> {
    const data: Record<string, unknown> = {};
    if (input.qrisEnabled !== undefined) data.qrisEnabled = input.qrisEnabled;
    if (input.serviceMode !== undefined) data.serviceMode = input.serviceMode;
    if (input.stockReminderHours !== undefined) {
      data.stockReminderHours = [...new Set(input.stockReminderHours)].sort((a, b) => a - b);
    }
    if (input.telegramBotToken !== undefined) data.telegramBotToken = input.telegramBotToken || null;
    if (input.telegramChatId !== undefined) data.telegramChatId = input.telegramChatId || null;
    if (input.whatsappWebhookUrl !== undefined) data.whatsappWebhookUrl = input.whatsappWebhookUrl || null;
    if (input.printerStations !== undefined) data.printerStations = input.printerStations;

    const updated = await this.prisma.outlet.update({
      where: { id: outletId },
      data,
    });

    if (input.qrisEnabled !== undefined || input.serviceMode !== undefined) {
      await this.publicMenu.invalidate(outletId);
    }

    return this.toDto(updated);
  }

  async getCashierInfo(outletId: string): Promise<CashierOperationalInfo> {
    const [outlet, flaggedItems] = await Promise.all([
      this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } }),
      this.prisma.menuItem.findMany({
        where: {
          outletId,
          isArchived: false,
          OR: [{ isAvailable: false }, { stock: { lte: 5 } }],
        },
        select: { id: true, name: true, stock: true, isAvailable: true },
        orderBy: [{ stock: 'asc' }, { name: 'asc' }],
        take: 25,
      }),
    ]);

    return {
      qrisEnabled: outlet.qrisEnabled,
      serviceMode: (outlet.serviceMode as ServiceMode) || 'SELF_PICKUP_PAGER',
      stockReminderHours: outlet.stockReminderHours,
      printerStations: this.printService.resolveStations(outlet.printerStations),
      lowStockItems: flaggedItems,
    };
  }

  async testNotification(outletId: string): Promise<NotificationTestResult> {
    const outlet = await this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } });
    return this.notifications.sendTestNotification({
      name: outlet.name,
      telegramBotToken: outlet.telegramBotToken,
      telegramChatId: outlet.telegramChatId,
      whatsappWebhookUrl: outlet.whatsappWebhookUrl,
    });
  }

  async testPrinter(outletId: string, stationId: string): Promise<PrintStationResult> {
    return this.printService.testPrinter(outletId, stationId);
  }

  async pingStockReminder(outletId: string) {
    const info = await this.getCashierInfo(outletId);
    const payload = {
      message: 'Jangan lupa cek & perbarui stok menu hari ini agar pelanggan tidak memesan menu yang habis.',
      lowStockItems: info.lowStockItems.map((i) => ({ id: i.id, name: i.name, stock: i.stock })),
      triggeredAt: new Date().toISOString(),
    };
    this.realtime.stockReminder(outletId, payload);
    return payload;
  }

  private toDto(outlet: {
    id: string;
    slug: string;
    name: string;
    qrisEnabled: boolean;
    serviceMode: string;
    stockReminderHours: number[];
    telegramBotToken: string | null;
    telegramChatId: string | null;
    whatsappWebhookUrl: string | null;
    printerStations: unknown;
  }): OutletSettingsDto {
    const stations = Array.isArray(outlet.printerStations) && outlet.printerStations.length > 0
      ? (outlet.printerStations as PrinterStationConfig[])
      : DEFAULT_PRINTER_STATIONS;

    const maskedWebhook = maskWebhookUrl(outlet.whatsappWebhookUrl);
    return {
      id: outlet.id,
      slug: outlet.slug,
      name: outlet.name,
      qrisEnabled: outlet.qrisEnabled,
      serviceMode: (outlet.serviceMode as ServiceMode) || 'SELF_PICKUP_PAGER',
      stockReminderHours: outlet.stockReminderHours,
      telegramBotTokenConfigured: Boolean(outlet.telegramBotToken),
      telegramBotTokenMasked: maskSecret(outlet.telegramBotToken),
      telegramChatId: outlet.telegramChatId,
      whatsappWebhookUrl: maskedWebhook,
      whatsappWebhookUrlConfigured: Boolean(outlet.whatsappWebhookUrl),
      whatsappWebhookUrlMasked: maskedWebhook,
      printerStations: stations,
    };
  }
}
