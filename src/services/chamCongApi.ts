import { Project, SeasonalWorker } from '../types';
import { getWorkerLinkToken } from '../utils/workerLink';
import type { SafetyDocsResult } from './hrRecordsService';

export type ApiReply<T> = ({ ok: true } & T) | { ok: false; code: string; loi: string };

const TIMEOUT_MS = 40000;

/** Gọi máy chủ /api/cham-cong. Mất mạng hoặc máy chủ không trả lời thì trả về code MAT_MANG, không ném lỗi. */
export const callChamCong = async <T>(body: Record<string, unknown> | null, timeoutMs = TIMEOUT_MS): Promise<ApiReply<T>> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/cham-cong', {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await res.json();
    if (data && typeof data.ok === 'boolean') return data;
    throw new Error(`HTTP ${res.status}`);
  } catch {
    return { ok: false, code: 'MAT_MANG', loi: 'Không kết nối được máy chủ, hãy kiểm tra mạng rồi thử lại.' };
  } finally {
    clearTimeout(timer);
  }
};

export interface WorkerPageData {
  worker: Partial<SeasonalWorker> & { id: string; code: string; fullName: string; isPermanent: boolean };
  projects: Project[];
  lockedDates: string[];
  company: { name: string; address: string; taxCode: string; phone: string } | null;
}

/** Những gì trang chấm công làm được với link riêng: chỉ với dữ liệu của đúng người trong link. */
export interface WorkerApi {
  load: (year: number, month: number) => Promise<ApiReply<WorkerPageData>>;
  loadSafetyDocs: () => Promise<SafetyDocsResult>;
}

const withToken = (action: string, rest: Record<string, unknown> = {}) => ({ action, token: getWorkerLinkToken(), ...rest });

export const workerApi: WorkerApi = {
  load: (year, month) => callChamCong<WorkerPageData>(withToken('xem', { year, month })),
  loadSafetyDocs: async () => {
    const res = await callChamCong<{ result: SafetyDocsResult }>(withToken('an-toan'));
    return res.ok ? res.result : { ok: false };
  },
};

/** Link cũ: đổi mã nhân viên + 6 số cuối CCCD lấy mã riêng của người đó. */
export const confirmIdentity = (code: string, cccd: string) => callChamCong<{ token: string }>({ action: 'xac-nhan', code, cccd });

export const saveOwnAttendance = (year: number, month: number, days: unknown, deletedDays: number[]) =>
  callChamCong(withToken('luu', { year, month, days, deletedDays }));
