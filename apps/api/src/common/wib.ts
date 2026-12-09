/** WIB = UTC+7, tanpa daylight saving. Waktu disimpan UTC, tanggal bisnis memakai WIB. */
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Tanggal WIB `YYYY-MM-DD` dari sebuah waktu. */
export function wibDate(at: Date): string {
  return new Date(at.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/** Jam WIB (0–23) dari sebuah waktu. */
export function wibHour(at: Date): number {
  return new Date(at.getTime() + WIB_OFFSET_MS).getUTCHours();
}

/** Tanggal kalender WIB sebagai midnight UTC untuk perbandingan kolom Prisma `@db.Date`. */
export function wibDateOnly(at: Date): Date {
  const shifted = new Date(at.getTime() + WIB_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

/** Hari dalam seminggu WIB: 1 = Senin … 7 = Minggu (sesuai `promos.active_days`). */
export function wibDayOfWeek(at: Date): number {
  return new Date(at.getTime() + WIB_OFFSET_MS).getUTCDay() || 7;
}

/** Format `YYYY-MM-DD HH:mm:ss` dalam WIB. */
export function formatWibDateTime(at: Date): string {
  return new Date(at.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
}

/** Rentang UTC `[gte, lt)` yang mencakup hari WIB `from` sampai `to` (inklusif). */
export function wibDayRange(from: string, to: string): { gte: Date; lt: Date } {
  const start = (date: string) => new Date(`${date}T00:00:00Z`).getTime() - WIB_OFFSET_MS;
  return { gte: new Date(start(from)), lt: new Date(start(to) + DAY_MS) };
}
