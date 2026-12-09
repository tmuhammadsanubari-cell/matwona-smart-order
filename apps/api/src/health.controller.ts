import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { Public } from './common/decorators/auth.decorators.js';
import { PrismaService } from './prisma/prisma.service.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Liveness probe cepat (Cloud Run / Docker). */
  @Get()
  check() {
    return { success: true, data: { status: 'ok', service: 'api', time: new Date().toISOString() } };
  }

  /** Readiness probe: memastikan koneksi PostgreSQL siap menerima trafik. */
  @Get('ready')
  async ready() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return {
        success: true,
        data: { status: 'ready', service: 'api', db: 'ok', time: new Date().toISOString() },
      };
    } catch {
      throw new ServiceUnavailableException({
        success: false,
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Database belum siap menerima koneksi.' },
      });
    }
  }
}
