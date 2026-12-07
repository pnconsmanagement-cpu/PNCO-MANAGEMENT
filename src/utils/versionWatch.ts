// Phát hiện khi app vừa có bản cập nhật mới trên Vercel và nhắc người dùng tải lại.
// Máy chạy bản cũ có thể lưu dữ liệu theo cách cũ (ví dụ ghi lại chu kỳ lương cũ), nên cần nhắc tải lại sớm.
// KHÔNG tự tải lại trang: chỉ hiện nút để người dùng bấm khi đã lưu xong, tránh mất dữ liệu đang nhập.

const BANNER_ID = 'pncons-update-banner';
const CHECK_INTERVAL_MS = 3 * 60 * 1000;

const getEntryScript = (html: string): string | null => {
  const m = html.match(/<script[^>]+src="([^"]*\/assets\/[^"]+\.js)"/i);
  return m ? m[1] : null;
};

const getCurrentEntryScript = (): string | null => {
  const el = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  if (!el) return null;
  try {
    return new URL(el.src, window.location.href).pathname;
  } catch {
    return el.getAttribute('src');
  }
};

const showBanner = () => {
  if (document.getElementById(BANNER_ID)) return;
  const bar = document.createElement('div');
  bar.id = BANNER_ID;
  bar.setAttribute('role', 'alert');
  bar.style.cssText =
    'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99999;' +
    'background:#0f3d64;color:#fff;padding:10px 14px;border-radius:10px;' +
    'box-shadow:0 6px 24px rgba(0,0,0,.25);font:600 13px system-ui,sans-serif;' +
    'display:flex;gap:12px;align-items:center;max-width:92vw;';
  const text = document.createElement('span');
  text.textContent = 'App vừa có bản cập nhật mới. Lưu xong việc đang làm rồi bấm Tải lại để dùng bản mới.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Tải lại';
  btn.style.cssText =
    'background:#16a34a;color:#fff;border:0;border-radius:8px;padding:6px 12px;font:700 13px system-ui,sans-serif;cursor:pointer;';
  btn.onclick = () => window.location.reload();
  bar.appendChild(text);
  bar.appendChild(btn);
  document.body.appendChild(bar);
};

export const startVersionWatch = () => {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  const current = getCurrentEntryScript();
  if (!current) return; // chế độ dev: không có file build
  let stopped = false;

  const check = async () => {
    if (stopped) return;
    try {
      const res = await fetch(`/index.html?v=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const latest = getEntryScript(await res.text());
      if (latest && latest !== current) {
        stopped = true;
        showBanner();
      }
    } catch {
      // mất mạng tạm thời: thử lại lần sau
    }
  };

  window.setInterval(check, CHECK_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
  window.addEventListener('focus', () => void check());
};
