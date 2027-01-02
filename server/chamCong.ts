/**
 * Máy chủ của link chấm công riêng từng người và của đăng nhập trang quản lý (/api/cham-cong).
 *
 * Nhân viên: mở link đang dùng, lần đầu trên mỗi máy nhập 6 số cuối CCCD để nhận mã đã ký (HMAC) gắn với đúng 1 người. Mọi lần đọc / lưu đi qua đây,
 * máy chủ tự xác định người đó là ai từ mã, nên sửa link hay sửa dữ liệu gửi lên cũng không chạm được người khác.
 * Khi lưu, máy chủ chỉ nhận các ngày công của tháng; hồ sơ và tiền lương luôn lấy từ Cloud rồi tính lại bằng đúng
 * các hàm mà app đang dùng, nên kết quả giống hệt khi lưu từ app.
 *
 * Quản lý: đổi tài khoản + mật khẩu (sheet Phân quyền) lấy phiên Supabase ngắn hạn có dấu pncons_role = quanly.
 *
 * File chạy trên Vercel là api/cham-cong.js, tạo từ file này bằng `npm run build:api` (Vercel không chạy được import
 * không đuôi). Biến môi trường: SUPABASE_SECRET_KEY (bắt buộc), VITE_SUPABASE_URL hoặc SUPABASE_URL.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Employee, SeasonalWorker } from '../src/types';
import {
  EMPLOYEE_NOT_ON_CLOUD,
  PNCONS_CLIENT_VERSION,
  SEASONAL_WORKER_NOT_ON_CLOUD,
  loadCompanyConfigFromSupabase,
  loadEmployeesFromSupabase,
  loadPeriodLocks,
  loadProjectsFromSupabase,
  loadSeasonalWorkersFromSupabase,
  setSupabaseConfig,
  syncSingleEmployeeToSupabase,
  syncSingleSeasonalWorkerToSupabase,
} from '../src/services/supabaseService';
import { loadSafetyDocs } from '../src/services/hrRecordsService';
import { AppUser, normalizeUsername, sanitizeUsers, sessionTokenFor, verifyPassword } from '../src/services/authService';
import { syncEmployeeForMonth } from '../src/utils/payrollCalculator';
import { getDaysInMonth, updateWorkerMonthlyAttendance } from '../src/utils/seasonalAttendanceHelper';

type PersonType = 'P' | 'S';
type Person = { type: PersonType; id: string; code: string };
type Result = { status: number; body: Record<string, unknown> };

const TABLE: Record<PersonType, 'employees' | 'seasonal_workers'> = { P: 'employees', S: 'seasonal_workers' };
const LINK_VERSIONS_ROW = 'worker_link_versions';

const ok = (body: Record<string, unknown>): Result => ({ status: 200, body: { ok: true, ...body } });
const fail = (status: number, code: string, loi: string): Result => ({ status, body: { ok: false, code, loi } });

// ---------------------------------------------------------------------
// Khóa máy chủ
// ---------------------------------------------------------------------
const serverEnv = () => ({
  url: (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  key: (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
});

/** Dán nhầm khóa công khai (anon / publishable) thì coi như chưa cài, để không khóa nhầm app. */
const isSecretKey = (key: string): boolean => {
  if (key.startsWith('sb_secret_')) return true;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'service_role';
  } catch {
    return false;
  }
};

let admin: SupabaseClient | null = null;
let adminKey = '';

const connect = (): SupabaseClient | null => {
  const { url, key } = serverEnv();
  if (!url.startsWith('https://') || !isSecretKey(key)) return null;
  if (!admin || adminKey !== `${url}|${key}`) {
    admin = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { 'x-pncons-client': PNCONS_CLIENT_VERSION } },
    });
    adminKey = `${url}|${key}`;
    setSupabaseConfig(url, key);
  }
  return admin;
};

// ---------------------------------------------------------------------
// Mã trong link chấm công
// ---------------------------------------------------------------------
const sign = (text: string): string =>
  createHmac('sha256', createHmac('sha256', serverEnv().key).update('pncons-link-v1').digest())
    .update(text)
    .digest('base64url')
    .slice(0, 32);

