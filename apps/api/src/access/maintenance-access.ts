/**
 * Pure ACL helpers for Устройства и интеграции / maintenance nav (#83–#93).
 * Managers: page-grant read where product allows. Mutate: HR or admins (varies).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const DEVICES_PAGE = '/catalog/devices';
export const DEVICE_CONTROL_PAGE = '/catalog/device-control';
export const DEVICE_LINK_PAGE = '/catalog/devices/link';
export const ARTIX_PAGE = '/settings/artix';
export const IIKO_PAGE = '/settings/iiko';
export const IIKO_SALES_PAGE = '/settings/iiko-sales';
export const BILLZ_PAGE = '/settings/billz';
export const BILLZ_SALES_PAGE = '/settings/billz-sales';
export const ONEC_PAGE = '/settings?tab=integrations&sys=onec';
export const ESIGN_PAGE = '/settings?tab=integrations&sys=esign';
export const MEHNAT_PAGE = '/settings?tab=integrations&sys=mehnat';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const ADMIN = new Set(['platform_admin', 'tenant_admin']);

function normPath(href: string): { path: string; qs: string } {
  const raw = (href.split('#')[0] || '/').replace(/\/+$/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path: path || '/', qs };
}

function pathOnly(href: string): string {
  return normPath(href).path;
}

function pageOrDeeper(access: MyAccess, page: string): boolean {
  if (access.bypass) return true;
  const p = pathOnly(page);
  return access.allowed.some((g) => {
    const grant = pathOnly(g);
    return grant === p || grant.startsWith(`${p}/`);
  });
}

function exactPath(access: MyAccess, page: string): boolean {
  if (access.bypass) return true;
  const p = pathOnly(page);
  return access.allowed.some((g) => pathOnly(g) === p);
}

/** Query-aware grant for `/settings?tab=integrations&sys=…` stubs. */
function settingsSysAllowed(access: MyAccess, sys: string): boolean {
  if (access.bypass) return true;
  const want = sys.trim();
  return access.allowed.some((g) => {
    const { path, qs } = normPath(g);
    if (path !== '/settings' || !qs) return false;
    const params = new URLSearchParams(qs);
    return params.get('tab') === 'integrations' && params.get('sys') === want;
  });
}

export function devicesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  // `/catalog/devices/link` must not unlock the devices catalog list.
  return access.allowed.some((g) => {
    const { path } = normPath(g);
    if (path === DEVICES_PAGE) return true;
    // nested detail `/catalog/devices/:id` grants
    if (path.startsWith(`${DEVICES_PAGE}/`) && path !== DEVICE_LINK_PAGE) return true;
    return false;
  });
}

export function deviceControlPageAllowed(access: MyAccess): boolean {
  return exactPath(access, DEVICE_CONTROL_PAGE);
}

/** List/get devices used by both devices + device-control UIs. */
export function devicesReadAllowed(access: MyAccess): boolean {
  return devicesPageAllowed(access) || deviceControlPageAllowed(access);
}

export function deviceLinkPageAllowed(access: MyAccess): boolean {
  return exactPath(access, DEVICE_LINK_PAGE) || pageOrDeeper(access, DEVICE_LINK_PAGE);
}

export function artixPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ARTIX_PAGE);
}

export function iikoPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, IIKO_PAGE);
}

export function iikoSalesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, IIKO_SALES_PAGE);
}

export function billzPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, BILLZ_PAGE);
}

export function billzSalesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, BILLZ_SALES_PAGE);
}

export function onecPageAllowed(access: MyAccess): boolean {
  return settingsSysAllowed(access, 'onec');
}

export function esignPageAllowed(access: MyAccess): boolean {
  return settingsSysAllowed(access, 'esign');
}

export function mehnatPageAllowed(access: MyAccess): boolean {
  return settingsSysAllowed(access, 'mehnat');
}

/** Shared GET /settings/integrations for all POS + stub pages. */
export function integrationsReadAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return (
    artixPageAllowed(access) ||
    iikoPageAllowed(access) ||
    iikoSalesPageAllowed(access) ||
    billzPageAllowed(access) ||
    billzSalesPageAllowed(access) ||
    onecPageAllowed(access) ||
    esignPageAllowed(access) ||
    mehnatPageAllowed(access)
  );
}

/** Map Integration.config.sys → page grant. */
export function integrationSysPageAllowed(access: MyAccess, sys?: string | null): boolean {
  if (access.bypass) return true;
  switch ((sys || '').trim()) {
    case 'artix':
      return artixPageAllowed(access);
    case 'iiko':
      return iikoPageAllowed(access);
    case 'iiko_sales':
      return iikoSalesPageAllowed(access);
    case 'billz2':
      return billzPageAllowed(access);
    case 'billz1':
      return billzSalesPageAllowed(access);
    case 'onec':
      return onecPageAllowed(access);
    case 'esign':
      return esignPageAllowed(access);
    case 'mehnat':
      return mehnatPageAllowed(access);
    default:
      return integrationsReadAllowed(access);
  }
}

export function isMaintenanceStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Devices catalog mutate — HR/admins. */
export function canMutateDevices(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Password / confirm-link / connectivity — admins only. */
export function canMutateDeviceSecrets(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

/** Office-link pairing token / clear sessions — admins. */
export function canMutateDeviceLink(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

/** Integrations create/patch/sync — tenant/platform admins. */
export function canMutateIntegrations(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}
