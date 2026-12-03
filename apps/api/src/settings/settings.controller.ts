import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import {
  MyAccess,
  auditPageAllowed,
  canMutateUsersAdmin,
  roleAccessPageAllowed,
  rolesPageAllowed,
  usersPageAllowed,
} from '../access/access-pages-access';
import {
  canMutateIntegrations,
  integrationsReadAllowed,
} from '../access/maintenance-access';
import { telegramPageAllowed } from '../access/communications-access';
import {
  canDeleteDictionaryItems,
  canMutateDictionaries,
  dictCodePageAllowed,
  dictMutateRequiresPageGrant,
} from '../access/dictionaries-access';
import {
  accountSettingsPageAllowed,
  canMutateQuickstart,
  canMutatePersonDocs,
  canMutateSettingsAdmin,
  hrAccountingPageAllowed,
  payrollCalcPageAllowed,
  personDocsPageAllowed,
  quickstartPageAllowed,
  settingsDictCodePageAllowed,
  settingsDictMutateRequiresPageGrant,
  systemSettingsPageAllowed,
  systemSettingsReadAllowed,
} from '../access/settings-access';
import {
  CreateDictionaryDto,
  CreateDictionaryItemDto,
  CreateIntegrationDto,
  ImportDictionaryItemsDto,
  UpdateDictionaryItemDto,
  CreateUserDto,
  ImportPersonDocsDto,
  UpdatePersonDocsImportDto,
  UpdateOrgSettingsDto,
  UpdatePayrollCalcDto,
  UpdateAccountSettingsDto,
  UpdateSystemSettingsDto,
  UpdateQuickstartDto,
  UpdateUserDto,
} from './dto';
import { SettingsService } from './settings.service';