const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const personKey = (p: Person) => `${p.type}|${p.id}`;

const makeToken = (p: Person, version: number): string => {
  const payload = Buffer.from(JSON.stringify([p.type, p.id, p.code, version])).toString('base64url');
  return `${payload}.${sign(payload)}`;
};

const readToken = (token: unknown): (Person & { version: number }) | null => {
  const [payload, signature, extra] = String(token || '').split('.');
  if (!payload || !signature || extra !== undefined || !sameText(signature, sign(payload))) return null;
  try {
    const [type, id, code, version] = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if ((type !== 'P' && type !== 'S') || !id) return null;
    return { type, id: String(id), code: String(code), version: Number(version) };
  } catch {
    return null;
  }
};

/** Số lần đã "đổi link" của từng người. Không đọc được thì báo lỗi, không đoán. */
const loadLinkVersions = async (db: SupabaseClient): Promise<Record<string, number>> => {
  const { data, error } = await db.from('company_config').select('config_json').eq('id', LINK_VERSIONS_ROW).maybeSingle();
  if (error) throw new Error(error.message);
  return ((data?.config_json as any)?.versions || {}) as Record<string, number>;
};

const LINK_INVALID = 'Link chấm công này không còn dùng được. Hãy xin Quản lý gửi link mới.';

/** Người đang mở link, lấy theo id trong mã đã ký rồi đối chiếu với Cloud. */
const identify = async (db: SupabaseClient, token: unknown): Promise<Person | Result> => {
  const claimed = readToken(token);
  if (!claimed) return fail(401, 'LINK_SAI', LINK_INVALID);
  const [versions, row] = await Promise.all([
    loadLinkVersions(db),
    db.from(TABLE[claimed.type]).select('id, code').eq('id', claimed.id).maybeSingle(),
  ]);
  if (row.error) throw new Error(row.error.message);
  if (!row.data) {
    return fail(403, claimed.type === 'P' ? EMPLOYEE_NOT_ON_CLOUD : SEASONAL_WORKER_NOT_ON_CLOUD, 'Bạn không còn trong danh sách nhân sự.');
  }
  if (claimed.version !== Number(versions[personKey(claimed)] || 0)) return fail(401, 'LINK_SAI', LINK_INVALID);
  return { type: claimed.type, id: claimed.id, code: String(row.data.code || claimed.code) };
};

const MAX_WRONG = 10;
const WRONG_WINDOW_MS = 10 * 60 * 1000;
const wrongTries = new Map<string, { count: number; until: number }>();
const isBlocked = (key: string) => {
  const t = wrongTries.get(key);
  return Boolean(t && t.until > Date.now() && t.count >= MAX_WRONG);
};
const noteWrong = (key: string) => {
  const t = wrongTries.get(key);
  wrongTries.set(key, { count: t && t.until > Date.now() ? t.count + 1 : 1, until: Date.now() + WRONG_WINDOW_MS });
};
const TOO_MANY = 'Nhập sai quá nhiều lần. Hãy đợi 10 phút rồi thử lại.';

