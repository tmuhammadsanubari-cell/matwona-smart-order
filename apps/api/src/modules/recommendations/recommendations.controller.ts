import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  recommendationEventBatchSchema,
  type ApiSuccess,
  type AuthUser,
  type RecommendationEventBatchInput,
} from 'shared';
import { z } from 'zod';
import { Public, Roles } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RecommendationsService } from './recommendations.service.js';

const publicRecoQuerySchema = z.object({
  outletId: z.string().trim().min(1, 'outletId wajib diisi').max(64),
  itemIds: z.string().max(2000).optional(),
});

const parseItemIds = (raw?: string) =>
  raw
    ? raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 50)
    : [];

@Controller('recommendations')
export class RecommendationsController {
  constructor(@Inject(RecommendationsService) private readonly recoService: RecommendationsService) {}

  @Roles('ADMIN')
  @Get('rules')
  async getRules(@CurrentUser() user: AuthUser): Promise<ApiSuccess<unknown>> {
    const rules = await this.recoService.getRules(user.outletId);
    return { success: true, data: rules };
  }

  @Roles('ADMIN')
  @Get('model-status')
  async getModelStatus(@CurrentUser() user: AuthUser): Promise<ApiSuccess<unknown>> {
    const status = await this.recoService.getModelStatus(user.outletId);
    return { success: true, data: status };
  }

  @Roles('ADMIN')
  @Get('performance')
  async getPerformance(
    @CurrentUser() user: AuthUser,
    @Query('days', new DefaultValuePipe(7), ParseIntPipe) days: number,
  ): Promise<ApiSuccess<unknown>> {
    const stats = await this.recoService.getPerformanceStats(user.outletId, days);
    return { success: true, data: stats };
  }

  @Roles('ADMIN')
  @Post('retrain')
  @HttpCode(HttpStatus.OK)
  async retrain(@CurrentUser() user: AuthUser): Promise<ApiSuccess<{ triggered: boolean; message: string }>> {
    const result = await this.recoService.triggerRetrain(user.outletId);
    return { success: true, data: result };
  }

  @Public()
  @Get('suggest')
  async suggest(
    @Query(new ZodValidationPipe(publicRecoQuerySchema)) query: { outletId: string; itemIds?: string },
  ): Promise<ApiSuccess<unknown>> {
    const recs = await this.recoService.getRecommendations(query.outletId, parseItemIds(query.itemIds));
    return { success: true, data: recs };
  }

  @Public()
  @Get('public')
  async publicRecommendations(
    @Query(new ZodValidationPipe(publicRecoQuerySchema)) query: { outletId: string; itemIds?: string },
  ): Promise<ApiSuccess<unknown>> {
    const recs = await this.recoService.getRecommendations(query.outletId, parseItemIds(query.itemIds));
    return { success: true, data: recs };
  }

  @Public()
  @Post('events')
  async recordEvents(
    @Body(new ZodValidationPipe(recommendationEventBatchSchema)) body: RecommendationEventBatchInput,
  ): Promise<ApiSuccess<{ recorded: number }>> {
    const result = await this.recoService.recordEvents(body.outletId, body.sessionId, body.events);
    return { success: true, data: result };
  }
}

/** Rute kanonis publik sesuai docs/API.md (`GET /public/recommendations`, fix QA #92). */
@Public()
@Controller('public/recommendations')
export class PublicRecommendationsController {
  constructor(@Inject(RecommendationsService) private readonly recoService: RecommendationsService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(publicRecoQuerySchema)) query: { outletId: string; itemIds?: string },
  ): Promise<ApiSuccess<unknown>> {
    const recs = await this.recoService.getRecommendations(query.outletId, parseItemIds(query.itemIds));
    return { success: true, data: recs };
  }
}

@Controller('public/recommendation-events')
export class PublicRecommendationEventsController {
  constructor(@Inject(RecommendationsService) private readonly recoService: RecommendationsService) {}

  @Public()
  @Post()
  async recordEvents(
    @Body(new ZodValidationPipe(recommendationEventBatchSchema)) body: RecommendationEventBatchInput,
  ): Promise<ApiSuccess<{ recorded: number }>> {
    const result = await this.recoService.recordEvents(body.outletId, body.sessionId, body.events);
    return { success: true, data: result };
  }
}
