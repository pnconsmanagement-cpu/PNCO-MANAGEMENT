import React, { useState } from 'react';
import { Building2, Eye, EyeOff, KeyRound, Loader2, LogIn, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import {
  AppUser,
  LoadUsersResult,
  createUserRecord,
  normalizeUsername,
  validatePassword,
  verifyPassword,
} from '../services/authService';

interface LoginScreenProps {
  /** Có khi dữ liệu đã khóa: máy chủ kiểm tra mật khẩu, trình duyệt không tải danh sách tài khoản. Trả về lời báo lỗi, null là đúng */
  onServerLogin?: (username: string, password: string, remember: boolean) => Promise<string | null>;
  companyName?: string;
  /** null = đang tải danh sách tài khoản */
  usersState?: LoadUsersResult | null;
  onRetry?: () => void;
  onLoggedIn?: (user: AppUser, remember: boolean) => void;
  /** Tạo tài khoản quản trị đầu tiên (chỉ khi chưa có tài khoản nào) */
  onCreateFirstAdmin?: (user: AppUser) => Promise<{ success: boolean; message: string }>;
}

const inputCls =
  'w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  companyName,
  onServerLogin,
  usersState = null,
  onRetry,
  onLoggedIn,
  onCreateFirstAdmin,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [fullName, setFullName] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const users = usersState?.users || [];
  const loading = !onServerLogin && usersState === null;
  // Chỉ cho tạo quản trị đầu tiên khi chắc chắn chưa có tài khoản nào (đọc được Cloud, hoặc máy chưa nối Cloud)
  const isFirstSetup = !onServerLogin && !loading && users.length === 0 && usersState.source !== 'cache';
  const cloudUnreachableNoUsers = !onServerLogin && !loading && users.length === 0 && usersState.source === 'cache';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (onServerLogin) {
      setBusy(true);
      setError(await onServerLogin(normalizeUsername(username), password, remember));
      setBusy(false);
      return;
    }
    const uname = normalizeUsername(username);
    const user = users.find((u) => u.username === uname);
    if (!user || !verifyPassword(user, password)) {
      setError('Sai tên đăng nhập hoặc mật khẩu.');
      return;
    }
    if (!user.active) {
      setError('Tài khoản này đã bị khóa. Vui lòng liên hệ quản trị.');
      return;
    }
    onLoggedIn?.(user, remember);
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const uname = normalizeUsername(username);
    if (!uname) return setError('Vui lòng nhập tên đăng nhập (chữ không dấu, số).');
    if (!fullName.trim()) return setError('Vui lòng nhập họ tên.');
    const pwErr = validatePassword(password);
    if (pwErr) return setError(pwErr);
    if (password !== password2) return setError('Hai lần nhập mật khẩu không khớp.');
    setBusy(true);
    const user = createUserRecord({ username: uname, fullName, role: 'ADMIN', password });
    const res = await onCreateFirstAdmin!(user);
    setBusy(false);
    if (!res.success) return setError(res.message);
    onLoggedIn?.(user, remember);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#071d32] via-[#0f3d64] to-[#174877] flex items-center justify-center p-4 font-sans">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-6 py-5 bg-[#09233b] text-white flex items-center gap-3">
          <div className="w-11 h-11 rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-md">
            <Building2 className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-black tracking-wider uppercase text-sky-100">PNCONS M&E</div>
            <div className="text-[11px] text-slate-300 truncate">{companyName || 'Quản lý chấm công & tính lương'}</div>
          </div>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-600 py-8 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang tải danh sách tài khoản...</span>
            </div>
          ) : cloudUnreachableNoUsers ? (
            <div className="space-y-4">
              <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
                Không tải được danh sách tài khoản từ Supabase Cloud
                {usersState.source === 'cache' ? ` (${usersState.error})` : ''}. Vui lòng kiểm tra kết nối mạng rồi thử lại.
              </div>
              <button
                type="button"
                onClick={onRetry}
                className="w-full py-2.5 rounded-lg bg-[#0f3d64] hover:bg-[#174877] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Thử lại
              </button>
            </div>
          ) : isFirstSetup ? (
            <form onSubmit={handleSetup} className="space-y-3">
              <div className="flex items-center gap-2 text-[#0f3d64]">
                <ShieldCheck className="w-5 h-5" />
                <h1 className="text-base font-black">Tạo tài khoản quản trị đầu tiên</h1>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                App chưa có tài khoản nào. Hãy tạo tài khoản <strong>Quản trị</strong> để đăng nhập. Sau đó vào sheet{' '}
                <strong>Phân quyền</strong> để thêm tài khoản cho kế toán, người chấm công...
              </p>
              <input className={inputCls} placeholder="Họ tên (vd: Trần Anh Minh)" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              <input
                className={inputCls}
                placeholder="Tên đăng nhập (vd: admin)"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <input
                className={inputCls}
                type="password"
                placeholder="Mật khẩu (ít nhất 6 ký tự)"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <input
                className={inputCls}
                type="password"
                placeholder="Nhập lại mật khẩu"
                autoComplete="new-password"
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
              />
              {error && <div className="text-xs font-semibold text-rose-600">{error}</div>}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                Tạo tài khoản & đăng nhập
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-3">
              <div className="flex items-center gap-2 text-[#0f3d64]">
                <KeyRound className="w-5 h-5" />
                <h1 className="text-base font-black">Đăng nhập</h1>
              </div>
              {usersState?.source === 'cache' && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Đang dùng danh sách tài khoản lưu trên máy này (chưa tải được từ Cloud).
                </div>
              )}
              <input
                className={inputCls}
                placeholder="Tên đăng nhập"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <div className="relative">
                <input
                  className={`${inputCls} pr-10`}
                  type={showPw ? 'text' : 'password'}
                  placeholder="Mật khẩu"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  title={showPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 select-none cursor-pointer">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Ghi nhớ đăng nhập trên máy này
              </label>
              {error && <div className="text-xs font-semibold text-rose-600">{error}</div>}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-[#0f3d64] hover:bg-[#174877] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                Đăng nhập
              </button>
              <p className="text-[11px] text-slate-500 text-center">Quên mật khẩu? Liên hệ quản trị để đặt lại.</p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