/** Mở bằng link cũ (chỉ có mã nhân viên): đúng 6 số cuối CCCD trong hồ sơ thì cấp mã riêng của người đó. */
const confirmIdentity = async (db: SupabaseClient, b: any): Promise<Result> => {
  const code = String(b?.code || '').trim();
  const digits = String(b?.cccd || '').replace(/\D/g, '');
  if (!code || digits.length !== 6) return fail(400, 'SAI_DU_LIEU', 'Hãy nhập đủ 6 số cuối CCCD.');
  const key = `cccd|${code.toUpperCase()}`;
  if (isBlocked(key)) return fail(429, 'THU_QUA_NHIEU', TOO_MANY);
  const [perm, sea, versions] = await Promise.all([
    db.from('employees').select('id, code, id_card, data:employee_data->>idCard').eq('code', code).limit(1),
    db.from('seasonal_workers').select('id, code, id_card, data:worker_data->>idCard').eq('code', code).limit(1),
    loadLinkVersions(db),
  ]);
  if (perm.error || sea.error) throw new Error((perm.error || sea.error)!.message);
  const row: any = perm.data?.[0] || sea.data?.[0];
  const wrong = () => {
    noteWrong(key);
    return fail(401, 'SAI_CCCD', 'Mã nhân viên hoặc số CCCD không đúng. Hãy kiểm tra lại, nếu vẫn không được thì báo Quản lý.');
  };
  if (!row) return wrong();
  const person: Person = { type: perm.data?.[0] ? 'P' : 'S', id: String(row.id), code: String(row.code) };
  const numbers = [row.data, row.id_card].map((v) => String(v || '').replace(/\D/g, '')).filter((v) => v.length >= 9);
  if (numbers.length === 0) return fail(409, 'CHUA_CO_CCCD', 'Hồ sơ của bạn chưa có số CCCD. Hãy báo Quản lý bổ sung rồi thử lại.');
  // App ưu tiên số trong hồ sơ chi tiết, cột id_card có thể là số cũ
  if (!sameText(numbers[0].slice(-6), digits)) return wrong();
  wrongTries.delete(key);
  return ok({ token: makeToken(person, Number(versions[personKey(person)] || 0)) });
};

const isResult = (x: Person | Result): x is Result => 'status' in x;

// ---------------------------------------------------------------------
// Nhân viên: xem và chấm công của chính mình
// ---------------------------------------------------------------------
const loadPerson = async (p: Person, periodCode: string): Promise<Employee | SeasonalWorker | null> => {
  const list =
    p.type === 'P'
      ? await loadEmployeesFromSupabase(periodCode, undefined, p.code)
      : await loadSeasonalWorkersFromSupabase(periodCode, undefined, p.code);
  return (list as (Employee | SeasonalWorker)[] | null)?.find((x) => String(x.id) === p.id) || null;
};

const lastFour = (value?: string): string => {
  const s = String(value || '').trim();
  return s.length > 4 ? `•••• ${s.slice(-4)}` : s;
};

const DAY_FIELDS = ['day', 'dateStr', 'workUnits', 'statusType', 'otHours', 'otMultiplier', 'location', 'note', 'shiftType', 'updatedAt'] as const;

const publicMonths = (months: any): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(months || {})
      .filter(([, rec]) => rec)
      .map(([key, rec]: [string, any]) => [
        key,
        {
          monthKey: rec.monthKey || key,
          month: rec.month,
          year: rec.year,
          totalWorkDays: rec.totalWorkDays,
          totalOtHours: rec.totalOtHours,
          lastSubmittedAt: rec.lastSubmittedAt,
          submittedBy: rec.submittedBy,
          days: Object.fromEntries(
            Object.entries(rec.days || {})
              .filter(([, d]) => d)
              .map(([n, d]: [string, any]) => [n, Object.fromEntries(DAY_FIELDS.filter((f) => d[f] !== undefined).map((f) => [f, d[f]]))])
          ),
        },
      ])
  );

/** Phần hồ sơ trang chấm công cần hiện. Không có tiền lương; số CCCD và số tài khoản chỉ gửi 4 số cuối. */
const publicWorker = (p: Person, person: Employee | SeasonalWorker): Record<string, unknown> => {
  const common = {
    id: p.type === 'P' ? p.code : p.id,
    code: p.code,
    fullName: person.fullName,
    phone: person.phone || '',
    idCard: lastFour(person.idCard),
    bankAccount: lastFour(person.bankAccount),
    bankName: person.bankName || '',
    joinDate: person.joinDate || '',
    isPermanent: p.type === 'P',
    monthlyAttendance: publicMonths(person.monthlyAttendance),
  };
  if (p.type === 'P') {
    const e = person as Employee;
    return {
      ...common,
      trade: e.title || 'Nhân viên chính thức',
      skillLevel: e.department || 'Chính thức',
      project: e.department || 'Văn phòng / Dự án',
      teamName: e.department || 'Phòng ban',
    };
  }
  const w = person as SeasonalWorker;
  return {
    ...common,
    trade: w.trade || '',
    skillLevel: w.skillLevel || '',
    project: w.project || '',
    teamName: w.teamName || '',
    payrollCycleType: w.payrollCycleType,
  };
};

