import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  artixPageAllowed,
  billzPageAllowed,
  canMutateDeviceLink,
  canMutateDeviceSecrets,
  canMutateDevices,
  canMutateIntegrations,
  deviceControlPageAllowed,
  deviceLinkPageAllowed,
  devicesPageAllowed,
  devicesReadAllowed,
  integrationSysPageAllowed,
  integrationsReadAllowed,
  mehnatPageAllowed,
  onecPageAllowed,
} from './maintenance-access';

test('devices: catalog grant; link child does not unlock devices list', () => {
  assert.equal(devicesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(devicesPageAllowed({ bypass: false, allowed: ['/catalog/devices'] }), true);
  assert.equal(
    devicesPageAllowed({ bypass: false, allowed: ['/catalog/devices?filter=new'] }),
    true,
  );
  assert.equal(
    devicesPageAllowed({ bypass: false, allowed: ['/catalog/devices/link'] }),
    false,
  );
  assert.equal(
    devicesPageAllowed({ bypass: false, allowed: ['/catalog/device-control'] }),
    false,
  );
});

test('device-control + read union', () => {
  assert.equal(
    deviceControlPageAllowed({ bypass: false, allowed: ['/catalog/device-control'] }),
    true,
  );
  assert.equal(
    devicesReadAllowed({ bypass: false, allowed: ['/catalog/device-control'] }),
    true,
  );
  assert.equal(devicesReadAllowed({ bypass: false, allowed: ['/catalog/devices'] }), true);
  assert.equal(devicesReadAllowed({ bypass: false, allowed: ['/payroll'] }), false);
});

test('device-link exact', () => {
  assert.equal(
    deviceLinkPageAllowed({ bypass: false, allowed: ['/catalog/devices/link'] }),
    true,
  );
  assert.equal(deviceLinkPageAllowed({ bypass: false, allowed: ['/catalog/devices'] }), false);
});

test('POS pages + stub query grants', () => {
  assert.equal(artixPageAllowed({ bypass: false, allowed: ['/settings/artix'] }), true);
  assert.equal(
    artixPageAllowed({ bypass: false, allowed: ['/settings/artix/users'] }),
    true,
  );
  assert.equal(billzPageAllowed({ bypass: false, allowed: ['/settings/billz'] }), true);
  assert.equal(
    onecPageAllowed({ bypass: false, allowed: ['/settings?tab=integrations&sys=onec'] }),
    true,
  );
  assert.equal(
    mehnatPageAllowed({
      bypass: false,
      allowed: ['/settings?tab=integrations&sys=mehnat'],
    }),
    true,
  );
  assert.equal(
    onecPageAllowed({ bypass: false, allowed: ['/settings?tab=integrations&sys=esign'] }),
    false,
  );
  assert.equal(
    integrationsReadAllowed({ bypass: false, allowed: ['/settings/iiko'] }),
    true,
  );
  assert.equal(integrationsReadAllowed({ bypass: false, allowed: ['/access'] }), false);
  assert.equal(
    integrationSysPageAllowed({ bypass: false, allowed: ['/settings/artix'] }, 'artix'),
    true,
  );
  assert.equal(
    integrationSysPageAllowed({ bypass: false, allowed: ['/settings/artix'] }, 'iiko'),
    false,
  );
});

test('mutate roles', () => {
  assert.equal(canMutateDevices('hr'), true);
  assert.equal(canMutateDevices('manager'), false);
  assert.equal(canMutateDeviceSecrets('tenant_admin'), true);
  assert.equal(canMutateDeviceSecrets('hr'), false);
  assert.equal(canMutateDeviceLink('platform_admin'), true);
  assert.equal(canMutateDeviceLink('hr'), false);
  assert.equal(canMutateIntegrations('tenant_admin'), true);
  assert.equal(canMutateIntegrations('hr'), false);
});
