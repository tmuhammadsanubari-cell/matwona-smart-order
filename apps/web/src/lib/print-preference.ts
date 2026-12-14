const KEY = 'matwona-cashier-autoprint';

/** Cetak otomatis lewat browser diatur per perangkat agar tiket tidak tercetak ganda; default mati. */
export const readAutoPrintPreference = () => typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'on';

export const writeAutoPrintPreference = (on: boolean) => localStorage.setItem(KEY, on ? 'on' : 'off');