const parseMonth = (b: any): { year: number; month: number } | null => {
  const year = Number(b?.year);
  const month = Number(b?.month);
  return Number.isInteger(year) && Number.isInteger(month) && year >= 2024 && year <= 2100 && month >= 1 && month <= 12
    ? { year, month }
    : null;
};

const periodOf = ({ year, month }: { year: number; month: number }) => `${String(month).padStart(2, '0')}/${year}`;

/** Các ngày đã chốt lương của đúng người này (YYYY-MM-DD). Chưa tạo bảng chốt thì coi như chưa chốt ngày nào. */
const loadLockedDates = async (code: string): Promise<string[]> => {
  const res = await loadPeriodLocks();
  if (!res.success && !res.missingTable) throw new Error(res.error || 'Không đọc được kỳ đã chốt.');
  return [
    ...new Set(
      res.locks
        .filter((l) => (l.worker_codes || []).some((c) => String(c).trim() === code))
        .flatMap((l) => (l.dates || []).map((d) => String(d).slice(0, 10)))
    ),
  ];
};

const workerLoad = async (p: Person, b: any): Promise<Result> => {
  const period = parseMonth(b);
  if (!period) return fail(400, 'SAI_DU_LIEU', 'Tháng không hợp lệ.');
  const [person, projects, config, lockedDates] = await Promise.all([
    loadPerson(p, periodOf(period)),
    loadProjectsFromSupabase(),
    loadCompanyConfigFromSupabase(),
    loadLockedDates(p.code),
  ]);
  if (!person) return fail(503, 'THU_LAI', 'Chưa tải được hồ sơ, hãy thử lại.');
  return ok({
    worker: publicWorker(p, person),
    lockedDates,
    // Tên cũ của dự án nằm trong mô tả; các phần khác của dự án (giá trị hợp đồng, ngân sách…) không gửi
    projects: (projects || []).map((x) => ({
      id: x.id,
      code: x.code,
      name: x.name,
      status: x.status,
      description: (x.description || '').split('\n').filter((l) => l.trim().startsWith('Tên cũ:')).join('\n'),
    })),
    company: config ? { name: config.name, address: config.address, taxCode: config.taxCode, phone: config.phone } : null,
  });
};

const STATUS_UNITS: Record<string, number> = { FULL: 1, LATE: 1, HALF: 0.5, OT_ONLY: 0, ABSENT: 0, LEAVE: 0 };
const timeOf = (v: unknown): number => {
  const t = new Date(String(v || '')).getTime();
  return Number.isFinite(t) ? t : 0;
};

/** Một ngày công do điện thoại gửi lên: chỉ nhận đúng các ô trên bảng chấm công, số công tính lại theo trạng thái. */
const cleanDay = (d: any, day: number, year: number, month: number, now: number) => {
  if (!d || typeof d !== 'object' || !(d.statusType in STATUS_UNITS)) return null;
  const location = String(d.location || '').slice(0, 200);
  const noWork = d.statusType === 'ABSENT' || d.statusType === 'LEAVE';
  const otHours = noWork ? 0 : Math.min(24, Math.max(0, Number(d.otHours) || 0));
  return {
    day,
    dateStr: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
    workUnits: STATUS_UNITS[d.statusType],
    statusType: d.statusType,
    location,
    otHours,
    otMultiplier: 1.5,
    shiftType: 'DAY' as const,
    note: location ? (d.statusType === 'OT_ONLY' ? `Tăng ca tại ${location}` : `Thi công tại ${location}`) : '',
    // Đồng hồ điện thoại chạy nhanh không được làm ngày này "mới hơn" mọi lần sửa sau của Quản lý
    updatedAt: new Date(Math.min(now, timeOf(d.updatedAt) || now)).toISOString(),
  };
};

