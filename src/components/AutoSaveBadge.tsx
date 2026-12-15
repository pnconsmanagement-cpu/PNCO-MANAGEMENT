import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, AlertTriangle } from 'lucide-react';

// ===== Trạng thái TỰ ĐỘNG LƯU dùng chung cho mọi màn hình =====
// App.tsx là nơi duy nhất cập nhật (publishAutoSaveState); mọi huy hiệu trên các tab đọc cùng 1 trạng thái,
// nên tab nào cũng hiện đúng: đang lưu bao lâu, đã lưu, hay lưu lỗi (kèm lý do).
export interface AutoSaveState {
  published: boolean;
  unsaved: boolean;
  saving: boolean;
  savingSince: number | null;
  error: string | null;
}

let autoSaveState: AutoSaveState = {
  published: false,
  unsaved: false,
  saving: false,
  savingSince: null,
  error: null,
};
const listeners = new Set<() => void>();

export const publishAutoSaveState = (next: Omit<AutoSaveState, 'published'>) => {
  const merged = { ...next, published: true };
  if (
    merged.unsaved === autoSaveState.unsaved &&
    merged.saving === autoSaveState.saving &&
    merged.savingSince === autoSaveState.savingSince &&
    merged.error === autoSaveState.error &&
    autoSaveState.published
  ) {
    return;
  }
  autoSaveState = merged;
  listeners.forEach((fn) => fn());
};

const useAutoSaveState = (): AutoSaveState => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return autoSaveState;
};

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
  const st = useAutoSaveState();
  const unsaved = st.published ? st.unsaved : !!hasUnsavedChanges;
  const isSavingNow = st.published ? st.saving : cloudSyncStatus === 'syncing';
  const errorText = st.published ? st.error : cloudSyncStatus === 'error' ? 'Lỗi lưu' : null;

  // Đồng hồ đếm giây khi đang lưu, để biết lưu có bị lâu bất thường không
  const [now, setNow] = useState(() => Date.now());
  const showTimer = (unsaved || isSavingNow) && !(errorText && unsaved && !isSavingNow);
  useEffect(() => {
    if (!showTimer) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [showTimer]);

  const base = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold select-none';

  if (errorText && unsaved && !isSavingNow) {
    return (
      <span
        className={`${base} max-w-[360px] ${dark ? 'bg-rose-500/20 text-rose-200' : 'bg-rose-50 text-rose-700 border border-rose-200'} ${className}`}
        title={`Chưa lưu được lên Cloud: ${errorText}\nDữ liệu vẫn nằm trên máy này, app tự thử lưu lại sau ít giây.`}
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Chưa lưu được: {errorText}</span>
      </span>
    );
  }
  if (unsaved || isSavingNow) {
    const secs = st.savingSince && isSavingNow ? Math.max(0, Math.round((now - st.savingSince) / 1000)) : 0;
    return (
      <span
        className={`${base} ${dark ? 'bg-amber-400/20 text-amber-200' : 'bg-amber-50 text-amber-700 border border-amber-200'} ${className}`}
        title="Đang lưu thay đổi lên Cloud"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>{isSavingNow ? `Đang tự lưu...${secs >= 3 ? ` ${secs}s` : ''}` : 'Chờ lưu...'}</span>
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
