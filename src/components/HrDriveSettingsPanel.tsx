/**
 * CÀI ĐẶT LƯU HỒ SƠ NHÂN SỰ: link thư mục Google Drive + trạng thái script.
 * Tự tải / tự lưu (bảng hr_settings), nên gắn được ở bất kỳ đâu (mục 0.4 hoặc trang Cài đặt chung).
 */
import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, FolderOpen, Loader2, RefreshCw, Save, Settings, XCircle } from 'lucide-react';
import {
  DriveStatus,
  HrPersonType,
  HrSettingsSource,
  driveFolderId,
  getDriveStatus,
  loadHrDriveFolder,
  personFolderName,
  saveHrDriveFolder,
} from '../services/hrRecordsService';

/** Phát khi lưu link thư mục, để tab Hồ Sơ đang mở cập nhật ngay */
export const HR_SETTINGS_CHANGED_EVENT = 'pncons-hr-settings-changed';

export interface HrDriveSettingsPanelProps {
  /** Tên đăng nhập người sửa (ghi vào cột updated_by) */
  currentUsername?: string;
  /** false = chỉ xem (vd không có quyền sửa cài đặt) */
  canEdit?: boolean;
  /** Người mẫu để hiện ví dụ tên thư mục con */
  samplePerson?: { type: HrPersonType; code: string; name: string };
}