const sameMark = (a: any, b: any): boolean =>
  a.statusType === b.statusType && Number(a.otHours || 0) === b.otHours && String(a.location || '') === b.location;

const workerSave = async (db: SupabaseClient, p: Person, b: any): Promise<Result> => {
  const period = parseMonth(b);
  if (!period || !b?.days || typeof b.days !== 'object') return fail(400, 'SAI_DU_LIEU', 'Dữ liệu chấm công không hợp lệ.');
  const { year, month } = period;
  const periodCode = periodOf(period);
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const [person, config, lockedDates] = await Promise.all([
    loadPerson(p, periodCode),
    loadCompanyConfigFromSupabase(),
    loadLockedDates(p.code),
  ]);
  if (!person) return fail(503, 'THU_LAI', 'Chưa tải được hồ sơ nên chưa lưu, hãy bấm Lưu Data lại.');

  const locked = new Set(lockedDates);
  const isOpenDay = (day: number) =>
    Number.isInteger(day) && day >= 1 && day <= getDaysInMonth(year, month) && !locked.has(`${monthKey}-${String(day).padStart(2, '0')}`);

  const now = Date.now();
  const days: Record<number, any> = { ...(person.monthlyAttendance?.[monthKey]?.days || {}) };
  for (const [key, raw] of Object.entries(b.days as Record<string, any>)) {
    const day = Number(key);
    if (!isOpenDay(day)) continue;
    const clean = cleanDay(raw, day, year, month, now);
    if (!clean) continue;
    // Ngày không đổi, hoặc trên Cloud đã có bản mới hơn: giữ nguyên bản trên Cloud
    if (days[day] && (sameMark(days[day], clean) || timeOf(raw.updatedAt) <= timeOf(days[day].updatedAt))) continue;
    days[day] = clean;
  }
  const deletedDays: number[] = (Array.isArray(b.deletedDays) ? b.deletedDays : []).map(Number).filter(isOpenDay);
  deletedDays.forEach((day) => delete days[day]);

  const withDeletedFlag = (rec: any) => (deletedDays.length > 0 ? { ...rec, __deletedDays: deletedDays } : rec);
  let res: { success: boolean; message: string; error?: string };
  if (p.type === 'P') {
    const e = person as Employee;
    const rec = updateWorkerMonthlyAttendance({ monthlyAttendance: {} } as SeasonalWorker, year, month, days, 'WORKER').monthlyAttendance![monthKey];
    res = await syncSingleEmployeeToSupabase(
      syncEmployeeForMonth(
        { ...e, monthlyAttendance: { ...(e.monthlyAttendance || {}), [monthKey]: withDeletedFlag(rec) }, updatedAt: now },
        month,
        year,
        config?.standardWorkDays || 26
      ),
      periodCode
    );
  } else {
    const w = updateWorkerMonthlyAttendance(person as SeasonalWorker, year, month, days, 'WORKER');
    res = await syncSingleSeasonalWorkerToSupabase(
      {
        ...w,
        selectedForAttendance: Object.keys(days).length > 0 || Boolean(w.selectedForAttendance),
        updatedAt: now,
        monthlyAttendance: { ...w.monthlyAttendance, [monthKey]: withDeletedFlag(w.monthlyAttendance![monthKey]) },
      },
      periodCode
    );
  }
  if (!res.success) return fail(200, res.error || 'LOI_LUU', res.message || 'Chưa lưu được, hãy bấm Lưu Data lại.');
  // Báo cho trang quản lý đang mở biết có dữ liệu mới
  await db.from('company_config').update({ updated_at: new Date().toISOString() }).eq('id', 'default');
  return ok({});
};

