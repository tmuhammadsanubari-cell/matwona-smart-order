import { formatWibDateTime, formatWibTicketTime, wibDate, wibDateOnly, wibDayOfWeek, wibDayRange, wibHour } from './wib.js';

describe('tanggal WIB', () => {
  it('wibDate memakai UTC+7', () => {
    expect(wibDate(new Date('2026-11-05T16:59:59Z'))).toBe('2026-11-05');
    expect(wibDate(new Date('2026-11-05T17:00:00Z'))).toBe('2026-11-06');
  });

  it('wibHour, wibDateOnly, wibDayOfWeek, dan formatWibDateTime konsisten pada batas tengah malam WIB', () => {
    // 2026-11-19T17:30:00Z = Jumat 2026-11-20 00:30:00 WIB (day 5)
    const dt = new Date('2026-11-19T17:30:00Z');
    expect(wibHour(dt)).toBe(0);
    expect(wibDateOnly(dt).toISOString()).toBe('2026-11-20T00:00:00.000Z');
    expect(wibDayOfWeek(dt)).toBe(5);
    expect(formatWibDateTime(dt)).toBe('2026-11-20 00:30:00');
    expect(formatWibTicketTime(dt)).toBe('20/11/2026 00:30:00 WIB');
  });

  it('wibDayRange mencakup hari WIB penuh, akhir inklusif', () => {
    expect(wibDayRange('2026-11-05', '2026-11-05')).toEqual({
      gte: new Date('2026-11-04T17:00:00Z'),
      lt: new Date('2026-11-05T17:00:00Z'),
    });
    expect(wibDayRange('2026-12-31', '2027-01-01')).toEqual({
      gte: new Date('2026-12-30T17:00:00Z'),
      lt: new Date('2027-01-01T17:00:00Z'),
    });
  });
});
