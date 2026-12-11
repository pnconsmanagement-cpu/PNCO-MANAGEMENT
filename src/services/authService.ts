/**
 * PHÂN QUYỀN & ĐĂNG NHẬP
 *
 * - Danh sách tài khoản được lưu trên Supabase trong bảng company_config, dòng id = 'app_users'
 *   (không cần tạo bảng mới, không cần chạy thêm SQL). Mỗi máy giữ thêm 1 bản sao trong
 *   localStorage để vẫn đăng nhập được khi mất mạng.
 * - Mật khẩu KHÔNG lưu dạng chữ thường: chỉ lưu mã băm SHA-256 (có muối riêng cho từng tài khoản).
 * - Link chấm công di động cho thợ (?view=chamcong / ?worker=...) KHÔNG cần đăng nhập.
 */
import { getSupabaseClient, isSupabaseConfigured } from './supabaseService';

export type UserRole = 'ADMIN' | 'KE_TOAN' | 'CHAM_CONG' | 'TUY_CHINH';

/** Các "sheet" / màn hình có thể cấp quyền xem */
export type PermissionKey =
  | 'HR_RECORDS'
  | 'HR_EXPIRY'
  | 'HR_PROJECT_CHECK'
  | 'PERM_LIST'
  | 'PERM_ATTENDANCE'
  | 'PERM_PAYROLL'
  | 'PERM_ADVANCES'
  | 'SEA_LIST'
  | 'SEA_ATTENDANCE'
  | 'SEA_PAYROLL'
  | 'SEA_ADVANCES'
  | 'PROJECTS'
  | 'FINANCIAL_REPORT'
  | 'DATA_AUDIT'
  | 'SETTINGS';

export const PERMISSION_DEFS: Array<{ key: PermissionKey; label: string; group: string }> = [
  { key: 'HR_RECORDS', label: '0.1 Hồ sơ nhân sự (xem & sửa giấy tờ)', group: 'Quản lý hồ sơ nhân sự' },
  { key: 'HR_EXPIRY', label: '0.2 Cảnh báo hết hạn', group: 'Quản lý hồ sơ nhân sự' },
  { key: 'HR_PROJECT_CHECK', label: '0.3 Kiểm tra vào dự án', group: 'Quản lý hồ sơ nhân sự' },
  { key: 'PERM_LIST', label: '1.1 Danh sách NV chính thức', group: 'Nhân viên chính thức' },
  { key: 'PERM_ATTENDANCE', label: '1.2 Chấm công chính thức', group: 'Nhân viên chính thức' },
  { key: 'PERM_PAYROLL', label: '1.3 Bản lương chính thức', group: 'Nhân viên chính thức' },
  { key: 'PERM_ADVANCES', label: '1.4 Ứng lương chính thức', group: 'Nhân viên chính thức' },
  { key: 'SEA_LIST', label: '2.1 Danh sách thời vụ', group: 'Nhân viên thời vụ' },
  { key: 'SEA_ATTENDANCE', label: '2.2 Chấm công thời vụ', group: 'Nhân viên thời vụ' },
  { key: 'SEA_PAYROLL', label: '2.3 Bản lương thời vụ', group: 'Nhân viên thời vụ' },
  { key: 'SEA_ADVANCES', label: '2.4 Ứng lương thời vụ', group: 'Nhân viên thời vụ' },
  { key: 'PROJECTS', label: '3. Dự án công trình', group: 'Khác' },
  { key: 'FINANCIAL_REPORT', label: '4. Báo cáo tài chính', group: 'Khác' },
  { key: 'DATA_AUDIT', label: '5. Kiểm tra dữ liệu', group: 'Khác' },
  { key: 'SETTINGS', label: 'Cấu hình (Công ty, Supabase, Zalo, Nhập file)', group: 'Khác' },
];

export const ALL_PERMISSIONS: PermissionKey[] = PERMISSION_DEFS.map((p) => p.key);