// ---------------------------------------------------------------------
// Quản lý
// ---------------------------------------------------------------------
const loadAccounts = async (db: SupabaseClient): Promise<AppUser[]> => {
  const { data, error } = await db.from('company_config').select('config_json').eq('id', 'app_users').maybeSingle();
  if (error) throw new Error(error.message);
  return sanitizeUsers((data?.config_json as any)?.users);
};

const login = async (db: SupabaseClient, b: any): Promise<Result> => {
  const username = normalizeUsername(String(b?.username || ''));
  const key = `login|${username}`;
  if (isBlocked(key)) return fail(429, 'THU_QUA_NHIEU', TOO_MANY);
  const users = await loadAccounts(db);
  if (users.length === 0) return fail(409, 'CHUA_CO_TAI_KHOAN', 'Chưa có tài khoản nào.');
  const user = users.find((u) => u.username === username);
  if (!user || !verifyPassword(user, String(b?.password || ''))) {
    noteWrong(key);
    return fail(401, 'SAI_MAT_KHAU', 'Sai tên đăng nhập hoặc mật khẩu.');
  }
  if (!user.active) return fail(403, 'TAI_KHOAN_KHOA', 'Tài khoản này đã bị khóa. Vui lòng liên hệ quản trị.');
  wrongTries.delete(key);
  return ok({ session: { username: user.username, token: sessionTokenFor(user) } });
};

/** Phiên đăng nhập app (tên + mã phiên) còn đúng không. Đổi mật khẩu hoặc khóa tài khoản là hết hiệu lực. */
const checkManager = async (db: SupabaseClient, session: any): Promise<AppUser | null> => {
  const users = await loadAccounts(db);
  const user = users.find((u) => u.username === String(session?.username || ''));
  return user && user.active && sameText(String(session?.token || ''), sessionTokenFor(user)) ? user : null;
};

/** Đã chạy supabase_khoa_du_lieu.sql chưa (file đó tạo hàm này sau cùng, trong cùng 1 lần chạy). */
let knownLocked = false;
const isLocked = async (db: SupabaseClient): Promise<boolean> => {
  if (knownLocked) return true;
  const { error } = await db.rpc('pncons_la_quan_ly');
  if (error && error.code !== 'PGRST202' && error.code !== '42883') throw new Error(error.message);
  knownLocked = !error;
  return knownLocked;
};

const status = async (db: SupabaseClient | null): Promise<Result> => {
  if (!db) return ok({ ready: false, locked: false });
  try {
    const [users, locked] = await Promise.all([loadAccounts(db), isLocked(db)]);
    return ok({ ready: users.length > 0, locked });
  } catch (e: any) {
    console.error('[cham-cong] status', e?.message || e);
    return fail(500, 'LOI_MAY_CHU', 'Máy chủ đang bận, hãy thử lại sau ít phút.');
  }
};

const provedUsers = new Set<string>();

/** Cấp phiên Supabase ngắn hạn cho quản lý. Dấu pncons_role chỉ máy chủ đặt được, người tự đăng ký không có. */
const managerSession = async (db: SupabaseClient, user: AppUser): Promise<Result> => {
  const locked = await isLocked(db);
  const proved = provedUsers.has(user.username);
  // Chưa khóa dữ liệu: trình duyệt vẫn dùng khóa cũ. Chỉ thử cấp phiên 1 lần để file SQL khóa biết cách đăng nhập mới chạy được.
  if (!locked && proved) return fail(200, 'CHUA_KHOA', 'Dữ liệu chưa khóa.');
  const email = `${user.username}@quanly.pncons.invalid`;
  const marks = { pncons_role: 'quanly', pncons_user: user.username };
  let link = await db.auth.admin.generateLink({ type: 'magiclink', email });
  if (link.error || link.data.user?.app_metadata?.pncons_role !== 'quanly') {
    const id = link.data?.user?.id;
    const saved = id
      ? await db.auth.admin.updateUserById(id, { app_metadata: marks })
      : await db.auth.admin.createUser({ email, email_confirm: true, app_metadata: marks });
    if (saved.error) throw new Error(`Supabase Auth: ${saved.error.message}`);
    link = await db.auth.admin.generateLink({ type: 'magiclink', email });
    if (link.error) throw new Error(`Supabase Auth: ${link.error.message}`);
  }
  const { url, key } = serverEnv();
  const oneTime = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await oneTime.auth.verifyOtp({ type: 'magiclink', token_hash: link.data.properties!.hashed_token });
  if (error || !data.session) throw new Error(`Supabase Auth: ${error?.message || 'không cấp được phiên'}`);
  provedUsers.add(user.username);
  if (!locked) return fail(200, 'CHUA_KHOA', 'Dữ liệu chưa khóa.');
  return ok({ accessToken: data.session.access_token, expiresAt: (data.session.expires_at || 0) * 1000 });
};

