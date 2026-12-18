import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode } from 'shared';
import type { PositionDto } from 'shared';
import { AppException } from '../../common/app.exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';
const NAME_TAKEN = 'Nama jabatan sudah dipakai.';

/** Jabatan karyawan (FR-021, S3-29): label bebas yang diatur admin, terpisah dari hak akses (`users.role`). */
@Injectable()
export class PositionsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(outletId: string, includeInactive: boolean): Promise<PositionDto[]> {
    const rows = await this.prisma.position.findMany({
      where: { outletId, ...(includeInactive ? {} : { isActive: true }) },
      select: { id: true, name: true, isActive: true, _count: { select: { users: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(toDto);
  }

  async create(outletId: string, name: string): Promise<PositionDto> {
    await this.assertNameFree(outletId, name);
    try {
      const row = await this.prisma.position.create({
        data: { outletId, name: name.trim() },
        select: { id: true, name: true, isActive: true, _count: { select: { users: true } } },
      });
      return toDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(ErrorCode.VALIDATION_ERROR, NAME_TAKEN);
      throw err;
    }
  }

  async rename(outletId: string, id: string, name: string): Promise<PositionDto> {
    await this.requirePosition(outletId, id);
    await this.assertNameFree(outletId, name, id);
    try {
      const row = await this.prisma.position.update({
        where: { id },
        data: { name: name.trim() },
        select: { id: true, name: true, isActive: true, _count: { select: { users: true } } },
      });
      return toDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(ErrorCode.VALIDATION_ERROR, NAME_TAKEN);
      throw err;
    }
  }

  /** Jabatan tidak pernah dihapus: cukup dinonaktifkan agar riwayat dan staf lama tetap utuh. */
  async toggle(outletId: string, id: string): Promise<PositionDto> {
    const current = await this.requirePosition(outletId, id);
    const row = await this.prisma.position.update({
      where: { id },
      data: { isActive: !current.isActive },
      select: { id: true, name: true, isActive: true, _count: { select: { users: true } } },
    });
    return toDto(row);
  }

  private async requirePosition(outletId: string, id: string) {
    const position = await this.prisma.position.findFirst({ where: { id, outletId } });
    if (!position) throw new AppException(ErrorCode.NOT_FOUND, 'Jabatan tidak ditemukan.');
    return position;
  }

  /** Nama jabatan unik per outlet tanpa membedakan huruf besar/kecil. */
  private async assertNameFree(outletId: string, name: string, exceptId?: string): Promise<void> {
    const clash = await this.prisma.position.findFirst({
      where: {
        outletId,
        name: { equals: name.trim(), mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new AppException(ErrorCode.VALIDATION_ERROR, NAME_TAKEN);
  }
}

const toDto = (row: { id: string; name: string; isActive: boolean; _count: { users: number } }): PositionDto => ({
  id: row.id,
  name: row.name,
  isActive: row.isActive,
  staffCount: row._count.users,
});