export const ROLE_DEFS: Record<UserRole, { label: string; description: string; defaults: PermissionKey[] }> = {
  ADMIN: {
    label: 'Quản trị',
    description: 'Toàn quyền, được quản lý tài khoản & phân quyền',
    defaults: ALL_PERMISSIONS,
  },
  KE_TOAN: {
    label: 'Kế toán',
    description: 'Xem/sửa chấm công, lương, ứng, dự án, báo cáo',
    defaults: ALL_PERMISSIONS.filter((k) => k !== 'SETTINGS'),
  },
  CHAM_CONG: {
    label: 'Chấm công',
    description: 'Chỉ danh sách nhân sự, chấm công và dự án (không xem lương)',
    defaults: ['HR_EXPIRY', 'HR_PROJECT_CHECK', 'PERM_LIST', 'PERM_ATTENDANCE', 'SEA_LIST', 'SEA_ATTENDANCE', 'PROJECTS'],
  },
  TUY_CHINH: {
    label: 'Tùy chỉnh',
    description: 'Tự chọn từng sheet được xem',
    defaults: [],
  },
};

export interface AppUser {
  username: string; // tên đăng nhập (chữ thường, không dấu)
  fullName: string;
  role: UserRole;
  permissions: PermissionKey[];
  active: boolean;
  salt: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface AuthSession {
  username: string;
  token: string;
}

const USERS_CACHE_KEY = 'pncons_app_users_cache';
const SESSION_KEY = 'pncons_auth_session';
const CLOUD_ROW_ID = 'app_users';

// ---------------------------------------------------------------------
// SHA-256 (thuần JS — chạy được cả khi mở app qua http, không cần crypto.subtle)
// ---------------------------------------------------------------------
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export const sha256Hex = (message: string): string => {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const totalLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(totalLen - 4, bitLen >>> 0);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h)
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
};

const HASH_ROUNDS = 1000;

export const hashPassword = (password: string, salt: string): string => {
  let out = sha256Hex(`${salt}:${password}`);
  for (let i = 1; i < HASH_ROUNDS; i++) out = sha256Hex(`${salt}:${out}`);
  return out;
};

export const randomSalt = (): string => {
  const arr = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

/** Chuẩn hóa tên đăng nhập: chữ thường, bỏ dấu, chỉ a-z 0-9 . _ - */
export const normalizeUsername = (raw: string): string =>
  String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9._-]/g, '');

export const MIN_PASSWORD_LENGTH = 6;

export const validatePassword = (pw: string): string | null => {
  if (!pw || pw.length < MIN_PASSWORD_LENGTH) return `Mật khẩu phải có ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`;
  return null;
};

export const createUserRecord = (input: {
  username: string;
  fullName: string;
  role: UserRole;
  permissions?: PermissionKey[];
  password: string;
}): AppUser => {
  const salt = randomSalt();
  const now = new Date().toISOString();
  return {
    username: normalizeUsername(input.username),
    fullName: input.fullName.trim(),
    role: input.role,
    permissions: input.role === 'ADMIN' ? [...ALL_PERMISSIONS] : input.permissions || [...ROLE_DEFS[input.role].defaults],
    active: true,
    salt,
    passwordHash: hashPassword(input.password, salt),
    createdAt: now,
    updatedAt: now,
  };
};

export const withNewPassword = (user: AppUser, password: string): AppUser => {
  const salt = randomSalt();
  return { ...user, salt, passwordHash: hashPassword(password, salt), updatedAt: new Date().toISOString() };
};

export const verifyPassword = (user: AppUser, password: string): boolean =>
  hashPassword(password, user.salt) === user.passwordHash;

/** Quyền thực tế của tài khoản (Quản trị luôn có toàn quyền) */
export const effectivePermissions = (user: AppUser | null | undefined): Set<PermissionKey> => {
  if (!user) return new Set();
  if (user.role === 'ADMIN') return new Set(ALL_PERMISSIONS);
  return new Set((user.permissions || []).filter((p) => ALL_PERMISSIONS.includes(p)));
};

// ---------------------------------------------------------------------
// Lưu / tải danh sách tài khoản
// ---------------------------------------------------------------------
const sanitizeUsers = (raw: unknown): AppUser[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((u: any) => u && typeof u.username === 'string' && u.passwordHash && u.salt)
    .map((u: any) => ({
      username: normalizeUsername(u.username),
      fullName: String(u.fullName || u.username),
      role: (['ADMIN', 'KE_TOAN', 'CHAM_CONG', 'TUY_CHINH'].includes(u.role) ? u.role : 'TUY_CHINH') as UserRole,
      permissions: Array.isArray(u.permissions) ? u.permissions.filter((p: any) => ALL_PERMISSIONS.includes(p)) : [],
      active: u.active !== false,
      salt: String(u.salt),
      passwordHash: String(u.passwordHash),
      createdAt: String(u.createdAt || ''),
      updatedAt: String(u.updatedAt || ''),
      lastLoginAt: u.lastLoginAt ? String(u.lastLoginAt) : undefined,
    }));
};

