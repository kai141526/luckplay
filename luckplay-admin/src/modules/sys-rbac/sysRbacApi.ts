import { adminFetch, type Operator } from '../../app/api';

export interface OperatorSummaryDTO extends Operator {
  role_codes: string[];
}

export interface RoleSummaryDTO {
  id: string;
  role_code: string;
  role_name: string;
  description: string;
  is_enabled: boolean;
  builtin: boolean;
  operator_count: number;
  menu_ids: string[];
}

export interface MenuAdminItemDTO {
  id: string;
  parent_id: string;
  menu_code: string;
  perm_code: string;
  menu_type: 'DIR' | 'MENU' | 'ACTION';
  title_i18n: Record<string, string>;
  route_path: string;
  sort_order: number;
  is_enabled: boolean;
  protected: boolean;
}

export interface PasswordRuleResult {
  key: string;
  ok: boolean;
  label: string;
}

const WEAK_PASSWORD_BLACKLIST = new Set([
  'password123!',
  'password@123',
  'p@ssword123',
  'p@ssw0rd123',
  'admin@123456',
  'admin123456!',
  'admin@12345',
  'qwerty12345!',
  'qwerty@12345',
  'qwerty123!',
  'luckplay@2026',
  'luckplay123!',
  'luckplay@123',
  '1234567890a!',
  'abc1234567!',
  'welcome123!',
  'test@123456',
]);

function hasSequentialRun(str: string, minRun = 5): boolean {
  if (str.length < minRun) return false;
  let asc = 1;
  let desc = 1;
  for (let i = 1; i < str.length; i += 1) {
    const prev = str.charCodeAt(i - 1);
    const curr = str.charCodeAt(i);
    const sameClass =
      (prev >= 48 && prev <= 57 && curr >= 48 && curr <= 57) ||
      (prev >= 97 && prev <= 122 && curr >= 97 && curr <= 122);
    if (sameClass && curr === prev + 1) {
      asc += 1;
      desc = 1;
    } else if (sameClass && prev === curr + 1) {
      desc += 1;
      asc = 1;
    } else {
      asc = 1;
      desc = 1;
    }
    if (asc >= minRun || desc >= minRun) return true;
  }
  return false;
}

export function evaluatePasswordPolicy(password: string, username: string): { valid: boolean; rules: PasswordRuleResult[] } {
  const s = password ?? '';
  const lower = s.toLowerCase();
  const u = (username ?? '').trim().toLowerCase();
  const hasNoSpace = !/\s/.test(s);
  const rules: PasswordRuleResult[] = [
    { key: 'len', ok: s.length >= 10 && s.length <= 64 && hasNoSpace, label: '长度 10~64 位（无空格）' },
    { key: 'upper', ok: /[A-Z]/.test(s), label: '含大写字母 (A-Z)' },
    { key: 'lower', ok: /[a-z]/.test(s), label: '含小写字母 (a-z)' },
    { key: 'digit', ok: /[0-9]/.test(s), label: '含数字 (0-9)' },
    { key: 'sym', ok: /[^A-Za-z0-9\s]/.test(s), label: '含常规符号 (!@#$...)' },
    {
      key: 'weak',
      ok:
        s.length > 0 &&
        !WEAK_PASSWORD_BLACKLIST.has(lower) &&
        !hasSequentialRun(lower, 5) &&
        !/(qwerty|asdfgh|zxcvbn)/i.test(lower),
      label: '非弱密码 / 连续序列',
    },
    { key: 'user', ok: s.length > 0 && (u.length < 3 || !lower.includes(u)), label: '不包含账号用户名' },
  ];
  return { valid: rules.every((r) => r.ok), rules };
}

export function generateStrongPassword(): string {
  const uppers = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lowers = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const syms = '!@#$%^&*_-+=';
  const all = uppers + lowers + digits + syms;
  const randInt = (max: number) => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  };
  const pick = (pool: string) => pool[randInt(pool.length)];
  const chars = [pick(uppers), pick(lowers), pick(digits), pick(syms)];
  for (let i = 0; i < 10; i += 1) {
    chars.push(pick(all));
  }
  for (let j = chars.length - 1; j > 0; j -= 1) {
    const k = randInt(j + 1);
    const tmp = chars[j];
    chars[j] = chars[k];
    chars[k] = tmp;
  }
  return chars.join('');
}

export function fetchOperators(search = '', status = 'ALL') {
  const qs = new URLSearchParams();
  if (search.trim()) qs.set('search', search.trim());
  if (status && status !== 'ALL') qs.set('status', status);
  const query = qs.toString();
  return adminFetch<{ items: OperatorSummaryDTO[] }>(`/api/v1/admin/sys/operators${query ? `?${query}` : ''}`);
}

export function createOperatorApi(payload: {
  username: string;
  display_name: string;
  password: string;
  is_super_admin: boolean;
  allowed_sites: string[];
  role_codes: string[];
  preferred_locale?: string;
}) {
  return adminFetch<OperatorSummaryDTO>('/api/v1/admin/sys/operators', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateOperatorApi(
  id: string,
  payload: {
    display_name: string;
    is_super_admin: boolean;
    allowed_sites: string[];
    role_codes: string[];
    preferred_locale?: string;
  },
) {
  return adminFetch<OperatorSummaryDTO>(`/api/v1/admin/sys/operators/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function setOperatorStatusApi(id: string, status: 'ACTIVE' | 'DISABLED') {
  return adminFetch<Operator>(`/api/v1/admin/sys/operators/${encodeURIComponent(id)}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });
}

export function resetOperatorPasswordApi(id: string, newPassword: string) {
  return adminFetch<{ reset: boolean; sessions_revoked: boolean }>(
    `/api/v1/admin/sys/operators/${encodeURIComponent(id)}/reset-password`,
    {
      method: 'POST',
      body: JSON.stringify({ new_password: newPassword }),
    },
  );
}

export function fetchRoles() {
  return adminFetch<{ items: RoleSummaryDTO[] }>('/api/v1/admin/sys/roles');
}

export function createRoleApi(payload: { role_code: string; role_name: string; description: string }) {
  return adminFetch<RoleSummaryDTO>('/api/v1/admin/sys/roles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateRoleApi(id: string, payload: { role_name: string; description: string; is_enabled: boolean }) {
  return adminFetch<RoleSummaryDTO>(`/api/v1/admin/sys/roles/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function replaceRoleMenusApi(id: string, menuIds: string[]) {
  return adminFetch<{ updated: boolean; menu_count: number }>(`/api/v1/admin/sys/roles/${encodeURIComponent(id)}/menus`, {
    method: 'PUT',
    body: JSON.stringify({ menu_ids: menuIds }),
  });
}

export function fetchMenus() {
  return adminFetch<{ items: MenuAdminItemDTO[] }>('/api/v1/admin/sys/menus');
}

export function updateMenuApi(id: string, payload: { title_i18n?: Record<string, string>; sort_order: number; is_enabled: boolean }) {
  return adminFetch<MenuAdminItemDTO>(`/api/v1/admin/sys/menus/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function formatMenuTitle(titleI18n: Record<string, string> | undefined, locale: string): string {
  if (!titleI18n) return '';
  return titleI18n[locale] || titleI18n['zh-Hans'] || titleI18n.en || Object.values(titleI18n)[0] || '';
}
