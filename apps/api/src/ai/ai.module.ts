import { Module, forwardRef } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { RecruitmentModule } from '../recruitment/recruitment.module';
import { SettingsModule } from '../settings/settings.module';
import { TenureModule } from '../tenure/tenure.module';
import { AiAssistantService } from './ai-assistant.service';
import { AiSettingsService } from './ai-settings.service';
import { AiToolsService } from './ai-tools.service';
import { AiController, AiProvidersController } from './ai.controller';
import { LlmRouter } from './llm-router';

@Module({
  imports: [CatalogModule, DashboardModule, forwardRef(() => RecruitmentModule), SettingsModule, TenureModule],
  controllers: [AiController, AiProvidersController],
  providers: [
    // One router per process so provider cooldowns are shared by all requests.
    { provide: LlmRouter, useFactory: () => new LlmRouter() },
    AiSettingsService,
    AiToolsService,
    AiAssistantService,
  ],
  exports: [AiSettingsService, LlmRouter],
})
export class AiModule {}
