import type { UserRole } from 'shared';

/** Label hak akses staf. `null` = karyawan tanpa login (FR-021). */
export const roleLabel = (role: UserRole | null): string =>
  role === 'ADMIN' ? 'Admin' : role === 'CASHIER' ? 'Kasir' : 'Tanpa login';

/** Keterangan singkat di samping nama: jabatan bila ada, jika tidak hak aksesnya. */
export const staffTag = (role: UserRole | null, positionName: string | null | undefined): string =>
  positionName?.trim() || roleLabel(role);
