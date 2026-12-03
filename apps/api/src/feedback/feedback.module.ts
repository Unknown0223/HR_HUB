import { Module } from '@nestjs/common';
import { MeModule } from '../me/me.module';
import { NewsModule } from '../news/news.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { BroadcastsService } from './broadcasts.service';
import { FeedbackBotService } from './feedback-bot.service';
import {
  BroadcastsController,
  FeedbackController,
  MeBroadcastsController,
  MeFeedbackController,
} from './feedback.controller';
import { FeedbackService } from './feedback.service';

@Module({
  imports: [MeModule, NewsModule, NotificationsModule, SettingsModule],
  controllers: [FeedbackController, MeFeedbackController, BroadcastsController, MeBroadcastsController],
  providers: [FeedbackService, BroadcastsService, FeedbackBotService],
  exports: [FeedbackService, BroadcastsService, FeedbackBotService],
})
export class FeedbackModule {}
