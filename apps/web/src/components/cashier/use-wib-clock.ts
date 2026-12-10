'use client';

import { useEffect, useState } from 'react';
import { todayWib } from '@/lib/cashier-board';

/** Jeda pembacaan ulang jam; dashboard kasir dibiarkan terbuka sepanjang hari. */
export const CLOCK_TICK_MS = 60_000;

// hourCycle h23: `hour12: false` bisa menghasilkan "24" pada tengah malam.
const wibHourFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', hour: '2-digit', hourCycle: 'h23' });

const readClock = () => ({ today: todayWib(), hour: Number(wibHourFormat.format(new Date())) });

/** Tanggal dan jam WIB saat ini, diperbarui tiap menit. */
export function useWibClock() {
  const [clock, setClock] = useState(readClock);

  useEffect(() => {
    const timer = setInterval(() => {
      const next = readClock();
      setClock((prev) => (prev.today === next.today && prev.hour === next.hour ? prev : next));
    }, CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  return clock;
}
