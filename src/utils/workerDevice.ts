/**
 * Máy của nhân viên / thợ: máy đã mở link chấm công. Máy này không được vào trang quản lý lương
 * (trang quản lý dùng chung địa chỉ với link chấm công và không hỏi mật khẩu).
 * Đây là lớp chặn ở giao diện: link chấm công vẫn chứa khóa kết nối, người rành kỹ thuật vẫn lấy được.
 */
const WORKER_DEVICE_KEY = 'pncons_worker_device';

const isPhoneOrTablet = (): boolean =>
  /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) ||
  (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Gọi TRƯỚC khi app lưu khóa từ link, để còn biết máy này đã có khóa của trang quản lý từ trước hay chưa. */
export const rememberWorkerDevice = (): void => {
  try {
    const { search, hash } = window.location;
    const isAttendanceLink = /[?&](view=chamcong|worker=)/i.test(search) || /^#chamcong/i.test(hash);
    if (isAttendanceLink) {
      // Máy tính đã kết nối sẵn là máy của Quản lý mở thử link -> không chặn. Điện thoại thì luôn tính là máy nhân viên.
      const alreadyConnected = Boolean(localStorage.getItem('supabase_config_anon_key'));
      if (isPhoneOrTablet() || !alreadyConnected) localStorage.setItem(WORKER_DEVICE_KEY, '1');
      return;
    }
    // Link "Máy 2" do Quản lý tạo từ trang quản lý -> máy này được dùng trang quản lý
    if (/[?&#](sb_url|supabase_url)=/.test(search + hash) && /[?&#](sb_key|supabase_key)=/.test(search + hash)) {
      localStorage.removeItem(WORKER_DEVICE_KEY);
    }
  } catch {}
};

export const isWorkerDevice = (): boolean => {
  try {
    return localStorage.getItem(WORKER_DEVICE_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Máy nhân viên từng mở link kiểu cũ còn giữ khóa Supabase và bản sao dữ liệu cả công ty: xóa khi mở link mới.
 * Giữ lại các ngày công người đó đang chấm (pncons_mobile_days_...).
 */
export const forgetCompanyData = (): void => {
  try {
    for (const key of Object.keys(localStorage)) {
      if (/^(payroll_|supabase_config_|pncons_mobile_worker_)/.test(key) || key === 'pncons_app_users_cache') {
        localStorage.removeItem(key);
      }
    }
  } catch {}
};
