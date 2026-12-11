import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, Loader2, Lock, Save, ShieldCheck, Trash2, Unlock, UserPlus, X } from 'lucide-react';
import {
  ALL_PERMISSIONS,
  AppUser,
  PERMISSION_DEFS,
  PermissionKey,
  ROLE_DEFS,
  UserRole,
  createUserRecord,
  normalizeUsername,
  validatePassword,
  verifyPassword,
  withNewPassword,
} from '../services/authService';

const inputCls =
  'w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500';

// ---------------------------------------------------------------------
// Hộp thoại đổi mật khẩu (dùng cho mọi tài khoản: tự đổi, hoặc quản trị đặt lại)
// ---------------------------------------------------------------------
interface ChangePasswordModalProps {
  user: AppUser;
  /** true: quản trị đặt lại mật khẩu cho người khác (không cần mật khẩu cũ) */
  adminReset?: boolean;
  onClose: () => void;
  onSave: (updated: AppUser) => Promise<{ success: boolean; message: string }>;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({ user, adminReset, onClose, onSave }) => {
  const [oldPw, setOldPw] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!adminReset && !verifyPassword(user, oldPw)) return setError('Mật khẩu hiện tại không đúng.');
    const pwErr = validatePassword(pw);
    if (pwErr) return setError(pwErr);
    if (pw !== pw2) return setError('Hai lần nhập mật khẩu mới không khớp.');
    setBusy(true);
    const res = await onSave(withNewPassword(user, pw));
    setBusy(false);
    if (!res.success) return setError(res.message);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-center justify-center p-4 no-print">
      <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black text-[#0f3d64] flex items-center gap-2">
            <KeyRound className="w-4 h-4" />
            {adminReset ? `Đặt lại mật khẩu: ${user.fullName}` : 'Đổi mật khẩu của tôi'}
          </h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {!adminReset && (
          <input
            className={inputCls}
            type="password"
            placeholder="Mật khẩu hiện tại"
            autoComplete="current-password"
            value={oldPw}
            onChange={(e) => setOldPw(e.target.value)}
          />
        )}
        <input
          className={inputCls}
          type="password"
          placeholder="Mật khẩu mới (ít nhất 6 ký tự)"
          autoComplete="new-password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        <input
          className={inputCls}
          type="password"
          placeholder="Nhập lại mật khẩu mới"
          autoComplete="new-password"
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
        />
        {error && <div className="text-xs font-semibold text-rose-600">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 cursor-pointer">
            Hủy
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-3 py-2 rounded-lg text-xs font-bold bg-[#0f3d64] hover:bg-[#174877] text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Lưu mật khẩu
          </button>
        </div>
      </form>
    </div>
  );
};

// ---------------------------------------------------------------------
// SHEET PHÂN QUYỀN
// ---------------------------------------------------------------------
interface PhanQuyenTabProps {
  users: AppUser[];
  currentUser: AppUser;
  onSaveUsers: (users: AppUser[]) => Promise<{ success: boolean; message: string }>;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const PhanQuyenTab: React.FC<PhanQuyenTabProps> = ({ users, currentUser, onSaveUsers }) => {
  const [draft, setDraft] = useState<AppUser[]>(users);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [resetTarget, setResetTarget] = useState<AppUser | null>(null);

  // Thêm tài khoản mới
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('CHAM_CONG');
  const [newPw, setNewPw] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  // Khi danh sách trên Cloud thay đổi mà máy này chưa sửa gì -> cập nhật theo
  const dirty = !sameJson(draft, users);
  useEffect(() => {
    if (!dirty) setDraft(users);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users]);

  const activeAdminCount = useMemo(() => draft.filter((u) => u.active && u.role === 'ADMIN').length, [draft]);

  const updateUser = (username: string, patch: Partial<AppUser>) => {
    setDraft((prev) =>
      prev.map((u) => (u.username === username ? { ...u, ...patch, updatedAt: new Date().toISOString() } : u))
    );
  };

  const isLastAdmin = (u: AppUser) => u.role === 'ADMIN' && u.active && activeAdminCount <= 1;

  const changeRole = (u: AppUser, role: UserRole) => {
    if (isLastAdmin(u) && role !== 'ADMIN') {
      setNotice({ ok: false, text: 'Phải giữ ít nhất 1 tài khoản Quản trị đang hoạt động.' });
      return;
    }
    updateUser(u.username, {
      role,
      permissions: role === 'TUY_CHINH' ? u.permissions : [...ROLE_DEFS[role].defaults],
    });
  };

  const togglePermission = (u: AppUser, key: PermissionKey) => {
    if (u.role === 'ADMIN') return;
    const has = u.permissions.includes(key);
    const permissions = has ? u.permissions.filter((p) => p !== key) : [...u.permissions, key];
    // Sửa tay từng ô -> chuyển sang "Tùy chỉnh" nếu không còn khớp mẫu vai trò
    const roleDefaults = ROLE_DEFS[u.role].defaults;
    const matchesRole =
      u.role !== 'TUY_CHINH' &&
      permissions.length === roleDefaults.length &&
      roleDefaults.every((p) => permissions.includes(p));
    updateUser(u.username, { permissions, role: matchesRole ? u.role : 'TUY_CHINH' });
  };

  const toggleActive = (u: AppUser) => {
    if (u.username === currentUser.username) {
      setNotice({ ok: false, text: 'Không thể tự khóa tài khoản đang đăng nhập.' });
      return;
    }
    if (isLastAdmin(u)) {
      setNotice({ ok: false, text: 'Phải giữ ít nhất 1 tài khoản Quản trị đang hoạt động.' });
      return;
    }
    updateUser(u.username, { active: !u.active });
  };

  const removeUser = (u: AppUser) => {
    if (u.username === currentUser.username) {
      setNotice({ ok: false, text: 'Không thể xóa tài khoản đang đăng nhập.' });
      return;
    }
    if (isLastAdmin(u)) {
      setNotice({ ok: false, text: 'Phải giữ ít nhất 1 tài khoản Quản trị đang hoạt động.' });
      return;
    }
    setDraft((prev) => prev.filter((x) => x.username !== u.username));
  };

  const addUser = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const uname = normalizeUsername(newUsername);
    if (!newName.trim()) return setAddError('Nhập họ tên.');
    if (!uname) return setAddError('Nhập tên đăng nhập (chữ không dấu, số, dấu chấm/gạch).');
    if (draft.some((u) => u.username === uname)) return setAddError(`Tên đăng nhập "${uname}" đã tồn tại.`);
    const pwErr = validatePassword(newPw);
    if (pwErr) return setAddError(pwErr);
    setDraft((prev) => [...prev, createUserRecord({ username: uname, fullName: newName, role: newRole, password: newPw })]);
    setNewName('');
    setNewUsername('');
    setNewPw('');
    setNotice({ ok: true, text: `Đã thêm "${uname}". Bấm "Lưu thay đổi" để áp dụng.` });
  };

  const save = async () => {
    setBusy(true);
    const res = await onSaveUsers(draft);
    setBusy(false);
    setNotice({ ok: res.success, text: res.message });
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-[#0f3d64] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5" />
            SHEET PHÂN QUYỀN — Tài khoản & mật khẩu đăng nhập
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Tích ô để cho phép tài khoản xem sheet tương ứng. Quản trị luôn có toàn quyền. Mật khẩu chỉ lưu dạng mã hóa, không ai xem lại được — quên thì bấm{' '}
            <strong>Đặt lại mật khẩu</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={save}
          disabled={busy || !dirty}
          className={`px-4 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 shrink-0 cursor-pointer disabled:cursor-default ${
            dirty ? 'bg-amber-400 hover:bg-amber-300 text-slate-950' : 'bg-slate-200 text-slate-500'
          }`}
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {dirty ? 'Lưu thay đổi' : 'Đã lưu'}
        </button>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-lg text-xs font-bold border flex items-center justify-between ${
            notice.ok ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-rose-50 border-rose-300 text-rose-800'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bảng phân quyền */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="bg-[#0f3d64] text-white">
            <tr>
              <th className="px-3 py-2 text-left font-bold whitespace-nowrap">Tên đăng nhập</th>
              <th className="px-3 py-2 text-left font-bold whitespace-nowrap">Họ tên</th>
              <th className="px-3 py-2 text-left font-bold whitespace-nowrap">Vai trò</th>
              {PERMISSION_DEFS.map((p) => (
                <th key={p.key} className="px-2 py-2 font-semibold text-[10px] leading-tight text-center min-w-[72px]" title={p.group}>
                  {p.label}
                </th>
              ))}
              <th className="px-3 py-2 text-center font-bold whitespace-nowrap">Trạng thái</th>
              <th className="px-3 py-2 text-center font-bold whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {draft.map((u, idx) => {
              const isMe = u.username === currentUser.username;
              return (
                <tr key={u.username} className={`${idx % 2 ? 'bg-slate-50' : 'bg-white'} ${!u.active ? 'opacity-60' : ''}`}>
                  <td className="px-3 py-2 font-mono font-bold text-slate-800 whitespace-nowrap">
                    {u.username}
                    {isMe && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-sans">bạn</span>}
                  </td>
                  <td className="px-3 py-2 min-w-[150px]">
                    <input
                      className="w-full px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-sky-500 bg-transparent text-xs"
                      value={u.fullName}
                      onChange={(e) => updateUser(u.username, { fullName: e.target.value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <select
                      className="px-2 py-1 rounded border border-slate-300 text-xs bg-white"
                      value={u.role}
                      onChange={(e) => changeRole(u, e.target.value as UserRole)}
                      title={ROLE_DEFS[u.role].description}
                    >
                      {(Object.keys(ROLE_DEFS) as UserRole[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_DEFS[r].label}
                        </option>
                      ))}
                    </select>
                  </td>
                  {ALL_PERMISSIONS.map((key) => (
                    <td key={key} className="px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        className="w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
                        checked={u.role === 'ADMIN' || u.permissions.includes(key)}
                        disabled={u.role === 'ADMIN'}
                        onChange={() => togglePermission(u, key)}
                      />
                    </td>
                  ))}
                  <td className="px-3 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => toggleActive(u)}
                      className={`px-2 py-1 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                        u.active ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                      }`}
                      title={u.active ? 'Bấm để khóa tài khoản' : 'Bấm để mở khóa'}
                    >
                      {u.active ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      {u.active ? 'Hoạt động' : 'Đã khóa'}
                    </button>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-center">
                    <button
                      type="button"
                      onClick={() => setResetTarget(u)}
                      className="px-2 py-1 rounded text-[11px] font-bold bg-sky-100 text-sky-800 hover:bg-sky-200 inline-flex items-center gap-1 cursor-pointer mr-1"
                    >
                      <KeyRound className="w-3 h-3" />
                      Đặt lại mật khẩu
                    </button>
                    <button
                      type="button"
                      onClick={() => removeUser(u)}
                      disabled={isMe}
                      className="px-2 py-1 rounded text-[11px] font-bold bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3 h-3" />
                      Xóa
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Thêm tài khoản */}
      <form onSubmit={addUser} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <h3 className="text-sm font-black text-[#0f3d64] flex items-center gap-2">
          <UserPlus className="w-4 h-4" />
          Thêm tài khoản mới
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <input className={inputCls} placeholder="Họ tên" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <input
            className={inputCls}
            placeholder="Tên đăng nhập (vd: ketoan1)"
            autoComplete="off"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
          />
          <select className={inputCls} value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)}>
            {(Object.keys(ROLE_DEFS) as UserRole[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_DEFS[r].label} — {ROLE_DEFS[r].description}
              </option>
            ))}
          </select>
          <input
            className={inputCls}
            type="password"
            placeholder="Mật khẩu (ít nhất 6 ký tự)"
            autoComplete="new-password"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
          />
          <button
            type="submit"
            className="px-3 py-2 rounded-lg text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            Thêm
          </button>
        </div>
        {addError && <div className="text-xs font-semibold text-rose-600">{addError}</div>}
      </form>

      {resetTarget && (
        <ChangePasswordModal
          user={resetTarget}
          adminReset
          onClose={() => setResetTarget(null)}
          onSave={async (updated) => {
            setDraft((prev) => prev.map((u) => (u.username === updated.username ? updated : u)));
            setNotice({ ok: true, text: `Đã đặt mật khẩu mới cho "${updated.username}". Bấm "Lưu thay đổi" để áp dụng.` });
            return { success: true, message: '' };
          }}
        />
      )}
    </div>
  );
};
