import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Put,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsBoolean, IsEmail, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  MyAccess,
  canMutateSmtp,
  smtpPageAllowed,
} from '../access/communications-access';
import { SettingsService } from '../settings/settings.service';
import { MailService } from './mail.service';

class SmtpSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) host?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(65535) port?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() secure?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) user?: string;
  @ApiPropertyOptional({ description: 'Empty keeps the stored password' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  password?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) from?: string;
}

class SmtpTestDto {
  @ApiProperty() @IsEmail() to!: string;
}

@ApiTags('mail')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('mail/settings')
export class MailController {
  constructor(
    private readonly mail: MailService,
    private readonly settings: SettingsService,
  ) {}

  private requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  private async getAccess(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
  }

  private async requireSmtpPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!smtpPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Почта (SMTP)»');
    }
    return tid;
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Get()
  async get(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireSmtpPage(tenantId, user);
    return this.mail.settings(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Put()
  async save(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: SmtpSettingsDto,
  ) {
    const tid = await this.requireSmtpPage(tenantId, user);
    if (!canMutateSmtp(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения SMTP');
    }
    return this.mail.saveSettings(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('test')
  async test(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: SmtpTestDto,
  ) {
    const tid = await this.requireSmtpPage(tenantId, user);
    if (!canMutateSmtp(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения SMTP');
    }
    return this.mail.sendTest(tid, dto.to);
  }
}
