/** Calendar date in Jakarta for Prisma @db.Date comparisons. */
export function wibDateOnly(now: Date): Date {
  const shifted = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

/** Monday = 1, Sunday = 7, matching promo.activeDays. */
export function wibDayOfWeek(now: Date): number {
  return new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCDay() || 7;
}
