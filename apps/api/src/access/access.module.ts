import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';

@Module({
  imports: [SettingsModule],
  controllers: [AccessController],
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}
