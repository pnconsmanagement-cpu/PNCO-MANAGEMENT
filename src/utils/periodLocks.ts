// Bộ nhớ chung các kỳ lương đã CHỐT (đọc từ bảng pncons_period_locks trên Supabase).
// Ngày thuộc kỳ đã chốt của đúng thợ đó không được sửa trên app (Cloud cũng chặn).
import { useEffect, useState } from 'react';
import { loadPeriodLocks, PeriodLock, isSupabaseConfigured } from '../services/supabaseService';

let locks: PeriodLock[] = [];
let lockedDayIndex = new Map<string, Set<string>>(); // workerCode -> set 'YYYY-MM-DD'
let tableMissing = false;
let lastLoadedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const rebuildIndex = () => {
  const idx = new Map<string, Set<string>>();
  locks.forEach((l) => {
    (l.worker_codes || []).forEach((code) => {
      const c = String(code || '').trim();
      if (!c) return;
      const set = idx.get(c) || new Set<string>();
      (l.dates || []).forEach((d) => set.add(String(d).slice(0, 10)));
      idx.set(c, set);
    });
  });
  lockedDayIndex = idx;
};

/** Trang chấm công mở bằng link riêng: máy chủ chỉ gửi các ngày đã chốt của đúng người đó. */
export const setLockedDatesOf = (workerCode: string, dates: string[]) => {
  lockedDayIndex = new Map([[workerCode, new Set(dates)]]);
  listeners.forEach((fn) => fn());
};

export const getPeriodLocks = () => locks;
export const isLockTableMissing = () => tableMissing;

export const refreshPeriodLocks = async (force = false): Promise<void> => {
  if (!isSupabaseConfigured()) return;
  if (!force && Date.now() - lastLoadedAt < 15000) return;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const res = await loadPeriodLocks();
    lastLoadedAt = Date.now();
    if (res.success) {
      locks = res.locks;
      tableMissing = false;
    } else if (res.missingTable) {
      locks = [];
      tableMissing = true;
    }
    rebuildIndex();
    listeners.forEach((fn) => fn());
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
};

export const isDayLockedFor = (workerCode: string | undefined, year: number, month: number, day: number): boolean => {
  if (!workerCode) return false;
  const set = lockedDayIndex.get(String(workerCode).trim());
  if (!set) return false;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return set.has(iso);
};

export const subscribePeriodLocks = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** Hook: danh sách kỳ đã chốt (tự tải khi mở và mỗi 60 giây). */
export const usePeriodLocks = (): PeriodLock[] => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const unsub = subscribePeriodLocks(() => setTick((t) => t + 1));
    void refreshPeriodLocks();
    const timer = setInterval(() => void refreshPeriodLocks(true), 60000);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, []);
  return locks;
};