/** Tạo mã link cho 1 hoặc nhiều người; reset = true thì các link cũ của họ hết dùng được. */
const makeLinks = async (db: SupabaseClient, b: any): Promise<Result> => {
  const codes: string[] = [...new Set<string>((Array.isArray(b?.codes) ? b.codes : []).map((c: any) => String(c || '').trim()).filter(Boolean))].slice(0, 2000);
  if (codes.length === 0) return fail(400, 'SAI_DU_LIEU', 'Chưa chọn nhân viên.');
  const people = new Map<string, Person>();
  for (const type of ['P', 'S'] as const) {
    for (let i = 0; i < codes.length; i += 100) {
      const { data, error } = await db.from(TABLE[type]).select('id, code').in('code', codes.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const r of data || []) if (!people.has(String(r.code))) people.set(String(r.code), { type, id: String(r.id), code: String(r.code) });
    }
  }
  const versions = await loadLinkVersions(db);
  if (b?.reset === true) {
    for (const p of people.values()) versions[personKey(p)] = Number(versions[personKey(p)] || 0) + 1;
    const { error } = await db
      .from('company_config')
      .upsert({ id: LINK_VERSIONS_ROW, name: '__LINK_CHAM_CONG__', config_json: { versions }, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) throw new Error(error.message);
  }
  return ok({ tokens: Object.fromEntries([...people].map(([code, p]) => [code, makeToken(p, Number(versions[personKey(p)] || 0))])) });
};

// ---------------------------------------------------------------------
export async function chamCong(method: string, body: any): Promise<Result> {
  const db = connect();
  if (method === 'GET') return await status(db);
  if (method !== 'POST') return fail(405, 'SAI_DU_LIEU', 'Method not allowed');
  if (!db) return fail(503, 'CHUA_CAI', 'Máy chủ chưa cài khóa SUPABASE_SECRET_KEY.');
  try {
    switch (body?.action) {
      case 'xem':
      case 'luu':
      case 'an-toan': {
        const person = await identify(db, body.token);
        if (isResult(person)) return person;
        if (body.action === 'xem') return await workerLoad(person, body);
        if (body.action === 'luu') return await workerSave(db, person, body);
        return ok({ result: await loadSafetyDocs(person.type === 'P' ? 'PERMANENT' : 'SEASONAL', person.code) });
      }
      case 'xac-nhan':
        return await confirmIdentity(db, body);
      case 'dang-nhap':
        return await login(db, body);
      case 'phien':
      case 'tao-link': {
        const user = await checkManager(db, body.session);
        if (!user) return fail(401, 'HET_PHIEN', 'Phiên đăng nhập đã hết hiệu lực, hãy đăng nhập lại.');
        return body.action === 'phien' ? await managerSession(db, user) : await makeLinks(db, body);
      }
      default:
        return fail(400, 'SAI_DU_LIEU', 'Yêu cầu không hợp lệ.');
    }
  } catch (e: any) {
    console.error('[cham-cong]', body?.action, e?.message || e);
    return fail(500, 'LOI_MAY_CHU', 'Máy chủ đang bận, hãy thử lại sau ít phút.');
  }
}

export default async function handler(req: any, res: any) {
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const r = await chamCong(req.method, body || {});
  res.setHeader('Cache-Control', 'no-store');
  return res.status(r.status).json(r.body);
}
