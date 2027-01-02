import { useEffect, useState } from 'react';
import { SeasonalWorker } from '../types';
import { createWorkerLinkTokens, getServerStatus } from '../services/managerSession';
import { generateShareableAttendanceUrl } from '../utils/seasonalAttendanceHelper';

/**
 * Hai việc ít gặp với link của 1 người: chưa có số CCCD trong hồ sơ nên không xác nhận được, hoặc mất / đổi điện thoại.
 * Chỉ hiện khi máy chủ đã cài khóa; link chấm công thường vẫn giữ nguyên.
 */
export const WorkerAccessPanel = ({ worker, copy }: { worker: SeasonalWorker; copy: (text: string) => Promise<boolean> }) => {
  const [isReady, setIsReady] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getServerStatus().then((status) => {
      if (!cancelled) setIsReady(Boolean(status?.ready));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => setResult(null), [worker.code]);

  if (!isReady) return null;

  const request = async (reset: boolean): Promise<string | null> => {
    setIsBusy(true);
    const res = await createWorkerLinkTokens([worker.code], reset);
    setIsBusy(false);
    const token = res.ok === true ? res.tokens[worker.code] : undefined;
    if (token) return token;
    setResult({ ok: false, text: res.ok === false ? res.loi : 'Nhân viên này chưa có trên Cloud. Hãy bấm Lưu Data rồi thử lại.' });
    return null;
  };

  const copyDirectLink = async () => {
    const token = await request(false);
    if (!token) return;
    const ok = await copy(generateShareableAttendanceUrl(worker, { token }));
    setResult(
      ok
        ? { ok: true, text: `Đã chép link vào thẳng của ${worker.fullName}. Chỉ gửi cho đúng người này.` }
        : { ok: false, text: 'Trình duyệt không cho chép. Hãy bấm lại một lần nữa.' }
    );
  };

  const signOutPhones = async () => {
    if (!window.confirm(`Đăng xuất mọi điện thoại đã mở bảng chấm công của ${worker.fullName}? Người này sẽ phải xác nhận lại CCCD. Ngày công không thay đổi.`)) return;
    if (await request(true)) setResult({ ok: true, text: 'Đã đăng xuất. Link chấm công thường vẫn dùng được, chỉ cần xác nhận lại.' });
  };

  const button =
    'px-3 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60';
  return (
    <div className="space-y-2 pt-1">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button type="button" disabled={isBusy} onClick={copyDirectLink} className={button}>
          Chép link không hỏi CCCD
        </button>
        <button type="button" disabled={isBusy} onClick={signOutPhones} className={button}>
          Đăng xuất điện thoại cũ
        </button>
      </div>
      {result && (
        <p role={result.ok ? 'status' : 'alert'} className={`text-sm font-bold ${result.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
          {result.text}
        </p>
      )}
    </div>
  );
};
