/* eslint-disable @typescript-eslint/no-explicit-any */
import { ErrorCode } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PositionsService } from './positions.service.js';

describe('PositionsService (jabatan karyawan)', () => {
  const outletId = '11111111-1111-1111-1111-111111111111';
  const id = '44444444-4444-4444-4444-444444444444';
  let prisma: any;
  let service: PositionsService;

  const row = (over: Record<string, unknown> = {}) => ({
    id,
    name: 'Dapur',
    isActive: true,
    _count: { users: 2 },
    ...over,
  });

  beforeEach(() => {
    prisma = {
      position: {
        findMany: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        update: vi.fn(),
      },
    };
    service = new PositionsService(prisma);
  });

  it('lists only active positions by default, with staff count', async () => {
    prisma.position.findMany.mockResolvedValue([row()]);

    const res = await service.list(outletId, false);

    expect(res).toEqual([{ id, name: 'Dapur', isActive: true, staffCount: 2 }]);
    expect(prisma.position.findMany.mock.calls[0][0].where).toEqual({ outletId, isActive: true });
  });

  it('includes inactive positions when asked', async () => {
    prisma.position.findMany.mockResolvedValue([]);
    await service.list(outletId, true);
    expect(prisma.position.findMany.mock.calls[0][0].where).toEqual({ outletId });
  });

  it('creates a position with a trimmed name', async () => {
    prisma.position.create.mockResolvedValue(row({ name: 'Waitress', _count: { users: 0 } }));

    const res = await service.create(outletId, '  Waitress ');

    expect(res).toMatchObject({ name: 'Waitress', staffCount: 0 });
    expect(prisma.position.create.mock.calls[0][0].data).toEqual({ outletId, name: 'Waitress' });
  });

  it('rejects a duplicate name regardless of letter case', async () => {
    prisma.position.findFirst.mockResolvedValue({ id: 'other' });

    await expect(service.create(outletId, 'dapur')).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_ERROR,
      message: expect.stringContaining('sudah dipakai'),
    });
    expect(prisma.position.findFirst.mock.calls[0][0].where.name).toEqual({ equals: 'dapur', mode: 'insensitive' });
    expect(prisma.position.create).not.toHaveBeenCalled();
  });

  it('translates a parallel unique violation (P2002) into VALIDATION_ERROR', async () => {
    prisma.position.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    await expect(service.create(outletId, 'Barista')).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR });
  });

  it('renames a position and ignores itself in the duplicate check', async () => {
    prisma.position.findFirst
      .mockResolvedValueOnce({ id, outletId }) // requirePosition
      .mockResolvedValueOnce(null); // assertNameFree
    prisma.position.update.mockResolvedValue(row({ name: 'Dapur Utama' }));

    const res = await service.rename(outletId, id, 'Dapur Utama');

    expect(res.name).toBe('Dapur Utama');
    expect(prisma.position.findFirst.mock.calls[1][0].where.id).toEqual({ not: id });
  });

  it('throws NOT_FOUND when renaming an unknown position', async () => {
    await expect(service.rename(outletId, id, 'X Baru')).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it('toggles active state instead of deleting, even when staff still use it', async () => {
    prisma.position.findFirst.mockResolvedValue({ id, outletId, isActive: true });
    prisma.position.update.mockResolvedValue(row({ isActive: false }));

    const res = await service.toggle(outletId, id);

    expect(res.isActive).toBe(false);
    expect(res.staffCount).toBe(2);
    expect(prisma.position.update.mock.calls[0][0].data).toEqual({ isActive: false });
  });

  it('throws NOT_FOUND when toggling a position of another outlet', async () => {
    await expect(service.toggle(outletId, id)).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    expect(prisma.position.update).not.toHaveBeenCalled();
  });
});
