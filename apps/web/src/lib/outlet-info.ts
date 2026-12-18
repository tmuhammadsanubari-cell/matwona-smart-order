import { DEFAULT_LANDING_CONTENT, type LandingContentDto } from 'shared';

export interface OutletDisplayInfo {
  outletName: string;
  address: string;
  shortAddress: string;
  hours: string;
  whatsappDisplay: string;
  whatsappUrl: string;
  mapsUrl: string;
  mapsEmbedUrl: string;
  instagramHandle: string;
  instagramUrl: string;
  tiktokHandle: string;
  tiktokUrl: string;
}

export function buildWhatsappUrl(rawNumber: string, message?: string): string {
  const digits = rawNumber.replace(/\D/g, '');
  const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits || DEFAULT_LANDING_CONTENT.whatsappNumber;
  const text = message?.trim();
  return text ? `https://wa.me/${normalized}?text=${encodeURIComponent(text)}` : `https://wa.me/${normalized}`;
}

export function buildOutletView(content: LandingContentDto = DEFAULT_LANDING_CONTENT): OutletDisplayInfo {
  const embedFallback = `https://www.google.com/maps?q=${encodeURIComponent(`${content.outletName}, ${content.shortAddress}`)}&output=embed`;
  return {
    outletName: content.outletName,
    address: content.address,
    shortAddress: content.shortAddress,
    hours: content.openingHoursLabel,
    whatsappDisplay: content.whatsappDisplay,
    whatsappUrl: buildWhatsappUrl(content.whatsappNumber, content.whatsappMessage),
    mapsUrl: content.mapsUrl || DEFAULT_LANDING_CONTENT.mapsUrl,
    mapsEmbedUrl: content.mapsEmbedUrl?.trim() || embedFallback,
    instagramHandle: content.instagramHandle,
    instagramUrl: content.instagramUrl,
    tiktokHandle: content.tiktokHandle ?? '',
    tiktokUrl: content.tiktokUrl ?? '',
  };
}

/** Data bawaan outlet Matwona yang ditampilkan halaman publik sebelum data live dimuat (FR-012). */
export const OUTLET = buildOutletView(DEFAULT_LANDING_CONTENT);
