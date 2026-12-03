/**
 * Pure ACL helpers for Коммуникации / communications nav (#94–#101).
 * Managers: page-grant read where product allows. Mutate: HR/admins (news POST includes manager).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const NEWS_PAGE = '/news';
export const BROADCASTS_PAGE = '/broadcasts';
export const FEEDBACK_PAGE = '/feedback';
export const JOIN_REQUESTS_PAGE = '/employees/join-requests';
export const TELEGRAM_PAGE = '/settings/telegram';
export const PUNCH_VIDEO_PAGE = '/settings/punch-video';
export const SMTP_PAGE = '/settings/smtp';
export const GOOGLE_FORM_PAGE = '/settings/google-form';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const ADMIN = new Set(['platform_admin', 'tenant_admin']);
const NEWS_MUTATE = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);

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

export function newsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, NEWS_PAGE);
}

/** Staff need page grant; employees keep feed without a sidebar grant (product). */
export function newsReadAllowed(access: MyAccess, role?: string | null): boolean {
  if (access.bypass) return true;
  if (role === 'employee') return true;
  return newsPageAllowed(access);
}

export function broadcastsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, BROADCASTS_PAGE);
}

export function feedbackPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => {
    const { path, qs } = normPath(g);
    if (path !== FEEDBACK_PAGE) return false;
    if (!qs) return true;
    const tab = new URLSearchParams(qs).get('tab');
    return !tab || tab === 'stats';
  });
}

export function joinRequestsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, JOIN_REQUESTS_PAGE);
}

export function telegramPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, TELEGRAM_PAGE);
}

export function punchVideoPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, PUNCH_VIDEO_PAGE);
}

export function smtpPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, SMTP_PAGE);
}

export function googleFormPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, GOOGLE_FORM_PAGE);
}

export function isCommunicationsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** News create — HR/admins + managers (matches API @Roles). */
export function canMutateNews(role?: string | null): boolean {
  return Boolean(role && NEWS_MUTATE.has(role));
}

export function canMutateNewsDelete(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateBroadcasts(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateBroadcastsDelete(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutateFeedback(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateFeedbackDelete(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutateJoinRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateTelegramAdmin(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutatePunchVideoSettings(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutatePunchVideoStaff(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateSmtp(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutateGoogleForm(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
