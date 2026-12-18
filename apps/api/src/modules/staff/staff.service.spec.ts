/* eslint-disable @typescript-eslint/no-explicit-any */
import { ErrorCode } from 'shared';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { StaffService } from './staff.service.js';
import { AppException } from '../../common/app.exception.js';

describe('StaffService', () => {
  let service: StaffService;
  let mockPrisma: any;

  const outletId = '11111111-1111-1111-1111-111111111111';
  const currentUserId = '22222222-2222-2222-2222-222222222222';
  const targetUserId = '33333333-3333-3333-3333-333333333333';
  const positionId = '44444444-4444-4444-4444-444444444444';

  /** Baris `users` hasil `select: staffSelect`. */
  const row = (over: Record<string, unknown> = {}) => ({
    id: targetUserId,
    name: 'Kasir Satu',
    email: 'kasir1@matwona.id',
    role: 'CASHIER',
    positionId: null,
    position: null,
    isActive: true,
    pinHash: null,
    lastLoginAt: null,
    createdAt: new Date(),
    ...over,
  });

  beforeEach(() => {
    process.env.BCRYPT_COST = '4';
    mockPrisma = {
      user: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      position: {
        findFirst: vi.fn().mockResolvedValue({ id: positionId, outletId, name: 'Dapur', isActive: true }),
      },
      staffAttendance: { count: vi.fn().mockResolvedValue(0) },
      refreshToken: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    mockPrisma.user.update.mockImplementation(({ data }: { data: any }) => Promise.resolve(row(data)));
    service = new StaffService(mockPrisma);
  });

  describe('list', () => {
    it('returns users in outlet with access and position', async () => {
      mockPrisma.user.findMany.mockResolvedValue([
        row({ positionId, position: { name: 'Kasir' } }),
        row({ id: 'u2', name: 'Budi', email: null, role: null, positionId, position: { name: 'Dapur' }, pinHash: 'x' }),
      ]);

      const result = await service.list(outletId);
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({ email: 'kasir1@matwona.id', access: 'CASHIER', positionName: 'Kasir' });
      expect(result[1]).toMatchObject({ email: null, role: null, access: 'NONE', positionName: 'Dapur', hasPin: true });
    });
  });

  describe('create', () => {
    it('throws VALIDATION_ERROR if email already registered', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(
        service.create(outletId, { name: 'Staff Baru', email: 'staff@matwona.id', access: 'CASHIER' }),
      ).rejects.toThrow(AppException);
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });

    it('creates a cashier with hashed temporary password and must-change flag', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.user.create.mockImplementation(({ data }: { data: any }) => Promise.resolve(row(data)));

      const created = await service.create(outletId, {
        name: 'Kasir Baru',
        email: 'Kasir.Baru@Matwona.id',
        access: 'CASHIER',
      });

      expect(created).toMatchObject({ name: 'Kasir Baru', email: 'kasir.baru@matwona.id', role: 'CASHIER', access: 'CASHIER' });
      const data = mockPrisma.user.create.mock.calls[0][0].data;
      expect(data.passwordHash).toMatch(/^\$2[ab]\$04\$/);
      expect(data.mustChangePassword).toBe(true);
    });

    it('creates a no-login employee without email, password, or role', async () => {
      mockPrisma.user.create.mockImplementation(({ data }: { data: any }) =>
        Promise.resolve(row({ ...data, email: null, role: null, position: { name: 'Dapur' } })),
      );

      const created = await service.create(outletId, { name: 'Budi', access: 'NONE', positionId, pin: '1234' });

      expect(created).toMatchObject({ access: 'NONE', email: null, role: null, positionName: 'Dapur', hasPin: true });
      const data = mockPrisma.user.create.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('email');
      expect(data).not.toHaveProperty('passwordHash');
      expect(data).not.toHaveProperty('role');
      expect(data).not.toHaveProperty('mustChangePassword');
      expect(data.positionId).toBe(positionId);
      expect(data.pinHash).toMatch(/^\$2[ab]\$04\$/);
    });

    it('rejects a no-login employee without PIN', async () => {
      await expect(service.create(outletId, { name: 'Budi', access: 'NONE', positionId })).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
        message: expect.stringContaining('PIN'),
      });
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });

    it('rejects a no-login employee without position', async () => {
      await expect(service.create(outletId, { name: 'Budi', access: 'NONE', pin: '1234' })).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
        message: expect.stringContaining('Jabatan'),
      });
    });

    it('rejects email or password for a no-login employee', async () => {
      await expect(
        service.create(outletId, { name: 'Budi', access: 'NONE', positionId, pin: '1234', email: 'budi@matwona.id' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR });
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });

    it('rejects a login account without email', async () => {
      await expect(service.create(outletId, { name: 'Kasir', access: 'CASHIER' })).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
      });
    });

    it('rejects an inactive or foreign position', async () => {
      mockPrisma.position.findFirst.mockResolvedValueOnce({ id: positionId, outletId, isActive: false });
      await expect(
        service.create(outletId, { name: 'Budi', access: 'NONE', positionId, pin: '1234' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('dinonaktifkan') });

      mockPrisma.position.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(outletId, { name: 'Budi', access: 'NONE', positionId, pin: '1234' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('tidak ditemukan') });
    });

    it('translates a parallel unique-email violation (P2002) into VALIDATION_ERROR', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.user.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));

      await expect(
        service.create(outletId, { name: 'Kasir', email: 'k@matwona.id', access: 'CASHIER' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('Email sudah') });
    });

    it.each(['12', 'abcd', '1234567'])('rejects invalid attendance PIN on create (%s)', async (pin) => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.create(outletId, { name: 'Kasir Baru', email: 'kasir.pin@matwona.id', access: 'CASHIER', pin }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR });
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('toggleActive', () => {
    it('throws error when attempting to toggle self', async () => {
      await expect(service.toggleActive(outletId, currentUserId, currentUserId)).rejects.toThrow(
        'Tidak dapat menonaktifkan akun sendiri',
      );
    });

    it('throws NOT_FOUND if staff does not exist in outlet', async () => {
      mockPrisma.user.findFirst.mockResolvedValue(null);

      await expect(service.toggleActive(outletId, targetUserId, currentUserId)).rejects.toThrow(
        AppException,
      );
    });

    it('deactivates staff and revokes refresh tokens', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, isActive: true });
      mockPrisma.user.update.mockResolvedValue(row({ isActive: false }));

      const updated = await service.toggleActive(outletId, targetUserId, currentUserId);
      expect(updated.isActive).toBe(false);
      expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: targetUserId } });
    });
  });

  describe('resetPassword', () => {
    it('validates minimum password length', async () => {
      await expect(service.resetPassword(outletId, targetUserId, 'short')).rejects.toThrow(
        'Password baru minimal 8 karakter',
      );
    });

    it('throws NOT_FOUND if user not found', async () => {
      mockPrisma.user.findFirst.mockResolvedValue(null);

      await expect(service.resetPassword(outletId, targetUserId, 'NewPassword123!')).rejects.toThrow(
        AppException,
      );
    });

    it('hashes password and revokes active tokens on success', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER' });
      mockPrisma.user.update.mockResolvedValue({ id: targetUserId });

      const res = await service.resetPassword(outletId, targetUserId, 'NewPassword123!');
      expect(res.message).toContain('Password staf berhasil direset.');
      expect(mockPrisma.user.update).toHaveBeenCalled();
      expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: targetUserId } });
    });

    it('rejects a no-login employee (no password to reset)', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: null });

      await expect(service.resetPassword(outletId, targetUserId, 'NewPassword123!')).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
        message: expect.stringContaining('tanpa login'),
      });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('resetMfa', () => {
    it('rejects resetting own 2FA', async () => {
      await expect(service.resetMfa(outletId, currentUserId, currentUserId)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
      });
    });

    it('rejects a no-login employee (no 2FA to reset)', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: null });

      await expect(service.resetMfa(outletId, targetUserId, currentUserId)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
        message: expect.stringContaining('tanpa login'),
      });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('setPin', () => {
    it.each(['12', 'abcd', '1234567'])('rejects invalid PIN format (%s)', async (pin) => {
      await expect(service.setPin(outletId, targetUserId, pin)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
      });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND if staff not in outlet', async () => {
      mockPrisma.user.findFirst.mockResolvedValue(null);
      await expect(service.setPin(outletId, targetUserId, '1234')).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    });

    it('hashes valid 4–6 digit PIN and returns hasPin: true', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId });

      const updated = await service.setPin(outletId, targetUserId, '482910');
      expect(updated.hasPin).toBe(true);
      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: targetUserId },
          data: { pinHash: expect.stringMatching(/^\$2[ab]\$04\$/) },
        }),
      );
    });
  });

  describe('setPosition', () => {
    it('sets an active position', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER' });

      await service.setPosition(outletId, targetUserId, positionId);
      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: targetUserId }, data: { positionId } }),
      );
    });

    it('clears the position of a login account', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'ADMIN' });

      await service.setPosition(outletId, targetUserId, null);
      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { positionId: null } }),
      );
    });

    it('refuses to clear the position of a no-login employee', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: null });

      await expect(service.setPosition(outletId, targetUserId, null)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
      });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND for unknown staff', async () => {
      mockPrisma.user.findFirst.mockResolvedValue(null);
      await expect(service.setPosition(outletId, targetUserId, positionId)).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    });
  });

  describe('changeAccess', () => {
    it('refuses to change own access', async () => {
      await expect(
        service.changeAccess(outletId, currentUserId, { access: 'CASHIER' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('sendiri') });
    });

    it('throws NOT_FOUND for unknown staff', async () => {
      mockPrisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.changeAccess(outletId, targetUserId, { access: 'CASHIER', email: 'a@b.id' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    });

    it('rejects when the access is unchanged', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER' });
      await expect(
        service.changeAccess(outletId, targetUserId, { access: 'CASHIER' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('sudah Kasir') });
    });

    it('promotes a no-login employee to cashier with email and temporary password', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: null, pinHash: 'p' });
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await service.changeAccess(outletId, targetUserId, { access: 'CASHIER', email: 'Siti@Matwona.id' }, currentUserId);

      const data = mockPrisma.user.update.mock.calls[0][0].data;
      expect(data).toMatchObject({ email: 'siti@matwona.id', role: 'CASHIER', mustChangePassword: true });
      expect(data.passwordHash).toMatch(/^\$2[ab]\$04\$/);
      expect(mockPrisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    });

    it('requires an email to promote a no-login employee', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: null, pinHash: 'p' });
      await expect(
        service.changeAccess(outletId, targetUserId, { access: 'CASHIER' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('Email') });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects promotion with an email already used', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: null, pinHash: 'p' });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'other' });
      await expect(
        service.changeAccess(outletId, targetUserId, { access: 'ADMIN', email: 'dipakai@matwona.id' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('Email sudah') });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('demotes a cashier to no-login: clears credentials and 2FA, keeps PIN, revokes sessions', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER', pinHash: 'old', positionId });

      await service.changeAccess(outletId, targetUserId, { access: 'NONE' }, currentUserId);

      const data = mockPrisma.user.update.mock.calls[0][0].data;
      expect(data).toMatchObject({
        email: null,
        passwordHash: null,
        role: null,
        pinHash: 'old',
        totpEnabled: false,
        totpSecret: null,
        totpRecoveryCodes: [],
      });
      expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: targetUserId } });
    });

    it('lets the admin set a new PIN while demoting to no-login', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER', pinHash: null, positionId });

      await service.changeAccess(outletId, targetUserId, { access: 'NONE', pin: '4321' }, currentUserId);
      expect(mockPrisma.user.update.mock.calls[0][0].data.pinHash).toMatch(/^\$2[ab]\$04\$/);
    });

    it('refuses to demote to no-login without any PIN', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER', pinHash: null, positionId });

      await expect(
        service.changeAccess(outletId, targetUserId, { access: 'NONE' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('PIN') });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
      expect(mockPrisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses to demote to no-login without a position', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER', pinHash: 'p', positionId: null });

      await expect(
        service.changeAccess(outletId, targetUserId, { access: 'NONE' }, currentUserId),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR, message: expect.stringContaining('jabatan') });
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('promotes cashier to admin without revoking sessions', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'CASHIER', pinHash: 'p' });

      await service.changeAccess(outletId, targetUserId, { access: 'ADMIN' }, currentUserId);
      expect(mockPrisma.user.update.mock.calls[0][0].data).toEqual({ role: 'ADMIN' });
      expect(mockPrisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    });

    it('demotes admin to cashier and revokes sessions', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId, role: 'ADMIN', pinHash: 'p' });

      await service.changeAccess(outletId, targetUserId, { access: 'CASHIER' }, currentUserId);
      expect(mockPrisma.user.update.mock.calls[0][0].data).toEqual({ role: 'CASHIER' });
      expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: targetUserId } });
    });
  });

  describe('deleteStaff', () => {
    it('throws error when attempting to delete self', async () => {
      await expect(service.deleteStaff(outletId, currentUserId, currentUserId)).rejects.toThrow(
        'Tidak dapat menghapus akun sendiri',
      );
    });

    it('deletes staff and tokens when there is no attendance history', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId });
      mockPrisma.user.delete.mockResolvedValue({ id: targetUserId });

      await service.deleteStaff(outletId, targetUserId, currentUserId);
      expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: targetUserId } });
      expect(mockPrisma.user.delete).toHaveBeenCalledWith({ where: { id: targetUserId } });
    });

    it('refuses to delete staff that has attendance history', async () => {
      mockPrisma.user.findFirst.mockResolvedValue({ id: targetUserId, outletId });
      mockPrisma.staffAttendance.count.mockResolvedValue(3);

      await expect(service.deleteStaff(outletId, targetUserId, currentUserId)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_ERROR,
        message: expect.stringContaining('riwayat absensi'),
      });
      expect(mockPrisma.user.delete).not.toHaveBeenCalled();
      expect(mockPrisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    });
  });
});
