import { Module } from '@nestjs/common';
import {
  PublicRecommendationEventsController,
  PublicRecommendationsController,
  RecommendationsController,
} from './recommendations.controller.js';
import { RecommendationsService } from './recommendations.service.js';

@Module({
  controllers: [RecommendationsController, PublicRecommendationsController, PublicRecommendationEventsController],
  providers: [RecommendationsService],
  exports: [RecommendationsService],
})
export class RecommendationsModule {}
