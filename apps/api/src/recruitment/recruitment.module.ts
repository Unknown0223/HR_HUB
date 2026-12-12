import { Module, forwardRef } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EmployeesModule } from '../employees/employees.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { AiModule } from '../ai/ai.module';
import { RecruitmentController } from './recruitment.controller';
import { PublicCareersController } from './public-careers.controller';
import { RecruitmentService } from './recruitment.service';
import { RecruitmentBotService } from './recruitment-bot.service';

@Module({
  imports: [PrismaModule, EmployeesModule, NotificationsModule, SettingsModule, forwardRef(() => AiModule)],
  controllers: [RecruitmentController, PublicCareersController],
  providers: [RecruitmentService, RecruitmentBotService],
  exports: [RecruitmentService, RecruitmentBotService],
})
export class RecruitmentModule {}
