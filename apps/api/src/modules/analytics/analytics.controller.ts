import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  analyticsExportQuerySchema,
  analyticsQuerySchema,
  analyticsTopItemsQuerySchema,
  analyticsTrendQuerySchema,
  type AnalyticsExportQuery,
  type AnalyticsPeakHoursResult,
  type AnalyticsQuery,
  type AnalyticsTopItemsQuery,
  type AnalyticsTrendQuery,
  type ApiSuccess,
  type AuthUser,
  type MenuEngineeringResult,
  type RecommendationPerformanceResult,
} from 'shared';
import { Roles } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AnalyticsService, type AnalyticsSummary } from './analytics.service.js';

@Roles('ADMIN')
@Controller('analytics')
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get('summary')
  async getSummary(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsQuerySchema)) query: AnalyticsQuery,
  ): Promise<ApiSuccess<AnalyticsSummary>> {
    const summary = await this.analytics.getSummary(user.outletId, query.from, query.to, query.source);
    return { success: true, data: summary };
  }

  @Get('sales-trend')
  async getSalesTrend(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsTrendQuerySchema)) query: AnalyticsTrendQuery,
  ) {
    const data = await this.analytics.getSalesTrend(
      user.outletId,
      query.from,
      query.to,
      query.source,
      query.granularity,
    );
    return { success: true, data };
  }

  @Get('top-items')
  async getTopItems(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsTopItemsQuerySchema)) query: AnalyticsTopItemsQuery,
  ) {
    const data = await this.analytics.getTopItems(
      user.outletId,
      query.from,
      query.to,
      query.source,
      query.limit,
      query.sortBy,
    );
    return { success: true, data };
  }

  @Get('peak-hours')
  async getPeakHours(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsQuerySchema)) query: AnalyticsQuery,
  ): Promise<ApiSuccess<AnalyticsPeakHoursResult>> {
    const data = await this.analytics.getPeakHours(user.outletId, query.from, query.to, query.source);
    return { success: true, data };
  }

  @Get('menu-engineering')
  async getMenuEngineering(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsQuerySchema)) query: AnalyticsQuery,
  ): Promise<ApiSuccess<MenuEngineeringResult>> {
    const data = await this.analytics.getMenuEngineering(user.outletId, query.from, query.to, query.source);
    return { success: true, data };
  }

  @Get('recommendation-performance')
  async getRecommendationPerformance(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsQuerySchema)) query: AnalyticsQuery,
  ): Promise<ApiSuccess<RecommendationPerformanceResult>> {
    const data = await this.analytics.getRecommendationPerformance(user.outletId, query.from, query.to);
    return { success: true, data };
  }

  @Get('export.csv')
  async exportCsv(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsExportQuerySchema)) query: AnalyticsExportQuery,
    @Res() res: Response,
  ) {
    const { fileName, content } = await this.analytics.exportCsv(
      user.outletId,
      query.from,
      query.to,
      query.source,
      query.report,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(content);
  }
}
