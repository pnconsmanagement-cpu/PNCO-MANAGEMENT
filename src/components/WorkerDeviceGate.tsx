import { useEffect } from 'react';

/** Hiện thay cho trang quản lý lương trên máy đã mở link chấm công. */
export const WorkerDeviceGate = () => {
  useEffect(() => {
    // Quản lý dán link "Máy 2" vào đúng trang này: trình duyệt chỉ đổi phần sau dấu # nên phải tự tải lại
    const reload = () => window.location.reload();
    window.addEventListener('hashchange', reload);
    return () => window.removeEventListener('hashchange', reload);
  }, []);

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-5">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-3 text-slate-800">
        <h1 className="text-lg font-black">Trang này chỉ dành cho Quản lý</h1>
        <p className="text-sm">Để chấm công, hãy bấm vào link chấm công mà Quản lý đã gửi cho bạn qua Zalo.</p>
        <p className="text-xs text-slate-600 border-t border-slate-200 pt-3">
          Nếu bạn là Quản lý: trên máy tính, mở Quản lý Supabase Cloud, bấm &ldquo;Sao chép link Máy 2&rdquo; rồi mở
          link đó trên máy này.
        </p>
      </div>
    </main>
  );
};
