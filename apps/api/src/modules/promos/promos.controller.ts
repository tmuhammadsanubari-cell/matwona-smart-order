import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import {
  createPromoSchema,
  updatePromoSchema,
  type ApiSuccess,
  type AuthUser,
  type CreatePromoInput,
  type PublicPromoDto,
  type UpdatePromoInput,
} from 'shared';
import { Public, Roles } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { uuidParam, ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PromosService, type PromoDto } from './promos.service.js';

/** Promo aktif publik untuk landing page & menu digital (FR-012, FR-020). */
@Public()
@Controller('public/outlets')
export class PublicPromosController {
  constructor(@Inject(PromosService) private readonly promosService: PromosService) {}

  @Get(':slug/promos')
  async listActive(@Param('slug') slug: string): Promise<ApiSuccess<PublicPromoDto[]>> {
    const promos = await this.promosService.listPublicActiveBySlug(slug);
    return { success: true, data: promos };
  }
}

@Roles('ADMIN')
@Controller('promos')
export class PromosController {
  constructor(@Inject(PromosService) private readonly promosService: PromosService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<ApiSuccess<PromoDto[]>> {
    const list = await this.promosService.list(user.outletId);
    return { success: true, data: list };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createPromoSchema)) body: CreatePromoInput,
  ): Promise<ApiSuccess<PromoDto>> {
    const created = await this.promosService.create(user.outletId, body);
    return { success: true, data: created };
  }

  @Put(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
    @Body(new ZodValidationPipe(updatePromoSchema)) body: UpdatePromoInput,
  ): Promise<ApiSuccess<PromoDto>> {
    const updated = await this.promosService.update(user.outletId, id, body);
    return { success: true, data: updated };
  }

  @Patch(':id/toggle')
  async toggle(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<ApiSuccess<PromoDto>> {
    const updated = await this.promosService.toggleActive(user.outletId, id);
    return { success: true, data: updated };
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<ApiSuccess<{ message: string }>> {
    await this.promosService.deletePromo(user.outletId, id);
    return { success: true, data: { message: 'Promo berhasil dihapus.' } };
  }
}
