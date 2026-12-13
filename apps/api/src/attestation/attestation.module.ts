import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MeModule } from '../me/me.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { AttestationController } from './attestation.controller';
import { AttestationMeController } from './attestation-me.controller';
import { AttestationService } from './attestation.service';

@Module({
  imports: [AuthModule, StorageModule, NotificationsModule, MeModule],
  controllers: [AttestationController, AttestationMeController],
  providers: [AttestationService],
})
export class AttestationModule {}