export const loadCachedUsers = (): AppUser[] => {
  try {
    return sanitizeUsers(JSON.parse(localStorage.getItem(USERS_CACHE_KEY) || '[]'));
  } catch {
    return [];
  }
};

const writeCache = (users: AppUser[]) => {
  try {
    localStorage.setItem(USERS_CACHE_KEY, JSON.stringify(users));
  } catch {}
};

export type LoadUsersResult =
  /** Tải được từ Cloud (có thể là danh sách rỗng nếu chưa ai tạo tài khoản) */
  | { source: 'cloud'; users: AppUser[] }
  /** Máy chưa kết nối Supabase: dùng danh sách trên máy này */
  | { source: 'local'; users: AppUser[] }
  /** Có Supabase nhưng tải lỗi (mất mạng...): dùng bản sao trên máy, KHÔNG được tạo tài khoản quản trị đầu tiên */
  | { source: 'cache'; users: AppUser[]; error: string };

export const loadUsers = async (): Promise<LoadUsersResult> => {
  const cached = loadCachedUsers();
  if (!isSupabaseConfigured()) return { source: 'local', users: cached };
  const client = getSupabaseClient();
  if (!client) return { source: 'local', users: cached };
  try {
    const { data, error } = await client
      .from('company_config')
      .select('config_json')
      .eq('id', CLOUD_ROW_ID)
      .maybeSingle();
    if (error) return { source: 'cache', users: cached, error: error.message };
    const users = sanitizeUsers((data?.config_json as any)?.users);
    writeCache(users);
    return { source: 'cloud', users };
  } catch (e: any) {
    return { source: 'cache', users: cached, error: e?.message || String(e) };
  }
};

export const saveUsers = async (users: AppUser[]): Promise<{ success: boolean; message: string }> => {
  const clean = sanitizeUsers(users);
  writeCache(clean);
  if (!isSupabaseConfigured()) {
    return { success: true, message: 'Đã lưu trên máy này (chưa kết nối Supabase Cloud).' };
  }
  const client = getSupabaseClient();
  if (!client) return { success: true, message: 'Đã lưu trên máy này (chưa kết nối Supabase Cloud).' };
  try {
    const { error } = await client.from('company_config').upsert(
      {
        id: CLOUD_ROW_ID,
        name: '__PHAN_QUYEN__',
        config_json: { kind: 'app_users', users: clean },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (error) return { success: false, message: `Lưu lên Cloud thất bại: ${error.message}` };
    return { success: true, message: 'Đã lưu danh sách tài khoản lên Cloud.' };
  } catch (e: any) {
    return { success: false, message: `Lưu lên Cloud thất bại: ${e?.message || String(e)}` };
  }
};

// ---------------------------------------------------------------------
// Phiên đăng nhập
// ---------------------------------------------------------------------
const sessionTokenFor = (user: AppUser) => sha256Hex(`${user.username}|${user.passwordHash}|pncons-session`);

export const saveSession = (user: AppUser, remember: boolean) => {
  const payload = JSON.stringify({ username: user.username, token: sessionTokenFor(user) } as AuthSession);
  try {
    sessionStorage.setItem(SESSION_KEY, payload);
    if (remember) localStorage.setItem(SESSION_KEY, payload);
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
};

/** Phiên hiện tại có được "Ghi nhớ đăng nhập" không */
export const isSessionRemembered = (): boolean => {
  try {
    return Boolean(localStorage.getItem(SESSION_KEY));
  } catch {
    return false;
  }
};

export const clearSession = () => {
  try {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  } catch {}
};

/** Tìm tài khoản đang đăng nhập (phiên mất hiệu lực khi tài khoản bị khóa/xóa hoặc đổi mật khẩu) */
export const resolveSession = (users: AppUser[]): AppUser | null => {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
  } catch {}
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as AuthSession;
    const user = users.find((u) => u.username === s.username);
    if (!user || !user.active || sessionTokenFor(user) !== s.token) return null;
    return user;
  } catch {
    return null;
  }
};
