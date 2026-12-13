import { Module } from '@nestjs/common';
import { MeModule } from '../me/me.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';
import { LearningController } from './learning.controller';
import { LearningMeController } from './learning-me.controller';
import { LearningService } from './learning.service';

@Module({
  imports: [AuthModule, StorageModule, NotificationsModule, MeModule],
  controllers: [LearningController, LearningMeController],
  providers: [LearningService],
  exports: [LearningService],
})
export class LearningModule {}