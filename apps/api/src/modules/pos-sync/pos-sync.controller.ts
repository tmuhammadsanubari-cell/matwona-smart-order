import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  applyPosSyncSchema,
  ErrorCode,
  exportTransactionsQuerySchema,
  olseraTestProbeSchema,
  olseraTestTokenSchema,
  posTemplateQuerySchema,
  savePosMappingSchema,
  type ApiSuccess,
  type ApplyPosSyncInput,
  type AuthUser,
  type ExportTransactionsQuery,
  type OlseraTestProbeInput,
  type OlseraTestProbeResult,
  type OlseraTestTokenInput,
  type OlseraTestTokenResult,
  type PosTemplateQuery,
  type RecommendationSyncResultDto,
  type SavePosMappingInput,
  type TransactionCoverageDto,
  type TransactionDuplicateStrategy,
  type TransactionPreviewDto,
} from 'shared';
import { AppException } from '../../common/app.exception.js';
import { Roles } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { MappingEntity } from '../../generated/prisma/client.js';
import { OlseraTestService } from './olsera-test.service.js';
import { PosSyncService, type PreviewResult } from './pos-sync.service.js';

/** Batas ukuran unggahan Excel (.xlsx) / CSV sinkronisasi: 15 MB. */
const MAX_SYNC_FILE_BYTES = 15 * 1024 * 1024;

interface UploadedFileShape {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

function parseOptionalMapping(raw?: string): Record<string, string> | undefined {
  if (!raw?.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppException(ErrorCode.VALIDATION_ERROR, 'Format JSON columnMapping tidak valid.');
  }
  const checked = savePosMappingSchema.shape.mapping.safeParse(parsed);
  if (!checked.success) {
    throw new AppException(
      ErrorCode.VALIDATION_ERROR,
      checked.error.issues[0]?.message ?? 'Pemetaan kolom tidak valid.',
    );
  }
  return checked.data;
}

@Roles('ADMIN')
@Controller('pos-sync')
export class PosSyncController {
  constructor(
    @Inject(PosSyncService) private readonly posSync: PosSyncService,
    @Inject(OlseraTestService) private readonly olseraTest: OlseraTestService,
  ) {}

  // --- Konsol uji read-only Olsera Open API (opsional, dipertahankan) ---

  @Get('olsera-test/endpoints')
  listSafeOlseraEndpoints() {
    return { success: true, data: this.olseraTest.getSafeEndpoints() };
  }

  @Post('olsera-test/token')
  async testOlseraToken(
    @Body(new ZodValidationPipe(olseraTestTokenSchema)) body: OlseraTestTokenInput,
  ): Promise<ApiSuccess<OlseraTestTokenResult>> {
    return { success: true, data: await this.olseraTest.fetchToken(body) };
  }

  @Post('olsera-test/probe')
  async testOlseraReadProbe(
    @Body(new ZodValidationPipe(olseraTestProbeSchema)) body: OlseraTestProbeInput,
  ): Promise<ApiSuccess<OlseraTestProbeResult>> {
    return { success: true, data: await this.olseraTest.probeReadOnly(body) };
  }

  // --- Sinkronisasi utama berbasis upload/unduh file CSV (FR-013, FR-014, S3-26) ---

  @Get('template')
  downloadTemplate(
    @Query(new ZodValidationPipe(posTemplateQuerySchema)) query: PosTemplateQuery,
    @Res() res: Response,
  ) {
    const { fileName, content } = this.posSync.getTemplate(query.entity);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(content);
  }

  @Get('mapping')
  async getMapping(
    @CurrentUser() user: AuthUser,
    @Query('entity') entityStr?: string,
  ): Promise<ApiSuccess<Record<string, string>>> {
    const entity = entityStr === 'HISTORY_IMPORT' ? MappingEntity.HISTORY_IMPORT : MappingEntity.PRODUCT;
    const mapping = await this.posSync.getMapping(user.outletId, entity);
    return { success: true, data: mapping };
  }

