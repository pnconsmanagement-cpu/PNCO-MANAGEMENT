/**
 * BẢO VỆ KHI BỘ NHỚ TRÌNH DUYỆT (localStorage ~5MB) BỊ ĐẦY
 *
 * Trước đây khi localStorage đầy, mọi lệnh localStorage.setItem ném lỗi QuotaExceededError,
 * làm nút "Lưu Data" dừng giữa chừng TRƯỚC KHI đẩy dữ liệu lên Supabase (và báo nhầm là "lỗi kết nối").
 *
 * Module này bọc localStorage.setItem cho toàn ứng dụng:
 *  1. Khi đầy: tự xóa các bản sao bộ nhớ đệm theo tháng cũ nhất (payroll_month_YYYY_MM,
 *     pncons_mobile_days_<mã>_<năm>_<tháng>) — dữ liệu thật vẫn nằm trên Supabase — rồi ghi lại.
 *  2. Nếu vẫn không ghi được: KHÔNG ném lỗi nữa (để việc lưu lên Supabase vẫn chạy tiếp),
 *     đồng thời phát sự kiện 'pncons-storage-full' để giao diện cảnh báo người dùng.
 */

export const STORAGE_FULL_EVENT = 'pncons-storage-full';

const MONTH_SLOT_RE = /^payroll_month_(\d{4})_(\d{2})$/;
const MOBILE_DAYS_RE = /^pncons_mobile_days_.+_(\d{4})_(\d{1,2})$/;

const isQuotaError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
};

/** Danh sách khóa bộ nhớ đệm theo tháng có thể xóa, cũ nhất trước. */
const listEvictableKeys = (storage: Storage, keepKey: string): string[] => {
  const items: Array<{ key: string; order: number }> = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || k === keepKey) continue;
    const m = k.match(MONTH_SLOT_RE) || k.match(MOBILE_DAYS_RE);
    if (m) items.push({ key: k, order: Number(m[1]) * 100 + Number(m[2]) });
  }
  return items.sort((a, b) => a.order - b.order).map((x) => x.key);
};

let installed = false;
let lastWarnAt = 0;

export const installSafeLocalStorage = (): void => {
  if (installed || typeof window === 'undefined' || typeof Storage === 'undefined') return;
  installed = true;
  const originalSetItem = Storage.prototype.setItem;

  Storage.prototype.setItem = function (this: Storage, key: string, value: string): void {
    try {
      originalSetItem.call(this, key, value);
      return;
    } catch (err) {
      if (!isQuotaError(err)) throw err;
    }

    // Đầy bộ nhớ: xóa dần bộ nhớ đệm theo tháng cũ nhất rồi thử lại
    const evictable = listEvictableKeys(this, key);
    for (const k of evictable) {
      try {
        this.removeItem(k);
      } catch {}
      try {
        originalSetItem.call(this, key, value);
        console.warn(`[Storage] Bộ nhớ trình duyệt đầy — đã dọn bộ nhớ đệm cũ để lưu "${key}".`);
        return;
      } catch (err) {
        if (!isQuotaError(err)) throw err;
      }
    }

    // Vẫn không đủ chỗ: bỏ qua bản lưu trên máy, KHÔNG chặn việc lưu lên Supabase
    console.error(`[Storage] Bộ nhớ trình duyệt đầy, không lưu được "${key}" trên máy này.`);
    const now = Date.now();
    if (now - lastWarnAt > 60_000) {
      lastWarnAt = now;
      try {
        window.dispatchEvent(new CustomEvent(STORAGE_FULL_EVENT, { detail: { key } }));
      } catch {}
    }
  };
};
