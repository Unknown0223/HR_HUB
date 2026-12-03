import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DashboardOverviewService } from './dashboard-overview.service';
import { StorageModule } from '../storage/storage.module';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [StorageModule, SettingsModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardOverviewService],
  exports: [DashboardService, DashboardOverviewService],
})
export class DashboardModule {}
