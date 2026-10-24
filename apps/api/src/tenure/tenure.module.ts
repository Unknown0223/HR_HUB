import { Module } from '@nestjs/common';
import { MeModule } from '../me/me.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MeTenureController, TenureController } from './tenure.controller';
import { TenureScheduler } from './tenure.scheduler';
import { TenureService } from './tenure.service';

@Module({
  imports: [MeModule, NotificationsModule],
  controllers: [TenureController, MeTenureController],
  providers: [TenureService, TenureScheduler],
  exports: [TenureService],
})
export class TenureModule {}
