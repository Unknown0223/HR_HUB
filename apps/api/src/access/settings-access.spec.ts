import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accountPairsPageAllowed,
  accountPairsReadAllowed,
  banksPageAllowed,
  canMutateSettingsAdmin,
  canMutateSettingsCatalog,
  dynamicObjectsApiAllowed,
  hrAccountingPageAllowed,
  payrollCalcPageAllowed,
  quickstartPageAllowed,
  settingsDictCodePageAllowed,
  settingsDictMutateRequiresPageGrant,
  systemSettingsPageAllowed,
  systemSettingsReadAllowed,
} from './settings-access';

test('settings tabs and path pages', () => {
  assert.equal(
    systemSettingsPageAllowed({ bypass: false, allowed: ['/settings?tab=main'] }),
    true,
  );
  assert.equal(
    systemSettingsPageAllowed({ bypass: false, allowed: ['/settings'] }),
    true,
  );
  assert.equal(
    systemSettingsPageAllowed({ bypass: false, allowed: ['/settings?tab=org'] }),
    false,
  );
  assert.equal(
    hrAccountingPageAllowed({ bypass: false, allowed: ['/settings?tab=org'] }),
    true,
  );
  assert.equal(
    quickstartPageAllowed({ bypass: false, allowed: ['/settings/quickstart'] }),
    true,
  );
  assert.equal(
    payrollCalcPageAllowed({ bypass: false, allowed: ['/settings/payroll-calc'] }),
    true,
  );
  assert.equal(
    banksPageAllowed({ bypass: false, allowed: ['/settings/banks'] }),
    true,
  );
});

test('system read: employees without grant', () => {
  assert.equal(
    systemSettingsReadAllowed({ bypass: false, allowed: [] }, 'employee'),
    true,
  );
  assert.equal(
    systemSettingsReadAllowed({ bypass: false, allowed: [] }, 'hr'),
    false,
  );
  assert.equal(
    systemSettingsReadAllowed({ bypass: false, allowed: ['/settings?tab=main'] }, 'hr'),
    true,
  );
});

test('settings dict codes', () => {
  assert.equal(settingsDictMutateRequiresPageGrant('banks'), true);
  assert.equal(settingsDictMutateRequiresPageGrant('coa'), true);
  assert.equal(settingsDictMutateRequiresPageGrant('cashboxes'), true);
  assert.equal(settingsDictMutateRequiresPageGrant('app_roles'), false);
  assert.equal(
    settingsDictCodePageAllowed({ bypass: false, allowed: ['/settings/banks'] }, 'banks'),
    true,
  );
  assert.equal(
    settingsDictCodePageAllowed({ bypass: false, allowed: ['/catalog/coa'] }, 'coa'),
    true,
  );
  assert.equal(
    settingsDictCodePageAllowed({ bypass: false, allowed: ['/settings/banks'] }, 'coa'),
    false,
  );
});

test('account-pairs read union + dynamic objects API', () => {
  assert.equal(
    accountPairsPageAllowed({ bypass: false, allowed: ['/catalog/account-pairs'] }),
    true,
  );
  assert.equal(
    accountPairsReadAllowed({ bypass: false, allowed: ['/catalog/settlements'] }),
    true,
  );
  assert.equal(
    accountPairsReadAllowed({ bypass: false, allowed: ['/settings/payroll-calc'] }),
    true,
  );
  assert.equal(
    accountPairsReadAllowed({ bypass: false, allowed: ['/news'] }),
    false,
  );
  assert.equal(
    dynamicObjectsApiAllowed({ bypass: false, allowed: ['/catalog/dynamic-facts'] }),
    true,
  );
  assert.equal(
    dynamicObjectsApiAllowed({ bypass: false, allowed: ['/catalog/dynamic-objects'] }),
    true,
  );
});

test('mutate roles', () => {
  assert.equal(canMutateSettingsCatalog('hr'), true);
  assert.equal(canMutateSettingsCatalog('manager'), false);
  assert.equal(canMutateSettingsAdmin('tenant_admin'), true);
  assert.equal(canMutateSettingsAdmin('hr'), false);
});
