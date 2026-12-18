import { roleLabel, staffTag } from './staff-label';

describe('label staf (FR-021)', () => {
  it('roleLabel membedakan admin, kasir, dan karyawan tanpa login', () => {
    expect(roleLabel('ADMIN')).toBe('Admin');
    expect(roleLabel('CASHIER')).toBe('Kasir');
    expect(roleLabel(null)).toBe('Tanpa login');
  });

  it('staffTag mengutamakan jabatan, lalu jatuh ke hak akses', () => {
    expect(staffTag(null, 'Dapur')).toBe('Dapur');
    expect(staffTag('CASHIER', 'Waitress')).toBe('Waitress');
    expect(staffTag('CASHIER', null)).toBe('Kasir');
    expect(staffTag('ADMIN', '  ')).toBe('Admin');
    expect(staffTag(null, undefined)).toBe('Tanpa login');
  });
});
