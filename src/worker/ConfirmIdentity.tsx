import { FormEvent, useState } from 'react';
import { confirmIdentity } from '../services/chamCongApi';

/** Link chấm công cũ chỉ có mã nhân viên, ai cũng đoán được: lần đầu trên mỗi máy phải nhập đúng 6 số cuối CCCD. */
export const ConfirmIdentity = ({ workerCode, onConfirmed }: { workerCode: string; onConfirmed: (token: string) => void }) => {
  const [code, setCode] = useState(workerCode);
  const [digits, setDigits] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return setError('Hãy nhập mã nhân viên.');
    if (digits.length !== 6) return setError('Hãy nhập đủ 6 số cuối CCCD.');
    setError('');
    setIsBusy(true);
    const res = await confirmIdentity(code.trim(), digits);
    setIsBusy(false);
    if (res.ok === true) onConfirmed(res.token);
    else setError(res.loi);
  };

  const inputCls =
    'mt-1 w-full px-3 py-3 rounded-xl border border-slate-300 text-lg font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500';
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-5">
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-4 text-slate-800">
        <h1 className="text-xl font-black">Xác nhận để chấm công</h1>
        <p className="text-sm">Chỉ cần làm một lần trên điện thoại này.</p>
        {workerCode ? (
          <p className="text-sm">
            Mã nhân viên: <strong>{workerCode}</strong>
          </p>
        ) : (
          <label className="block text-sm font-bold">
            Mã nhân viên
            <input className={inputCls} value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" />
          </label>
        )}
        <label className="block text-sm font-bold">
          6 số cuối CCCD của bạn
          <input
            className={`${inputCls} tracking-[0.3em]`}
            value={digits}
            onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
          />
        </label>
        {error && (
          <p role="alert" className="text-sm font-bold text-rose-700">
            {error}
          </p>
        )}
        <button type="submit" disabled={isBusy} className="w-full py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold cursor-pointer disabled:opacity-60">
          {isBusy ? 'Đang kiểm tra…' : 'Vào chấm công'}
        </button>
      </form>
    </main>
  );
};
