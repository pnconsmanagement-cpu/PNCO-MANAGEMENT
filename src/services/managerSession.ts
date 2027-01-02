/**
 * Phiên của Quản lý khi dữ liệu đã khóa (supabase_khoa_du_lieu.sql): khóa công khai trong trình duyệt không đọc / ghi được
 * nữa, nên app đổi phiên đăng nhập của mình lấy phiên Supabase ngắn hạn từ máy chủ rồi gửi kèm mọi lần đọc / ghi.
 * Chưa khóa thì app chạy y như trước.
 */
import { callChamCong } from './chamCongApi';

export const SESSION_KEY = 'pncons_auth_session';
const TOKEN_KEY = 'pncons_manager_token';
const RENEW_BEFORE_MS = 5 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 1000;

export interface AuthSession {
  username: string;
  token: string;
}

export const readSession = (): AuthSession | null => {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    const session = raw ? JSON.parse(raw) : null;
    return session?.username && session?.token ? session : null;
  } catch {
    return null;
  }
};

export const writeSession = (session: AuthSession, remember: boolean) => {
  const payload = JSON.stringify({ username: session.username, token: session.token });
  try {
    sessionStorage.setItem(SESSION_KEY, payload);
    if (remember) localStorage.setItem(SESSION_KEY, payload);
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
};

// ---------------------------------------------------------------------
export interface ServerStatus {
  /** Máy chủ đã có khóa và đã có tài khoản quản lý: tạo được link riêng từng người */
  ready: boolean;
  /** Đã chạy file SQL khóa dữ liệu */
  locked: boolean;
}

let statusRequest: Promise<ServerStatus | null> | null = null;
let locked = false;

/** null = không hỏi được máy chủ (mất mạng, hoặc app chạy ở nơi không có /api) */
export const getServerStatus = (): Promise<ServerStatus | null> => {
  statusRequest ||= callChamCong<ServerStatus>(null, 8000).then((res) => {
    if (res.ok === false) {
      statusRequest = null;
      return null;
    }
    locked = res.locked;
    return { ready: res.ready, locked: res.locked };
  });
  return statusRequest;
};

export const isDataLocked = () => locked;

// ---------------------------------------------------------------------
interface ManagerToken {
  accessToken: string;
  expiresAt: number;
  /** Phiên app đã đổi lấy mã này; đổi mật khẩu hoặc đăng nhập tài khoản khác thì mã cũ bỏ */
  sessionToken: string;
}

const readToken = (): ManagerToken | null => {
  try {
    return JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
  } catch {
    return null;
  }
};

let retryAt = 0;
let request: Promise<string | null> | null = null;
let sessionRejected = false;

/** Máy chủ vừa báo phiên đăng nhập này hết hiệu lực (đổi mật khẩu, khóa tài khoản). */
export const isSessionRejected = () => sessionRejected;

const isFresh = (t: ManagerToken | null, sessionToken: string, marginMs: number): boolean =>
  Boolean(t && t.sessionToken === sessionToken && t.expiresAt - Date.now() > marginMs);

/** Mã gửi kèm mỗi lần đọc / ghi Supabase. null = dùng khóa công khai như trước (chưa khóa, hoặc chưa đăng nhập). */
export const getManagerToken = async (): Promise<string | null> => {
  const session = readSession();
  if (!session) return null;
  const saved = readToken();
  if (saved && isFresh(saved, session.token, RENEW_BEFORE_MS)) return saved.accessToken;
  const usable = saved && isFresh(saved, session.token, 0) ? saved.accessToken : null;
  if (Date.now() < retryAt) return usable;

  request ||= callChamCong<{ accessToken: string; expiresAt: number }>({ action: 'phien', session }, 15000)
    .then((res) => {
      if (res.ok === false) {
        sessionRejected = res.code === 'HET_PHIEN';
        retryAt = Date.now() + RETRY_AFTER_MS;
        return null;
      }
      sessionRejected = false;
      locked = true;
      const next: ManagerToken = { accessToken: res.accessToken, expiresAt: res.expiresAt, sessionToken: session.token };
      try {
        sessionStorage.setItem(TOKEN_KEY, JSON.stringify(next));
      } catch {}
      return res.accessToken;
    })
    .finally(() => {
      request = null;
    });
  return (await request) || usable;
};

/** Supabase vừa từ chối 1 lần đọc / ghi (vd: dữ liệu vừa được khóa lúc app đang mở): lần sau hỏi lại máy chủ ngay. */
export const noteAccessDenied = () => {
  if (readToken()) return;
  retryAt = 0;
};

export const clearManagerToken = () => {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {}
};

// ---------------------------------------------------------------------
/** Đăng nhập qua máy chủ. Trả về lời báo lỗi, null là thành công. */
export const loginOnServer = async (username: string, password: string, remember: boolean): Promise<string | null> => {
  const res = await callChamCong<{ session: AuthSession }>({ action: 'dang-nhap', username, password });
  if (res.ok === false) return res.loi;
  clearManagerToken();
  retryAt = 0;
  sessionRejected = false;
  writeSession(res.session, remember);
  return null;
};

/** Mã link riêng theo mã nhân viên. reset = true: các link cũ của những người này hết dùng được. */
export const createWorkerLinkTokens = (codes: string[], reset = false) =>
  callChamCong<{ tokens: Record<string, string> }>({ action: 'tao-link', session: readSession(), codes, reset });
