import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { createPositionSchema, updatePositionSchema } from 'shared';
import type { ApiSuccess, AuthUser, CreatePositionInput, PositionDto, UpdatePositionInput } from 'shared';
import { Roles } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { uuidParam, ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PositionsService } from './positions.service.js';

@Roles('ADMIN')
@Controller('positions')
export class PositionsController {
  constructor(@Inject(PositionsService) private readonly positions: PositionsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('includeInactive') includeInactive?: string,
  ): Promise<ApiSuccess<PositionDto[]>> {
    return { success: true, data: await this.positions.list(user.outletId, includeInactive === 'true') };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createPositionSchema)) body: CreatePositionInput,
  ): Promise<ApiSuccess<PositionDto>> {
    return { success: true, data: await this.positions.create(user.outletId, body.name) };
  }

  @Patch(':id')
  async rename(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
    @Body(new ZodValidationPipe(updatePositionSchema)) body: UpdatePositionInput,
  ): Promise<ApiSuccess<PositionDto>> {
    return { success: true, data: await this.positions.rename(user.outletId, id, body.name) };
  }

  @Patch(':id/toggle')
  async toggle(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<ApiSuccess<PositionDto>> {
    return { success: true, data: await this.positions.toggle(user.outletId, id) };
  }
}
