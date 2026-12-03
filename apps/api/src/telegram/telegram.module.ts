import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { RecruitmentModule } from '../recruitment/recruitment.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { SettingsModule } from '../settings/settings.module';
import { TenureModule } from '../tenure/tenure.module';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    NotificationsModule,
    StorageModule,
    RecruitmentModule,
    FeedbackModule,
    TenureModule,
    SettingsModule,
  ],
  controllers: [TelegramController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
