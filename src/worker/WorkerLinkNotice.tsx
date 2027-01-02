/** Hiện thay cho bảng chấm công khi link không còn dùng được. */
export const WorkerLinkNotice = ({ message }: { message: string }) => (
  <main className="min-h-screen bg-slate-50 flex items-center justify-center p-5">
    <div role="alert" className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-3 text-slate-800">
      <h1 className="text-lg font-black">Không mở được bảng chấm công</h1>
      <p className="text-sm">{message}</p>
    </div>
  </main>
);
