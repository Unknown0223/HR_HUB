import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DashboardOverviewService } from './dashboard-overview.service';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [StorageModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardOverviewService],
  exports: [DashboardService, DashboardOverviewService],
})
export class DashboardModule {}
