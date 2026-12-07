import { CompanyConfig, Employee, SeasonalWorker, Project, TeamWorker, SalaryAdvance } from '../types';

export interface ServerSyncData {
  lastUpdated: number;
  isDefaultSeed?: boolean;
  config: CompanyConfig | null;
  employees: Employee[];
  seasonalWorkers: SeasonalWorker[];
  projects?: Project[];
  teamWorkers?: TeamWorker[];
  salaryAdvances?: SalaryAdvance[];
}

let lastSyncedTimestamp = 0;
let lastSyncTimeString: string | null = null;
let syncListeners: Array<(data: ServerSyncData) => void> = [];
let isPollingActive = false;
let pollingInterval: any = null;

/**
 * Lấy URL gốc của API Backend
 */
/**
 * Máy chủ Express (server.ts, các đường dẫn /api/*) CHỈ chạy khi chạy bằng `npm run dev/start`
 * hoặc trên Cloud Run. Trên Vercel chỉ có giao diện tĩnh: mọi lời gọi /api/* đều vô ích
 * (trả về trang index.html), nên bỏ qua hẳn để lưu nhanh hơn và không polling vô ích mỗi 2 giây.
 */
export function isBackendApiAvailable(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname || '';
  if (host.endsWith('.vercel.app')) return false;
  const flag = (import.meta as any).env?.VITE_DISABLE_BACKEND_API;
  if (flag === 'true' || flag === '1') return false;
  return true;
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const origin = window.location.origin || '';
    if (
      origin.includes('.run.app') ||
      origin.includes('localhost') ||
      origin.includes('127.0.0.1') ||
      origin.includes('.vercel.app')
    ) {
      return '';
    }
    const envAppUrl = (import.meta as any).env?.VITE_APP_URL;
    if (envAppUrl && envAppUrl.startsWith('http')) {
      return envAppUrl.replace(/\/$/, '');
    }
  }
  return '';
}

/**
 * Lấy toàn bộ dữ liệu mới nhất từ máy chủ
 */
export async function fetchServerData(updateLocalTimestamp: boolean = true): Promise<ServerSyncData | null> {
  if (!isBackendApiAvailable()) return null;
  try {
    const baseUrl = getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/sync`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data.lastUpdated === 'number') {
      if (!data.isDefaultSeed && data.lastUpdated > 0 && (updateLocalTimestamp || lastSyncedTimestamp === 0)) {
        lastSyncedTimestamp = data.lastUpdated;
        lastSyncTimeString = new Date(data.lastUpdated).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
      }
      return data;
    }
    return null;
  } catch (err) {
    console.warn('[Sync] Cannot fetch from server:', err);
    return null;
  }
}

/**
 * Lưu toàn bộ dữ liệu lên máy chủ (đính kèm tự động thông tin kết nối Supabase để các máy tính khác tự nhận)
 */
export async function saveAllToServer(
  config: CompanyConfig,
  employees: Employee[],
  seasonalWorkers: SeasonalWorker[],
  projects?: Project[],
  teamWorkers?: TeamWorker[],
  salaryAdvances?: SalaryAdvance[]
): Promise<boolean> {
  if (!isBackendApiAvailable()) return false;
  try {
    const baseUrl = getApiBaseUrl();
    let enrichedConfig: any = { ...config };
    try {
      const env = (import.meta as any).env || {};
      const sbUrl = (localStorage.getItem('supabase_config_url') || env.VITE_SUPABASE_URL || '').trim();
      const sbKey = (localStorage.getItem('supabase_config_anon_key') || env.VITE_SUPABASE_ANON_KEY || '').trim();
      if (sbUrl && sbKey) {
        enrichedConfig = {
          ...enrichedConfig,
          supabaseUrl: sbUrl.replace(/\/+$/, ''),
          supabaseAnonKey: sbKey,
        };
      }
    } catch {}

    const res = await fetch(`${baseUrl}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: enrichedConfig,
        employees,
        seasonalWorkers,
        ...(projects !== undefined ? { projects } : {}),
        ...(teamWorkers !== undefined ? { teamWorkers } : {}),
        ...(salaryAdvances !== undefined ? { salaryAdvances } : {}),
      }),
    });
    if (!res.ok) return false;
    const result = await res.json();
    if (result && result.lastUpdated) {
      lastSyncedTimestamp = result.lastUpdated;
      lastSyncTimeString = new Date(result.lastUpdated).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
    return true;
  } catch (err) {
    console.warn('[Sync] Cannot save all to server:', err);
    return false;
  }
}