export const HrDriveSettingsPanel: React.FC<HrDriveSettingsPanelProps> = ({ currentUsername = '', canEdit: canEditProp = true, samplePerson }) => {
  const [drive, setDrive] = useState<DriveStatus>({ enabled: false, hasFolder: false, reachable: false });
  const [folder, setFolder] = useState('');
  const [source, setSource] = useState<HrSettingsSource>('local');
  const [loadFailed, setLoadFailed] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const reload = async () => {
    void getDriveStatus().then(setDrive);
    const r = await loadHrDriveFolder();
    setFolder(r.value);
    setValue(r.value);
    setSource(r.source);
    setLoadFailed(Boolean(r.error) && r.source !== 'missing_table');
  };
  useEffect(() => {
    void reload();
    const onCfg = () => void reload();
    window.addEventListener('pncons-supabase-config-changed', onCfg);
    return () => window.removeEventListener('pncons-supabase-config-changed', onCfg);
  }, []);

  const canEdit = canEditProp && !loadFailed;
  const locked = Boolean(drive.fixedFolder);
  const shown = locked ? drive.fixedFolder || '' : value;
  const wrong = Boolean(shown.trim()) && !driveFolderId(shown);
  const dirty = !locked && value.trim() !== folder.trim();
  const openUrl = driveFolderId(shown) ? `https://drive.google.com/drive/folders/${driveFolderId(shown)}` : '';
  const sample = samplePerson ? personFolderName(samplePerson.type, samplePerson.code, samplePerson.name) : '1. TRẦN ANH MINH';
  const onReload = () => void reload();

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await saveHrDriveFolder(value, currentUsername);
    setBusy(false);
    if (r.ok === false) {
      setMsg({ ok: false, text: r.error });
      return;
    }
    setFolder(value.trim());
    if (r.source === 'cloud') setSource('cloud');
    window.dispatchEvent(new Event(HR_SETTINGS_CHANGED_EVENT));
    setMsg({
      ok: true,
      text: r.source === 'cloud' ? 'Đã lưu cài đặt lên Supabase: mọi máy dùng chung link này.' : 'Đã lưu cài đặt trên máy này (chưa kết nối Supabase).',
    });
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs">
        <div className="px-4 py-3 border-b border-slate-100 flex items-start gap-2">
          <Settings className="w-5 h-5 text-sky-600 mt-0.5 shrink-0" />
          <div>
            <div className="font-black text-slate-800 uppercase">Lưu hồ sơ nhân sự trên Google Drive</div>
            <div className="text-xs text-slate-500">
              Ảnh CCCD, hợp đồng, giấy khám sức khỏe, thẻ an toàn, chứng chỉ thả vào app được lưu thẳng vào thư mục Google Drive dưới đây. App
              không lưu file trên Supabase, chỉ giữ link.
            </div>
          </div>
        </div>
        <div className="p-4 space-y-2">
          <label className="text-sm font-bold text-slate-700 flex flex-wrap items-center gap-1">
            <FolderOpen className="w-4 h-4 text-slate-500" /> Đường link thư mục Hồ Sơ Nhân Sự
            <span className="font-normal text-slate-400">
              · Mỗi nhân viên tự có 1 thư mục con, đặt tên kiểu <b className="text-slate-600">{sample}</b>
            </span>
          </label>
          <div className="flex gap-2">
            <input
              value={shown}
              onChange={(e) => {
                setValue(e.target.value);
                setMsg(null);
              }}
              disabled={locked || !canEdit}
              placeholder="https://drive.google.com/drive/folders/..."
              className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-300 disabled:bg-slate-50 disabled:text-slate-500"
            />
            <a
              href={openUrl || undefined}
              target="_blank"
              rel="noreferrer"
              aria-disabled={!openUrl}
              className={`px-3 py-2 rounded-lg border text-sm font-bold flex items-center gap-1 ${
                openUrl ? 'border-sky-200 text-sky-700 bg-sky-50 hover:bg-sky-100' : 'border-slate-200 text-slate-400 pointer-events-none'
              }`}
            >
              <ExternalLink className="w-4 h-4" /> Mở
            </a>
          </div>
          {wrong && (
            <p className="text-xs text-amber-700">
              Đây không phải link thư mục Google Drive (dạng drive.google.com/drive/folders/...): app không lưu file vào đây được.
            </p>
          )}
          {locked && (
            <p className="text-xs text-slate-500">Link này đang đặt bằng biến GOOGLE_DRIVE_HR_FOLDER trên Vercel. Muốn đổi ngay trong app thì xóa biến đó rồi Redeploy.</p>
          )}
          {source === 'missing_table' && !locked && (
            <p className="text-xs text-amber-700">
              Supabase chưa có bảng cài đặt: chạy file <b>supabase_hr_settings.sql</b> trong SQL Editor (1 lần) rồi bấm Lưu cài đặt.
            </p>
          )}
          {loadFailed && !locked && <p className="text-xs text-amber-700">Đang không tải được Supabase nên chưa lưu được cài đặt.</p>}
          {!canEditProp && !locked && <p className="text-xs text-slate-500">Bạn chỉ xem được cài đặt này.</p>}
          {msg && <p className={`text-xs font-semibold ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
          {!locked && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void save()}
                disabled={!canEdit || busy || !dirty || wrong}
                className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold flex items-center gap-1.5 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer disabled:cursor-default"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu cài đặt
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs px-4 py-3 text-sm">
        <div className="font-bold flex items-center gap-2">
          {!drive.reachable ? (
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          ) : drive.enabled ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-600" />
          )}
          Script Google Drive:{' '}
          {!drive.reachable
            ? 'không kiểm tra được (app đang chạy nơi không có máy chủ /api/hr-drive)'
            : drive.enabled
              ? 'đã cài, app lưu file lên Drive được'
              : 'chưa cài, chưa lưu file được'}
          <button type="button" onClick={onReload} className="ml-auto text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra lại
          </button>
        </div>
        <div className="text-slate-600 mt-1 text-xs sm:text-sm">
          App gửi file lên Drive qua script Google dùng chung với app Mua Hàng (tài khoản chạy script phải có quyền sửa thư mục ở trên). Chỉ
          cần thêm 2 biến <code className="px-1 bg-slate-100 rounded">GOOGLE_DRIVE_SCRIPT_URL</code> và{' '}
          <code className="px-1 bg-slate-100 rounded">GOOGLE_DRIVE_SCRIPT_SECRET</code> (chép y nguyên từ project Mua Hàng trên Vercel) rồi
          Redeploy. Chỉ khi muốn tách riêng mới cài script theo <code className="px-1 bg-slate-100 rounded">docs/HUONG_DAN_SCRIPT_GOOGLE_DRIVE.md</code>.
        </div>
      </div>
    </div>
  );
};
