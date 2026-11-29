import { Module } from '@nestjs/common';
import { PromosController, PublicPromosController } from './promos.controller.js';
import { PromosService } from './promos.service.js';

@Module({
  controllers: [PromosController, PublicPromosController],
  providers: [PromosService],
  exports: [PromosService],
})
export class PromosModule {}
