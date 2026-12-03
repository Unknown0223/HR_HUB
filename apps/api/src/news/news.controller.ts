import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { NewsService } from './news.service';
import { Roles } from '../auth/decorators';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  MyAccess,
  canMutateNews,
  canMutateNewsDelete,
  newsReadAllowed,
} from '../access/communications-access';
import { SettingsService } from '../settings/settings.service';

@ApiTags('news')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('news')
export class NewsController {
  constructor(
    private readonly news: NewsService,
    private readonly settings: SettingsService,
  ) {}

  private async getAccess(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
  }

  private async requireNewsRead(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.news.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!newsReadAllowed(access, user.role)) {
      throw new ForbiddenException('Нет доступа к разделу «Новости»');
    }
    return tid;
  }

  @Roles(
    Role.platform_admin,
    Role.tenant_admin,
    Role.hr,
    Role.manager,
    Role.employee,
  )
  @Get()
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireNewsRead(tenantId, user);
    return this.news.list(tid, limit ? Number(limit) : 50);
  }

  @Roles(
    Role.platform_admin,
    Role.tenant_admin,
    Role.hr,
    Role.manager,
    Role.employee,
  )
  @Get('birthdays')
  async birthdays(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireNewsRead(tenantId, user);
    return this.news.birthdays(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      title?: string;
      message?: string;
      body?: string;
      sendToAll?: boolean;
    },
  ) {
    const tid = await this.requireNewsRead(tenantId, user);
    if (!canMutateNews(user.role)) {
      throw new ForbiddenException('Недостаточно прав для публикации новостей');
    }
    return this.news.create(tid, {
      ...body,
      authorName: user?.email || undefined,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete(':id')
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireNewsRead(tenantId, user);
    if (!canMutateNewsDelete(user.role)) {
      throw new ForbiddenException('Недостаточно прав для удаления новостей');
    }
    return this.news.remove(tid, id);
  }
}