  @Put('mapping')
  async saveMapping(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(savePosMappingSchema)) body: SavePosMappingInput,
  ): Promise<ApiSuccess<Record<string, string>>> {
    const entity = body.entity === 'HISTORY_IMPORT' ? MappingEntity.HISTORY_IMPORT : MappingEntity.PRODUCT;
    const result = await this.posSync.saveMapping(user.outletId, entity, body.mapping);
    return { success: true, data: result };
  }

  @Post('preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SYNC_FILE_BYTES } }))
  async preview(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: UploadedFileShape,
    @Body('columnMapping') columnMappingJson?: string,
    @Body('saveMapping') saveMappingFlag?: string,
  ): Promise<ApiSuccess<PreviewResult>> {
    const buffer = file?.buffer;
    if (!buffer || buffer.length === 0) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'File Excel (.xlsx) atau CSV produk wajib diunggah.');
    }

    const mapping = parseOptionalMapping(columnMappingJson);
    const shouldSave = saveMappingFlag === 'true' || saveMappingFlag === '1';

    const result = await this.posSync.previewProducts(
      user.outletId,
      buffer,
      file?.originalname,
      mapping,
      user.id,
      shouldSave,
    );

    return { success: true, data: result };
  }

  @Post('apply')
  async apply(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(applyPosSyncSchema)) body: ApplyPosSyncInput,
  ): Promise<ApiSuccess<{ applied: number; createdCount: number; updatedCount: number }>> {
    const result = await this.posSync.applyProducts(user.outletId, body.logId, user.id);
    return { success: true, data: result };
  }

  @Get('export-transactions')
  async exportTransactions(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(exportTransactionsQuerySchema)) query: ExportTransactionsQuery,
    @Res() res: Response,
  ) {
    const result = await this.posSync.exportTransactions(user.outletId, query.from, query.to, user.id);

    if (result.kind === 'file') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
      return res.send(result.content);
    }

    return res.json({ success: true, data: result });
  }

  @Get('history')
  async history(@CurrentUser() user: AuthUser) {
    const logs = await this.posSync.getLogs(user.outletId);
    return { success: true, data: logs };
  }

  @Get('transactions/coverage')
  async getTransactionCoverage(@CurrentUser() user: AuthUser): Promise<ApiSuccess<TransactionCoverageDto>> {
    const coverage = await this.posSync.getTransactionCoverage(user.outletId);
    return { success: true, data: coverage };
  }

  @Post('transactions/preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SYNC_FILE_BYTES } }))
  async previewTransactions(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: UploadedFileShape,
    @Body('columnMapping') columnMappingJson?: string,
  ): Promise<ApiSuccess<TransactionPreviewDto>> {
    if (!file?.buffer || file.buffer.length === 0) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'File Excel (.xlsx) atau CSV transaksi wajib diunggah.');
    }

    const mapping = parseOptionalMapping(columnMappingJson);
    const result = await this.posSync.previewTransactions(user.outletId, file.buffer, file.originalname, mapping);
    return { success: true, data: result };
  }

  @Post('transactions/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SYNC_FILE_BYTES } }))
  async importTransactions(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: UploadedFileShape,
    @Body('columnMapping') columnMappingJson?: string,
    @Body('saveMapping') saveMappingFlag?: string,
    @Body('duplicateStrategy') duplicateStrategyRaw?: string,
  ): Promise<
    ApiSuccess<{
      importedCount: number;
      updatedCount: number;
      skippedCount: number;
      dateRange: { from: string | null; to: string | null };
      errors: unknown[];
      aiSync?: RecommendationSyncResultDto;
    }>
  > {
    if (!file?.buffer || file.buffer.length === 0) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'File Excel (.xlsx) atau CSV transaksi wajib diunggah.');
    }

    const mapping = parseOptionalMapping(columnMappingJson);
    const shouldSave = saveMappingFlag === 'true' || saveMappingFlag === '1';
    const duplicateStrategy: TransactionDuplicateStrategy =
      duplicateStrategyRaw === 'update' ? 'update' : 'skip';

    const result = await this.posSync.importTransactions(
      user.outletId,
      file.buffer,
      file.originalname,
      user.id,
      mapping,
      shouldSave,
      duplicateStrategy,
    );

    return { success: true, data: result };
  }
}