@ApiTags('settings')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  private async getAccess(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
  }

  private async requireUsersPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!usersPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Пользователи»');
    }
    return tid;
  }

  private async requireRolesOrRoleAccessPage(
    tenantId: string | null,
    user: AuthUser,
  ): Promise<string> {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!roleAccessPageAllowed(access) && !rolesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Права ролей» / «Роли»');
    }
    return tid;
  }

  private async requireRoleAccessPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!roleAccessPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Права ролей»');
    }
    return tid;
  }

  private async requireAuditPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!auditPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Журнал аудита»');
    }
    return tid;
  }

  private async requireIntegrationsRead(
    tenantId: string | null,
    user: AuthUser,
  ): Promise<string> {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!integrationsReadAllowed(access) && !telegramPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу интеграций');
    }
    return tid;
  }

  private async requireDictionaryMutate(
    tenantId: string | null,
    user: AuthUser,
    dictionaryId: string,
    opts?: { forDelete?: boolean },
  ): Promise<string> {
    const tid = this.settings.requireTenant(tenantId);
    const dict = await this.settings.getDictionaryMeta(tid, dictionaryId);
    if (opts?.forDelete) {
      if (!canDeleteDictionaryItems(user.role)) {
        throw new ForbiddenException('Недостаточно прав для удаления элементов справочника');
      }
    } else if (!canMutateDictionaries(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения справочника');
    }
    if (settingsDictMutateRequiresPageGrant(dict.code)) {
      const access = await this.getAccess(tid, user);
      if (!settingsDictCodePageAllowed(access, dict.code)) {
        throw new ForbiddenException('Нет доступа к разделу справочника');
      }
      return tid;
    }
    if (dictMutateRequiresPageGrant(dict.code)) {
      const access = await this.getAccess(tid, user);
      if (!dictCodePageAllowed(access, dict.code)) {
        throw new ForbiddenException('Нет доступа к разделу справочника');
      }
      return tid;
    }
    if (dict.kind === 'admin') {
      await this.requireRolesOrRoleAccessPage(tid, user);
    }
    return tid;
  }

  private async requireQuickstartPage(tenantId: string | null, user: AuthUser) {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!quickstartPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Инструкции для быстрого запуска»');
    }
    return tid;
  }

  private async requirePayrollCalcPage(tenantId: string | null, user: AuthUser) {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!payrollCalcPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Расчет зарплаты»');
    }
    return tid;
  }

  private async requireAccountSettingsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!accountSettingsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Настройки счетов»');
    }
    return tid;
  }

  private async requirePersonDocsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!personDocsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Импорт персональных документов»');
    }
    return tid;
  }

  private async requireSystemMutate(tenantId: string | null, user: AuthUser) {
    const tid = this.settings.requireTenant(tenantId);
    if (!canMutateSettingsAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения настроек системы');
    }
    const access = await this.getAccess(tid, user);
    if (!systemSettingsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Настройки системы»');
    }
    return tid;
  }

  private async requireHrAccountingMutate(tenantId: string | null, user: AuthUser) {
    const tid = this.settings.requireTenant(tenantId);
    if (!canMutateSettingsAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения кадрового учета');
    }
    const access = await this.getAccess(tid, user);
    if (!hrAccountingPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Кадровый учет»');
    }
    return tid;
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('org')
  getOrg(@CurrentTenant() tenantId: string | null) {
    // Shared lookup for many catalog pages — role-only read.
    return this.settings.getOrg(this.settings.requireTenant(tenantId));
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('org')
  async updateOrg(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateOrgSettingsDto,
  ) {
    const tid = await this.requireHrAccountingMutate(tenantId, user);
    return this.settings.updateOrg(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('quickstart')
  async getQuickstart(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireQuickstartPage(tenantId, user);
    return this.settings.getQuickstart(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('quickstart')
  async updateQuickstart(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: UpdateQuickstartDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireQuickstartPage(tenantId, user);
    if (!canMutateQuickstart(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения инструкций');
    }
    return this.settings.updateQuickstart(tid, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get('system')
  async getSystem(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!systemSettingsReadAllowed(access, user.role)) {
      throw new ForbiddenException('Нет доступа к разделу «Настройки системы»');
    }
    return this.settings.getSystemSettings(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('system')
  async updateSystem(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateSystemSettingsDto | Record<string, unknown>,
  ) {
    const tid = await this.requireSystemMutate(tenantId, user);
    return this.settings.updateSystemSettings(tid, dto as UpdateSystemSettingsDto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('payroll-calc')
  async getPayrollCalc(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requirePayrollCalcPage(tenantId, user);
    return this.settings.getPayrollCalc(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('payroll-calc')
  async updatePayrollCalc(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdatePayrollCalcDto | Record<string, unknown>,
  ) {
    const tid = await this.requirePayrollCalcPage(tenantId, user);
    if (!canMutateSettingsAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения расчета зарплаты');
    }
    return this.settings.updatePayrollCalc(tid, dto as UpdatePayrollCalcDto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('account-settings')
  async getAccountSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccountSettingsPage(tenantId, user);
    return this.settings.getAccountSettings(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('account-settings')
  async updateAccountSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateAccountSettingsDto | Record<string, unknown>,
  ) {
    const tid = await this.requireAccountSettingsPage(tenantId, user);
    if (!canMutateSettingsAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения настроек счетов');
    }
    return this.settings.updateAccountSettings(tid, dto as UpdateAccountSettingsDto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('account-balance-report')
  async getAccountBalanceReportSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccountSettingsPage(tenantId, user);
    return this.settings.getAccountBalanceReportSettings(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('account-balance-report')
  async updateAccountBalanceReportSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: Record<string, unknown>,
  ) {
    const tid = await this.requireAccountSettingsPage(tenantId, user);
    if (!canMutateSettingsAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения настроек счетов');
    }
    return this.settings.updateAccountBalanceReportSettings(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('users')
  async listUsers(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    // Roles page also loads users; allow either exact users or roles/role-access grants.
    const tid = this.settings.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (
      !usersPageAllowed(access) &&
      !rolesPageAllowed(access) &&
      !roleAccessPageAllowed(access)
    ) {
      throw new ForbiddenException('Нет доступа к разделу «Пользователи»');
    }
    return this.settings.listUsers(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Get('users/scope-options')
  async userScopeOptions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('locationIds') locationIds?: string,
  ) {
    const tid = await this.requireUsersPage(tenantId, user);
    if (!canMutateUsersAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения пользователей');
    }
    return this.settings.userScopeOptions(tid, locationIds);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('users')
  async createUser(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: CreateUserDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireUsersPage(tenantId, user);
    if (!canMutateUsersAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения пользователей');
    }
    return this.settings.createUser(tid, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('users/:id')
  async updateUser(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireUsersPage(tenantId, user);
    if (!canMutateUsersAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения пользователей');
    }
    return this.settings.updateUser(tid, id, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('users/:id/delete')
  async deleteUser(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireUsersPage(tenantId, user);
    if (!canMutateUsersAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения пользователей');
    }
    return this.settings.deleteUser(tid, id, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('role-access')
  async getRoleAccess(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireRolesOrRoleAccessPage(tenantId, user);
    return this.settings.getRoleAccess(tid);
  }

  /** Effective grants for the current user (nav / page gating). */
  @Roles(
    Role.platform_admin,
    Role.tenant_admin,
    Role.hr,
    Role.manager,
    Role.employee,
  )
  @Get('my-access')
  getMyAccess(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    return this.settings.getMyAccess(tenantId, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('role-access')
  async updateRoleAccess(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: { grants?: Record<string, Record<string, boolean>> },
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireRoleAccessPage(tenantId, user);
    if (!canMutateUsersAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения прав ролей');
    }
    return this.settings.updateRoleAccess(tid, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('cbu-rates')
  cbuRates(
    @CurrentTenant() tenantId: string | null,
    @Query('date') date?: string,
  ) {
    this.settings.requireTenant(tenantId);
    return this.settings.fetchCbuRates(date);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('dictionaries')
  listDictionaries(
    @CurrentTenant() tenantId: string | null,
    @Query('kind') kind?: string,
  ) {
    return this.settings.listDictionaries(
      this.settings.requireTenant(tenantId),
      kind,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('dictionaries')
  createDictionary(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: CreateDictionaryDto,
  ) {
    return this.settings.createDictionary(
      this.settings.requireTenant(tenantId),
      dto,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('dictionaries/:id/items')
  async addItem(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @Body() dto: CreateDictionaryItemDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireDictionaryMutate(tenantId, user, id);
    return this.settings.addDictionaryItem(tid, id, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('dictionaries/:id/items/import')
  async importItems(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @Body() dto: ImportDictionaryItemsDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireDictionaryMutate(tenantId, user, id);
    return this.settings.importDictionaryItems(tid, id, dto.items || [], user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('dictionaries/:id/items/:itemId')
  async updateItem(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateDictionaryItemDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireDictionaryMutate(tenantId, user, id);
    return this.settings.updateDictionaryItem(tid, id, itemId, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('dictionaries/:id/items/:itemId/delete')
  async deleteItem(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireDictionaryMutate(tenantId, user, id, {
      forDelete: true,
    });
    return this.settings.deleteDictionaryItem(tid, id, itemId, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('integrations')
  async listIntegrations(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireIntegrationsRead(tenantId, user);
    return this.settings.listIntegrations(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('integrations')
  async createIntegration(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateIntegrationDto,
  ) {
    const tid = await this.requireIntegrationsRead(tenantId, user);
    if (!canMutateIntegrations(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения интеграций');
    }
    return this.settings.createIntegration(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Patch('integrations/:id')
  async updateIntegration(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      isActive?: boolean;
      webhookUrl?: string | null;
      config?: Record<string, unknown>;
    },
  ) {
    const tid = await this.requireIntegrationsRead(tenantId, user);
    if (!canMutateIntegrations(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения интеграций');
    }
    return this.settings.updateIntegration(tid, id, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('integrations/:id/sync')
  async syncIntegration(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireIntegrationsRead(tenantId, user);
    if (!canMutateIntegrations(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения интеграций');
    }
    return this.settings.syncIntegration(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('audit')
  async listAudit(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('entity') entity?: string,
    @Query('entityId') entityId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tid = await this.requireAuditPage(tenantId, user);
    return this.settings.listAudit(tid, {
      entity,
      entityId,
      from,
      to,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('person-docs-import')
  async getPersonDocsImport(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requirePersonDocsPage(tenantId, user);
    return this.settings.getPersonDocsImport(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('person-docs-import')
  async updatePersonDocsImport(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: UpdatePersonDocsImportDto,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requirePersonDocsPage(tenantId, user);
    if (!canMutatePersonDocs(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения импорта документов');
    }
    return this.settings.updatePersonDocsImport(tid, dto, user);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('import-person-docs')
  async importPersonDocs(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: ImportPersonDocsDto,
  ) {
    const tid = await this.requirePersonDocsPage(tenantId, user);
    if (!canMutatePersonDocs(user.role)) {
      throw new ForbiddenException('Недостаточно прав для импорта документов');
    }
    return this.settings.importPersonDocuments(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('person-documents')
  async listPersonDocuments(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requirePersonDocsPage(tenantId, user);
    return this.settings.listPersonDocuments(tid, limit ? Number(limit) : 100);
  }
}
