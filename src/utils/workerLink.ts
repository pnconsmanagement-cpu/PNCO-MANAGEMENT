/**
 * Trang chấm công chỉ của 1 người: mọi lần đọc / lưu đi qua /api/cham-cong bằng mã do máy chủ ký, không bao giờ đọc
 * thẳng Supabase. Mã lấy từ link (?view=chamcong&t=<mã>), hoặc từ máy này sau khi người mở link cũ đã xác nhận CCCD.
 */
const readToken = (): string => {
  if (typeof window === 'undefined') return '';
  // Trình duyệt trong Zalo có thể cắt bớt phần trước hoặc sau dấu # nên mã được đặt ở cả hai nơi
  const match = `${window.location.search}${window.location.hash}`.match(/[?&#]t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
  return match ? match[1] : '';
};

let token = readToken();
const isTokenInLink = Boolean(token);

const savedKey = (workerCode: string) => `pncons_link_token_${workerCode.trim().toUpperCase()}`;

/** Dùng mã đã lưu trên máy này cho đúng nhân viên trong link cũ. Trả về false nếu máy này chưa xác nhận. */
export const restoreToken = (workerCode: string): boolean => {
  try {
    token = localStorage.getItem(savedKey(workerCode)) || '';
  } catch {}
  return Boolean(token);
};

export const saveToken = (workerCode: string, value: string) => {
  token = value;
  try {
    localStorage.setItem(savedKey(workerCode), value);
  } catch {}
};

/** Mã lưu trên máy không còn đúng (Quản lý đã đăng xuất máy này): bỏ đi để xác nhận lại. Mã nằm trong link thì không bỏ được. */
export const dropSavedToken = (workerCode: string): boolean => {
  if (isTokenInLink) return false;
  try {
    localStorage.removeItem(savedKey(workerCode));
  } catch {}
  return true;
};

export const getWorkerLinkToken = (): string => token;
export const isWorkerLinkPage = (): boolean => Boolean(token);

/** Mã nhân viên ghi trong link, chỉ để hiện trong lúc chờ tải. Máy chủ không tin giá trị này. */
export const getWorkerLinkCode = (): string => {
  try {
    const bytes = Uint8Array.from(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return String(JSON.parse(new TextDecoder().decode(bytes))[2] || '');
  } catch {
    return '';
  }
};