/**
 * Lưu chấm công công nhân từ điện thoại lên máy chủ ngay lập tức
 */
export async function saveAttendanceToServer(worker: SeasonalWorker): Promise<boolean> {
  if (!isBackendApiAvailable()) return false;
  try {
    const baseUrl = getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/attendance/mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ worker }),
    });
    if (!res.ok) return false;
    const result = await res.json();
    if (result && result.lastUpdated) {
      lastSyncedTimestamp = result.lastUpdated;
      lastSyncTimeString = new Date(result.lastUpdated).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
    return true;
  } catch (err) {
    console.warn('[Sync] Cannot save attendance to server:', err);
    return false;
  }
}

/**
 * Cập nhật một công nhân lên máy chủ
 */
export async function saveSingleWorkerToServer(worker: SeasonalWorker): Promise<boolean> {
  if (!isBackendApiAvailable()) return false;
  try {
    const baseUrl = getApiBaseUrl();
    const res = await fetch(`${baseUrl}/api/seasonal-workers/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ worker }),
    });
    return res.ok;
  } catch (err) {
    console.warn('[Sync] Cannot save single worker:', err);
    return false;
  }
}

/**
 * Đăng ký nhận thông báo khi máy chủ có dữ liệu mới
 */
export function subscribeToSync(listener: (data: ServerSyncData) => void): () => void {
  syncListeners.push(listener);
  startPolling();

  return () => {
    syncListeners = syncListeners.filter((l) => l !== listener);
    if (syncListeners.length === 0) {
      stopPolling();
    }
  };
}

/**
 * Bắt đầu cơ chế polling định kỳ 3 giây để đồng bộ tức thời giữa điện thoại và máy tính
 */
function startPolling() {
  if (isPollingActive) return;
  if (!isBackendApiAvailable()) return;
  isPollingActive = true;

  const checkUpdates = async () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return; // Tiết kiệm tài nguyên khi tab ẩn
    }

    const prevTs = lastSyncedTimestamp;
    try {
      const baseUrl = getApiBaseUrl();
      const verRes = await fetch(`${baseUrl}/api/sync-version`, {
        headers: { Accept: 'application/json' },
      });
      if (verRes.ok) {
        const verJson = await verRes.json();
        if (
          verJson &&
          (verJson.isDefaultSeed ||
            (typeof verJson.lastUpdated === 'number' && verJson.lastUpdated <= prevTs) ||
            Number(verJson.lastUpdated || 0) <= 0)
        ) {
          return; // Không có thay đổi thật (hoặc chỉ là dữ liệu mẫu mặc định) -> bỏ qua
        }
      }
    } catch {
      return;
    }

    const serverData = await fetchServerData(false);
    if (serverData && !serverData.isDefaultSeed && serverData.lastUpdated > 0) {
      if (serverData.lastUpdated > prevTs) {
        lastSyncedTimestamp = serverData.lastUpdated;
        lastSyncTimeString = new Date(serverData.lastUpdated).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        syncListeners.forEach((listener) => {
          try {
            listener(serverData);
          } catch (e) {
            console.error('[Sync] Error in sync listener callback:', e);
          }
        });
      }
    }
  };

  pollingInterval = setInterval(checkUpdates, 2000);

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', checkUpdates);
    document.addEventListener('visibilitychange', checkUpdates);
  }
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
  isPollingActive = false;
}

export function getLastSyncedTime(): string | null {
  return lastSyncTimeString;
}

export function getLastSyncedTimestamp(): number {
  return lastSyncedTimestamp;
}

export function setLocalSyncedTimestamp(ts: number) {
  lastSyncedTimestamp = ts;
}
