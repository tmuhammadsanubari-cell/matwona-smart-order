import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  attendanceClockSchema,
  attendanceConfigSchema,
  attendanceCorrectionSchema,
  attendanceManualSchema,
} from 'shared';
import type {
  ApiSuccess,
  AttendanceClockInput,
  AttendanceConfigDto,
  AttendanceCorrectionInput,
  AttendanceManualInput,
  AttendanceMonthlySummaryDto,
  AuthUser,
  StaffAttendanceDto,
  StaffPinOptionDto,
} from 'shared';
import { Roles } from '../../common/decorators/auth.decorators.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { uuidParam, ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AttendanceService } from './attendance.service.js';

@Controller('attendance')
export class AttendanceController {
  constructor(@Inject(AttendanceService) private readonly attendance: AttendanceService) {}

  @Roles('CASHIER', 'ADMIN')
  @Get('config')
  async getConfig(@CurrentUser() user: AuthUser): Promise<ApiSuccess<AttendanceConfigDto>> {
    return { success: true, data: await this.attendance.getConfig(user.outletId) };
  }

  @Roles('ADMIN')
  @Patch('config')
  async updateConfig(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(attendanceConfigSchema)) body: AttendanceConfigDto,
  ): Promise<ApiSuccess<AttendanceConfigDto>> {
    return { success: true, data: await this.attendance.updateConfig(user.outletId, body) };
  }

  @Roles('CASHIER', 'ADMIN')
  @Get('staff-options')
  async staffOptions(@CurrentUser() user: AuthUser): Promise<ApiSuccess<StaffPinOptionDto[]>> {
    return { success: true, data: await this.attendance.listStaffOptions(user.outletId) };
  }

  @Roles('CASHIER', 'ADMIN')
  @Post('clock')
  async clock(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(attendanceClockSchema)) body: AttendanceClockInput,
  ): Promise<ApiSuccess<StaffAttendanceDto>> {
    return { success: true, data: await this.attendance.clock(user.outletId, body) };
  }

  @Roles('ADMIN')
  @Post('manual')
  async createManual(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(attendanceManualSchema)) body: AttendanceManualInput,
  ): Promise<ApiSuccess<StaffAttendanceDto>> {
    return { success: true, data: await this.attendance.createManual(user.outletId, user, body) };
  }

  @Roles('ADMIN')
  @Get('summary')
  async summary(
    @CurrentUser() user: AuthUser,
    @Query('month') month?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') userId?: string,
  ): Promise<ApiSuccess<AttendanceMonthlySummaryDto>> {
    return {
      success: true,
      data: await this.attendance.getSummary(user.outletId, { month, from, to, userId }),
    };
  }

  @Roles('ADMIN')
  @Get('export.csv')
  async exportCsv(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('type') type?: 'logs' | 'summary',
    @Query('month') month?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') userId?: string,
  ) {
    const { fileName, content } = await this.attendance.exportCsv(user.outletId, {
      type,
      month,
      from,
      to,
      userId,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(content);
  }

  @Roles('ADMIN')
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') userId?: string,
    @Query('status') status?: string,
  ): Promise<ApiSuccess<StaffAttendanceDto[]>> {
    return { success: true, data: await this.attendance.listLogs(user.outletId, from, to, userId, status) };
  }

  @Roles('ADMIN')
  @Patch(':id')
  async correct(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
    @Body(new ZodValidationPipe(attendanceCorrectionSchema)) body: AttendanceCorrectionInput,
  ): Promise<ApiSuccess<StaffAttendanceDto>> {
    return { success: true, data: await this.attendance.correctRecord(user.outletId, id, user, body) };
  }

  @Roles('ADMIN')
  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<ApiSuccess<{ message: string }>> {
    await this.attendance.deleteRecord(user.outletId, id);
    return { success: true, data: { message: 'Catatan absensi dihapus.' } };
  }
}
