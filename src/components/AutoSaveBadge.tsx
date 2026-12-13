import React from 'react';
import { CheckCircle2, Loader2, AlertTriangle } from 'lucide-react';

interface AutoSaveBadgeProps {
  hasUnsavedChanges?: boolean;
  cloudSyncStatus?: 'synced' | 'syncing' | 'error' | 'idle';
  className?: string;
  dark?: boolean;
}

/**
 * Trạng thái TỰ ĐỘNG LƯU (thay cho nút "Lưu Data"): dữ liệu tự lưu ngay sau khi nhập.
 */
export const AutoSaveBadge: React.FC<AutoSaveBadgeProps> = ({
  hasUnsavedChanges,
  cloudSyncStatus,
  className = '',
  dark = false,
}) => {
  const saving = cloudSyncStatus === 'syncing' || (hasUnsavedChanges && cloudSyncStatus !== 'error');
  const failed = cloudSyncStatus === 'error' && hasUnsavedChanges;
  const base = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold select-none';
  if (failed) {
    return (
      <span
        className={`${base} ${dark ? 'bg-rose-500/20 text-rose-200' : 'bg-rose-50 text-rose-700 border border-rose-200'} ${className}`}
        title="Chưa lưu được lên Cloud (mất mạng?). Dữ liệu vẫn nằm trên máy này, app tự thử lưu lại."
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        <span>Chưa lưu được • đang thử lại</span>
      </span>
    );
  }
  if (saving) {
    return (
      <span
        className={`${base} ${dark ? 'bg-amber-400/20 text-amber-200' : 'bg-amber-50 text-amber-700 border border-amber-200'} ${className}`}
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>Đang tự lưu...</span>
      </span>
    );
  }
  return (
    <span
      className={`${base} ${dark ? 'bg-emerald-500/20 text-emerald-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'} ${className}`}
      title="Mọi thay đổi được tự động lưu lên Cloud ngay sau khi nhập"
    >
      <CheckCircle2 className="w-3.5 h-3.5" />
      <span>Đã tự lưu</span>
    </span>
  );
};
