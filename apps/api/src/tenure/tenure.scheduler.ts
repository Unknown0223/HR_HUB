import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ATTENDANCE_TZ } from '../attendance/attendance-day';
import { TenureService } from './tenure.service';

/** Morning run: Bitrix24 refresh, raise suggestions, anniversary and probation notices. */
@Injectable()
export class TenureScheduler {
  private readonly logger = new Logger(TenureScheduler.name);
  private running = false;

  constructor(private readonly tenure: TenureService) {}

  @Cron('0 30 8 * * *', { timeZone: ATTENDANCE_TZ })
  async handleCron() {
    if (this.running) return;
    this.running = true;
    try {
      await this.tenure.runDaily();
    } catch (e) {
      this.logger.warn(`Tenure daily run failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.running = false;
    }
  }
}
