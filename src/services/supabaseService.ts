import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { isBackendApiAvailable } from './backendSyncService';
import { isWorkerLinkPage } from '../utils/workerLink';
import { getManagerToken, noteAccessDenied } from './managerSession';
import {
  CompanyConfig,
  Employee,
  SeasonalWorker,
  TeamWorker,
  Project,
  SalaryAdvance,
  PayrollRecord,
  AttendanceRecord,
  TeamPaymentVoucher,
  MonthlyAttendanceRecord,
  SeasonalCycleType,
} from '../types';
import {
  initialSeasonalWorkers,
  sanitizeSeasonalWorkerAttendance,
  isPhantomAutoSeasonalRecord,
  archiveTeamVouchersInPeriodRecords,
  isTeamPeriodKey,
  getTeamHistoryPeriodKey,
  buildTeamPeriodRecordFromVouchers,
  syncSeasonalWorkerForMonth,
  applyNewerCloudCycle,
} from '../data/mockSeasonalWorkers';
import {
  buildMonthlyAttendanceRecord,
  sanitizeEmployeeMonthlyAttendance,
  isGenuineUserEmployeeAttendance,
  normalizeEmpName,
  isLegacy19MockEmployeeList,
} from '../utils/payrollCalculator';

const env = (import.meta as any).env || {};

/**
 * Kiểm tra xem object attendance_data có phải là bản đồ ngày công hợp lệ (key từ 1..31) hay không.
 * Ngăn chặn lỗi ghi đè toàn bộ monthlyAttendance hoặc object rỗng {} lên dữ liệu ngày công thực tế.
 */
export const isValidDailyAttendanceMap = (obj: any): boolean => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  if (keys.length === 0) return false;
  return keys.some((k) => {
    const n = Number(k);
    if (!Number.isInteger(n) || n < 1 || n > 31) return false;
    const val = obj[k];
    return val && typeof val === 'object' && ('workUnits' in val || 'otHours' in val || 'statusType' in val || 'day' in val);
  });
};

/**
 * Nhận diện bản ghi Tháng 11/2026 bị tự động sao chép nhầm từ Tháng 10/2026
 * (do hàm buildSeasonalMonthlyAttendanceRecord tự sinh hoặc trùng khớp 100% số công & OT của Tháng 10).
 */
export const isLeakedNov2026Record = (novRec: any, _octRec?: any): boolean => {
  if (!novRec) return false;
  if (isPhantomAutoSeasonalRecord(novRec)) {
    return true;
  }
  return false;
};

/**
 * Làm sạch dữ liệu ngày công & tăng ca của công nhân thời vụ trong từng tháng,
 * loại bỏ hoàn toàn các bản ghi tự sinh 25-26 công và TUYỆT ĐỐI KHÔNG tự sinh lưới ngày công giả từ số tổng.
 */
export const materializeSeasonalMonthlyAttendance = (
  worker: SeasonalWorker,
  _periodCode?: string
): SeasonalWorker => {
  const sanitized = sanitizeSeasonalWorkerAttendance(worker);
  const nextMonthly: Record<string, any> = { ...(sanitized.monthlyAttendance || {}) };
  const nextPeriodRecords: Record<string, any> = { ...(sanitized.periodRecords || {}) };

  // Nếu tháng nào trong monthlyAttendance không có chi tiết ngày hợp lệ -> đặt về 0 công (không tự sinh ngày công giả)
  if (sanitized.payrollCycleType !== 'TEAM') {
    Object.entries(nextMonthly).forEach(([mKey, mRec]) => {
      if (!mRec) return;
      if (!isValidDailyAttendanceMap(mRec.days)) {
        nextMonthly[mKey] = {
          ...mRec,
          totalWorkDays: 0,
          totalOtHours: 0,
          days: {},
        };
      }
    });
  }

  return {
    ...sanitized,
    monthlyAttendance: nextMonthly,
    periodRecords: nextPeriodRecords,
  };
};

/**
 * Ghi an toàn danh sách bản ghi chấm công lên bảng attendance_records của Supabase:
 * - Khử trùng lặp theo (worker_code, year, month)
 * - Tự động xử lý xung đột khóa UNIQUE (worker_code, month, year, period_key) vs PRIMARY KEY (id)
 *   để không bao giờ có 1 dòng lỗi làm kẹt cả lô chấm công của toàn công ty!
 */
/**
 * Tải TOÀN BỘ dòng của một bảng Supabase bằng phân trang (.range), tránh bị giới hạn 1.000 dòng mặc định của PostgREST
 * khi dữ liệu chấm công tích lũy qua nhiều tháng / nhiều năm (Tháng 12, năm 2027...).
 */
/**
 * Tải các dòng có cột `column` thuộc danh sách `values` (chia nhỏ 100 giá trị / lần).
 * Dùng để CHỈ tải chi tiết những dòng thật sự cần, thay vì tải toàn bộ bảng mỗi lần lưu.
 */
const fetchRowsByValues = async (
  client: SupabaseClient,
  table: string,
  selectCols: string,
  column: string,
  values: string[]
): Promise<any[]> => {
  const unique = Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean)));
  if (unique.length === 0) return [];
  const out: any[] = [];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const rows = await fetchAllRowsPaginated(client, table, selectCols, (q) => q.in(column, chunk));
    out.push(...rows);
  }
  return out;
};

const fetchAllRowsPaginated = async (
  client: SupabaseClient,
  table: string,
  selectCols: string,
  applyFilter?: (q: any) => any
): Promise<any[]> => {
  const PAGE_SIZE = 1000;
  const allRows: any[] = [];
  let from = 0;
  for (let page = 0; page < 50; page++) {
    let query: any = client.from(table).select(selectCols).range(from, from + PAGE_SIZE - 1);
    if (applyFilter) {
      query = applyFilter(query);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data) || data.length === 0) {
      break;
    }
    allRows.push(...data);
    if (data.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }
  return allRows;
};

/**
 * TẢI THEO DÒNG THAY ĐỔI (tăng tốc): giữ bản sao các dòng đã tải trong bộ nhớ của tab,
 * lần sau chỉ hỏi Supabase "id + dấu thời gian thay đổi" (rất nhẹ) rồi CHỈ tải lại những dòng
 * mới / vừa đổi. Cần chạy supabase_incremental.sql 1 lần; nếu chưa chạy (thiếu cột
 * pncons_touched_at) hoặc có bất kỳ lỗi nào → tự quay về tải toàn bộ như cũ.
 * Chỉ ĐỌC dữ liệu, không bao giờ ghi / xóa gì trên Supabase.
 */
type IncrementalTableCache = { rows: Map<string, any>; stamps: Map<string, string> };
const incrementalCacheByClient = new WeakMap<SupabaseClient, Map<string, IncrementalTableCache>>();
const incrementalUnsupportedUntil = new Map<string, number>();
const INCREMENTAL_RETRY_MS = 10 * 60 * 1000;
const INCREMENTAL_FULL_RELOAD_RATIO = 0.4;
export const incrementalLoadStats = { full: 0, incremental: 0, changedRows: 0 };

const cloneRows = (rows: any[]): any[] =>
  typeof structuredClone === 'function' ? structuredClone(rows) : JSON.parse(JSON.stringify(rows));

/** Phân trang nghiêm ngặt: lỗi ở bất kỳ trang nào → ném lỗi (không trả về danh sách thiếu). */
const fetchAllRowsStrict = async (
  client: SupabaseClient,
  table: string,
  selectCols: string,
  applyFilter?: (q: any) => any
): Promise<any[]> => {
  const PAGE_SIZE = 1000;
  const allRows: any[] = [];
  for (let page = 0; page < 200; page++) {
    const from = page * PAGE_SIZE;
    let query: any = client.from(table).select(selectCols).order('id', { ascending: true }).range(from, from + PAGE_SIZE - 1);
    if (applyFilter) query = applyFilter(query);
    const { data, error } = await query;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error(`Không đọc được bảng ${table}`);
    allRows.push(...data);
    if (data.length < PAGE_SIZE) return allRows;
  }
  throw new Error(`Bảng ${table} quá lớn để tải theo dòng`);
};

const fetchTableRowsIncremental = async (client: SupabaseClient, table: string): Promise<any[]> => {
  let byTable = incrementalCacheByClient.get(client);
  if (!byTable) {
    byTable = new Map();
    incrementalCacheByClient.set(client, byTable);
  }
  const unsupportedUntil = incrementalUnsupportedUntil.get(table) || 0;

  const fullLoad = async (): Promise<any[]> => {
    incrementalLoadStats.full++;
    const rows = await fetchAllRowsPaginated(client, table, '*');
    const hasStamps = rows.length > 0 && rows.every((r) => r && r.id != null && r.pncons_touched_at);
    if (hasStamps) {
      const cache: IncrementalTableCache = { rows: new Map(), stamps: new Map() };
      rows.forEach((r) => {
        cache.rows.set(String(r.id), r);
        cache.stamps.set(String(r.id), String(r.pncons_touched_at));
      });
      byTable!.set(table, cache);
    } else {
      byTable!.delete(table);
    }
    return cloneRows(rows);
  };

  if (Date.now() < unsupportedUntil) return fullLoad();

  const cache = byTable.get(table);
  if (!cache) return fullLoad(); // lần đầu: tải toàn bộ 1 lần (kèm dấu thời gian) rồi mới tải theo dòng
  let light: any[];
  try {
    light = await fetchAllRowsStrict(client, table, 'id, pncons_touched_at');
  } catch {
    // Chưa chạy supabase_incremental.sql (thiếu cột) hoặc lỗi mạng → tải toàn bộ như cũ
    incrementalUnsupportedUntil.set(table, Date.now() + INCREMENTAL_RETRY_MS);
    byTable.delete(table);
    return fullLoad();
  }

  const liveIds = new Set<string>();
  const changedIds: string[] = [];
  for (const r of light) {
    const id = String(r?.id ?? '');
    if (!id || !r.pncons_touched_at) return fullLoad();
    liveIds.add(id);
    if (!cache.rows.has(id) || cache.stamps.get(id) !== String(r.pncons_touched_at)) changedIds.push(id);
  }
  if (light.length > 0 && changedIds.length > light.length * INCREMENTAL_FULL_RELOAD_RATIO) return fullLoad();

  let changedRows: any[] = [];
  if (changedIds.length > 0) {
    try {
      changedRows = [];
      for (let i = 0; i < changedIds.length; i += 100) {
        const chunk = changedIds.slice(i, i + 100);
        changedRows.push(...(await fetchAllRowsStrict(client, table, '*', (q) => q.in('id', chunk))));
      }
    } catch {
      byTable.delete(table);
      return fullLoad();
    }
  }

  // Dòng đã bị xóa trên Supabase → bỏ khỏi bộ nhớ đệm
  Array.from(cache.rows.keys()).forEach((id) => {
    if (!liveIds.has(id)) {
      cache.rows.delete(id);
      cache.stamps.delete(id);
    }
  });
  const fetchedIds = new Set<string>();
  changedRows.forEach((r) => {
    const id = String(r.id);
    fetchedIds.add(id);
    cache.rows.set(id, r);
    cache.stamps.set(id, String(r.pncons_touched_at || ''));
  });
  // Dòng vừa bị xóa giữa 2 lần hỏi → bỏ luôn
  changedIds.forEach((id) => {
    if (!fetchedIds.has(id)) {
      cache.rows.delete(id);
      cache.stamps.delete(id);
    }
  });

  incrementalLoadStats.incremental++;
  incrementalLoadStats.changedRows += changedRows.length;
  return cloneRows(Array.from(cache.rows.values()));
};

const parsePeriodCodeToMonthKey = (periodCode?: string): string | null => {
  const m = String(periodCode || '').trim().match(/^(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const monthNum = Number(m[1]);
  const yearNum = Number(m[2]);
  if (monthNum < 1 || monthNum > 12 || yearNum < 2000) return null;
  return `${yearNum}-${String(monthNum).padStart(2, '0')}`;
};

const getCurrentPeriodCodeFallback = (): string => {
  const now = new Date();
  return `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
};

const extractMonthYearFromKeyOrRec = (
  mKey: string,
  mRec: any
): { month: number; year: number } | null => {
  let month = Number(mRec?.month || 0);
  let year = Number(mRec?.year || 0);
  if (!(month >= 1 && month <= 12 && year >= 2000)) {
    const match = String(mKey || mRec?.monthKey || '').match(/^(\d{4})-(\d{1,2})$/);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
    }
  }
  if (month >= 1 && month <= 12 && year >= 2000) {
    return { month, year };
  }
  return null;
};

const stripInternalAttendanceFlags = (rec: any): any => {
  if (!rec || typeof rec !== 'object') return rec;
  const clean = { ...rec };
  delete clean.__deletedDays;
  delete clean.__explicitClearMonth;
  delete clean.__singleDayUpdate;
  return clean;
};

/**
 * Chuẩn hóa bản đồ ngày công (key số nguyên 1..31) và tính lại chính xác tổng công + tổng OT.
 */
const recomputeMonthlyTotalsFromDaysMap = (daysMap: Record<string, any>) => {
  const normalized: Record<number, any> = {};
  let sumWork = 0;
  let sumOt = 0;
  Object.entries(daysMap || {}).forEach(([k, val]) => {
    const dNum = Number(k);
    if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31 || !val || typeof val !== 'object') return;
    const prev = normalized[dNum];
    if (prev) {
      const prevTs = prev.updatedAt ? new Date(prev.updatedAt).getTime() : 0;
      const curTs = val.updatedAt ? new Date(val.updatedAt).getTime() : 0;
      if (prevTs > curTs) return;
    }
    normalized[dNum] = { ...val, day: dNum };
  });
  Object.values(normalized).forEach((d: any) => {
    const rawSt = d.statusType;
    const u = Number(d.workUnits || 0);
    const ot = Number(d.otHours || 0);
    const st = rawSt === 'ABSENT' && ot > 0 ? 'OT_ONLY' : rawSt;
    if (st === 'LATE') {
      sumWork += u > 0 ? u : 1;
      sumOt += ot;
    } else if (st === 'OT_ONLY') {
      sumOt += ot;
    } else if (st !== 'ABSENT' && st !== 'LEAVE') {
      if (u > 0) sumWork += u;
      sumOt += ot;
    }
  });
  return {
    days: normalized,
    totalWorkDays: Math.round(sumWork * 10) / 10,
    totalOtHours: Math.round(sumOt * 10) / 10,
  };
};

/**
 * HỢP NHẤT CHẤM CÔNG AN TOÀN THEO TỪNG NGÀY (CHỐNG MẤT DATA TUYỆT ĐỐI GIỮA NHIỀU TAB / DI ĐỘNG / MÁY TÍNH):
 * - KHÔNG BAO GIỜ để bản ghi cũ hoặc thiếu ngày (vd: máy A chỉ có ngày 17..21) ghi đè xóa mất các ngày đã chấm trên Cloud (vd: ngày 23..29)!
 * - Chỉ xóa một ngày khi ngày đó nằm trong __deletedDays (người dùng thực sự bấm Xóa ngày đó)
 *   hoặc xóa cả tháng khi có cờ __explicitClearMonth === true.
 * - Khi cùng 1 ngày có dữ liệu ở cả 2 phía, ưu tiên bản có updatedAt mới hơn (hoặc bản đang trực tiếp lưu nếu cùng mốc thời gian).
 */
export const mergeDailyAttendanceRecordsSafe = (
  cloudRec: any,
  rawLocalRec: any,
  options?: {
    isTargetSaveMonth?: boolean;
    preferLocalOnTie?: boolean;
    defaultSubmittedBy?: string;
  }
): { record: any; didMerge: boolean } => {
  const isTargetSaveMonth = Boolean(options?.isTargetSaveMonth);
  const preferLocalOnTie = options?.preferLocalOnTie ?? true;
  const explicitClear = Boolean(rawLocalRec?.__explicitClearMonth);
  const deletedDays: number[] = Array.isArray(rawLocalRec?.__deletedDays)
    ? rawLocalRec.__deletedDays.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n))
    : [];
  const cleanLocal = stripInternalAttendanceFlags(rawLocalRec);
  const cleanCloud = stripInternalAttendanceFlags(cloudRec);

  const cloudTs = cleanCloud?.lastSubmittedAt ? new Date(cleanCloud.lastSubmittedAt).getTime() : 0;
  const localTs = cleanLocal?.lastSubmittedAt ? new Date(cleanLocal.lastSubmittedAt).getTime() : 0;
  const guaranteedNewerIso = new Date(
    Math.max(Date.now(), cloudTs + 1000, localTs)
  ).toISOString();

  if (!cleanCloud) {
    if (!cleanLocal) return { record: cleanLocal, didMerge: false };
    return {
      record: isTargetSaveMonth
        ? {
            ...cleanLocal,
            lastSubmittedAt: new Date(Math.max(Date.now(), localTs)).toISOString(),
          }
        : cleanLocal,
      didMerge: false,
    };
  }
  if (!cleanLocal) {
    return { record: cleanCloud, didMerge: false };
  }

  const cloudHasDays = isValidDailyAttendanceMap(cleanCloud.days);
  const localHasDays = isValidDailyAttendanceMap(cleanLocal.days);
  const cloudIsDefault =
    cleanCloud.lastSubmittedAt === '2026-09-01T00:00:00.000Z' ||
    cleanCloud.lastSubmittedAt === '2026-10-01T00:00:00.000Z';
  const localIsDefault =
    cleanLocal.lastSubmittedAt === '2026-09-01T00:00:00.000Z' ||
    cleanLocal.lastSubmittedAt === '2026-10-01T00:00:00.000Z';

  // 1. Người dùng chủ động bấm "Xóa trắng tháng"
  if (explicitClear) {
    return {
      record: {
        ...cleanLocal,
        days: {},
        totalWorkDays: 0,
        totalOtHours: 0,
        lastSubmittedAt: guaranteedNewerIso,
        submittedBy: cleanLocal.submittedBy || options?.defaultSubmittedBy || 'MANUAL_USER',
      },
      didMerge: true,
    };
  }

  // 2. Nếu bản cục bộ chỉ là dấu mặc định cũ trong khi Cloud có chấm công thật -> giữ Cloud
  if (!isTargetSaveMonth && localIsDefault && !cloudIsDefault && (cloudHasDays || Number(cleanCloud.totalWorkDays || 0) > 0)) {
    return { record: cleanCloud, didMerge: false };
  }

  // 3. Nếu bản cục bộ trống nhưng Cloud có ngày công thật (và không phải xóa từng ngày hay xóa trắng) -> BẢO TOÀN CLOUD!
  if (!localHasDays && cloudHasDays && deletedDays.length === 0) {
    return { record: cleanCloud, didMerge: true };
  }

  // 4. Nếu Cloud không có ngày công thật -> dùng bản cục bộ
  if (!cloudHasDays) {
    const recomputed = localHasDays
      ? recomputeMonthlyTotalsFromDaysMap(cleanLocal.days)
      : { days: {}, totalWorkDays: Number(cleanLocal.totalWorkDays || 0), totalOtHours: Number(cleanLocal.totalOtHours || 0) };
    return {
      record: {
        ...cleanLocal,
        days: recomputed.days,
        totalWorkDays: recomputed.totalWorkDays,
        totalOtHours: recomputed.totalOtHours,
        lastSubmittedAt: isTargetSaveMonth ? guaranteedNewerIso : cleanLocal.lastSubmittedAt || guaranteedNewerIso,
      },
      didMerge: false,
    };
  }

  // 5. CẢ HAI PHÍA ĐỀU CÓ NGÀY CÔNG -> HỢP NHẤT AN TOÀN THEO TỪNG NGÀY (UNION + SO SÁNH UPDATEDAT TỪNG NGÀY)
  const mergedDaysRaw: Record<number, any> = {};
  const cloudNormalized = recomputeMonthlyTotalsFromDaysMap(cleanCloud.days).days;
  const localNormalized = localHasDays ? recomputeMonthlyTotalsFromDaysMap(cleanLocal.days).days : {};

  // Bước 5a: Giữ toàn bộ các ngày đang có trên Cloud
  Object.entries(cloudNormalized).forEach(([dKey, cDay]) => {
    mergedDaysRaw[Number(dKey)] = cDay;
  });

  // Bước 5b: Áp dụng các ngày từ bản cục bộ (so sánh updatedAt từng ngày để không bao giờ bản cũ đè bản mới)
  const localMonthNewer = localTs > cloudTs + 500;
  const cloudMonthNewer = cloudTs > localTs + 1500;
  Object.entries(localNormalized).forEach(([dKey, lDay]) => {
    const dNum = Number(dKey);
    const cDay = mergedDaysRaw[dNum];
    if (!cDay) {
      mergedDaysRaw[dNum] = lDay;
      return;
    }
    const cDayTs = cDay?.updatedAt ? new Date(cDay.updatedAt).getTime() : 0;
    const lDayTs = lDay?.updatedAt ? new Date(lDay.updatedAt).getTime() : 0;

    if (lDayTs > 0 && cDayTs > 0) {
      if (lDayTs > cDayTs) {
        mergedDaysRaw[dNum] = lDay;
      } else if (lDayTs === cDayTs && (isTargetSaveMonth || preferLocalOnTie)) {
        mergedDaysRaw[dNum] = lDay;
      }
      // Ngược lại cDayTs > lDayTs -> giữ bản mới hơn của Cloud!
    } else if (lDayTs > 0 && cDayTs === 0) {
      mergedDaysRaw[dNum] = lDay;
    } else if (cDayTs > 0 && lDayTs === 0) {
      if (isTargetSaveMonth && localMonthNewer) {
        mergedDaysRaw[dNum] = lDay;
      }
    } else {
      // Cả 2 ngày đều không có updatedAt từng ô -> so sánh mốc tháng
      if (isTargetSaveMonth || localMonthNewer || (!cloudMonthNewer && preferLocalOnTie)) {
        mergedDaysRaw[dNum] = lDay;
      }
    }
  });

  // Bước 5c: CHỈ xóa những ngày người dùng thực sự đã bấm Xóa (__deletedDays)
  deletedDays.forEach((delD) => {
    delete mergedDaysRaw[delD];
  });

  const finalTotals = recomputeMonthlyTotalsFromDaysMap(mergedDaysRaw);
  const finalTs = Math.max(cloudTs, localTs, isTargetSaveMonth ? Date.now() : 0);

  return {
    record: {
      ...cleanCloud,
      ...cleanLocal,
      days: finalTotals.days,
      totalWorkDays: finalTotals.totalWorkDays,
      totalOtHours: finalTotals.totalOtHours,
      lastSubmittedAt: finalTs > 0 ? new Date(finalTs).toISOString() : guaranteedNewerIso,
      submittedBy:
        cleanLocal.submittedBy || cleanCloud.submittedBy || options?.defaultSubmittedBy || 'MANUAL_USER',
    },
    didMerge: true,
  };
};

/**
 * Ghi an toàn danh sách bản ghi chấm công lên bảng attendance_records của Supabase:
 * - Khử trùng lặp theo (worker_code, year, month)
 * - Tự động chia lô (200 dòng/lượt) để không vượt quá giới hạn gói tin khi lưu nhiều tháng
 * - Tự động xử lý xung đột khóa UNIQUE (worker_code, month, year, period_key) vs PRIMARY KEY (id)
 *   bằng cách cập nhật tại chỗ (update) trước khi dùng fallback delete+insert, hoạt động kể cả khi RLS hạn chế DELETE!
 */
const upsertAttendanceRecordsSafe = async (
  client: SupabaseClient,
  rawPayloads: any[]
): Promise<boolean> => {
  if (!Array.isArray(rawPayloads) || rawPayloads.length === 0) return true;

  const dedupedByKey = new Map<string, any>();
  const usedIds = new Set<string>();
  rawPayloads.forEach((item) => {
    if (!item || !item.worker_code || !item.month || !item.year) return;
    const key = `${String(item.worker_code).trim()}_${Number(item.year)}_${Number(item.month)}`;
    dedupedByKey.set(key, item);
  });

  const batch: any[] = [];
  dedupedByKey.forEach((item, key) => {
    let safeId = String(item.id || `ATT-${key}`);
    if (usedIds.has(safeId)) {
      safeId = `ATT-${key}`;
    }
    usedIds.add(safeId);
    batch.push({ ...item, id: safeId });
  });

  if (batch.length === 0) return true;

  const CHUNK_SIZE = 200;
  let allSucceeded = true;

  for (let i = 0; i < batch.length; i += CHUNK_SIZE) {
    const chunk = batch.slice(i, i + CHUNK_SIZE);
    const { error: firstErr } = await client
      .from('attendance_records')
      .upsert(chunk, { onConflict: 'id' });

    if (!firstErr) continue;

    // Nếu vướng xung đột UNIQUE (worker_code, month, year, period_key) do có bản ghi cũ mang id khác -> tái sử dụng đúng id hiện có trên Cloud
    try {
      const workerCodes = Array.from(
        new Set(chunk.map((b) => String(b.worker_code).trim()).filter(Boolean))
      );
      if (workerCodes.length > 0) {
        const { data: existingRows } = await client
          .from('attendance_records')
          .select('id, worker_code, month, year')
          .in('worker_code', workerCodes);

        if (Array.isArray(existingRows) && existingRows.length > 0) {
          const existingIdByKey = new Map<string, string>();
          const conflictIds: string[] = [];
          existingRows.forEach((r: any) => {
            const rKey = `${String(r.worker_code || '').trim()}_${Number(r.year)}_${Number(r.month)}`;
            if (!existingIdByKey.has(rKey) && r.id) {
              existingIdByKey.set(rKey, String(r.id));
            } else if (r.id) {
              conflictIds.push(String(r.id));
            }
          });
          // Gán lại id theo đúng dòng đã tồn tại trên Supabase để upsert thực hiện UPDATE tại chỗ (không cần DELETE!)
          const alignedChunk = chunk.map((b) => {
            const bKey = `${String(b.worker_code).trim()}_${Number(b.year)}_${Number(b.month)}`;
            const existingId = existingIdByKey.get(bKey);
            return existingId ? { ...b, id: existingId } : b;
          });
          if (conflictIds.length > 0) {
            try {
              await client.from('attendance_records').delete().in('id', conflictIds);
            } catch {}
          }
          const { error: secondErr } = await client
            .from('attendance_records')
            .upsert(alignedChunk, { onConflict: 'id' });
          if (!secondErr) continue;
        }
      }

      // Dự phòng cuối cùng: ghi từng dòng (ưu tiên UPDATE tại chỗ theo worker_code + month + year trước khi DELETE/INSERT)
      for (const row of chunk) {
        const { error: rowErr } = await client
          .from('attendance_records')
          .upsert(row, { onConflict: 'id' });
        if (!rowErr) continue;

        const { data: updData, error: updErr } = await client
          .from('attendance_records')
          .update({
            worker_type: row.worker_type,
            worker_name: row.worker_name,
            project_code: row.project_code,
            period_key: row.period_key,
            total_work_days: row.total_work_days,
            total_ot_hours: row.total_ot_hours,
            attendance_data: row.attendance_data,
            updated_at: row.updated_at,
          })
          .eq('worker_code', row.worker_code)
          .eq('month', row.month)
          .eq('year', row.year)
          .select('id');

        if (!updErr && Array.isArray(updData) && updData.length > 0) {
          continue;
        }

        await client
          .from('attendance_records')
          .delete()
          .eq('worker_code', row.worker_code)
          .eq('month', row.month)
          .eq('year', row.year);
        const { error: insErr } = await client.from('attendance_records').insert(row);
        if (insErr) {
          allSucceeded = false;
          console.warn('[Supabase Sync] attendance_records row insert failed:', row.worker_code, row.month, row.year, insErr.message);
        }
      }
    } catch (fallbackErr) {
      allSucceeded = false;
      console.warn('[Supabase Sync] upsertAttendanceRecordsSafe fallback warning:', fallbackErr);
    }
  }

  return allSucceeded;
};


/** Trang đang mở là link chấm công gửi cho thợ (?view=chamcong&worker=... hoặc #chamcong) */
const isAttendanceLink = (search: string, hash: string): boolean =>
  /[?&](view=chamcong|worker=)/i.test(search) || /^#chamcong/i.test(hash);

/**
 * Khóa kết nối gói gọn thành 1 chuỗi chữ-số (k=...) để nhúng vào link chấm công.
 * Link cũ nhúng nguyên địa chỉ https://... trong link; trên điện thoại khóa không tới được trang nên thợ không lưu được.
 */
export const encodeLinkKey = (url: string, anonKey: string): string =>
  btoa(`${url}|${anonKey}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Tìm khóa kết nối trong 1 link hoặc 1 tin nhắn chứa link (dạng k=... mới hoặc sb_url=...&sb_key=... cũ). */
export const readLinkKey = (text: string): { url: string; anonKey: string } | null => {
  const variants = [text.replace(/&amp;/g, '&')];
  try {
    variants.push(decodeURIComponent(variants[0]));
  } catch {}
  for (const v of variants) {
    for (const m of v.matchAll(/[?&#]k=([A-Za-z0-9_-]{20,})/g)) {
      try {
        const [url, anonKey] = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')).split('|');
        if (/^https:\/\/[^\s|]+$/.test(url) && anonKey && anonKey.length >= 15) return { url, anonKey };
      } catch {}
    }
    const oldUrl = v.match(/[?&#](?:sb_url|supabase_url)=([^&#\s]+)/);
    const oldKey = v.match(/[?&#](?:sb_key|supabase_key)=([A-Za-z0-9._-]{15,})/);
    if (oldUrl && oldKey) {
      try {
        const url = decodeURIComponent(oldUrl[1]).replace(/\/+$/, '');
        if (url.startsWith('https://')) return { url, anonKey: oldKey[1] };
      } catch {}
    }
  }
  return null;
};

/**
 * Tự động phát hiện và áp dụng cấu hình Supabase từ URL hash (#sb_url=...&sb_key=...)
 * Giúp người dùng chia sẻ cấu hình giữa 2 máy tính hoặc 2 trình duyệt chỉ bằng 1 cú click!
 */
export const autoApplyUrlConfig = (): boolean => {
  if (typeof window === 'undefined' || isWorkerLinkPage()) return false;
  try {
    const hash = window.location.hash;
    const search = window.location.search;
    let url = '';
    let key = '';

    if (search && (search.includes('sb_url=') || search.includes('supabase_url='))) {
      const searchParams = new URLSearchParams(search);
      url = searchParams.get('sb_url') || searchParams.get('supabase_url') || '';
      key = searchParams.get('sb_key') || searchParams.get('supabase_key') || '';
    }
    if ((!url || !key) && hash && (hash.includes('sb_url=') || hash.includes('supabase_url='))) {
      const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
      url = url || hashParams.get('sb_url') || hashParams.get('supabase_url') || '';
      key = key || hashParams.get('sb_key') || hashParams.get('supabase_key') || '';
    }
    if (!url || !key) {
      const fromLink = readLinkKey(`${search}${hash}`);
      if (fromLink) {
        url = fromLink.url;
        key = fromLink.anonKey;
      }
    }

    if (url && key && url.startsWith('https://')) {
      const cleanUrl = url.trim().replace(/\/+$/, '');
      const cleanKey = key.trim();
      const current = getSupabaseConfig();
      if (current.url !== cleanUrl || current.anonKey !== cleanKey) {
        setSupabaseConfig(cleanUrl, cleanKey);
      }

      // Link chấm công: GIỮ khóa trên địa chỉ trang. Trước đây xóa đi nên khi chia sẻ / sao chép link
      // từ trang đang mở trên điện thoại, người nhận bị "Link này thiếu khóa kết nối" và không lưu được.
      if (isAttendanceLink(search, hash)) return true;
      
      // Dọn dẹp sb_url, sb_key trên thanh địa chỉ mà không làm mất tham số view=chamcong, worker=...
      try {
        const curSearch = new URLSearchParams(window.location.search);
        curSearch.delete('sb_url');
        curSearch.delete('supabase_url');
        curSearch.delete('sb_key');
        curSearch.delete('supabase_key');
        const newSearchStr = curSearch.toString() ? `?${curSearch.toString()}` : '';

        // Dọn dẹp sb_url, sb_key trong hash nhưng giữ lại phần định tuyến chấm công (như #chamcong&worker=...)
        let newHashStr = '';
        if (window.location.hash) {
          const rawHash = window.location.hash.replace(/^#/, '');
          const hashParts = rawHash.split('&').filter((part) => {
            return (
              !part.startsWith('sb_url=') &&
              !part.startsWith('supabase_url=') &&
              !part.startsWith('sb_key=') &&
              !part.startsWith('supabase_key=')
            );
          });
          if (hashParts.length > 0) {
            newHashStr = `#${hashParts.join('&')}`;
          }
        }

        const cleanHref = `${window.location.pathname}${newSearchStr}${newHashStr}`;
        window.history.replaceState(null, '', cleanHref);
      } catch {}
      return true;
    }

    // Link chấm công cũ đã bị mất khóa nhưng máy này từng lưu khóa -> gắn lại vào địa chỉ để chia sẻ tiếp vẫn dùng được
    if (isAttendanceLink(search, hash) && isSupabaseConfigured()) {
      const saved = getSupabaseConfig();
      const params = new URLSearchParams(search);
      params.set('k', encodeLinkKey(saved.url, saved.anonKey));
      window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}${hash}`);
    }
  } catch (e) {
    console.warn('Cannot auto-apply Supabase URL config:', e);
  }
  return false;
};

/**
 * Tạo link chia sẻ cấu hình Supabase cho máy tính thứ 2
 */
export const getShareableConfigUrl = (): string | null => {
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) return null;
  const baseUrl = window.location.origin + window.location.pathname;
  return `${baseUrl}#sb_url=${encodeURIComponent(url)}&sb_key=${encodeURIComponent(anonKey)}`;
};

/**
 * Lấy cấu hình Supabase (ưu tiên LocalStorage, sau đó đến .env)
 * Tự động loại bỏ dấu gạch chéo cuối URL (trailing slash) để tránh lỗi API
 */
let memorySupabaseUrl = '';
let memorySupabaseAnonKey = '';

export const getSupabaseConfig = (): { url: string; anonKey: string } => {
  // Link chấm công riêng chỉ đi qua /api/cham-cong, kể cả khi máy còn khóa cũ
  if (isWorkerLinkPage()) return { url: '', anonKey: '' };
  let savedUrl = '';
  let savedKey = '';
  try {
    savedUrl = localStorage.getItem('supabase_config_url') || '';
    savedKey = localStorage.getItem('supabase_config_anon_key') || '';
  } catch {}
  const envUrl = env.VITE_SUPABASE_URL || '';
  const envKey = env.VITE_SUPABASE_ANON_KEY || '';

  const rawUrl = (savedUrl || memorySupabaseUrl || envUrl).trim();
  const cleanUrl = rawUrl.replace(/\/+$/, '');
  const cleanKey = (savedKey || memorySupabaseAnonKey || envKey).trim();

  return {
    url: cleanUrl,
    anonKey: cleanKey,
  };
};

/**
 * Bóc tách thông minh Supabase URL & Anon Key từ bất kỳ chuỗi nào người dùng dán vào:
 * - Đường dẫn "Sao chép link Máy 2" / "Link Đồng Bộ" (#sb_url=...&sb_key=... hoặc ?sb_url=...&sb_key=...)
 * - Nội dung file .env / Vercel Environment Variables (VITE_SUPABASE_URL=... VITE_SUPABASE_ANON_KEY=...)
 * - Chuỗi có chứa https://<project>.supabase.co và token eyJ... / sb_publishable_...
 */
export const extractSupabaseCredentialsFromAnyText = (
  rawText: string,
  fallbackKeyText: string = ''
): { url: string; anonKey: string } | null => {
  const combined = `${rawText || ''}\n${fallbackKeyText || ''}`.trim();
  if (!combined) return null;

  let extractedUrl = '';
  let extractedKey = '';

  // 1. Kiểm tra dạng Link chia sẻ có sb_url / supabase_url & sb_key / supabase_key
  try {
    const hashIdx = combined.indexOf('#');
    if (hashIdx !== -1) {
      const hashPart = combined.slice(hashIdx + 1).split(/\s/)[0];
      const hp = new URLSearchParams(hashPart);
      extractedUrl = hp.get('sb_url') || hp.get('supabase_url') || '';
      extractedKey = hp.get('sb_key') || hp.get('supabase_key') || '';
    }
    if (!extractedUrl || !extractedKey) {
      const qIdx = combined.indexOf('?');
      if (qIdx !== -1) {
        const qPart = combined.slice(qIdx + 1).split('#')[0].split(/\s/)[0];
        const sp = new URLSearchParams(qPart);
        extractedUrl = extractedUrl || sp.get('sb_url') || sp.get('supabase_url') || '';
        extractedKey = extractedKey || sp.get('sb_key') || sp.get('supabase_key') || '';
      }
    }
    if ((!extractedUrl || !extractedKey) && (combined.includes('sb_url=') || combined.includes('supabase_url='))) {
      const rawParams = new URLSearchParams(combined.replace(/^[#?]/, ''));
      extractedUrl = extractedUrl || rawParams.get('sb_url') || rawParams.get('supabase_url') || '';
      extractedKey = extractedKey || rawParams.get('sb_key') || rawParams.get('supabase_key') || '';
    }
  } catch {}

  // 2. Bóc tách bằng Regex nếu chưa đủ (hỗ trợ cả .env, dấu nháy kép, hoặc dán rời)
  if (!extractedUrl) {
    const supaUrlMatch = combined.match(/https:\/\/[a-zA-Z0-9-]+\.supabase\.co/);
    if (supaUrlMatch) {
      extractedUrl = supaUrlMatch[0];
    } else {
      const cleanFirst = (rawText || '')
        .replace(/^VITE_SUPABASE_URL\s*=\s*/i, '')
        .replace(/^["']+|["']+$/g, '')
        .trim()
        .replace(/\/+$/, '');
      if (cleanFirst.startsWith('https://') && !cleanFirst.includes('#sb_url=')) {
        extractedUrl = cleanFirst;
      }
    }
  }

  if (!extractedKey) {
    const jwtMatch = combined.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
    const pubKeyMatch = combined.match(/sb_publishable_[A-Za-z0-9_-]{10,}/);
    if (jwtMatch) {
      extractedKey = jwtMatch[0];
    } else if (pubKeyMatch) {
      extractedKey = pubKeyMatch[0];
    } else if (fallbackKeyText) {
      extractedKey = fallbackKeyText
        .replace(/^VITE_SUPABASE_ANON_KEY\s*=\s*/i, '')
        .replace(/^["']+|["']+$/g, '')
        .trim();
    }
  }

  try {
    if (extractedUrl.includes('%3A') || extractedUrl.includes('%2F')) {
      extractedUrl = decodeURIComponent(extractedUrl);
    }
    if (extractedKey.includes('%')) {
      extractedKey = decodeURIComponent(extractedKey);
    }
  } catch {}

  const finalUrl = extractedUrl.trim().replace(/^["']+|["']+$/g, '').replace(/\/+$/, '');
  const finalKey = extractedKey.trim().replace(/^["']+|["']+$/g, '');

  if (finalUrl.startsWith('https://') && finalKey.length >= 15) {
    return { url: finalUrl, anonKey: finalKey };
  }
  return null;
};

/**
 * Lưu thông số Supabase vào LocalStorage và đồng bộ lên Backend Server để giữ cấu hình lâu dài
 */
export const setSupabaseConfig = (url: string, anonKey: string): void => {
  const cleanUrl = url.trim().replace(/^["']+|["']+$/g, '').replace(/\/+$/, '');
  const cleanKey = anonKey.trim().replace(/^["']+|["']+$/g, '');
  memorySupabaseUrl = cleanUrl;
  memorySupabaseAnonKey = cleanKey;
  try {
    localStorage.setItem('supabase_config_url', cleanUrl);
    localStorage.setItem('supabase_config_anon_key', cleanKey);
  } catch {}
  teardownSharedRealtimeChannel();
  cachedClient = null; // Reset cached client
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('pncons-supabase-config-changed'));
    if (isBackendApiAvailable()) fetch('/api/supabase-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey }),
    }).catch(() => {});
  }
};

/**
 * Đảm bảo Backend Server luôn nắm được cấu hình Supabase của trình duyệt chính (chỉ gửi thông số kết nối, không tự động lưu bảng lương)
 */
export const syncSupabaseCredentialsToServer = (): void => {
  if (typeof window === 'undefined') return;
  const { url, anonKey } = getSupabaseConfig();
  if (url && anonKey && url.startsWith('https://')) {
    if (isBackendApiAvailable()) fetch('/api/supabase-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ supabaseUrl: url, supabaseAnonKey: anonKey }),
    }).catch(() => {});
  }
};

/**
 * Xóa cấu hình Supabase
 */
export const clearSupabaseConfig = (): void => {
  localStorage.removeItem('supabase_config_url');
  localStorage.removeItem('supabase_config_anon_key');
  teardownSharedRealtimeChannel();
  cachedClient = null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('pncons-supabase-config-changed'));
    if (isBackendApiAvailable()) fetch('/api/supabase-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ supabaseUrl: '', supabaseAnonKey: '' }),
    }).catch(() => {});
  }
};

/**
 * Kiểm tra xem đã có cấu hình Supabase hợp lệ chưa
 */
export const isSupabaseConfigured = (): boolean => {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(
    url &&
      anonKey &&
      !url.includes('your-project-id') &&
      !anonKey.includes('...') &&
      url.startsWith('https://')
  );
};

let cachedClient: SupabaseClient | null = null;

/**
 * Mã phiên bản app gửi kèm MỌI lần đọc/ghi Supabase (header x-pncons-client).
 * File supabase_old_app_guard.sql trên Supabase chặn mọi lần GHI không có mã này
 * (vd: bản app cũ trên AI Studio *.run.app), để bản cũ không thể ghi đè dữ liệu nữa.
 * Chỉ tăng số này khi muốn chặn thêm các bản app cũ hơn (và cập nhật số tối thiểu trong file SQL).
 */
export const PNCONS_CLIENT_VERSION = '20261213';
// Mỗi yêu cầu GHI lên Supabase tối đa 40 giây (tải về tối đa 90 giây): mạng chập chờn / Cloud không trả lời thì báo lỗi để app tự thử lại,
// thay vì treo mãi khiến nút "Đang tự lưu..." đếm giây không dừng.
export const SUPABASE_REQUEST_TIMEOUT_MS = 40000;
const fetchWithTimeout: typeof fetch = (input: any, init?: any) => {
  const controller = new AbortController();
  const outerSignal: AbortSignal | undefined = init?.signal;
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  // Tải dữ liệu (GET) có thể nặng khi mở app trên mạng chậm -> cho lâu hơn (90 giây)
  const method = String(init?.method || 'GET').toUpperCase();
  const limitMs = method === 'GET' || method === 'HEAD' ? 90000 : SUPABASE_REQUEST_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), limitMs);
  return fetch(input, { ...(init || {}), signal: controller.signal })
    .then((res) => {
      if (res.status === 401 || res.status === 403) noteAccessDenied();
      return res;
    })
    .catch((err: any) => {
      if (controller.signal.aborted && !outerSignal?.aborted) {
        throw new Error(`Supabase Cloud không trả lời sau ${limitMs / 1000} giây (mạng chậm?)`);
      }
      throw err;
    })
    .finally(() => clearTimeout(timer));
};
const pnconsClientOptions = {
  auth: { persistSession: false },
  global: { headers: { 'x-pncons-client': PNCONS_CLIENT_VERSION }, fetch: fetchWithTimeout },
};

/**
 * Lấy Supabase Client singleton
 */
export const getSupabaseClient = (overrideUrl?: string, overrideKey?: string): SupabaseClient | null => {
  if (overrideUrl && overrideKey) {
    const cleanUrl = overrideUrl.trim().replace(/\/+$/, '');
    const cleanKey = overrideKey.trim();
    if (cleanUrl.startsWith('https://') && cleanKey) {
      try {
        return createClient(cleanUrl, cleanKey, pnconsClientOptions);
      } catch (e) {
        console.error('Failed to create override Supabase client:', e);
        return null;
      }
    }
  }

  if (cachedClient) return cachedClient;

  const { url, anonKey } = getSupabaseConfig();
  if (url && anonKey && url.startsWith('https://')) {
    try {
      cachedClient = createClient(url, anonKey, {
        ...pnconsClientOptions,
        ...(typeof window !== 'undefined' ? { accessToken: async () => (await getManagerToken()) || anonKey } : {}),
      });
      return cachedClient;
    } catch (e) {
      console.error('Failed to create Supabase client:', e);
      return null;
    }
  }
  return null;
};

export interface TableCheckStatus {
  exists: boolean;
  count: number;
  error?: string;
}

export interface ConnectionHealth {
  connected: boolean;
  message: string;
  url: string;
  tables: {
    company_config: TableCheckStatus;
    employees: TableCheckStatus;
    seasonal_workers: TableCheckStatus;
    team_workers: TableCheckStatus;
    projects: TableCheckStatus;
    payroll_records: TableCheckStatus;
    salary_advances: TableCheckStatus;
    attendance_records: TableCheckStatus;
  };
  missingTables: string[];
}

/**
 * Kiểm tra toàn diện kết nối tới Supabase và tình trạng của tất cả các bảng
 */
export const checkSupabaseConnection = async (
  overrideUrl?: string,
  overrideKey?: string
): Promise<ConnectionHealth> => {
  const client = getSupabaseClient(overrideUrl, overrideKey);
  const currentUrl = overrideUrl || getSupabaseConfig().url;

  const defaultHealth: ConnectionHealth = {
    connected: false,
    message: 'Chưa có thông tin Supabase URL hoặc Anon Key hợp lệ.',
    url: currentUrl,
    tables: {
      company_config: { exists: false, count: 0 },
      employees: { exists: false, count: 0 },
      seasonal_workers: { exists: false, count: 0 },
      team_workers: { exists: false, count: 0 },
      projects: { exists: false, count: 0 },
      payroll_records: { exists: false, count: 0 },
      salary_advances: { exists: false, count: 0 },
      attendance_records: { exists: false, count: 0 },
    },
    missingTables: [],
  };

  if (!client) {
    return defaultHealth;
  }

  const checkTable = async (tableName: string): Promise<TableCheckStatus> => {
    try {
      const { count, error } = await client
        .from(tableName)
        .select('*', { count: 'exact', head: true });

      if (error) {
        const fallback = await client.from(tableName).select('id').limit(500);
        if (!fallback.error && Array.isArray(fallback.data)) {
          return {
            exists: true,
            count: fallback.data.length,
          };
        }
        return {
          exists: false,
          count: 0,
          error: error.message,
        };
      }
      return {
        exists: true,
        count: count || 0,
      };
    } catch (e: any) {
      return {
        exists: false,
        count: 0,
        error: e.message || String(e),
      };
    }
  };

  try {
    const [cfgCheck, empCheck, seaCheck, teamCheck, projCheck, payCheck, advCheck, attCheck] = await Promise.all([
      checkTable('company_config'),
      checkTable('employees'),
      checkTable('seasonal_workers'),
      checkTable('team_workers'),
      checkTable('projects'),
      checkTable('payroll_records'),
      checkTable('salary_advances'),
      checkTable('attendance_records'),
    ]);

    const missing: string[] = [];
    if (!cfgCheck.exists) missing.push('company_config');
    if (!empCheck.exists) missing.push('employees');
    if (!seaCheck.exists) missing.push('seasonal_workers');
    if (!teamCheck.exists) missing.push('team_workers');
    if (!projCheck.exists) missing.push('projects');
    if (!payCheck.exists) missing.push('payroll_records');
    if (!advCheck.exists) missing.push('salary_advances');
    if (!attCheck.exists) missing.push('attendance_records');

    const anyCoreExist = empCheck.exists || seaCheck.exists || cfgCheck.exists;

    let msg = '';
    if (missing.length === 0) {
      msg = `Kết nối Supabase xuất sắc! Toàn bộ 8 bảng dữ liệu đã sẵn sàng: Cấu hình, NV Chính thức (${empCheck.count}), Thời vụ (${seaCheck.count}), Tổ đội (${teamCheck.count}), Dự án (${projCheck.count}), Bảng lương (${payCheck.count}), Tạm ứng (${advCheck.count}), Chấm công (${attCheck.count}).`;
    } else if (anyCoreExist) {
      msg = `Đã kết nối Supabase thành công (NV Chính thức: ${empCheck.count}, Thời vụ: ${seaCheck.count}). Bảng chưa tạo: [${missing.join(', ')}].`;
    } else {
      msg = `Chưa tìm thấy bảng dữ liệu trên Supabase [${missing.join(', ')}]. Hãy bấm "Copy toàn bộ mã SQL" bên dưới và chạy trong SQL Editor của Supabase.`;
    }

    return {
      connected: anyCoreExist,
      message: msg,
      url: currentUrl,
      tables: {
        company_config: cfgCheck,
        employees: empCheck,
        seasonal_workers: seaCheck,
        team_workers: teamCheck,
        projects: projCheck,
        payroll_records: payCheck,
        salary_advances: advCheck,
        attendance_records: attCheck,
      },
      missingTables: missing,
    };
  } catch (err: any) {
    return {
      ...defaultHealth,
      message: `Không thể kết nối đến máy chủ Supabase: ${err.message || String(err)}`,
    };
  }
};

/**
 * Lưu hoặc Cập nhật Cấu hình Công ty lên Supabase
 */
export const syncCompanyConfigToSupabase = async (
  config: CompanyConfig
): Promise<{ success: boolean; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: 'Chưa cấu hình Supabase Client.' };
  }

  try {
    const sbCfg = getSupabaseConfig();
    const fullConfigJson = {
      ...config,
      ...(sbCfg.url && sbCfg.anonKey
        ? { supabaseUrl: sbCfg.url, supabaseAnonKey: sbCfg.anonKey }
        : {}),
    };
    const nowIso = new Date().toISOString();

    let { error } = await client.from('company_config').upsert(
      {
        id: 'default',
        name: config.name || '',
        address: config.address || '',
        tax_code: config.taxCode || '',
        phone: config.phone || '',
        email: (config as any).email || '',
        period: config.period || '',
        period_code: config.periodCode || '',
        payment_date: config.paymentDate || '',
        standard_work_days: config.standardWorkDays || 26,
        zalo_oa: config.zaloOA || {},
        config_json: fullConfigJson,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );

    if (error) {
      const retryMin = await client.from('company_config').upsert(
        {
          id: 'default',
          name: config.name || '',
          config_json: fullConfigJson,
          updated_at: nowIso,
        },
        { onConflict: 'id' }
      );
      error = retryMin.error;
    }

    if (error) {
      console.error('Sync company_config failed:', error);
      return {
        success: false,
        message: `Lỗi bảng company_config: ${error.message}`,
        error: error.message,
      };
    }
    return { success: true, message: 'Đã lưu cấu hình công ty thành công.' };
  } catch (e: any) {
    console.error('Sync company_config exception:', e);
    return {
      success: false,
      message: `Ngoại lệ: ${e.message || String(e)}`,
      error: e.message,
    };
  }
};

/**
 * Tải Cấu hình Công ty từ Supabase
 */
export const loadCompanyConfigFromSupabase = async (): Promise<CompanyConfig | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('company_config')
      .select('*')
      .eq('id', 'default')
      .single();

    if (error || !data) return null;
    return (data.config_json as CompanyConfig) || null;
  } catch {
    return null;
  }
};

/**
 * Đồng bộ danh sách Nhân viên chính thức lên Supabase
 */
export const syncEmployeesToSupabase = async (
  employees: Employee[],
  periodCode?: string,
  options?: {
    fastLocalAuthoritative?: boolean;
    allowDeleteMissing?: boolean;
    untouchedIds?: Set<string>;
    /** ID nhân viên máy này đã từng thấy trên Cloud (để nhận ra người đã bị xóa ở máy khác) */
    knownCloudIds?: Set<string>;
    /** Chỉ cập nhật nhân viên đang có trên Cloud, không bao giờ tạo dòng mới (dùng cho lưu tự động) */
    onlyExisting?: boolean;
  }
): Promise<{ success: boolean; count: number; message: string; error?: string; mergedEmployees?: Employee[] }> => {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };
  }
  if (employees.length === 0) {
    return { success: true, count: 0, message: 'Không có nhân viên nào để đồng bộ.' };
  }

  try {
    // 1. LUÔN tải đầy đủ employee_data + toàn bộ attendance_records (bao gồm attendance_data & updated_at)
    // để hợp nhất theo từng ngày và TUYỆT ĐỐI KHÔNG bao giờ ghi đè mất chấm công từ thiết bị/tab khác!
    const existingByCode = new Map<string, { id: string; code?: string; employee_data?: Employee }>();
    const existingById = new Map<string, { id: string; code?: string; employee_data?: Employee }>();
    const existingAttMap = new Map<string, string>();
    const cloudAttByWorker = new Map<string, any[]>();
    const duplicateEmpAttIds: string[] = [];
    let empLookupFailed = false;
    try {
      const empLookupRows = await fetchAllRowsPaginated(client, 'employees', 'id, code, employee_data');
      // Chỉ tải bản chấm công của nhân viên chính thức (theo mã), không tải cả bảng chấm công của thợ thời vụ
      const empCodesForAtt = [
        ...employees.map((e) => String(e.code || '').trim()),
        ...empLookupRows.map((r: any) => String(r.code || '').trim()),
      ];
      const attLookupRows = await fetchRowsByValues(
        client,
        'attendance_records',
        'id, worker_code, month, year, worker_type, total_work_days, total_ot_hours, attendance_data, updated_at',
        'worker_code',
        empCodesForAtt
      );
      empLookupRows.forEach((row: any) => {
        if (row.code) existingByCode.set(String(row.code).trim(), row);
        if (row.id) existingById.set(String(row.id).trim(), row);
      });
      attLookupRows.forEach((r: any) => {
        if (r.worker_code && r.year && r.month) {
          const wCode = String(r.worker_code).trim();
          const key = `${wCode}_${Number(r.year)}_${Number(r.month)}`;
          const prevId = existingAttMap.get(key);
          if (prevId && prevId !== String(r.id)) {
            duplicateEmpAttIds.push(String(r.id));
          } else {
            existingAttMap.set(key, String(r.id));
          }
          if (!r.worker_type || r.worker_type === 'PERMANENT') {
            const arr = cloudAttByWorker.get(wCode) || [];
            arr.push(r);
            cloudAttByWorker.set(wCode, arr);
          }
        }
      });
    } catch {
      empLookupFailed = true;
    }

    // CHỐNG "HỒI SINH" NHÂN VIÊN ĐÃ BỊ XÓA:
    // - Lưu tự động (onlyExisting): chỉ cập nhật người đang có trên Cloud.
    // - Lưu Data: người mà máy này đã từng thấy trên Cloud nhưng nay không còn (máy khác đã xóa) -> không đẩy lên lại.
    const isOnCloud = (e: Employee) => {
      const eId = String(e.id || '').trim();
      const eCode = String(e.code || '').trim();
      return Boolean((eId && existingById.has(eId)) || (eCode && existingByCode.has(eCode)));
    };
    if (options?.onlyExisting) {
      if (empLookupFailed) {
        return {
          success: false,
          count: 0,
          message: 'Không kiểm tra được danh sách nhân viên trên Supabase Cloud, chưa ghi.',
          error: 'Không kiểm tra được danh sách nhân viên trên Supabase Cloud, chưa ghi.',
        };
      }
      employees = employees.filter(isOnCloud);
      if (employees.length === 0) {
        return { success: true, count: 0, message: 'Không có nhân viên nào để đồng bộ.' };
      }
    }
    const knownEmpIds = options?.knownCloudIds;
    if (!empLookupFailed && knownEmpIds && knownEmpIds.size > 0 && existingById.size > 0) {
      const removedElsewhere = employees.filter((e) => {
        const eId = String(e.id || '').trim();
        return Boolean(eId && knownEmpIds.has(eId) && !isOnCloud(e));
      });
      const safeLimit = Math.max(3, Math.floor(employees.length * 0.2));
      if (removedElsewhere.length > 0 && removedElsewhere.length <= safeLimit) {
        console.warn(
          `[Supabase Sync] Bỏ qua ${removedElsewhere.length} nhân viên đã bị xóa trên Cloud từ máy khác:`,
          removedElsewhere.map((e) => e.code || e.id)
        );
        const removedSet = new Set(removedElsewhere);
        employees = employees.filter((e) => !removedSet.has(e));
        if (employees.length === 0) {
          return { success: true, count: 0, message: 'Không có nhân viên nào để đồng bộ.', mergedEmployees: [] };
        }
      }
    }

    let payload = employees.map((rawEmp, idx) => {
      const emp = sanitizeEmployeeMonthlyAttendance(rawEmp);
      const sortOrder = typeof emp.sortOrder === 'number' ? emp.sortOrder : idx + 1;
      const empCode = String(emp.code || `PNC${String(idx + 1).padStart(4, '0')}`).trim();
      const matched = existingByCode.get(empCode) || existingById.get(String(emp.id || '').trim());
      // Luôn ưu tiên dùng empCode làm ID chuẩn hoặc ID theo đúng dòng có cùng code để không bao giờ xung đột giữa id và code
      const canonicalId = existingByCode.get(empCode)?.id
        ? String(existingByCode.get(empCode)!.id)
        : String(emp.id || empCode || `EMP_${idx + 1}`);
      const existingData = matched?.employee_data
        ? sanitizeEmployeeMonthlyAttendance(matched.employee_data)
        : undefined;
      const samePerson =
        existingData &&
        normalizeEmpName(existingData.fullName) === normalizeEmpName(emp.fullName);

      // Hợp nhất lịch sử chấm công cho TẤT CẢ các tháng (từ cả bảng employees VÀ bảng attendance_records):
      // Bảo toàn tuyệt đối từng ngày công thật đang có trên Cloud — chỉ xóa ngày có trong __deletedDays hoặc __explicitClearMonth!
      const mergedMonthly: Record<string, any> = samePerson
        ? { ...(existingData?.monthlyAttendance || {}) }
        : {};
      const cloudAttRows = cloudAttByWorker.get(empCode) || [];
      cloudAttRows.forEach((att) => {
        if (!isValidDailyAttendanceMap(att.attendance_data)) return;
        const mNum = Number(att.month);
        const yNum = Number(att.year);
        const mKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
        const attAsRec = {
          monthKey: mKey,
          month: mNum,
          year: yNum,
          totalWorkDays: Number(att.total_work_days || 0),
          totalOtHours: Number(att.total_ot_hours || 0),
          days: att.attendance_data,
          lastSubmittedAt: att.updated_at,
          submittedBy: 'WORKER',
        };
        mergedMonthly[mKey] = mergeDailyAttendanceRecordsSafe(mergedMonthly[mKey], attAsRec, {
          isTargetSaveMonth: false,
          preferLocalOnTie: false,
        }).record;
      });

      Object.entries(emp.monthlyAttendance || {}).forEach(([mKey, rawMRec]) => {
        if (!rawMRec) return;
        const originalRaw = (rawEmp.monthlyAttendance?.[mKey] || rawMRec) as any;
        const oldRec = mergedMonthly[mKey];
        mergedMonthly[mKey] = mergeDailyAttendanceRecordsSafe(oldRec, originalRaw, {
          isTargetSaveMonth: false,
          preferLocalOnTie: true,
          defaultSubmittedBy: 'MANUAL_USER',
        }).record;
      });

      const nowStamp = Date.now();
      const baseMergedEmp: Employee = {
        ...(samePerson ? existingData || {} : {}),
        ...emp,
      };

      const mergedEmp: Employee = sanitizeEmployeeMonthlyAttendance({
        ...baseMergedEmp,
        id: canonicalId,
        code: empCode,
        sortOrder,
        updatedAt: nowStamp,
        monthlyAttendance: mergedMonthly,
        periodRecords: samePerson
          ? {
              ...(existingData?.periodRecords || {}),
              ...(emp.periodRecords || {}),
            }
          : emp.periodRecords || {},
      });

      return {
        id: canonicalId,
        code: empCode,
        name: String(mergedEmp.fullName || 'Nhân viên'),
        title: String(mergedEmp.title || ''),
        department: String(mergedEmp.department || 'Phòng ban'),
        phone: String(mergedEmp.phone || ''),
        email: String(mergedEmp.email || ''),
        tax_code: String(mergedEmp.taxCode || ''),
        id_card: String(mergedEmp.idCard || ''),
        bank_account: String(mergedEmp.bankAccount || ''),
        bank_name: String(mergedEmp.bankName || ''),
        join_date: String(mergedEmp.joinDate || ''),
        status: String(mergedEmp.status || 'ACTIVE'),
        contract_type: String(mergedEmp.contractType || ''),
        salary_type: String(mergedEmp.salaryType || 'MONTHLY'),
        base_salary: Number(mergedEmp.baseSalary || 0),
        insurance_salary: Number(mergedEmp.insuranceSalary || 0),
        standard_work_days: Number(mergedEmp.standardWorkDays || 26),
        actual_work_days: Number(mergedEmp.actualWorkDays || 0),
        overtime_hours: Number(mergedEmp.overtimeHours || 0),
        overtime_pay: Number(mergedEmp.overtimePay || 0),
        responsibility_allowance: Number(mergedEmp.responsibilityAllowance || 0),
        project_allowance: Number(mergedEmp.projectAllowance || 0),
        meal_allowance: Number(mergedEmp.mealAllowance || 0),
        phone_travel_allowance: Number(mergedEmp.phoneTravelAllowance || 0),
        kpi_bonus: Number(mergedEmp.kpiBonus || 0),
        total_income: Number(mergedEmp.totalIncome || 0),
        advance_payment: Number(mergedEmp.advancePayment || 0),
        total_insurance: Number(mergedEmp.totalInsurance || 0),
        union_fee: 0,
        net_salary: Number(mergedEmp.netSalary || 0),
        period_code: String(periodCode || '09/2026'),
        sort_order: sortOrder,
        employee_data: mergedEmp,
        updated_at: new Date().toISOString(),
      };
    });

    // Đảm bảo không có 2 phần tử nào trùng id hoặc code trong payload (tránh lỗi Postgres ON CONFLICT DO UPDATE cannot affect row a second time)
    const usedIds = new Set<string>();
    const usedCodes = new Set<string>();
    payload.forEach((p, idx) => {
      if (usedCodes.has(p.code)) {
        let suffix = idx + 1;
        while (usedCodes.has(`PNC${String(suffix).padStart(4, '0')}`)) {
          suffix++;
        }
        p.code = `PNC${String(suffix).padStart(4, '0')}`;
        p.employee_data.code = p.code;
      }
      usedCodes.add(p.code);

      if (usedIds.has(p.id)) {
        p.id = usedIds.has(p.code) ? `${p.code}_${idx + 1}` : p.code;
        p.employee_data.id = p.id;
      }
      usedIds.add(p.id);
    });

    // CHỈ GHI NHỮNG NHÂN VIÊN CÓ THAY ĐỔI TRÊN MÁY NÀY:
    // Nhân viên mà máy này KHÔNG sửa gì kể từ lần tải/lưu Cloud gần nhất (untouchedIds) sẽ KHÔNG bị ghi đè,
    // mà lấy luôn bản mới nhất trên Cloud (có thể vừa được máy khác sửa). Nhờ vậy 2 máy không đè dữ liệu của nhau.
    const skipEmpWriteIds = new Set<string>();
    const untouchedEmpIds = options?.untouchedIds;
    if (untouchedEmpIds && untouchedEmpIds.size > 0) {
      payload.forEach((p, i) => {
        const srcId = String(employees[i]?.id || '').trim();
        if (!srcId || !untouchedEmpIds.has(srcId)) return;
        const cloudRow: any = existingById.get(String(p.id));
        if (!cloudRow?.employee_data || String(cloudRow.code || '').trim() !== p.code) return;
        if (normalizeEmpName(cloudRow.employee_data.fullName) !== normalizeEmpName(employees[i]?.fullName)) return;
        skipEmpWriteIds.add(p.id);
        p.employee_data = sanitizeEmployeeMonthlyAttendance({
          ...cloudRow.employee_data,
          id: p.id,
          code: p.code,
        });
      });
    }

    // Chuẩn bị sẵn dữ liệu attendance_records để chạy SONG SONG cùng lúc với upsert employees
    // CHỈ đẩy các tháng có ngày công hợp lệ hoặc có thao tác lưu/xóa thủ công thật sự (TUYỆT ĐỐI KHÔNG gắn dấu thời gian mới cho tháng rỗng chưa chấm!)
    const attPayloads: any[] = [];
    const saveIsoNow = new Date().toISOString();
    payload.forEach((p) => {
      if (skipEmpWriteIds.has(p.id)) return;
      const emp = p.employee_data;
      if (emp?.monthlyAttendance) {
        Object.entries(emp.monthlyAttendance).forEach(([mKey, mRec]: [string, any]) => {
          const my = extractMonthYearFromKeyOrRec(mKey, mRec);
          if (!mRec || !my) return;
          const hasValidDays = isValidDailyAttendanceMap(mRec.days);
          const hasRealStamp = Boolean(
            mRec.lastSubmittedAt &&
              mRec.lastSubmittedAt !== '2026-09-01T00:00:00.000Z' &&
              mRec.lastSubmittedAt !== '2026-10-01T00:00:00.000Z'
          );
          if (!hasValidDays && !hasRealStamp) return;
          const mStr = String(my.month).padStart(2, '0');
          const mapKey = `${p.code}_${my.year}_${my.month}`;
          const canonicalAttId = existingAttMap.get(mapKey) || `ATT-EMP-${my.year}-${mStr}-${p.code}`;
          const recIso = hasRealStamp ? mRec.lastSubmittedAt : saveIsoNow;
          if (hasValidDays) {
            mRec.lastSubmittedAt = recIso;
          }
          attPayloads.push({
            id: canonicalAttId,
            worker_type: 'PERMANENT',
            worker_code: p.code,
            worker_name: p.name,
            project_code: p.department,
            month: my.month,
            year: my.year,
            period_key: `${mStr}/${my.year}`,
            total_work_days: Number(mRec.totalWorkDays || 0),
            total_ot_hours: Number(mRec.totalOtHours || 0),
            attendance_data: hasValidDays ? mRec.days : {},
            updated_at: recIso,
          });
        });
      }
    });
    // Chỉ dọn bản ghi chấm công trùng lặp thật sự (TUYỆT ĐỐI KHÔNG xóa attendance_records của các tháng khác!)
    const staleEmpAttIds = [...duplicateEmpAttIds];

    const payloadIdByCode = new Map<string, string>();
    const payloadIds = new Set<string>();
    payload.forEach((p) => {
      payloadIds.add(p.id);
      if (p.code) payloadIdByCode.set(p.code, p.id);
    });

    // CHỐNG XÓA NHẦM DỮ LIỆU KHI ĐỒNG BỘ SONG SONG:
    // Chỉ xóa dòng cũ trên Supabase nếu:
    // (1) Trùng mã (code) nhưng khác ID (cần dọn để tránh lỗi UNIQUE code), HOẶC
    // (2) Người dùng thực sự bấm Xóa nhân viên (options.allowDeleteMissing === true).
    const staleIdsToDelete: string[] = [];
    existingById.forEach((row: any, rowId: string) => {
      const rowCode = String(row.code || '').trim();
      const isExactPairInPayload = payload.some((p) => p.id === rowId && p.code === rowCode);
      if (isExactPairInPayload) return;
      const codeOwnerId = rowCode ? payloadIdByCode.get(rowCode) : undefined;
      const hasCodeCollision = Boolean(codeOwnerId && codeOwnerId !== rowId);
      const isMissingOnExplicitDelete = Boolean(options?.allowDeleteMissing) && !payloadIds.has(rowId);
      if (hasCodeCollision || isMissingOnExplicitDelete) {
        staleIdsToDelete.push(rowId);
      }
    });

    if (staleIdsToDelete.length > 0 || staleEmpAttIds.length > 0) {
      await Promise.all([
        staleIdsToDelete.length > 0
          ? client.from('employees').delete().in('id', staleIdsToDelete)
          : Promise.resolve(),
        staleEmpAttIds.length > 0
          ? client.from('attendance_records').delete().in('id', staleEmpAttIds)
          : Promise.resolve(),
      ]).catch(() => {});
    }

    const allEmpPayload = payload;
    payload = payload.filter((p) => !skipEmpWriteIds.has(p.id));

    const syncEmpAttPromise = upsertAttendanceRecordsSafe(client, attPayloads);

    const checkUpsertVerified = (res: { data: any; error: any }): any => {
      if (res.error) return res.error;
      if (payload.length > 0 && Array.isArray(res.data) && res.data.length === 0) {
        return { message: 'Supabase không ghi nhận dòng nào ở bảng employees (kiểm tra RLS Policy cho phép INSERT/UPDATE).' };
      }
      return null;
    };

    const [empUpsertRes] = await Promise.all([
      client.from('employees').upsert(payload, { onConflict: 'id' }).select('id'),
      syncEmpAttPromise,
    ]);
    let error = checkUpsertVerified(empUpsertRes);

    if (error) {
      const retryByCode = await client
        .from('employees')
        .upsert(payload, { onConflict: 'code' })
        .select('id');
      error = checkUpsertVerified(retryByCode);
    }

    if (error) {
      console.warn('Sync employees full payload failed, trying minimal core payload:', error.message);
      const minimalPayload = payload.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        department: p.department,
        bank_account: p.bank_account,
        bank_name: p.bank_name,
        base_salary: p.base_salary,
        employee_data: p.employee_data,
        updated_at: p.updated_at,
      }));
      let minErr = checkUpsertVerified(
        await client.from('employees').upsert(minimalPayload, { onConflict: 'id' }).select('id')
      );
      if (minErr) {
        minErr = checkUpsertVerified(
          await client.from('employees').upsert(minimalPayload, { onConflict: 'code' }).select('id')
        );
      }
      if (minErr) {
        console.warn('Sync employees minimal payload failed, trying ultra-minimal payload:', minErr.message);
        const ultraMinimalPayload = payload.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          employee_data: p.employee_data,
          updated_at: p.updated_at,
        }));
        let ultraRes = await client
          .from('employees')
          .upsert(ultraMinimalPayload, { onConflict: 'id' })
          .select('id');
        if (checkUpsertVerified(ultraRes)) {
          ultraRes = await client
            .from('employees')
            .upsert(ultraMinimalPayload, { onConflict: 'code' })
            .select('id');
        }
        minErr = checkUpsertVerified(ultraRes);
      }
      if (minErr) {
        const barePayload = payload.map((p) => ({
          id: p.id,
          code: p.code,
          employee_data: p.employee_data,
          updated_at: p.updated_at,
        }));
        const bareRes = await client
          .from('employees')
          .upsert(barePayload, { onConflict: 'id' })
          .select('id');
        minErr = checkUpsertVerified(bareRes);
      }
      if (minErr) {
        // Dự phòng cuối cùng: ghi từng nhân viên để 1 bản ghi xung đột không chặn các nhân viên khác
        let firstRowErr: any = null;
        for (const p of payload) {
          const ultraRow = {
            id: p.id,
            code: p.code,
            name: p.name,
            employee_data: p.employee_data,
            updated_at: p.updated_at,
          };
          const rowRes = await client.from('employees').upsert(ultraRow, { onConflict: 'id' }).select('id');
          if (rowRes.error || (Array.isArray(rowRes.data) && rowRes.data.length === 0)) {
            const byCodeRes = await client.from('employees').upsert(ultraRow, { onConflict: 'code' }).select('id');
            if (byCodeRes.error || (Array.isArray(byCodeRes.data) && byCodeRes.data.length === 0)) {
              const updRes = await client
                .from('employees')
                .update({ employee_data: p.employee_data, updated_at: p.updated_at })
                .eq('code', p.code)
                .select('id');
              if (updRes.error || !Array.isArray(updRes.data) || updRes.data.length === 0) {
                const insRes = await client
                  .from('employees')
                  .insert({
                    id: p.id,
                    code: p.code,
                    name: p.name,
                    employee_data: p.employee_data,
                    updated_at: p.updated_at,
                  })
                  .select('id');
                if (insRes.error || (Array.isArray(insRes.data) && insRes.data.length === 0)) {
                  const bareInsRes = await client
                    .from('employees')
                    .insert({
                      id: p.id,
                      code: p.code,
                      employee_data: p.employee_data,
                      updated_at: p.updated_at,
                    })
                    .select('id');
                  if (bareInsRes.error && !firstRowErr) {
                    firstRowErr = bareInsRes.error;
                  } else if (
                    !bareInsRes.error &&
                    Array.isArray(bareInsRes.data) &&
                    bareInsRes.data.length === 0 &&
                    !firstRowErr
                  ) {
                    firstRowErr = {
                      message: 'Supabase từ chối ghi bảng employees (kiểm tra RLS Policy INSERT/UPDATE).',
                    };
                  }
                }
              }
            }
          }
        }
        minErr = firstRowErr;
      }
      error = minErr;
    }

    if (error) {
      console.error('Sync employees to Supabase failed:', error);
      return {
        success: false,
        count: 0,
        message: `Lỗi bảng employees: ${error.message}`,
        error: error.message,
      };
    }

    return {
      success: true,
      count: payload.length,
      message: `Đã đồng bộ ${payload.length} nhân viên chính thức lên Supabase.`,
      mergedEmployees: allEmpPayload.map((p) => p.employee_data),
    };
  } catch (e: any) {
    console.error('Sync employees exception:', e);
    return {
      success: false,
      count: 0,
      message: `Ngoại lệ: ${e.message || String(e)}`,
      error: e.message,
    };
  }
};

/**
 * Tải toàn bộ bảng attendance_records 1 lần duy nhất để dùng chung cho cả NV Chính thức & Thời vụ (tránh tải trùng 2 lần)
 */
/** Chỉ tải các dòng của 1 người (điện thoại mở link chấm công) — nhẹ hơn nhiều so với tải cả công ty. */
const fetchRowsOfOnePerson = async (
  client: SupabaseClient,
  table: 'seasonal_workers' | 'employees',
  codeOrId: string
): Promise<any[]> => {
  const byCode = await fetchAllRowsStrict(client, table, '*', (q) => q.eq('code', codeOrId));
  if (byCode.length > 0) return byCode;
  return fetchAllRowsStrict(client, table, '*', (q) => q.eq('id', codeOrId.replace(/^PERM_/, '')));
};

export const loadRawAttendanceRowsFromSupabase = async (): Promise<any[]> => {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    return await fetchTableRowsIncremental(client, 'attendance_records');
  } catch {
    return [];
  }
};

/**
 * Tải danh sách Nhân viên từ Supabase
 */
export const loadEmployeesFromSupabase = async (
  periodCode?: string,
  prefetchedAttendance?: any[],
  onlyCode?: string
): Promise<Employee[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const [empRes, attRecords] = await Promise.all([
      (onlyCode
        ? fetchRowsOfOnePerson(client, 'employees', onlyCode)
        : fetchTableRowsIncremental(client, 'employees')
      ).then(
        (rows) => ({ data: rows, error: null as any }),
        (error) => ({ data: null as any[] | null, error })
      ),
      prefetchedAttendance !== undefined
        ? Promise.resolve(prefetchedAttendance)
        : onlyCode
        ? fetchAllRowsStrict(client, 'attendance_records', '*', (q) => q.eq('worker_code', onlyCode))
        : loadRawAttendanceRowsFromSupabase(),
    ]);
    const { data, error } = empRes;

    if (error || !data || data.length === 0) return null;

    const list = data
      .map((item: any) => {
        const emp = (item.employee_data || {}) as Employee;
        const rowUpdatedTs = item.updated_at ? new Date(item.updated_at).getTime() : 0;
        return {
          ...emp,
          id: String(item.id || emp.id),
          code: String(item.code || emp.code),
          fullName: emp.fullName || item.name || 'Nhân viên',
          department: emp.department || item.department || 'Phòng ban',
          title: emp.title || item.title || item.position || 'Nhân viên',
          phone: emp.phone ?? item.phone ?? '',
          email: emp.email ?? item.email ?? '',
          taxCode: emp.taxCode ?? item.tax_code ?? '',
          idCard: emp.idCard ?? item.id_card ?? '',
          joinDate: emp.joinDate || item.join_date || '01/01/2026',
          status: emp.status || item.status || 'ACTIVE',
          contractType: emp.contractType || item.contract_type || 'HĐLĐ Xác định thời hạn (24 tháng)',
          salaryType: emp.salaryType || item.salary_type || 'MONTHLY',
          baseSalary: Number(emp.baseSalary ?? item.base_salary ?? 0),
          insuranceSalary: Number(emp.insuranceSalary ?? item.insurance_salary ?? 0),
          responsibilityAllowance: Number(emp.responsibilityAllowance ?? item.responsibility_allowance ?? 0),
          projectAllowance: Number(emp.projectAllowance ?? item.project_allowance ?? 0),
          mealAllowance: Number(emp.mealAllowance ?? item.meal_allowance ?? 0),
          phoneTravelAllowance: Number(emp.phoneTravelAllowance ?? item.phone_travel_allowance ?? 0),
          kpiBonus: Number(emp.kpiBonus ?? item.kpi_bonus ?? 0),
          otherIncome: Number(emp.otherIncome ?? 0),
          dependents: Number(emp.dependents ?? 0),
          advancePayment: Number(emp.advancePayment ?? item.advance_payment ?? 0),
          bankAccount: emp.bankAccount ?? item.bank_account ?? '',
          bankName: emp.bankName || item.bank_name || 'Vietcombank',
          sortOrder: typeof emp.sortOrder === 'number' ? emp.sortOrder : Number(item.sort_order || 99),
          updatedAt: Number(emp.updatedAt || rowUpdatedTs || 0),
        } as Employee;
      })
      .filter((emp) => emp && emp.fullName);

    // Nếu trên Supabase vẫn đang chứa bộ 19 nhân viên mẫu cũ chưa được dọn dẹp -> bỏ qua để tự động đẩy bộ 11 nhân viên chuẩn lên
    if (isLegacy19MockEmployeeList(list)) {
      return null;
    }

    if (attRecords.length > 0) {
      list.forEach((emp) => {
        const empNormName = normalizeEmpName(emp.fullName);
        const matchingAtts = attRecords
          .filter((a) => {
            if (a.worker_type && a.worker_type !== 'PERMANENT') return false;
            const codeMatch = a.worker_code === emp.code || a.worker_code === emp.id;
            if (!codeMatch) return false;
            if (a.worker_name && normalizeEmpName(a.worker_name) !== empNormName) {
              return false;
            }
            return true;
          })
          .sort((a, b) => {
            const ta = a.updated_at ? new Date(a.updated_at).getTime() : 0;
            const tb = b.updated_at ? new Date(b.updated_at).getTime() : 0;
            return ta - tb;
          });
        matchingAtts.forEach((att) => {
          const mNum = Number(att.month);
          const yNum = Number(att.year);
          const mStr = String(mNum).padStart(2, '0');
          const monthKey = `${yNum}-${mStr}`;
          if (!emp.monthlyAttendance) emp.monthlyAttendance = {};

          const existingRec = emp.monthlyAttendance[monthKey];
          const existingTs = existingRec?.lastSubmittedAt ? new Date(existingRec.lastSubmittedAt).getTime() : 0;
          const existingHasDays = isValidDailyAttendanceMap(existingRec?.days);
          const empUpdatedTs = Number(emp.updatedAt || 0);
          const attTs = att.updated_at ? new Date(att.updated_at).getTime() : 0;
          const attHasDays = isValidDailyAttendanceMap(att.attendance_data);
          const attIsExplicitClear =
            !attHasDays &&
            att.attendance_data &&
            typeof att.attendance_data === 'object' &&
            Object.keys(att.attendance_data).length === 0 &&
            Number(att.total_work_days || 0) === 0 &&
            Number(att.total_ot_hours || 0) === 0 &&
            attTs > Math.max(existingTs, empUpdatedTs) + 1500;

          if (attIsExplicitClear) {
            emp.monthlyAttendance[monthKey] = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: 0,
              totalOtHours: 0,
              days: {},
              lastSubmittedAt: att.updated_at,
              submittedBy: existingRec?.submittedBy === 'MANUAL_USER' ? 'MANUAL_USER' : 'WORKER',
            };
          } else if (attHasDays) {
            const attAsRec = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: Number(att.total_work_days || 0),
              totalOtHours: Number(att.total_ot_hours || 0),
              days: att.attendance_data,
              lastSubmittedAt: att.updated_at,
              submittedBy: existingRec?.submittedBy === 'MANUAL_USER' ? 'MANUAL_USER' : 'WORKER',
            };
            if (!existingRec || (!existingHasDays && Number(existingRec.totalWorkDays || 0) === 0)) {
              emp.monthlyAttendance[monthKey] = attAsRec;
            } else if (existingHasDays) {
              // Hợp nhất theo từng ngày giữa bảng employees và attendance_records để không bao giờ mất ngày nào!
              emp.monthlyAttendance[monthKey] = mergeDailyAttendanceRecordsSafe(existingRec, attAsRec, {
                isTargetSaveMonth: false,
                preferLocalOnTie: attTs > existingTs,
              }).record;
            }
          }
        });
      });
    }

    return list
      .map((emp) => sanitizeEmployeeMonthlyAttendance(emp))
      .sort((a, b) => {
      if (typeof a.sortOrder === 'number' && typeof b.sortOrder === 'number' && a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
    });
  } catch {
    return null;
  }
};

/**
 * Đồng bộ danh sách Công nhân thời vụ lên Supabase
 */
// ===== CÔNG NHÂN THỜI VỤ ĐÃ XÓA (bảng pncons_deleted_workers — xem supabase_protect_deleted_workers.sql) =====
interface DeletedWorkerTomb {
  worker_id: string;
  worker_code: string | null;
  full_name: string | null;
  deleted_at: string;
}
const normTombName = (n?: string | null) => String(n || '').replace(/\s+/g, ' ').trim().toLowerCase();

const loadDeletedWorkerTombs = async (client: any): Promise<DeletedWorkerTomb[]> => {
  try {
    const { data, error } = await client
      .from('pncons_deleted_workers')
      .select('worker_id, worker_code, full_name, deleted_at');
    if (error || !Array.isArray(data)) return [];
    return data as DeletedWorkerTomb[];
  } catch {
    return [];
  }
};

/** Giống hệt luật trên Cloud: người đã xóa (bản cũ) thì không được thêm lại. */
const isWorkerBlockedByTomb = (
  w: SeasonalWorker,
  tombs: DeletedWorkerTomb[],
  existsOnCloud: boolean
): boolean => {
  if (existsOnCloud || tombs.length === 0) return false;
  const wId = String(w.id || '').trim();
  const wCode = String(w.code || '').trim();
  if (wId && tombs.some((t) => t.worker_id === wId)) return true;
  const edited = Number((w as any).updatedAt || 0);
  const nm = normTombName(w.fullName);
  return tombs.some(
    (t) =>
      !!wCode &&
      t.worker_code === wCode &&
      normTombName(t.full_name) === nm &&
      (!edited || edited <= new Date(t.deleted_at).getTime())
  );
};

export const syncSeasonalWorkersToSupabase = async (
  inputWorkers: SeasonalWorker[],
  periodCode?: string,
  options?: {
    fastLocalAuthoritative?: boolean;
    allowDeleteMissing?: boolean;
    knownCloudIds?: Set<string>;
    untouchedIds?: Set<string>;
    /**
     * Chỉ cập nhật những công nhân ĐANG CÓ trên Cloud, không bao giờ tạo thêm dòng mới.
     * Dùng cho mọi lần lưu tự động (vá chấm công, gộp sau F5...) để không hồi sinh công nhân đã bị xóa.
     */
    onlyExisting?: boolean;
  }
): Promise<{ success: boolean; count: number; message: string; error?: string; mergedWorkers?: SeasonalWorker[] }> => {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };
  }
  let workers = inputWorkers;
  if (workers.length === 0) {
    return { success: true, count: 0, message: 'Không có thợ thời vụ nào để đồng bộ.' };
  }

  // CHỐNG ĐẺ THỢ TRÙNG: cùng Mã thợ + cùng Họ tên = cùng một người bị lặp trong danh sách gửi lên
  // (bản cũ trên máy / tab khác). Gộp làm một, KHÔNG đổi bản lặp thành người mới mang mã PNC-TVxx khác
  // (trước đây bước đổi mã bên dưới tạo ra thợ trùng như PNC-TV44, PNC-TV45; xóa xong lần lưu sau lại tạo lại).
  {
    const firstByCode = new Map<string, number>();
    const deduped: SeasonalWorker[] = [];
    let dropped = 0;
    workers.forEach((w) => {
      const wCode = String(w?.code || '').trim();
      const name = normalizeEmpName(w?.fullName);
      const prevIdx = wCode ? firstByCode.get(wCode) : undefined;
      if (w && prevIdx !== undefined && name && normalizeEmpName(deduped[prevIdx].fullName) === name) {
        const kept = deduped[prevIdx];
        deduped[prevIdx] = {
          ...kept,
          monthlyAttendance: { ...(w.monthlyAttendance || {}), ...(kept.monthlyAttendance || {}) },
        };
        dropped++;
        return;
      }
      if (wCode && prevIdx === undefined) firstByCode.set(wCode, deduped.length);
      deduped.push(w);
    });
    if (dropped > 0) {
      console.warn(`[Supabase Sync] Gộp ${dropped} dòng thợ bị lặp (cùng mã + cùng tên), không tạo thợ mới.`);
      workers = deduped;
    }
  }

  try {
    // 1. LUÔN tải đầy đủ worker_data + toàn bộ attendance_records (bao gồm attendance_data & updated_at)
    // để hợp nhất AN TOÀN THEO TỪNG NGÀY, TUYỆT ĐỐI KHÔNG BAO GIỜ ghi đè mất chấm công từ máy tính / tab / di động khác!
    const existingByCode = new Map<string, { id: string; code: string; worker_data?: SeasonalWorker }>();
    const existingById = new Map<string, { id: string; code: string; worker_data?: SeasonalWorker }>();
    const existingAttMap = new Map<string, string>();
    const cloudSeaAttByWorker = new Map<string, any[]>();
    const duplicateSeaAttIds: string[] = [];
    // Vị trí các thợ KHÔNG sửa trên máy này -> không tải chi tiết và không ghi lên Cloud
    const skipWorkerRefs = new Set<SeasonalWorker>();
    let seaLookupFailed = false;
    try {
      // TĂNG TỐC: bước 1 chỉ tải danh sách nhẹ (id, mã, tên) của toàn bộ thợ;
      // bước 2 chỉ tải chi tiết (worker_data + chấm công) của những thợ máy này có sửa và cần ghi.
      const seaIdRows = await fetchAllRowsPaginated(client, 'seasonal_workers', 'id, code, name, project');
      const idRowMap = new Map<string, any>();
      const codeRowMap = new Map<string, any>();
      seaIdRows.forEach((r: any) => {
        if (r.id) idRowMap.set(String(r.id).trim(), r);
        if (r.code) codeRowMap.set(String(r.code).trim(), r);
      });
      const untouchedForLookup = options?.untouchedIds;
      const needDetailIds = new Set<string>();
      const needAttCodes = new Set<string>();
      const localIdCount = new Map<string, number>();
      const localCodeCount = new Map<string, number>();
      workers.forEach((w) => {
        const wId = String(w.id || '').trim();
        const wCode = String(w.code || '').trim();
        if (wId) localIdCount.set(wId, (localIdCount.get(wId) || 0) + 1);
        if (wCode) localCodeCount.set(wCode, (localCodeCount.get(wCode) || 0) + 1);
      });
      workers.forEach((w) => {
        const wId = String(w.id || '').trim();
        const wCode = String(w.code || '').trim();
        const byId = wId ? idRowMap.get(wId) : undefined;
        if (
          wId &&
          wCode &&
          untouchedForLookup?.has(wId) &&
          byId &&
          String(byId.code || '').trim() === wCode &&
          normalizeEmpName(byId.name) === normalizeEmpName(w.fullName) &&
          localIdCount.get(wId) === 1 &&
          localCodeCount.get(wCode) === 1
        ) {
          skipWorkerRefs.add(w);
          return; // Thợ không sửa trên máy này -> không cần tải chi tiết
        }
        if (wCode) needAttCodes.add(wCode);
        const byCode = wCode ? codeRowMap.get(wCode) : undefined;
        [byId, byCode].forEach((r) => {
          if (!r) return;
          needDetailIds.add(String(r.id).trim());
          if (r.code) needAttCodes.add(String(r.code).trim());
        });
      });
      const [detailRows, attLookupRows] = await Promise.all([
        fetchRowsByValues(client, 'seasonal_workers', 'id, code, name, project, worker_data', 'id', Array.from(needDetailIds)),
        fetchRowsByValues(
          client,
          'attendance_records',
          'id, worker_code, month, year, worker_type, total_work_days, total_ot_hours, attendance_data, updated_at',
          'worker_code',
          Array.from(needAttCodes)
        ),
      ]);
      const detailById = new Map<string, any>();
      detailRows.forEach((r: any) => detailById.set(String(r.id).trim(), r));
      const seaLookupRows = seaIdRows.map((r: any) => detailById.get(String(r.id).trim()) || r);
      seaLookupRows.forEach((row: any) => {
        if (row.code) existingByCode.set(String(row.code).trim(), row);
        if (row.id) existingById.set(String(row.id).trim(), row);
      });
      attLookupRows.forEach((r: any) => {
        if (r.worker_code && r.year && r.month) {
          const wCode = String(r.worker_code).trim();
          const key = `${wCode}_${Number(r.year)}_${Number(r.month)}`;
          const prevId = existingAttMap.get(key);
          if (prevId && prevId !== String(r.id)) {
            duplicateSeaAttIds.push(String(r.id));
          } else {
            existingAttMap.set(key, String(r.id));
          }
          if (!r.worker_type || r.worker_type === 'SEASONAL') {
            const arr = cloudSeaAttByWorker.get(wCode) || [];
            arr.push(r);
            cloudSeaAttByWorker.set(wCode, arr);
          }
        }
      });
    } catch (lookupErr) {
      console.warn('[Supabase Sync] Lookup existing seasonal_workers warning:', lookupErr);
      seaLookupFailed = true;
    }

    if (options?.onlyExisting) {
      if (seaLookupFailed) {
        return {
          success: false,
          count: 0,
          message: 'Không kiểm tra được danh sách thợ trên Supabase Cloud, chưa ghi.',
          error: 'Không kiểm tra được danh sách thợ trên Supabase Cloud, chưa ghi.',
        };
      }
      // Lưu tự động: bỏ qua mọi thợ không còn trên Cloud (đã bị xóa) — không tạo lại
      workers = workers.filter((w) => {
        const wId = String(w.id || '').trim();
        const wCode = String(w.code || '').trim();
        return Boolean((wId && existingById.has(wId)) || (wCode && existingByCode.has(wCode)));
      });
      if (workers.length === 0) {
        return { success: true, count: 0, message: 'Không có thợ thời vụ nào để đồng bộ.' };
      }
    }

    // CHỐNG "HỒI SINH" THỢ ĐÃ XÓA (theo danh sách đã xóa lưu trên Cloud): bỏ khỏi lượt lưu và khỏi máy này
    let tombs: DeletedWorkerTomb[] = [];
    if (!seaLookupFailed) {
      tombs = await loadDeletedWorkerTombs(client);
      if (tombs.length > 0) {
        const before = workers.length;
        workers = workers.filter((w) => {
          const wId = String(w.id || '').trim();
          const wCode = String(w.code || '').trim();
          const onCloud = Boolean((wId && existingById.has(wId)) || (wCode && existingByCode.has(wCode)));
          return !isWorkerBlockedByTomb(w, tombs, onCloud);
        });
        if (workers.length !== before) {
          console.warn(`[Supabase Sync] Bỏ ${before - workers.length} công nhân đã xóa trên Cloud (không cho sống lại).`);
        }
        if (workers.length === 0) {
          return { success: true, count: 0, message: 'Không có thợ thời vụ nào để đồng bộ.', mergedWorkers: [] };
        }
      }
    }

    // CHỐNG "HỒI SINH" THỢ ĐÃ BỊ XÓA Ở MÁY KHÁC:
    // Thợ mà máy này đã từng thấy trên Cloud (knownCloudIds) nhưng nay không còn trên Cloud (theo cả id lẫn mã)
    // nghĩa là máy khác đã xóa -> KHÔNG đẩy lên lại, đồng thời loại khỏi danh sách trả về để máy này cũng bỏ đi.
    // Có giới hạn an toàn: nếu số thợ "biến mất" quá nhiều (có thể do lỗi tải Cloud) thì bỏ qua bước này.
    const knownIds = options?.knownCloudIds;
    if (knownIds && knownIds.size > 0 && existingById.size > 0) {
      const removedElsewhere = new Set<SeasonalWorker>();
      workers.forEach((w) => {
        const wId = String(w.id || '').trim();
        const wCode = String(w.code || '').trim();
        if (!wId || !knownIds.has(wId)) return;
        if (existingById.has(wId) || (wCode && existingByCode.has(wCode))) return;
        removedElsewhere.add(w);
      });
      const safeLimit = Math.max(3, Math.floor(workers.length * 0.2));
      if (removedElsewhere.size > 0 && removedElsewhere.size <= safeLimit) {
        console.warn(
          `[Supabase Sync] Bỏ qua ${removedElsewhere.size} thợ đã bị xóa trên Cloud từ máy khác:`,
          Array.from(removedElsewhere).map((w) => w.code || w.id)
        );
        workers = workers.filter((w) => !removedElsewhere.has(w));
        if (workers.length === 0) {
          return { success: true, count: 0, message: 'Không có thợ thời vụ nào để đồng bộ.', mergedWorkers: [] };
        }
      }
    }

    // CHỐNG XÓA DỮ LIỆU THẬT TRÊN CLOUD: Nếu danh sách gửi lên chỉ là 12 công nhân mẫu mặc định trong khi bảng seasonal_workers trên Supabase đang có dữ liệu thật -> Chặn tuyệt đối!
    if (isDefaultMockSeasonalWorkerList(workers) && existingById.size > 0) {
      let cloudHasNonMock = existingById.size > initialSeasonalWorkers.length;
      if (!cloudHasNonMock) {
        existingById.forEach((row: any) => {
          const rName = row?.worker_data?.fullName || row?.name || '';
          const rProj = row?.worker_data?.project || row?.project || '';
          const rCode = row?.code || row?.worker_data?.code || '';
          if (rName && !isDefaultMockSeasonalIdentity(rCode, rName, rProj)) {
            cloudHasNonMock = true;
          }
        });
      }
      if (cloudHasNonMock) {
        console.warn('[Supabase Sync] Blocked overwriting real seasonal_workers on Cloud with 12 default mock workers.');
        return {
          success: false,
          count: 0,
          message: 'Đã chặn ghi đè 12 công nhân mẫu lên dữ liệu thật trên Supabase Cloud.',
          error: 'Đã chặn ghi đè 12 công nhân mẫu lên dữ liệu thật trên Supabase Cloud.',
        };
      }
    }

    const materializedWorkers: SeasonalWorker[] = [];
    const claimedRowIds = new Set<string>();
    const usedIds = new Set<string>();
    const usedCodes = new Set<string>();

    let payload = workers.map((w, idx) => {
      const sortOrder = typeof w.sortOrder === 'number' ? w.sortOrder : idx + 1;
      let workerCode = String(w.code || `PNC-TV${String(idx + 1).padStart(2, '0')}`).trim();
      const rawId = String(w.id || '').trim();

      let matched = rawId ? existingById.get(rawId) : undefined;
      if (!matched || claimedRowIds.has(String(matched.id))) {
        const byCode = existingByCode.get(workerCode);
        if (byCode && !claimedRowIds.has(String(byCode.id))) {
          matched = byCode;
        } else {
          matched = undefined;
        }
      }
      if (matched?.id) {
        claimedRowIds.add(String(matched.id));
      }

      if (usedCodes.has(workerCode)) {
        let suffix = idx + 1;
        while (usedCodes.has(`PNC-TV${String(suffix).padStart(2, '0')}`)) {
          suffix++;
        }
        workerCode = `PNC-TV${String(suffix).padStart(2, '0')}`;
      }
      usedCodes.add(workerCode);

      let canonicalId = matched?.id ? String(matched.id) : String(rawId || workerCode || `SW_${idx + 1}`);
      if (usedIds.has(canonicalId)) {
        canonicalId = `${workerCode}_${idx + 1}`;
      }
      usedIds.add(canonicalId);

      const existingData = matched?.worker_data;
      const samePerson =
        existingData &&
        normalizeEmpName(existingData.fullName) === normalizeEmpName(w.fullName);
      // Chu kỳ lương: nếu trên Cloud vừa được đổi SAU lần đổi trên máy này thì giữ chu kỳ trên Cloud (không ghi đè chu kỳ cũ)
      if (samePerson && existingData) {
        w = applyNewerCloudCycle(w, existingData);
      }

      const nowTs = Date.now();
      const activeYmPrefix = (() => {
        if (!periodCode) return '';
        const parts = periodCode.split('/');
        if (parts.length === 2) {
          return `${parts[1]}-${parts[0].padStart(2, '0')}`;
        }
        return '';
      })();

      // Hợp nhất lịch sử chấm công cho TOÀN BỘ các tháng từ cả seasonal_workers + attendance_records + máy hiện tại THEO TỪNG NGÀY:
      // Bảo toàn tuyệt đối mọi ngày công thật đã lưu trên Cloud — không bao giờ làm mất ngày công của tuần khác / thiết bị khác!
      const cleanedExisting =
        samePerson && existingData ? materializeSeasonalMonthlyAttendance(existingData) : undefined;
      const cleanedLocal = materializeSeasonalMonthlyAttendance(w);
      const mergedMonthlyAttendance: Record<string, any> = {
        ...(cleanedExisting?.monthlyAttendance || {}),
      };
      if (w.payrollCycleType !== 'TEAM') {
        const cloudAttRows = cloudSeaAttByWorker.get(workerCode) || [];
        cloudAttRows.forEach((att) => {
          if (isPhantomAutoSeasonalRecord(att) || !isValidDailyAttendanceMap(att.attendance_data)) return;
          const mNum = Number(att.month);
          const yNum = Number(att.year);
          const mKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
          const attAsRec = {
            monthKey: mKey,
            month: mNum,
            year: yNum,
            totalWorkDays: Number(att.total_work_days || 0),
            totalOtHours: Number(att.total_ot_hours || 0),
            days: att.attendance_data,
            lastSubmittedAt: att.updated_at,
            submittedBy: 'WORKER',
          };
          mergedMonthlyAttendance[mKey] = mergeDailyAttendanceRecordsSafe(
            mergedMonthlyAttendance[mKey],
            attAsRec,
            { isTargetSaveMonth: false, preferLocalOnTie: false }
          ).record;
        });
      }

      Object.entries(cleanedLocal.monthlyAttendance || {}).forEach(([mKey, rawNewRec]) => {
        if (!rawNewRec) return;
        const originalRaw = (w.monthlyAttendance?.[mKey] || rawNewRec) as any;
        const oldRec = mergedMonthlyAttendance[mKey];
        mergedMonthlyAttendance[mKey] = mergeDailyAttendanceRecordsSafe(oldRec, originalRaw, {
          isTargetSaveMonth: false,
          preferLocalOnTie: true,
          defaultSubmittedBy: 'MANUAL_USER',
        }).record;
      });

      const archivedExistingPeriods = archiveTeamVouchersInPeriodRecords(
        cleanedExisting?.periodRecords,
        cleanedExisting
      );
      const archivedLocalPeriods = archiveTeamVouchersInPeriodRecords(
        cleanedLocal.periodRecords,
        cleanedLocal
      );
      const mergedPeriodRecords: Record<string, any> = {
        ...archivedExistingPeriods,
      };
      Object.entries(archivedLocalPeriods).forEach(([pKey, locPRec]: [string, any]) => {
        if (!locPRec) return;
        const exPRec = mergedPeriodRecords[pKey];
        const stampedLocalPRec = {
          ...locPRec,
          updatedAt: Number(locPRec.updatedAt || nowTs),
        };
        if (!exPRec) {
          mergedPeriodRecords[pKey] = stampedLocalPRec;
        } else {
          const isCurrentActivePeriod = activeYmPrefix ? pKey.startsWith(activeYmPrefix) : true;
          const locRecorded =
            Boolean(locPRec.isRecorded) ||
            Number(locPRec.salaryByDays || 0) > 0 ||
            Number(locPRec.actualWorkDays || 0) > 0 ||
            (Array.isArray(locPRec.teamVouchers) && locPRec.teamVouchers.length > 0);
          const exRecorded =
            Boolean(exPRec.isRecorded) ||
            Number(exPRec.salaryByDays || 0) > 0 ||
            Number(exPRec.actualWorkDays || 0) > 0 ||
            (Array.isArray(exPRec.teamVouchers) && exPRec.teamVouchers.length > 0);
          if (!isCurrentActivePeriod && !locRecorded && exRecorded && !locPRec.updatedAt && !Array.isArray(locPRec.teamVouchers)) {
            mergedPeriodRecords[pKey] = exPRec;
          } else {
            mergedPeriodRecords[pKey] = stampedLocalPRec;
          }
        }
      });

      const fullWorker = materializeSeasonalMonthlyAttendance(
        {
          ...(cleanedExisting || {}),
          ...cleanedLocal,
          id: canonicalId,
          code: workerCode,
          sortOrder,
          updatedAt: Number(cleanedLocal.updatedAt || nowTs),
          monthlyAttendance: mergedMonthlyAttendance,
          periodRecords: mergedPeriodRecords,
        },
        periodCode
      );

      materializedWorkers.push(fullWorker);

      return {
        id: canonicalId,
        code: workerCode,
        name: String(fullWorker.fullName || 'Công nhân'),
        trade: String(fullWorker.trade || ''),
        skill_level: String(fullWorker.skillLevel || ''),
        project: String(fullWorker.project || ''),
        team_name: String(fullWorker.teamName || ''),
        phone: String(fullWorker.phone || ''),
        id_card: String(fullWorker.idCard || ''),
        bank_account: String(fullWorker.bankAccount || ''),
        bank_name: String(fullWorker.bankName || ''),
        daily_rate: Number(fullWorker.dailyRate || 0),
        actual_work_days: Number(fullWorker.actualWorkDays || 0),
        overtime_hours: Number(fullWorker.overtimeHours || 0),
        overtime_pay: Number(fullWorker.overtimePay || 0),
        meal_allowance: Number(fullWorker.mealAllowance || 0),
        travel_safety_allowance: Number(fullWorker.travelSafetyAllowance || 0),
        other_bonus: Number(fullWorker.otherBonus || 0),
        total_income: Number(fullWorker.totalIncome || 0),
        advance_payment: Number(fullWorker.advancePayment || 0),
        personal_income_tax: Number(fullWorker.personalIncomeTax || 0),
        total_deductions: Number(fullWorker.totalDeductions || 0),
        payment_method: String(fullWorker.paymentMethod || 'BANK'),
        payroll_cycle_type: String(fullWorker.payrollCycleType || '1_WEEK'),
        status: String(fullWorker.status || 'ACTIVE'),
        net_salary: Number(fullWorker.netSalary || 0),
        period_code: String(periodCode || '09/2026'),
        sort_order: sortOrder,
        worker_data: fullWorker,
        updated_at: new Date().toISOString(),
      };
    });

    // NGƯỜI ĐÃ XÓA MÀ BỊ ĐỔI SANG MÃ / ID MỚI (vd. bản trùng được đổi mã PNC-TV45): Cloud sẽ âm thầm bỏ qua dòng này
    // (supabase_protect_deleted_workers.sql), trả về 0 dòng. Trước đây app tưởng là lỗi RLS và thử lại hàng chục lần
    // (từng người một) -> "Đang tự lưu..." rất lâu. Nay bỏ họ ra khỏi lượt lưu và khỏi máy này luôn.
    const blockedByTombIds = new Set<string>();
    if (tombs.length > 0) {
      payload.forEach((p, i) => {
        if (existingById.has(String(p.id)) || (p.code && existingByCode.has(p.code))) return;
        if (isWorkerBlockedByTomb(materializedWorkers[i], tombs, false)) blockedByTombIds.add(String(p.id));
      });
      if (blockedByTombIds.size > 0) {
        console.warn('[Supabase Sync] Bỏ qua công nhân đã xóa (bị đổi mã/ID):', Array.from(blockedByTombIds));
      }
    }

    // CHỈ GHI NHỮNG THỢ CÓ THAY ĐỔI TRÊN MÁY NÀY (xem giải thích ở syncEmployeesToSupabase):
    // thợ không bị sửa trên máy này thì giữ nguyên bản mới nhất trên Cloud, không ghi đè.
    const skipSeaWriteIds = new Set<string>();
    if (skipWorkerRefs.size > 0) {
      payload.forEach((p, i) => {
        if (!skipWorkerRefs.has(workers[i])) return;
        const srcId = String(workers[i]?.id || '').trim();
        const cloudRow: any = existingById.get(String(p.id));
        if (!cloudRow || p.id !== srcId || String(cloudRow.code || '').trim() !== p.code) {
          console.warn('[Supabase Sync] Bỏ qua tối ưu cho thợ', workers[i]?.code, '(không khớp id/mã)');
          return;
        }
        skipSeaWriteIds.add(p.id);
        // Không ghi đè: giữ nguyên bản trên máy (bản mới nhất từ Cloud sẽ tự tải về khi máy khác lưu)
        materializedWorkers[i] = cloudRow.worker_data
          ? materializeSeasonalMonthlyAttendance({ ...cloudRow.worker_data, id: p.id, code: p.code }, periodCode)
          : workers[i];
      });
    }

    // Chuẩn bị sẵn dữ liệu attendance_records để chạy SONG SONG cùng lúc với upsert seasonal_workers
    // CHỈ đẩy các tháng có ngày công hợp lệ hoặc có dấu thời gian chỉnh sửa/xóa thực sự (TUYỆT ĐỐI KHÔNG gắn dấu thời gian mới lên tháng rỗng chưa chấm!)
    const attPayloads: any[] = [];
    const activeSeaAttIds = new Set<string>();
    const workerCodeSet = new Set<string>();
    const saveIsoNow = new Date().toISOString();
    materializedWorkers.forEach((w, idx) => {
      if (w.payrollCycleType === 'TEAM') return;
      if (skipSeaWriteIds.has(String(w.id))) return;
      if (blockedByTombIds.has(String(w.id))) return;
      const workerCode = String(w.code || w.id || `PNC-TV${String(idx + 1).padStart(2, '0')}`).trim();
      workerCodeSet.add(workerCode);
      if (w.monthlyAttendance) {
        Object.entries(w.monthlyAttendance).forEach(([mKey, mRec]: [string, any]) => {
          const my = extractMonthYearFromKeyOrRec(mKey, mRec);
          if (!mRec || !my) return;
          const hasValidDays = isValidDailyAttendanceMap(mRec.days);
          const hasRealStamp = Boolean(
            mRec.lastSubmittedAt &&
              mRec.lastSubmittedAt !== '2026-09-01T00:00:00.000Z' &&
              mRec.lastSubmittedAt !== '2026-10-01T00:00:00.000Z'
          );
          if (!hasValidDays && !hasRealStamp) return;
          const mStr = String(my.month).padStart(2, '0');
          const mapKey = `${workerCode}_${my.year}_${my.month}`;
          const canonicalAttId = existingAttMap.get(mapKey) || `ATT-SEA-${my.year}-${mStr}-${workerCode}`;
          const recIso = hasRealStamp ? mRec.lastSubmittedAt : saveIsoNow;
          if (hasValidDays) {
            mRec.lastSubmittedAt = recIso;
          }
          activeSeaAttIds.add(canonicalAttId);
          attPayloads.push({
            id: canonicalAttId,
            worker_type: 'SEASONAL',
            worker_code: workerCode,
            worker_name: String(w.fullName || 'Công nhân'),
            project_code: String(w.project || ''),
            month: my.month,
            year: my.year,
            period_key: `${mStr}/${my.year}`,
            total_work_days: Number(mRec.totalWorkDays || 0),
            total_ot_hours: Number(mRec.totalOtHours || 0),
            attendance_data: hasValidDays ? mRec.days : {},
            updated_at: recIso,
          });
        });
      }
    });

    const payloadIdByCode = new Map<string, string>();
    const payloadIds = new Set<string>();
    payload.forEach((p) => {
      payloadIds.add(p.id);
      if (p.code) payloadIdByCode.set(p.code, p.id);
    });

    // CHỐNG XÓA NHẦM CÔNG NHÂN MỚI THÊM KHI LƯU SONG SONG HOẶC DỮ LIỆU CHƯA TẢI ĐỦ:
    // Chỉ xóa dòng cũ trên bảng seasonal_workers nếu:
    // (1) Trùng mã (code) nhưng khác ID (cần dọn để tránh lỗi UNIQUE code khi upsert), HOẶC
    // (2) Người dùng thực sự bấm Xóa công nhân (options.allowDeleteMissing === true).
    const staleIds: string[] = [];
    existingById.forEach((row: any, rowId: string) => {
      const rowCode = String(row.code || '').trim();
      const isExactPairInPayload = payload.some((p) => p.id === rowId && p.code === rowCode);
      if (isExactPairInPayload) return;
      const codeOwnerId = rowCode ? payloadIdByCode.get(rowCode) : undefined;
      const hasCodeCollision = Boolean(codeOwnerId && codeOwnerId !== rowId);
      const isMissingOnExplicitDelete = Boolean(options?.allowDeleteMissing) && !payloadIds.has(rowId);
      if (hasCodeCollision || isMissingOnExplicitDelete) {
        staleIds.push(rowId);
      }
    });

    // Chỉ dọn các bản ghi chấm công trùng lặp thật sự (TUYỆT ĐỐI KHÔNG xóa attendance_records của các tháng khác!)
    const staleSeaAttIds: string[] = [...duplicateSeaAttIds];

    if (staleIds.length > 0 || staleSeaAttIds.length > 0) {
      await Promise.all([
        staleIds.length > 0
          ? client.from('seasonal_workers').delete().in('id', staleIds)
          : Promise.resolve(),
        staleSeaAttIds.length > 0
          ? client.from('attendance_records').delete().in('id', staleSeaAttIds)
          : Promise.resolve(),
      ]).catch(() => {});
    }

    payload = payload.filter((p) => !skipSeaWriteIds.has(p.id) && !blockedByTombIds.has(String(p.id)));
    const keptWorkers =
      blockedByTombIds.size > 0
        ? materializedWorkers.filter((w) => !blockedByTombIds.has(String(w.id)))
        : materializedWorkers;

    if (payload.length === 0) {
      if (attPayloads.length > 0) await upsertAttendanceRecordsSafe(client, attPayloads);
      return {
        success: true,
        count: 0,
        message: 'Không có thợ thời vụ nào thay đổi cần ghi.',
        mergedWorkers: keptWorkers,
      };
    }

    const syncSeaAttPromise = upsertAttendanceRecordsSafe(client, attPayloads);

    const checkSeaUpsertVerified = (res: { data: any; error: any }): any => {
      if (res.error) return res.error;
      if (payload.length > 0 && Array.isArray(res.data) && res.data.length === 0) {
        return { message: 'Supabase không ghi nhận dòng nào ở bảng seasonal_workers (kiểm tra RLS Policy cho phép INSERT/UPDATE).' };
      }
      return null;
    };

    const [seaUpsertRes] = await Promise.all([
      client.from('seasonal_workers').upsert(payload, { onConflict: 'id' }).select('id'),
      syncSeaAttPromise,
    ]);
    let error = checkSeaUpsertVerified(seaUpsertRes);

    // 0 dòng mà không lỗi: kiểm tra xem có phải Cloud vừa chặn người đã xóa không (danh sách đã xóa vừa cập nhật).
    // Nếu đúng thì đó không phải lỗi -> không thử lại hàng chục lần.
    if (error && !seaUpsertRes.error) {
      const freshTombs = await loadDeletedWorkerTombs(client);
      const allBlocked =
        freshTombs.length > 0 &&
        payload.every((p) => {
          const name = normTombName((p.worker_data as any)?.fullName || p.name);
          return freshTombs.some(
            (t) => t.worker_id === String(p.id) || (!!p.code && t.worker_code === p.code && normTombName(t.full_name) === name)
          );
        });
      if (allBlocked) {
        const blockedNow = new Set(payload.map((p) => String(p.id)));
        console.warn('[Supabase Sync] Cloud đã chặn công nhân đã xóa, bỏ khỏi máy này:', Array.from(blockedNow));
        return {
          success: true,
          count: 0,
          message: 'Công nhân đã xóa trên Cloud, không ghi lại.',
          mergedWorkers: keptWorkers.filter((w) => !blockedNow.has(String(w.id))),
        };
      }
    }

    if (error) {
      console.warn('Sync seasonal_workers by id failed, retrying onConflict code:', error.message);
      const retryByCode = await client
        .from('seasonal_workers')
        .upsert(payload, { onConflict: 'code' })
        .select('id');
      error = checkSeaUpsertVerified(retryByCode);
    }

    if (error) {
      console.warn('Sync seasonal_workers full payload failed, trying minimal core payload:', error.message);
      const minimalPayload = payload.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        trade: p.trade,
        project: p.project,
        bank_account: p.bank_account,
        bank_name: p.bank_name,
        daily_rate: p.daily_rate,
        worker_data: p.worker_data,
        updated_at: p.updated_at,
      }));
      let retryErr = checkSeaUpsertVerified(
        await client.from('seasonal_workers').upsert(minimalPayload, { onConflict: 'id' }).select('id')
      );
      if (retryErr) {
        retryErr = checkSeaUpsertVerified(
          await client.from('seasonal_workers').upsert(minimalPayload, { onConflict: 'code' }).select('id')
        );
      }
      if (retryErr) {
        console.warn('Sync seasonal_workers minimal payload failed, trying ultra-minimal payload:', retryErr.message);
        const ultraMinimalPayload = payload.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          worker_data: p.worker_data,
          updated_at: p.updated_at,
        }));
        let ultraRes = await client
          .from('seasonal_workers')
          .upsert(ultraMinimalPayload, { onConflict: 'id' })
          .select('id');
        if (checkSeaUpsertVerified(ultraRes)) {
          ultraRes = await client
            .from('seasonal_workers')
            .upsert(ultraMinimalPayload, { onConflict: 'code' })
            .select('id');
        }
        retryErr = checkSeaUpsertVerified(ultraRes);
      }
      if (retryErr) {
        const barePayload = payload.map((p) => ({
          id: p.id,
          code: p.code,
          worker_data: p.worker_data,
          updated_at: p.updated_at,
        }));
        const bareRes = await client
          .from('seasonal_workers')
          .upsert(barePayload, { onConflict: 'id' })
          .select('id');
        retryErr = checkSeaUpsertVerified(bareRes);
      }
      if (retryErr) {
        // Dự phòng cuối cùng: ghi từng công nhân để 1 bản ghi xung đột không chặn 68 công nhân còn lại
        let firstRowErr: any = null;
        for (const p of payload) {
          const ultraRow = {
            id: p.id,
            code: p.code,
            name: p.name,
            worker_data: p.worker_data,
            updated_at: p.updated_at,
          };
          const rowRes = await client.from('seasonal_workers').upsert(ultraRow, { onConflict: 'id' }).select('id');
          if (rowRes.error || (Array.isArray(rowRes.data) && rowRes.data.length === 0)) {
            const byCodeRes = await client
              .from('seasonal_workers')
              .upsert(ultraRow, { onConflict: 'code' })
              .select('id');
            if (byCodeRes.error || (Array.isArray(byCodeRes.data) && byCodeRes.data.length === 0)) {
              const updRes = await client
                .from('seasonal_workers')
                .update({ worker_data: p.worker_data, updated_at: p.updated_at })
                .eq('code', p.code)
                .select('id');
              if (updRes.error || !Array.isArray(updRes.data) || updRes.data.length === 0) {
                const insRes = await client
                  .from('seasonal_workers')
                  .insert({
                    id: p.id,
                    code: p.code,
                    name: p.name,
                    worker_data: p.worker_data,
                    updated_at: p.updated_at,
                  })
                  .select('id');
                if (insRes.error || (Array.isArray(insRes.data) && insRes.data.length === 0)) {
                  const bareInsRes = await client
                    .from('seasonal_workers')
                    .insert({
                      id: p.id,
                      code: p.code,
                      worker_data: p.worker_data,
                      updated_at: p.updated_at,
                    })
                    .select('id');
                  if (bareInsRes.error && !firstRowErr) {
                    firstRowErr = bareInsRes.error;
                  } else if (
                    !bareInsRes.error &&
                    Array.isArray(bareInsRes.data) &&
                    bareInsRes.data.length === 0 &&
                    !firstRowErr
                  ) {
                    firstRowErr = {
                      message: 'Supabase từ chối ghi bảng seasonal_workers (kiểm tra RLS Policy INSERT/UPDATE).',
                    };
                  }
                }
              }
            }
          }
        }
        retryErr = firstRowErr;
      }
      if (retryErr) {
        console.error('Sync seasonal_workers fallback failed:', retryErr);
        return {
          success: false,
          count: 0,
          message: `Lỗi bảng seasonal_workers: ${retryErr.message}`,
          error: retryErr.message,
        };
      }
    }

    return {
      success: true,
      count: payload.length,
      message: `Đã đồng bộ ${payload.length} công nhân thời vụ và toàn bộ chấm công lên Supabase.`,
      mergedWorkers: keptWorkers,
    };
  } catch (e: any) {
    console.error('Sync seasonal_workers exception:', e);
    return {
      success: false,
      count: 0,
      message: `Ngoại lệ: ${e.message || String(e)}`,
      error: e.message,
    };
  }
};

let cachedTeamSeasonalSchemaTier: 'full' | 'minimal' | 'ultra' = 'full';

/**
 * Đồng bộ SIÊU TỐC (~0.2-0.4s) CHỈ các công nhân thuộc danh sách Tổ Đội ('TEAM')
 * vừa lập / sửa / xóa Kỳ Lương Tổ Đội lên bảng seasonal_workers của Supabase:
 * - Tuyệt đối KHÔNG quét hay ghi đè 50+ công nhân thời vụ khác
 * - Tuyệt đối KHÔNG quét hay ghi bảng attendance_records (nhóm Tổ Đội không chấm công)
 * - Tự động ghi nhớ schema bảng phù hợp để không bao giờ lặp lại các lượt retry thừa
 */
export const syncTeamBatchWorkersToSupabase = async (
  teamWorkers: SeasonalWorker[],
  periodCode?: string
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.', error: 'Chưa cấu hình Supabase Client.' };
  }
  let targetWorkers = (teamWorkers || []).filter((w) => {
    if (!w) return false;
    if (w.payrollCycleType === 'TEAM') return true;
    const pRecs = w.periodRecords || {};
    return Object.keys(pRecs).some((k) => isTeamPeriodKey(k));
  });
  if (targetWorkers.length === 0) {
    return { success: true, count: 0, message: 'Không có công nhân Tổ Đội nào thay đổi.' };
  }

  try {
    const codes = Array.from(
      new Set(targetWorkers.map((w) => String(w.code || '').trim()).filter(Boolean))
    );
    const ids = Array.from(
      new Set(targetWorkers.map((w) => String(w.id || '').trim()).filter(Boolean))
    );

    const existingByCode = new Map<string, string>();
    const existingById = new Map<string, string>();

    try {
      const [byCodeRes, byIdRes] = await Promise.all([
        codes.length > 0
          ? client.from('seasonal_workers').select('id, code').in('code', codes)
          : Promise.resolve({ data: [] as any[], error: null }),
        ids.length > 0
          ? client.from('seasonal_workers').select('id, code').in('id', ids)
          : Promise.resolve({ data: [] as any[], error: null }),
      ]);
      if (Array.isArray(byCodeRes.data)) {
        byCodeRes.data.forEach((row: any) => {
          if (row?.code && row?.id) existingByCode.set(String(row.code).trim(), String(row.id).trim());
        });
      }
      if (Array.isArray(byIdRes.data)) {
        byIdRes.data.forEach((row: any) => {
          if (row?.id) existingById.set(String(row.id).trim(), String(row.id).trim());
        });
      }
      if ((byCodeRes as any).error || (byIdRes as any).error) {
        throw (byCodeRes as any).error || (byIdRes as any).error;
      }
    } catch (lookupErr) {
      console.warn('[Supabase Team Batch] Lookup warning:', lookupErr);
      return {
        success: false,
        count: 0,
        message: 'Không kiểm tra được danh sách thợ trên Supabase Cloud, chưa ghi.',
        error: 'Không kiểm tra được danh sách thợ trên Supabase Cloud, chưa ghi.',
      };
    }

    // Chỉ cập nhật thợ đang có trên Cloud — không bao giờ tạo lại thợ đã bị xóa
    targetWorkers = targetWorkers.filter((w) => {
      const wCode = String(w.code || '').trim();
      const wId = String(w.id || '').trim();
      return Boolean((wCode && existingByCode.has(wCode)) || (wId && existingById.has(wId)));
    });
    if (targetWorkers.length === 0) {
      return { success: true, count: 0, message: 'Không có công nhân Tổ Đội nào thay đổi.' };
    }

    const nowTs = Date.now();
    const nowIso = new Date().toISOString();
    const usedIds = new Set<string>();

    const fullPayload = targetWorkers.map((w, idx) => {
      const workerCode = String(w.code || w.id || `TEAM_${idx + 1}`).trim();
      const rawId = String(w.id || '').trim();
      let canonicalId =
        existingByCode.get(workerCode) ||
        (rawId ? existingById.get(rawId) : undefined) ||
        rawId ||
        workerCode;
      if (usedIds.has(canonicalId)) {
        canonicalId = `${workerCode}_${idx + 1}`;
      }
      usedIds.add(canonicalId);

      const sortOrder = typeof w.sortOrder === 'number' ? w.sortOrder : idx + 1;
      const effectiveCycle = w.payrollCycleType || 'TEAM';
      const isCurrentlyTeam = effectiveCycle === 'TEAM';
      const effectiveDailyRate = isCurrentlyTeam ? 0 : Number(w.dailyRate || 0);
      const cleanedWorker: SeasonalWorker = {
        ...w,
        id: canonicalId,
        code: workerCode,
        payrollCycleType: effectiveCycle,
        dailyRate: effectiveDailyRate,
        periodRecords: archiveTeamVouchersInPeriodRecords(w.periodRecords, w),
        sortOrder,
        updatedAt: Math.max(Number(w.updatedAt || 0), nowTs),
      };

      return {
        id: canonicalId,
        code: workerCode,
        name: String(cleanedWorker.fullName || 'Công nhân'),
        trade: String(cleanedWorker.trade || ''),
        skill_level: String(cleanedWorker.skillLevel || ''),
        project: String(cleanedWorker.project || ''),
        team_name: String(cleanedWorker.teamName || ''),
        phone: String(cleanedWorker.phone || ''),
        id_card: String(cleanedWorker.idCard || ''),
        bank_account: String(cleanedWorker.bankAccount || ''),
        bank_name: String(cleanedWorker.bankName || ''),
        daily_rate: effectiveDailyRate,
        actual_work_days: Number(cleanedWorker.actualWorkDays || 0),
        overtime_hours: isCurrentlyTeam ? 0 : Number(cleanedWorker.overtimeHours || 0),
        overtime_pay: isCurrentlyTeam ? 0 : Number(cleanedWorker.overtimePay || 0),
        meal_allowance: isCurrentlyTeam ? 0 : Number(cleanedWorker.mealAllowance || 0),
        travel_safety_allowance: isCurrentlyTeam ? 0 : Number(cleanedWorker.travelSafetyAllowance || 0),
        other_bonus: Number(cleanedWorker.otherBonus || 0),
        total_income: Number(cleanedWorker.totalIncome || 0),
        advance_payment: Number(cleanedWorker.advancePayment || 0),
        personal_income_tax: Number(cleanedWorker.personalIncomeTax || 0),
        total_deductions: Number(cleanedWorker.totalDeductions || 0),
        payment_method: String(cleanedWorker.paymentMethod || 'BANK'),
        payroll_cycle_type: effectiveCycle,
        status: String(cleanedWorker.status || 'ACTIVE'),
        net_salary: Number(cleanedWorker.netSalary || 0),
        period_code: String(periodCode || '11/2026'),
        sort_order: sortOrder,
        worker_data: cleanedWorker,
        updated_at: nowIso,
      };
    });

    const buildTierRows = (tier: 'full' | 'minimal' | 'ultra') => {
      if (tier === 'full') return fullPayload;
      if (tier === 'minimal') {
        return fullPayload.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          trade: p.trade,
          project: p.project,
          bank_account: p.bank_account,
          bank_name: p.bank_name,
          daily_rate: p.daily_rate,
          worker_data: p.worker_data,
          updated_at: p.updated_at,
        }));
      }
      return fullPayload.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        worker_data: p.worker_data,
        updated_at: p.updated_at,
      }));
    };

    const tierOrder: Array<'full' | 'minimal' | 'ultra'> =
      cachedTeamSeasonalSchemaTier === 'full'
        ? ['full', 'minimal', 'ultra']
        : cachedTeamSeasonalSchemaTier === 'minimal'
        ? ['minimal', 'ultra']
        : ['ultra'];

    let lastErr: any = null;
    let succeeded = false;

    for (const tier of tierOrder) {
      const rows = buildTierRows(tier);
      const { error: idErr } = await client
        .from('seasonal_workers')
        .upsert(rows, { onConflict: 'id' });
      if (!idErr) {
        cachedTeamSeasonalSchemaTier = tier;
        succeeded = true;
        break;
      }
      lastErr = idErr;

      // Nếu lỗi xung đột khóa code (không phải lỗi thiếu cột), thử onConflict: 'code'
      const msg = String(idErr.message || '').toLowerCase();
      const isMissingCol = msg.includes('column') || msg.includes('schema cache');
      if (!isMissingCol) {
        const { error: codeErr } = await client
          .from('seasonal_workers')
          .upsert(rows, { onConflict: 'code' });
        if (!codeErr) {
          cachedTeamSeasonalSchemaTier = tier;
          succeeded = true;
          break;
        }
        lastErr = codeErr;
      }
    }

    // Dự phòng cuối cùng: cập nhật song song từng dòng theo code (nhanh hơn tuần tự gấp 10 lần)
    if (!succeeded) {
      const perRowResults = await Promise.all(
        fullPayload.map(async (p) => {
          const { error: updErr } = await client
            .from('seasonal_workers')
            .update({ worker_data: p.worker_data, updated_at: p.updated_at })
            .eq('code', p.code);
          if (!updErr) return null;
          const { error: insErr } = await client
            .from('seasonal_workers')
            .upsert(
              {
                id: p.id,
                code: p.code,
                name: p.name,
                worker_data: p.worker_data,
                updated_at: p.updated_at,
              },
              { onConflict: 'id' }
            );
          return insErr || updErr;
        })
      );
      const failedRowErr = perRowResults.find((e) => Boolean(e));
      if (!failedRowErr) {
        succeeded = true;
      } else {
        lastErr = failedRowErr;
      }
    }

    if (!succeeded) {
      const errMsg = lastErr?.message || 'Không thể ghi dữ liệu Kỳ lương Tổ Đội lên Supabase.';
      console.error('[Supabase Team Batch] Failed:', errMsg);
      return {
        success: false,
        count: 0,
        message: `Lỗi ghi bảng seasonal_workers: ${errMsg}`,
        error: errMsg,
      };
    }

    try {
      localStorage.setItem('supabase_last_synced_at', new Date().toISOString());
    } catch {}
    notifyCloudSyncInstant(['seasonal_workers'], false);

    return {
      success: true,
      count: fullPayload.length,
      message: `Đã lưu nhanh ${fullPayload.length} công nhân Tổ Đội lên Supabase Database.`,
    };
  } catch (e: any) {
    console.error('[Supabase Team Batch] Exception:', e);
    return {
      success: false,
      count: 0,
      message: `Ngoại lệ khi lưu Tổ Đội: ${e?.message || String(e)}`,
      error: e?.message || String(e),
    };
  }
};

const cleanedPhantomAttIds = new Set<string>();

/**
 * Tải danh sách Công nhân thời vụ từ Supabase
 */
export const loadSeasonalWorkersFromSupabase = async (
  periodCode?: string,
  prefetchedAttendance?: any[],
  onlyCode?: string
): Promise<SeasonalWorker[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const [seaRes, rawAtts] = await Promise.all([
      (onlyCode
        ? fetchRowsOfOnePerson(client, 'seasonal_workers', onlyCode)
        : fetchTableRowsIncremental(client, 'seasonal_workers')
      ).then(
        (rows) => ({ data: rows, error: null as any }),
        (error) => ({ data: null as any[] | null, error })
      ),
      prefetchedAttendance !== undefined
        ? Promise.resolve(prefetchedAttendance)
        : onlyCode
        ? fetchAllRowsStrict(client, 'attendance_records', '*', (q) => q.eq('worker_code', onlyCode))
        : loadRawAttendanceRowsFromSupabase(),
    ]);
    const { data, error } = seaRes;

    if (error || !data || data.length === 0) return null;

    const attRecords: any[] = rawAtts.filter(
      (a: any) => !a.worker_type || a.worker_type === 'SEASONAL'
    );

    const list = data
      .map((item: any) => {
        // Cờ tạm "mở từ link" từng bị ghi nhầm vào hồ sơ trên Cloud -> bỏ, đây là hồ sơ thật
        const { __isUrlFallback: _linkFlag, ...w } = (item.worker_data || {}) as SeasonalWorker & {
          __isUrlFallback?: boolean;
        };
        const canonicalId = item.id || w.id;
        const canonicalCode = item.code || w.code;
        const rowUpdatedTs = item.updated_at ? new Date(item.updated_at).getTime() : 0;
        return {
          ...w,
          id: String(canonicalId),
          code: String(canonicalCode),
          fullName: w.fullName || item.name || 'Công nhân',
          trade: w.trade || item.trade || '',
          skillLevel: w.skillLevel || item.skill_level || 'Thợ chính',
          project: w.project || item.project || '',
          teamName: w.teamName || item.team || item.team_name || '',
          bankAccount: w.bankAccount ?? item.bank_account ?? '',
          bankName:
            w.bankName ||
            item.bank_name ||
            ((w.paymentMethod || item.payment_method) === 'CASH' ? 'Tiền mặt' : 'Vietcombank'),
          paymentMethod: w.paymentMethod || item.payment_method || 'BANK',
          payrollCycleType: w.payrollCycleType || item.payroll_cycle_type || '1_MONTH',
          status: w.status || item.status || 'ACTIVE',
          phone: w.phone || item.phone || '',
          idCard: w.idCard || item.id_card || '',
          actualWorkDays: Number(w.actualWorkDays ?? item.actual_work_days ?? 0),
          overtimeHours: Number(w.overtimeHours ?? item.overtime_hours ?? 0),
          overtimePay: Number(w.overtimePay ?? item.overtime_pay ?? 0),
          dailyRate:
            (w.payrollCycleType || item.payroll_cycle_type) === 'TEAM'
              ? 0
              : Number(w.dailyRate ?? item.daily_rate ?? 0),
          salaryByDays: Number(
            w.salaryByDays ??
              ((w.payrollCycleType || item.payroll_cycle_type) === 'TEAM'
                ? w.dailyRate ?? item.daily_rate
                : 0) ??
              0
          ),
          mealAllowance: Number(w.mealAllowance ?? item.meal_allowance ?? 0),
          travelSafetyAllowance: Number(w.travelSafetyAllowance ?? item.travel_safety_allowance ?? 0),
          otherBonus: Number(w.otherBonus ?? item.other_bonus ?? 0),
          totalIncome: Number(w.totalIncome ?? item.total_income ?? 0),
          advancePayment: Number(w.advancePayment ?? item.advance_payment ?? 0),
          personalIncomeTax: Number(w.personalIncomeTax ?? item.personal_income_tax ?? 0),
          totalDeductions: Number(w.totalDeductions ?? item.total_deductions ?? 0),
          netSalary: Number(w.netSalary ?? item.net_salary ?? 0),
          hasTaxCommitment: w.hasTaxCommitment ?? true,
          sortOrder: typeof w.sortOrder === 'number' ? w.sortOrder : item.sort_order,
          updatedAt: Math.max(Number(w.updatedAt || 0), rowUpdatedTs),
        };
      })
      .filter((w) => w && (w.fullName || w.code));

    // Hợp nhất dữ liệu chi tiết từng ngày từ attendance_records (từ App Chấm Công Di Động) vào monthlyAttendance của từng thợ
    // Bảo vệ tuyệt đối: không bao giờ để bản ghi attendance_data cũ hoặc rỗng {} ghi đè mất dữ liệu ngày công/bản lương vừa lưu!
    if (attRecords.length > 0) {
      const leakedAttIdsToDelete: string[] = [];
      list.forEach((w) => {
        if (w.payrollCycleType === 'TEAM') return;
        const workerCode = w.code || w.id;
        const matchingAtts = attRecords
          .filter(
            (a) => a.worker_code === workerCode || a.worker_code === w.code || a.worker_code === w.id
          )
          .sort((a, b) => {
            const ta = a.updated_at ? new Date(a.updated_at).getTime() : 0;
            const tb = b.updated_at ? new Date(b.updated_at).getTime() : 0;
            return ta - tb;
          });
        const octAtt = matchingAtts.find((a) => Number(a.month) === 10 && Number(a.year) === 2026);
        matchingAtts.forEach((att) => {
          const mNum = Number(att.month);
          const yNum = Number(att.year);
          const mStr = String(mNum).padStart(2, '0');
          const monthKey = `${yNum}-${mStr}`;
          if (!w.monthlyAttendance) w.monthlyAttendance = {};

          // Nếu là bản ghi tự động nhảy công (25-26 công từ ngày 1..26 kể cả Chủ Nhật hoặc dấu thời gian mẫu) -> xóa khỏi attendance_records và bỏ qua
          if (
            isPhantomAutoSeasonalRecord(att) ||
            (mNum === 11 &&
              yNum === 2026 &&
              isLeakedNov2026Record(att, w.monthlyAttendance['2026-10'] || octAtt))
          ) {
            const attIdStr = att.id ? String(att.id) : '';
            if (attIdStr && !cleanedPhantomAttIds.has(attIdStr)) {
              cleanedPhantomAttIds.add(attIdStr);
              leakedAttIdsToDelete.push(attIdStr);
            }
            return;
          }

          const existingRec = w.monthlyAttendance[monthKey];
          const existingTs = existingRec?.lastSubmittedAt ? new Date(existingRec.lastSubmittedAt).getTime() : 0;
          const workerUpdatedTs = Number(w.updatedAt || 0);
          const attTs = att.updated_at ? new Date(att.updated_at).getTime() : 0;
          const attHasValidDays = isValidDailyAttendanceMap(att.attendance_data);
          const existingHasValidDays = isValidDailyAttendanceMap(existingRec?.days);
          const attWorkDays = Number(att.total_work_days || 0);
          const attOtHours = Number(att.total_ot_hours || 0);
          const attIsExplicitClear =
            !attHasValidDays &&
            att.attendance_data &&
            typeof att.attendance_data === 'object' &&
            Object.keys(att.attendance_data).length === 0 &&
            attWorkDays === 0 &&
            attOtHours === 0 &&
            attTs > Math.max(existingTs, workerUpdatedTs) + 1500;

          if (attIsExplicitClear) {
            w.monthlyAttendance[monthKey] = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: 0,
              totalOtHours: 0,
              days: {},
              lastSubmittedAt: att.updated_at,
              submittedBy: 'WORKER',
            };
          } else if (attHasValidDays) {
            const attAsRec = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: attWorkDays,
              totalOtHours: attOtHours,
              days: att.attendance_data,
              lastSubmittedAt: att.updated_at,
              submittedBy: 'WORKER',
            };
            if (!existingRec || (!existingHasValidDays && Number(existingRec.totalWorkDays || 0) === 0)) {
              w.monthlyAttendance[monthKey] = attAsRec;
            } else if (existingHasValidDays) {
              // Hợp nhất theo từng ngày giữa seasonal_workers và attendance_records để TUYỆT ĐỐI KHÔNG bao giờ mất ngày công nào!
              w.monthlyAttendance[monthKey] = mergeDailyAttendanceRecordsSafe(existingRec, attAsRec, {
                isTargetSaveMonth: false,
                preferLocalOnTie: attTs > existingTs,
              }).record;
            }
          }
        });
      });

      if (leakedAttIdsToDelete.length > 0) {
        client
          .from('attendance_records')
          .delete()
          .in('id', leakedAttIdsToDelete)
          .then(() => {});
      }
    }

    // Cụ thể hóa đầy đủ monthlyAttendance cho mọi công nhân (phục hồi các tháng có công trong periodRecords hoặc totalWorkDays > 0)
    const healedList = list.map((w) => materializeSeasonalMonthlyAttendance(w, periodCode));

    // Sắp xếp nhất quán tuyệt đối giữa tất cả các máy tính:
    // 1. Ưu tiên sortOrder được lưu
    // 2. Sắp xếp tự nhiên theo Mã thợ: PNC-TV01 < PNC-TV02 < PNC-TV03 < ... < PNC-TV13
    return healedList.sort((a, b) => {
      if (typeof a.sortOrder === 'number' && typeof b.sortOrder === 'number' && a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
    });
  } catch (err) {
    console.warn('[Supabase Sync] Load seasonal workers exception:', err);
    return null;
  }
};

export interface FullSyncResult {
  success: boolean;
  timestamp: string;
  companyConfig: { ok: boolean; message: string; error?: string };
  employees: { ok: boolean; count: number; message: string; error?: string };
  seasonalWorkers: { ok: boolean; count: number; message: string; error?: string };
  teamWorkers?: { ok: boolean; count: number; message: string; error?: string };
  projects?: { ok: boolean; count: number; message: string; error?: string };
  payrollRecords?: { ok: boolean; count: number; message: string; error?: string };
  salaryAdvances?: { ok: boolean; count: number; message: string; error?: string };
  attendanceRecords?: { ok: boolean; count: number; message: string; error?: string };
}

/**
 * Đồng bộ danh sách Nhân viên Tổ Đội lên Supabase (Sheet: team_workers)
 */
/**
 * Xóa đúng những dòng được chỉ định (người dùng đã bấm Xóa). Không bao giờ xóa hàng loạt theo kiểu "không có trên máy này".
 */
const deleteExplicitRowsFromSupabase = async (
  client: SupabaseClient,
  table: 'team_workers' | 'projects' | 'salary_advances',
  ids?: string[]
): Promise<void> => {
  const clean = Array.from(new Set((ids || []).map((x) => String(x || '').trim()).filter(Boolean)));
  if (clean.length === 0) return;
  const { error } = await client.from(table).delete().in('id', clean);
  if (error) console.error(`Delete ${table} failed:`, error);
};

/**
 * CHỐNG "HỒI SINH" DÒNG ĐÃ BỊ XÓA Ở MÁY KHÁC:
 * Dòng mà máy này đã từng thấy trên Cloud (knownIds) nhưng nay không còn trên Cloud nghĩa là đã có người bấm Xóa
 * -> bỏ khỏi danh sách ghi, không tạo lại. Dòng mới thêm trên máy này (chưa từng có trên Cloud) vẫn được ghi bình thường.
 * Nếu không đọc được Cloud thì giữ nguyên (không xóa gì, chỉ là không lọc).
 */
const dropRowsDeletedElsewhere = async <T,>(
  client: SupabaseClient,
  table: 'team_workers' | 'projects' | 'salary_advances',
  rows: T[],
  idOf: (x: T) => string,
  knownIds?: Set<string>
): Promise<T[]> => {
  if (!knownIds || knownIds.size === 0 || rows.length === 0) return rows;
  const candidates = rows.filter((r) => {
    const id = idOf(r);
    return Boolean(id && knownIds.has(id));
  });
  if (candidates.length === 0) return rows;
  try {
    const live = new Set<string>();
    const ids = candidates.map(idOf);
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await client
        .from(table)
        .select('id')
        .in('id', ids.slice(i, i + 100));
      if (error || !Array.isArray(data)) return rows;
      data.forEach((r: any) => live.add(String(r.id || '').trim()));
    }
    const gone = new Set(candidates.filter((r) => !live.has(idOf(r))));
    if (gone.size > 0) {
      console.warn(
        `[Supabase Sync] Bỏ qua ${gone.size} dòng ${table} đã bị xóa trên Cloud từ máy khác:`,
        Array.from(gone).map(idOf)
      );
    }
    return rows.filter((r) => !gone.has(r));
  } catch {
    return rows;
  }
};

export const syncTeamWorkersToSupabase = async (
  teamWorkers: TeamWorker[],
  periodCode?: string,
  options?: { deletedIds?: string[]; knownCloudIds?: Set<string> }
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };
  }

  try {
    // CHỐNG MẤT DỮ LIỆU: chỉ xóa trên Cloud những dòng người dùng đã thực sự bấm Xóa trên máy này.
    // Danh sách trống hoặc thiếu dòng (máy mới, máy chưa tải bản mới) KHÔNG còn làm xóa dữ liệu của máy khác.
    await deleteExplicitRowsFromSupabase(client, 'team_workers', options?.deletedIds);
    teamWorkers = await dropRowsDeletedElsewhere(
      client,
      'team_workers',
      teamWorkers,
      (t) => String(t.id || t.code || '').trim(),
      options?.knownCloudIds
    );
    if (teamWorkers.length === 0) {
      return { success: true, count: 0, message: 'Không có tổ đội nào để đồng bộ.' };
    }

    const payload = teamWorkers.map((t, idx) => ({
      id: String(t.id || t.code || `TEAM_${idx + 1}`),
      code: String(t.code || `PNC-TD${String(idx + 1).padStart(2, '0')}`),
      team_name: String(t.teamName || 'Tổ đội thi công'),
      leader_name: String(t.leaderName || 'Đội trưởng'),
      phone: String(t.phone || ''),
      id_card: String(t.idCard || ''),
      bank_account: String(t.bankAccount || ''),
      bank_name: String(t.bankName || ''),
      project: String(t.project || ''),
      worker_count: Number(t.workerCount || 1),
      payment_method: String(t.paymentMethod || 'BANK'),
      rate_type: String(t.rateType || 'DAILY'),
      unit_rate: Number(t.unitRate || 0),
      actual_work_days: Number(t.actualWorkDays || 0),
      overtime_hours: Number(t.overtimeHours || 0),
      overtime_pay: Number(t.overtimePay || 0),
      salary_by_days: Number(t.salaryByDays || 0),
      meal_allowance: Number(t.mealAllowance || 0),
      other_bonus: Number(t.otherBonus || 0),
      total_income: Number(t.totalIncome || 0),
      advance_payment: Number(t.advancePayment || 0),
      total_deductions: Number(t.totalDeductions || 0),
      net_salary: Number(t.netSalary || 0),
      status: String(t.status || 'ACTIVE'),
      period_key: String(periodCode || '09/2026'),
      notes: String(t.notes || ''),
      sort_order: typeof t.sortOrder === 'number' ? t.sortOrder : idx + 1,
      team_data: t,
      updated_at: new Date().toISOString(),
    }));

    const { error } = await client.from('team_workers').upsert(payload, {
      onConflict: 'id',
    });

    if (error) {
      console.error('Sync team_workers failed:', error);
      return {
        success: false,
        count: 0,
        message: `Lỗi bảng team_workers: ${error.message}`,
        error: error.message,
      };
    }
    return {
      success: true,
      count: payload.length,
      message: `Đã đồng bộ ${payload.length} tổ đội lên Supabase.`,
    };
  } catch (e: any) {
    return {
      success: false,
      count: 0,
      message: `Ngoại lệ: ${e.message || String(e)}`,
      error: e.message,
    };
  }
};

/**
 * Tải danh sách Nhân viên Tổ Đội từ Supabase (Sheet: team_workers)
 */
export const loadTeamWorkersFromSupabase = async (
  periodCode?: string
): Promise<TeamWorker[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    let query = client.from('team_workers').select('team_data');
    if (periodCode) {
      query = query.eq('period_key', periodCode);
    }

    let { data, error } = await query;
    if (!error && (!data || data.length === 0)) {
      const allRes = await client.from('team_workers').select('team_data');
      data = allRes.data;
      error = allRes.error;
    }

    if (error || !data) return null;
    if (data.length === 0) return [];

    const list = data
      .map((item) => item.team_data as TeamWorker)
      .filter((t) => t && (t.teamName || t.leaderName));

    return list.sort((a, b) => {
      if (typeof a.sortOrder === 'number' && typeof b.sortOrder === 'number' && a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
    });
  } catch {
    return null;
  }
};

/**
 * Đồng bộ danh sách Dự Án lên Supabase (Sheet: projects)
 */
export const syncProjectsToSupabase = async (
  projects: Project[],
  options?: { deletedIds?: string[]; knownCloudIds?: Set<string> }
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };

  try {
    // CHỐNG MẤT DỮ LIỆU: chỉ xóa những dự án người dùng đã bấm Xóa trên máy này.
    await deleteExplicitRowsFromSupabase(client, 'projects', options?.deletedIds);
    projects = await dropRowsDeletedElsewhere(
      client,
      'projects',
      projects,
      (p) => String(p.id || p.code || '').trim(),
      options?.knownCloudIds
    );
    if (projects.length === 0) {
      return { success: true, count: 0, message: 'Danh sách rỗng.' };
    }

    const payload = projects.map((p) => ({
      id: String(p.id || p.code),
      code: String(p.code),
      name: String(p.name),
      location: String(p.location || ''),
      investor: String(p.investor || ''),
      contract_value: Number(p.contractValue || 0),
      labor_budget: Number(p.laborBudget || 0),
      actual_labor_cost: Number(p.actualLaborCost || 0),
      start_date: String(p.startDate || ''),
      end_date: String(p.endDate || ''),
      manager_name: String(p.managerName || ''),
      status: String(p.status || 'IN_PROGRESS'),
      description: String(p.description || ''),
      updated_at: new Date().toISOString(),
    }));

    const { error } = await client.from('projects').upsert(payload, { onConflict: 'id' });
    if (error) {
      console.error('Sync projects failed:', error);
      return { success: false, count: 0, message: error.message, error: error.message };
    }
    return { success: true, count: payload.length, message: `Đã lưu ${payload.length} dự án lên Supabase.` };
  } catch (e: any) {
    return { success: false, count: 0, message: e.message || String(e), error: e.message };
  }
};

/**
 * Tải danh sách Dự Án từ Supabase (Sheet: projects)
 */
export const loadProjectsFromSupabase = async (): Promise<Project[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.from('projects').select('*').order('code');
    if (error || !data || data.length === 0) return null;

    return data.map((d: any) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      location: d.location || '',
      investor: d.investor || '',
      contractValue: Number(d.contract_value || 0),
      laborBudget: Number(d.labor_budget || 0),
      actualLaborCost: Number(d.actual_labor_cost || 0),
      startDate: d.start_date || '',
      endDate: d.end_date || '',
      managerName: d.manager_name || '',
      status: d.status || 'IN_PROGRESS',
      description: d.description || '',
    }));
  } catch {
    return null;
  }
};

/**
 * Đồng bộ danh sách Bản Lương Ứng lên Supabase (Sheet: salary_advances)
 */
export const syncSalaryAdvancesToSupabase = async (
  advances: SalaryAdvance[],
  periodCode?: string,
  options?: { deletedIds?: string[]; knownCloudIds?: Set<string> }
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };

  try {
    // CHỐNG MẤT DỮ LIỆU: chỉ xóa những phiếu ứng người dùng đã bấm Xóa trên máy này.
    await deleteExplicitRowsFromSupabase(client, 'salary_advances', options?.deletedIds);
    advances = await dropRowsDeletedElsewhere(
      client,
      'salary_advances',
      advances,
      (a) => String(a.id || a.advanceCode || '').trim(),
      options?.knownCloudIds
    );
    if (advances.length === 0) {
      return { success: true, count: 0, message: 'Danh sách rỗng.' };
    }

    // Đảm bảo id & advance_code không bao giờ bị trùng lặp (tránh lỗi UNIQUE constraint trên bảng salary_advances)
    const usedIds = new Set<string>();
    const usedCodes = new Set<string>();

    const payload = advances.map((a, idx) => {
      let baseId = String(a.id || a.advanceCode || `adv-${Date.now()}-${idx}`).trim();
      if (usedIds.has(baseId)) {
        baseId = `${baseId}-${idx + 1}`;
      }
      usedIds.add(baseId);

      let baseCode = String(a.advanceCode || `TU-2026-${String(idx + 1).padStart(3, '0')}`).trim();
      if (usedCodes.has(baseCode)) {
        let suffix = 2;
        while (usedCodes.has(`${baseCode}-${suffix}`)) {
          suffix += 1;
        }
        baseCode = `${baseCode}-${suffix}`;
      }
      usedCodes.add(baseCode);

      return {
        id: baseId,
        advance_code: baseCode,
        target_type: String(a.targetType || 'PERMANENT'),
        worker_id: String(a.workerId || a.workerCode || ''),
        worker_code: String(a.workerCode || a.workerId || ''),
        worker_name: String(a.workerName || ''),
        department_or_project: String(a.departmentOrProject || ''),
        amount: Number(a.amount || 0),
        request_date: String(a.requestDate || new Date().toLocaleDateString('vi-VN')),
        payment_date: a.paymentDate ? String(a.paymentDate) : null,
        reason: String(a.reason || ''),
        payment_method: String(a.paymentMethod || 'BANK'),
        status: String(a.status || 'APPROVED'),
        approved_by: String(a.approvedBy || ''),
        period_key: String(a.periodKey || periodCode || '11/2026'),
        notes: String(a.notes || ''),
        updated_at: new Date().toISOString(),
      };
    });

    // Chỉ dọn các dòng bị trùng advance_code nhưng khác id (tránh lỗi UNIQUE) trước khi upsert.
    // Dòng không có trên máy này KHÔNG bị xóa nữa (có thể do máy khác vừa thêm).
    try {
      const { data: existingRows } = await client.from('salary_advances').select('id, advance_code');
      if (existingRows && Array.isArray(existingRows)) {
        const idByCode = new Map(payload.map((p) => [p.advance_code, p.id]));
        const staleIds = existingRows
          .filter((r: any) => {
            const rId = String(r.id);
            const rCode = String(r.advance_code || '');
            const targetIdForCode = idByCode.get(rCode);
            if (targetIdForCode && targetIdForCode !== rId) return true;
            return false;
          })
          .map((r: any) => String(r.id));

        if (staleIds.length > 0) {
          await client.from('salary_advances').delete().in('id', staleIds);
        }
      }
    } catch {}

    let upsertRes = await client
      .from('salary_advances')
      .upsert(payload, { onConflict: 'id' })
      .select('id');
    let error = upsertRes.error;
    let writtenCount = upsertRes.data?.length ?? 0;

    if (error) {
      // Thử lại theo onConflict: 'advance_code' nếu vướng khóa UNIQUE advance_code
      const retryByCode = await client
        .from('salary_advances')
        .upsert(payload, { onConflict: 'advance_code' })
        .select('id');
      error = retryByCode.error;
      writtenCount = retryByCode.data?.length ?? writtenCount;
    }

    if (error) {
      // Dự phòng trường hợp bảng trên Supabase thiếu các cột tùy chọn (updated_at, notes, approved_by, payment_date)
      const minimalPayload = payload.map((p) => ({
        id: p.id,
        advance_code: p.advance_code,
        target_type: p.target_type,
        worker_id: p.worker_id,
        worker_code: p.worker_code,
        worker_name: p.worker_name,
        department_or_project: p.department_or_project,
        amount: p.amount,
        request_date: p.request_date,
        reason: p.reason,
        payment_method: p.payment_method,
        status: p.status,
        period_key: p.period_key,
      }));
      const minRes = await client
        .from('salary_advances')
        .upsert(minimalPayload, { onConflict: 'id' })
        .select('id');
      error = minRes.error;
      writtenCount = minRes.data?.length ?? writtenCount;

      if (error) {
        // Thử ghi từng dòng để xác định hoặc vượt qua dòng bị xung đột
        let singleOk = 0;
        let lastSingleErr: any = null;
        for (const item of minimalPayload) {
          const r = await client.from('salary_advances').upsert(item, { onConflict: 'id' });
          if (!r.error) singleOk += 1;
          else lastSingleErr = r.error;
        }
        if (singleOk === minimalPayload.length) {
          error = null;
          writtenCount = singleOk;
        } else if (lastSingleErr) {
          error = lastSingleErr;
        }
      }
    }

    if (error) {
      console.error('Sync salary_advances failed:', error);
      return { success: false, count: 0, message: error.message, error: error.message };
    }
    const finalCount = writtenCount > 0 ? writtenCount : payload.length;
    notifyCloudSyncInstant(['salary_advances'], true);
    return {
      success: true,
      count: finalCount,
      message: `Đã lưu ${finalCount} phiếu ứng lên bảng salary_advances.`,
    };
  } catch (e: any) {
    return { success: false, count: 0, message: e.message || String(e), error: e.message };
  }
};

/**
 * Tải danh sách Bản Lương Ứng từ Supabase (Sheet: salary_advances)
 * Luôn tải TOÀN BỘ các kỳ (09/2026, 10/2026, 11/2026...) để không bao giờ làm mất phiếu ứng của tháng khác khi đồng bộ!
 */
export const loadSalaryAdvancesFromSupabase = async (
  _periodCode?: string
): Promise<SalaryAdvance[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    let { data, error } = await client
      .from('salary_advances')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      const fallbackRes = await client.from('salary_advances').select('*');
      data = fallbackRes.data;
      error = fallbackRes.error;
    }

    if (error || !data) return null;
    if (data.length === 0) return [];

    return data.map((d: any) => ({
      id: String(d.id),
      advanceCode: String(d.advance_code || d.id),
      targetType: (d.target_type || 'PERMANENT') as 'PERMANENT' | 'SEASONAL' | 'TEAM',
      workerId: String(d.worker_id || d.worker_code || ''),
      workerCode: String(d.worker_code || d.worker_id || ''),
      workerName: String(d.worker_name || ''),
      departmentOrProject: String(d.department_or_project || ''),
      amount: Number(d.amount || 0),
      requestDate: String(d.request_date || ''),
      paymentDate: d.payment_date ? String(d.payment_date) : undefined,
      reason: String(d.reason || ''),
      paymentMethod: (d.payment_method === 'CASH' ? 'CASH' : 'BANK') as 'BANK' | 'CASH',
      status: (d.status || 'APPROVED') as 'PENDING' | 'APPROVED' | 'DEDUCTED',
      approvedBy: d.approved_by ? String(d.approved_by) : undefined,
      periodKey: String(d.period_key || '11/2026'),
      notes: d.notes ? String(d.notes) : undefined,
    }));
  } catch {
    return null;
  }
};

// Aliases cho việc fetch dữ liệu thuận tiện
export const fetchTeamWorkersFromSupabase = loadTeamWorkersFromSupabase;
export const fetchProjectsFromSupabase = loadProjectsFromSupabase;
export const fetchSalaryAdvancesFromSupabase = loadSalaryAdvancesFromSupabase;

/**
 * Đồng bộ danh sách Bản Lương Đa Chu Kỳ lên Supabase (Sheet: payroll_records - Tuần, Tháng, Quý, Năm)
 */
export const syncPayrollRecordsToSupabase = async (
  records: PayrollRecord[],
  cleanupPeriodTag?: string
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };
  if (records.length === 0) return { success: true, count: 0, message: 'Danh sách bảng lương rỗng.' };

  try {
    const dedupMap = new Map<string, any>();
    records.forEach((r) => {
      const recId = String(r.id || `${r.workerCode}_${r.periodCode}`);
      dedupMap.set(recId, {
        id: recId,
        period_type: String(r.periodType || 'MONTH'),
        period_code: String(r.periodCode || '09/2026'),
        worker_type: String(r.workerType || 'PERMANENT'),
        worker_id: String(r.workerId),
        worker_code: String(r.workerCode),
        worker_name: String(r.workerName),
        department_or_project: String(r.departmentOrProject || ''),
        standard_work_days: Number(r.standardWorkDays || 26),
        actual_work_days: Number(r.actualWorkDays || 0),
        base_salary_or_rate: Number(r.baseSalaryOrRate || 0),
        salary_by_days: Number(r.salaryByDays || 0),
        overtime_hours: Number(r.overtimeHours || 0),
        overtime_pay: Number(r.overtimePay || 0),
        allowances: Number(r.allowances || 0),
        bonuses: Number(r.bonuses || 0),
        total_income: Number(r.totalIncome || 0),
        insurance_deduction: Number(r.insuranceDeduction || 0),
        tax_deduction: Number(r.taxDeduction || 0),
        advance_payment: Number(r.advancePayment || 0),
        total_deductions: Number(r.totalDeductions || 0),
        net_salary: Number(r.netSalary || 0),
        payment_method: String(r.paymentMethod || 'BANK'),
        bank_account: String(r.bankAccount || ''),
        bank_name: String(r.bankName || ''),
        payment_status: String(r.paymentStatus || 'PENDING'),
        notes: String(r.notes || ''),
        payroll_data: r,
        updated_at: new Date().toISOString(),
      });
    });
    const payload = Array.from(dedupMap.values());

    let { error } = await client.from('payroll_records').upsert(payload, { onConflict: 'id' });
    if (error) {
      const minimalPayload = payload.map((p) => ({
        id: p.id,
        period_type: p.period_type,
        period_code: p.period_code,
        worker_type: p.worker_type,
        worker_id: p.worker_id,
        worker_code: p.worker_code,
        worker_name: p.worker_name,
        net_salary: p.net_salary,
        payroll_data: p.payroll_data,
        updated_at: p.updated_at,
      }));
      const retry = await client.from('payroll_records').upsert(minimalPayload, { onConflict: 'id' });
      error = retry.error;
    }
    if (error) {
      console.error('Sync payroll_records failed:', error);
      return { success: false, count: 0, message: error.message, error: error.message };
    }

    // Dọn dẹp các dòng kỳ lương Tổ Đội cũ đã bị xóa/bỏ tick trong cùng kỳ tháng để Database luôn khớp 100%
    if (cleanupPeriodTag) {
      try {
        const { data: existingTeamRows } = await client
          .from('payroll_records')
          .select('id')
          .eq('worker_type', 'TEAM')
          .or(`id.like.PR-TEAMKL-${cleanupPeriodTag}-%,id.like.PR-SEA-${cleanupPeriodTag}-%`);
        if (Array.isArray(existingTeamRows) && existingTeamRows.length > 0) {
          const staleIds = existingTeamRows
            .map((row: any) => String(row.id))
            .filter((id) => !dedupMap.has(id));
          if (staleIds.length > 0) {
            await client.from('payroll_records').delete().in('id', staleIds);
          }
        }
      } catch {
        // Bỏ qua lỗi dọn dẹp phụ nếu có
      }
    }

    return { success: true, count: payload.length, message: `Đã lưu ${payload.length} dòng bảng lương lên Supabase.` };
  } catch (e: any) {
    return { success: false, count: 0, message: e.message || String(e), error: e.message };
  }
};

/**
 * Tải danh sách Bản Lương từ Supabase (Sheet: payroll_records)
 */
export const loadPayrollRecordsFromSupabase = async (
  periodCode?: string
): Promise<PayrollRecord[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    let query = client.from('payroll_records').select('*');
    if (periodCode) {
      query = query.eq('period_code', periodCode);
    }
    const { data, error } = await query;
    if (error || !data || data.length === 0) return null;

    return data.map((d: any) => ({
      id: d.id,
      periodType: d.period_type || 'MONTH',
      periodCode: d.period_code,
      workerType: d.worker_type || 'PERMANENT',
      workerId: d.worker_id,
      workerCode: d.worker_code,
      workerName: d.worker_name,
      departmentOrProject: d.department_or_project || '',
      standardWorkDays: Number(d.standard_work_days || 26),
      actualWorkDays: Number(d.actual_work_days || 0),
      baseSalaryOrRate: Number(d.base_salary_or_rate || 0),
      salaryByDays: Number(d.salary_by_days || 0),
      overtimeHours: Number(d.overtime_hours || 0),
      overtimePay: Number(d.overtime_pay || 0),
      allowances: Number(d.allowances || 0),
      bonuses: Number(d.bonuses || 0),
      totalIncome: Number(d.total_income || 0),
      insuranceDeduction: Number(d.insurance_deduction || 0),
      taxDeduction: Number(d.tax_deduction || 0),
      advancePayment: Number(d.advance_payment || 0),
      totalDeductions: Number(d.total_deductions || 0),
      netSalary: Number(d.net_salary || 0),
      paymentMethod: d.payment_method || 'BANK',
      bankAccount: d.bank_account || '',
      bankName: d.bank_name || '',
      paymentStatus: d.payment_status || 'PENDING',
      notes: d.notes || '',
      payrollData: d.payroll_data,
    }));
  } catch {
    return null;
  }
};
export const fetchPayrollRecordsFromSupabase = loadPayrollRecordsFromSupabase;

/**
 * Đồng bộ danh sách Bản Chấm Công lên Supabase (Sheet: attendance_records)
 */
export const syncAttendanceRecordsToSupabase = async (
  records: AttendanceRecord[]
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };
  if (records.length === 0) return { success: true, count: 0, message: 'Danh sách chấm công rỗng.' };

  try {
    // Đọc bản đang có trên Cloud (kèm chi tiết từng ngày) để GỘP theo từng ngày thay vì ghi đè.
    // Trước đây hàm này ghi thẳng bản của máy đang bấm lên Cloud -> máy nào có bản cũ (thiếu vài ngày)
    // bấm "Đẩy dữ liệu hiện tại lên Supabase" là làm mất các ngày máy khác vừa chấm.
    const existingAttMap = new Map<string, string>();
    const existingAttRowByKey = new Map<string, any>();
    const exAtt = await fetchAllRowsStrict(
      client,
      'attendance_records',
      'id, worker_code, month, year, attendance_data, total_work_days, total_ot_hours, updated_at'
    ).catch((err: any) => {
      throw new Error(`Không đọc được chấm công hiện có trên Cloud nên chưa ghi (${err?.message || err}).`);
    });
    exAtt.forEach((r: any) => {
      if (r.worker_code && r.year && r.month) {
        const k = `${String(r.worker_code).trim()}_${Number(r.year)}_${Number(r.month)}`;
        if (!existingAttMap.has(k)) {
          existingAttMap.set(k, String(r.id));
          existingAttRowByKey.set(k, r);
        }
      }
    });

    const payload = records.map((r) => {
      const workerCode = String(r.workerCode || '').trim();
      const mNum = Number(r.month);
      const yNum = Number(r.year);
      const mapKey = `${workerCode}_${yNum}_${mNum}`;
      const canonicalId = existingAttMap.get(mapKey) || String(r.id);
      const cloudRow = existingAttRowByKey.get(mapKey);
      let attendanceData: any = r.attendanceData || {};
      let totalWorkDays = Number(r.totalWorkDays || 0);
      let totalOtHours = Number(r.totalOtHours || 0);
      if (cloudRow && isValidDailyAttendanceMap(cloudRow.attendance_data)) {
        const merged = mergeDailyAttendanceRecordsSafe(
          {
            days: cloudRow.attendance_data,
            totalWorkDays: Number(cloudRow.total_work_days || 0),
            totalOtHours: Number(cloudRow.total_ot_hours || 0),
            lastSubmittedAt: cloudRow.updated_at,
          },
          { days: attendanceData, totalWorkDays, totalOtHours },
          { isTargetSaveMonth: false, preferLocalOnTie: false }
        ).record;
        attendanceData = merged?.days || attendanceData;
        totalWorkDays = Number(merged?.totalWorkDays ?? totalWorkDays);
        totalOtHours = Number(merged?.totalOtHours ?? totalOtHours);
      }
      return {
        id: canonicalId,
        worker_type: String(r.workerType || 'PERMANENT'),
        worker_code: workerCode,
        worker_name: String(r.workerName),
        project_code: String(r.projectCode || ''),
        month: mNum,
        year: yNum,
        period_key: String(r.periodKey || `${mNum < 10 ? '0' + mNum : mNum}/${yNum}`),
        total_work_days: totalWorkDays,
        total_ot_hours: totalOtHours,
        attendance_data: attendanceData,
        updated_at: new Date().toISOString(),
      };
    });

    let { error } = await client.from('attendance_records').upsert(payload, { onConflict: 'id' });
    if (error) {
      const retry = await client
        .from('attendance_records')
        .upsert(payload, { onConflict: 'worker_code,month,year,period_key' });
      error = retry.error;
    }
    if (error) {
      console.error('Sync attendance_records failed:', error);
      return { success: false, count: 0, message: error.message, error: error.message };
    }
    return { success: true, count: payload.length, message: `Đã lưu ${payload.length} bản ghi chấm công lên Supabase.` };
  } catch (e: any) {
    return { success: false, count: 0, message: e.message || String(e), error: e.message };
  }
};

/**
 * Tải danh sách Bản Chấm Công từ Supabase (Sheet: attendance_records)
 */
export const loadAttendanceRecordsFromSupabase = async (
  month?: number,
  year?: number
): Promise<AttendanceRecord[] | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    let query = client.from('attendance_records').select('*');
    if (month && year) {
      query = query.eq('month', month).eq('year', year);
    }
    const { data, error } = await query;
    if (error || !data || data.length === 0) return null;

    return data.map((d: any) => ({
      id: d.id,
      workerType: d.worker_type || 'PERMANENT',
      workerCode: d.worker_code,
      workerName: d.worker_name,
      projectCode: d.project_code || '',
      month: Number(d.month),
      year: Number(d.year),
      periodKey: d.period_key,
      totalWorkDays: Number(d.total_work_days || 0),
      totalOtHours: Number(d.total_ot_hours || 0),
      attendanceData: d.attendance_data,
    }));
  } catch {
    return null;
  }
};
export const fetchAttendanceRecordsFromSupabase = loadAttendanceRecordsFromSupabase;

/**
 * Thực hiện đồng bộ toàn bộ (Cấu hình + 3 nhóm nhân viên + Dự án + Tạm ứng + Bảng lương + Chấm công) song song tốc độ cao
 */
export const syncAllDataToSupabase = async (
  config: CompanyConfig,
  employees: Employee[],
  seasonalWorkers: SeasonalWorker[],
  teamWorkers?: TeamWorker[],
  projects?: Project[],
  salaryAdvances?: SalaryAdvance[],
  payrollRecords?: PayrollRecord[],
  attendanceRecords?: AttendanceRecord[]
): Promise<FullSyncResult> => {
  const emptySyncRes: { success: boolean; count: number; message: string; error?: string } = {
    success: true,
    count: 0,
    message: '',
  };
  const [cfgRes, empRes, seaRes, teamRes, projRes, advRes, payRes, attRes] = await Promise.all([
    syncCompanyConfigToSupabase(config),
    syncEmployeesToSupabase(employees, config.periodCode),
    syncSeasonalWorkersToSupabase(seasonalWorkers, config.periodCode),
    teamWorkers !== undefined
      ? syncTeamWorkersToSupabase(teamWorkers, config.periodCode)
      : Promise.resolve(emptySyncRes),
    projects !== undefined
      ? syncProjectsToSupabase(projects)
      : Promise.resolve(emptySyncRes),
    salaryAdvances !== undefined
      ? syncSalaryAdvancesToSupabase(salaryAdvances, config.periodCode)
      : Promise.resolve(emptySyncRes),
    payrollRecords && payrollRecords.length > 0
      ? syncPayrollRecordsToSupabase(payrollRecords)
      : Promise.resolve(emptySyncRes),
    attendanceRecords && attendanceRecords.length > 0
      ? syncAttendanceRecordsToSupabase(attendanceRecords)
      : Promise.resolve(emptySyncRes),
  ]);

  const allSuccess = cfgRes.success && empRes.success && seaRes.success && advRes.success;

  if (allSuccess) {
    localStorage.setItem('supabase_last_synced_at', new Date().toISOString());
    notifyCloudSyncInstant(['all'], false);
  }

  return {
    success: allSuccess,
    timestamp: new Date().toLocaleTimeString('vi-VN'),
    companyConfig: { ok: cfgRes.success, message: cfgRes.message, error: cfgRes.error },
    employees: { ok: empRes.success, count: empRes.count, message: empRes.message, error: empRes.error },
    seasonalWorkers: { ok: seaRes.success, count: seaRes.count, message: seaRes.message, error: seaRes.error },
    teamWorkers: { ok: teamRes.success, count: teamRes.count, message: teamRes.message, error: teamRes.error },
    projects: { ok: projRes.success, count: projRes.count, message: projRes.message, error: projRes.error },
    payrollRecords: { ok: payRes.success, count: payRes.count, message: payRes.message, error: payRes.error },
    salaryAdvances: { ok: advRes.success, count: advRes.count, message: advRes.message, error: advRes.error },
    attendanceRecords: { ok: attRes.success, count: attRes.count, message: attRes.message, error: attRes.error },
  };
};

/**
 * Lấy thời gian đồng bộ thành công gần nhất
 */
export const getLastSyncedTime = (): string | null => {
  const ts = localStorage.getItem('supabase_last_synced_at');
  if (!ts) return null;
  try {
    const d = new Date(ts);
    return `${d.toLocaleTimeString('vi-VN')} ngày ${d.toLocaleDateString('vi-VN')}`;
  } catch {
    return null;
  }
};

const singleWorkerSyncLocks = new Map<string, Promise<any>>();

/**
 * Đồng bộ ngay lập tức 1 công nhân thời vụ lên Supabase (tuần tự hóa theo mã thợ để không bao giờ bị race condition khi chấm công liên tiếp)
 */
export const SEASONAL_WORKER_NOT_ON_CLOUD = 'SEASONAL_WORKER_NOT_ON_CLOUD';

export const syncSingleSeasonalWorkerToSupabase = async (
  worker: SeasonalWorker,
  periodCode?: string
): Promise<{ success: boolean; message: string; error?: string; mergedWorker?: SeasonalWorker }> => {
  const lockKey = String(worker.code || worker.id || 'DEFAULT').trim();
  const prevLock = singleWorkerSyncLocks.get(lockKey) || Promise.resolve();
  const nextPromise = prevLock
    .catch(() => {})
    .then(() => executeSyncSingleSeasonalWorkerToSupabase(worker, periodCode));
  singleWorkerSyncLocks.set(lockKey, nextPromise);
  return nextPromise;
};

const executeSyncSingleSeasonalWorkerToSupabase = async (
  worker: SeasonalWorker,
  periodCode?: string
): Promise<{ success: boolean; message: string; error?: string; mergedWorker?: SeasonalWorker }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase Client.' };

  try {
    const workerCode = String(worker.code || worker.id).trim();
    let existingRowId: string | null = null;
    let lookupFailed = false;
    let existingWorkerData: SeasonalWorker | null = null;
    const existingWorkerAttMap = new Map<string, string>();
    let existingWorkerAttRows: any[] = [];

    // 1. Tìm bản ghi hiện có trong bảng seasonal_workers + attendance_records (chạy song song 1 lượt để không bao giờ mất ngày từ bảng còn lại!)
    try {
      const [codeRes, idRes, attRes] = await Promise.all([
        client
          .from('seasonal_workers')
          .select('id, code, worker_data')
          .eq('code', workerCode)
          .limit(1),
        worker.id && String(worker.id) !== workerCode
          ? client
              .from('seasonal_workers')
              .select('id, code, worker_data')
              .eq('id', String(worker.id))
              .limit(1)
          : Promise.resolve({ data: null }),
        worker.payrollCycleType !== 'TEAM'
          ? client
              .from('attendance_records')
              .select('id, month, year, total_work_days, total_ot_hours, attendance_data, updated_at, worker_type')
              .eq('worker_code', workerCode)
          : Promise.resolve({ data: null }),
      ]);

      if ((codeRes as any).error || (idRes as any).error) {
        lookupFailed = true;
      }
      const codeMatches = codeRes.data;
      const idMatches = idRes.data;

      // THỢ MẪU có sẵn trong app (12 người PNC-TV01..TV12) trùng mã / ID với người thật trên Cloud
      // -> không ghi gì, tránh đè đơn giá, số tài khoản... của người thật. Phải chặn TRƯỚC bước xóa dòng trùng ID bên dưới.
      if (isDefaultMockSeasonalIdentity(worker.code, worker.fullName, worker.project)) {
        const sampleName = normalizeEmpName(worker.fullName);
        const belongsToRealPerson = [...(codeMatches || []), ...(idMatches || [])].some(
          (row: any) => normalizeEmpName(row?.worker_data?.fullName || row?.name || '') !== sampleName
        );
        if (belongsToRealPerson) {
          const msg = 'Dữ liệu thật chưa tải xong nên chưa lưu. Hãy tải lại trang rồi chấm công lại.';
          return { success: false, message: msg, error: msg };
        }
      }

      if (codeMatches && codeMatches.length > 0) {
        existingRowId = String(codeMatches[0].id);
        existingWorkerData = (codeMatches[0].worker_data as SeasonalWorker) || null;
      }

      if (idMatches && idMatches.length > 0) {
        const matchedRowId = String(idMatches[0].id);
        if (existingRowId && existingRowId !== matchedRowId) {
          await client.from('seasonal_workers').delete().eq('id', matchedRowId);
        } else if (!existingRowId) {
          existingRowId = matchedRowId;
          existingWorkerData = (idMatches[0].worker_data as SeasonalWorker) || null;
        }
      }

      if (Array.isArray(attRes.data)) {
        existingWorkerAttRows = attRes.data.filter(
          (r: any) => !r.worker_type || r.worker_type === 'SEASONAL'
        );
        existingWorkerAttRows.forEach((r: any) => {
          if (r?.id && r?.year && r?.month) {
            const k = `${Number(r.year)}_${Number(r.month)}`;
            if (!existingWorkerAttMap.has(k)) {
              existingWorkerAttMap.set(k, String(r.id));
            }
          }
        });
      }
    } catch (lookupErr) {
      console.warn('[Supabase Sync] Lookup worker error:', lookupErr);
      lookupFailed = true;
    }

    // KHÔNG BAO GIỜ TỰ TẠO LẠI CÔNG NHÂN: lưu 1 người (tự lưu sau khi sửa, chấm công từ điện thoại)
    // chỉ được CẬP NHẬT dòng đang có trên Cloud. Không tìm thấy dòng (đã bị xóa) hoặc không kiểm tra được
    // -> không ghi gì cả. Thêm công nhân mới chỉ đi qua nút "Lưu Data".
    if (lookupFailed) {
      return {
        success: false,
        message: 'Không kiểm tra được công nhân trên Supabase Cloud, chưa ghi.',
        error: 'Không kiểm tra được công nhân trên Supabase Cloud, chưa ghi.',
      };
    }
    if (!existingRowId) {
      return {
        success: false,
        message: `Công nhân ${workerCode} không còn trên Supabase Cloud (đã bị xóa) nên không ghi lại.`,
        error: SEASONAL_WORKER_NOT_ON_CLOUD,
      };
    }

    // Chấm công từ link khi điện thoại chưa tải xong hồ sơ: bản gửi lên chỉ có tên trên link và các ngày vừa chấm.
    // -> lấy nguyên hồ sơ trên Cloud (đơn giá, tài khoản, kỳ lương, tiền ứng...) rồi chỉ thêm các ngày đó vào.
    const isLinkOnlyPayload = Boolean((worker as any).__isUrlFallback) && Boolean(existingWorkerData);
    if (isLinkOnlyPayload && existingWorkerData) {
      worker = {
        ...existingWorkerData,
        code: workerCode,
        monthlyAttendance: {
          ...(existingWorkerData.monthlyAttendance || {}),
          ...(worker.monthlyAttendance || {}),
        },
      };
      delete (worker as any).__isUrlFallback;
    }
    if (existingWorkerData) delete (existingWorkerData as any).__isUrlFallback;

    const canonicalId = existingRowId || worker.id || workerCode;
    const samePerson =
      existingWorkerData &&
      normalizeEmpName(existingWorkerData.fullName) === normalizeEmpName(worker.fullName);
    // Chu kỳ lương: nếu trên Cloud vừa được đổi SAU lần đổi trên máy này thì giữ chu kỳ trên Cloud (không ghi đè chu kỳ cũ)
    if (samePerson && existingWorkerData) {
      worker = applyNewerCloudCycle(worker, existingWorkerData);
    }

    // Hợp nhất dữ liệu chấm công AN TOÀN THEO TỪNG NGÀY cho TOÀN BỘ các tháng (từ seasonal_workers + attendance_records + bản đang lưu):
    const targetMonthKey = parsePeriodCodeToMonthKey(periodCode);
    const cleanedExisting =
      samePerson && existingWorkerData
        ? materializeSeasonalMonthlyAttendance(existingWorkerData)
        : undefined;
    const cleanedLocal = materializeSeasonalMonthlyAttendance(worker);
    const mergedMonthlyAttendance: Record<string, any> = {
      ...(cleanedExisting?.monthlyAttendance || {}),
    };
    if (worker.payrollCycleType !== 'TEAM') {
      existingWorkerAttRows.forEach((att) => {
        if (isPhantomAutoSeasonalRecord(att) || !isValidDailyAttendanceMap(att.attendance_data)) return;
        const mNum = Number(att.month);
        const yNum = Number(att.year);
        const mKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
        const attAsRec = {
          monthKey: mKey,
          month: mNum,
          year: yNum,
          totalWorkDays: Number(att.total_work_days || 0),
          totalOtHours: Number(att.total_ot_hours || 0),
          days: att.attendance_data,
          lastSubmittedAt: att.updated_at,
          submittedBy: 'WORKER',
        };
        mergedMonthlyAttendance[mKey] = mergeDailyAttendanceRecordsSafe(
          mergedMonthlyAttendance[mKey],
          attAsRec,
          { isTargetSaveMonth: false, preferLocalOnTie: false }
        ).record;
      });
    }

    let didDayLevelMerge = false;
    Object.entries(cleanedLocal.monthlyAttendance || {}).forEach(([mKey, newRec]) => {
      if (!newRec) return;
      const oldRec = mergedMonthlyAttendance[mKey];
      const rawNewRec = (worker.monthlyAttendance?.[mKey] || newRec) as any;
      const isTargetSaveMonth = Boolean(targetMonthKey && mKey === targetMonthKey);
      const mergeRes = mergeDailyAttendanceRecordsSafe(oldRec, rawNewRec, {
        isTargetSaveMonth,
        preferLocalOnTie: true,
        defaultSubmittedBy: rawNewRec?.submittedBy || 'MANUAL_USER',
      });
      mergedMonthlyAttendance[mKey] = mergeRes.record;
      if (mergeRes.didMerge) {
        didDayLevelMerge = true;
      }
    });

    const mergedPeriodRecords: Record<string, any> = archiveTeamVouchersInPeriodRecords(
      {
        ...archiveTeamVouchersInPeriodRecords(cleanedExisting?.periodRecords, cleanedExisting),
        ...archiveTeamVouchersInPeriodRecords(cleanedLocal.periodRecords, cleanedLocal),
      },
      worker
    );
    const effectiveDailyRate =
      worker.payrollCycleType === 'TEAM'
        ? 0
        : Number(worker.dailyRate || existingWorkerData?.dailyRate || 0);
    Object.keys(mergedPeriodRecords).forEach((k) => {
      const r = mergedPeriodRecords[k];
      if (!r) return;
      const isTeamRec =
        isTeamPeriodKey(k) ||
        r.cycleType === 'TEAM' ||
        (worker.payrollCycleType === 'TEAM' && k.endsWith('_MONTH'));
      if (isTeamRec && Array.isArray(r.teamVouchers)) {
        const vouchers = r.teamVouchers;
        const hasV = vouchers.length > 0;
        const sSal = vouchers.reduce((s: number, v: any) => s + Math.max(0, Number(v?.salaryByDays || 0)), 0);
        const sBon = vouchers.reduce((s: number, v: any) => s + Math.max(0, Number(v?.otherBonus || 0)), 0);
        const sAdv = vouchers.reduce((s: number, v: any) => s + Math.max(0, Number(v?.advancePayment || 0)), 0);
        const totInc = sSal + sBon;
        const tax = !(r.hasTaxCommitment ?? true) && totInc >= 2000000 ? Math.round(totInc * 0.1) : 0;
        const totDed = tax + sAdv;
        const latestV = hasV ? vouchers[vouchers.length - 1] : undefined;
        mergedPeriodRecords[k] = {
          ...r,
          cycleType: 'TEAM',
          isRecorded: hasV,
          project: latestV?.project || r.project,
          paymentDate: latestV?.paymentDate || r.paymentDate,
          dailyRate: 0,
          actualWorkDays: hasV ? 1 : 0,
          salaryByDays: sSal,
          overtimePay: 0,
          otherBonus: sBon,
          totalIncome: totInc,
          personalIncomeTax: tax,
          advancePayment: sAdv,
          totalDeductions: totDed,
          netSalary: Math.max(0, totInc - totDed),
          teamVouchers: vouchers,
        };
        return;
      }
      if (isTeamRec) {
        const legacySal =
          r.salaryByDays !== undefined && r.salaryByDays > 0
            ? Number(r.salaryByDays)
            : Number(r.dailyRate || 0);
        const workDays =
          legacySal > 0 && (Number(r.actualWorkDays || 0) > 0 || r.isRecorded) ? 1 : 0;
        const sByDays = workDays > 0 ? Math.round(legacySal) : 0;
        const totInc =
          sByDays +
          Number(r.mealAllowance || 0) +
          Number(r.travelSafetyAllowance || 0) +
          Number(r.otherBonus || 0);
        const tax = !(r.hasTaxCommitment ?? true) && totInc >= 2000000 ? Math.round(totInc * 0.1) : 0;
        const totDed = tax + Number(r.advancePayment || 0);
        mergedPeriodRecords[k] = {
          ...r,
          cycleType: 'TEAM',
          dailyRate: 0,
          actualWorkDays: workDays,
          salaryByDays: sByDays,
          overtimeHours: 0,
          overtimePay: 0,
          totalIncome: totInc,
          personalIncomeTax: tax,
          totalDeductions: totDed,
          netSalary: Math.max(0, totInc - totDed),
        };
        return;
      }
      const recRate =
        effectiveDailyRate > 0 ? effectiveDailyRate : Number(r.dailyRate || 0);
      const workDays = Number(r.actualWorkDays || 0);
      const sByDays = workDays > 0 ? Math.round(recRate * workDays) : 0;
      const otPay = Math.round((recRate / 8) * Number(r.overtimeHours || 0) * 1.5);
      const totInc =
        sByDays +
        otPay +
        Number(r.mealAllowance || 0) +
        Number(r.travelSafetyAllowance || 0) +
        Number(r.otherBonus || 0);
      const tax = !(r.hasTaxCommitment ?? true) && totInc >= 2000000 ? Math.round(totInc * 0.1) : 0;
      const totDed = tax + Number(r.advancePayment || 0);
      mergedPeriodRecords[k] = {
        ...r,
        dailyRate: recRate,
        actualWorkDays: workDays,
        salaryByDays: sByDays,
        overtimePay: otPay,
        totalIncome: totInc,
        personalIncomeTax: tax,
        totalDeductions: totDed,
        netSalary: Math.max(0, totInc - totDed),
      };
    });

    const sortOrder = typeof worker.sortOrder === 'number'
      ? worker.sortOrder
      : (typeof existingWorkerData?.sortOrder === 'number' ? existingWorkerData.sortOrder : 99);

    const hasExplicitBankEdit = Boolean((worker as any).bankUpdatedAt);
    const effectiveBankAccount = hasExplicitBankEdit
      ? String(worker.bankAccount || '').trim()
      : String(worker.bankAccount || existingWorkerData?.bankAccount || '').trim();
    const effectiveBankName = hasExplicitBankEdit
      ? String(worker.bankName || '').trim()
      : String(worker.bankName || existingWorkerData?.bankName || 'Vietcombank').trim();
    const effectivePaymentMethod = hasExplicitBankEdit
      ? (worker.paymentMethod || 'BANK')
      : (worker.paymentMethod || existingWorkerData?.paymentMethod || 'BANK');

    const isPlaceholderPayload =
      Boolean((worker as any).__isUrlFallback) ||
      (worker.payrollCycleType !== 'TEAM' &&
        Number(worker.dailyRate || 0) === 0 &&
        Number(existingWorkerData?.dailyRate || 0) > 0);

    const hasAnyAttendanceDays = Object.values(mergedMonthlyAttendance).some(
      (mRec: any) =>
        mRec &&
        (isValidDailyAttendanceMap(mRec.days) ||
          Number(mRec.totalWorkDays || 0) > 0 ||
          Number(mRec.totalOtHours || 0) > 0)
    );
    const nowSaveTs = Date.now();
    const nowSaveIso = new Date(nowSaveTs).toISOString();

    let mergedWorker = materializeSeasonalMonthlyAttendance(
      {
        ...(isPlaceholderPayload
          ? { ...worker, ...(existingWorkerData || {}) }
          : { ...(existingWorkerData || {}), ...worker }),
        id: String(canonicalId),
        code: workerCode,
        fullName: existingWorkerData?.fullName || worker.fullName || 'Công nhân',
        trade: isPlaceholderPayload
          ? existingWorkerData?.trade || worker.trade || ''
          : worker.trade || existingWorkerData?.trade || '',
        project: worker.project || existingWorkerData?.project || '',
        teamName: isPlaceholderPayload
          ? existingWorkerData?.teamName || worker.teamName || ''
          : worker.teamName || existingWorkerData?.teamName || '',
        phone: isPlaceholderPayload
          ? String(existingWorkerData?.phone || '')
          : String(worker.phone || existingWorkerData?.phone || ''),
        idCard: isPlaceholderPayload
          ? String(existingWorkerData?.idCard || '')
          : String(worker.idCard || existingWorkerData?.idCard || ''),
        mealAllowance: isPlaceholderPayload
          ? Number(existingWorkerData?.mealAllowance || 0)
          : Number(worker.mealAllowance ?? existingWorkerData?.mealAllowance ?? 0),
        travelSafetyAllowance: isPlaceholderPayload
          ? Number(existingWorkerData?.travelSafetyAllowance || 0)
          : Number(worker.travelSafetyAllowance ?? existingWorkerData?.travelSafetyAllowance ?? 0),
        otherBonus: isPlaceholderPayload
          ? Number(existingWorkerData?.otherBonus || 0)
          : Number(worker.otherBonus ?? existingWorkerData?.otherBonus ?? 0),
        advancePayment: isPlaceholderPayload
          ? Number(existingWorkerData?.advancePayment || 0)
          : Number(worker.advancePayment ?? existingWorkerData?.advancePayment ?? 0),
        hasTaxCommitment:
          existingWorkerData?.hasTaxCommitment ?? worker.hasTaxCommitment ?? true,
        bankAccount: effectiveBankAccount,
        bankName: effectiveBankName,
        paymentMethod: effectivePaymentMethod,
        dailyRate:
          worker.payrollCycleType === 'TEAM'
            ? 0
            : effectiveDailyRate > 0
            ? effectiveDailyRate
            : Number(worker.dailyRate || 0),
        actualWorkDays:
          worker.actualWorkDays !== undefined
            ? Number(worker.actualWorkDays || 0)
            : Number(existingWorkerData?.actualWorkDays || 0),
        overtimeHours:
          worker.overtimeHours !== undefined
            ? Number(worker.overtimeHours || 0)
            : Number(existingWorkerData?.overtimeHours || 0),
        selectedForAttendance:
          hasAnyAttendanceDays ||
          Number(worker.actualWorkDays || 0) > 0 ||
          Number(worker.overtimeHours || 0) > 0 ||
          Boolean(worker.selectedForAttendance),
        updatedAt: nowSaveTs,
        sortOrder,
        monthlyAttendance: mergedMonthlyAttendance,
        periodRecords: mergedPeriodRecords,
      },
      periodCode
    );

    if ((didDayLevelMerge || isLinkOnlyPayload) && mergedWorker.payrollCycleType !== 'TEAM') {
      const pMatch = String(periodCode || '').match(/^(\d{1,2})\/(\d{4})$/);
      const activeM = pMatch ? Number(pMatch[1]) : Number(mergedWorker.attendanceMonth || 11);
      const activeY = pMatch ? Number(pMatch[2]) : Number(mergedWorker.attendanceYear || 2026);
      mergedWorker = syncSeasonalWorkerForMonth(mergedWorker, activeM, activeY);
    }

    const payload = {
      id: String(canonicalId),
      code: String(workerCode),
      name: String(mergedWorker.fullName || 'Công nhân'),
      trade: String(mergedWorker.trade || ''),
      skill_level: String(mergedWorker.skillLevel || ''),
      project: String(mergedWorker.project || ''),
      team_name: String(mergedWorker.teamName || ''),
      phone: String(mergedWorker.phone || ''),
      id_card: String(mergedWorker.idCard || ''),
      bank_account: String(mergedWorker.bankAccount || ''),
      bank_name: String(mergedWorker.bankName || ''),
      daily_rate: Number(mergedWorker.dailyRate || 0),
      actual_work_days: Number(mergedWorker.actualWorkDays || 0),
      overtime_hours: Number(mergedWorker.overtimeHours || 0),
      overtime_pay: Number(mergedWorker.overtimePay || 0),
      meal_allowance: Number(mergedWorker.mealAllowance || 0),
      travel_safety_allowance: Number(mergedWorker.travelSafetyAllowance || 0),
      other_bonus: Number(mergedWorker.otherBonus || 0),
      total_income: Number(mergedWorker.totalIncome || 0),
      advance_payment: Number(mergedWorker.advancePayment || 0),
      personal_income_tax: Number(mergedWorker.personalIncomeTax || 0),
      total_deductions: Number(mergedWorker.totalDeductions || 0),
      payment_method: String(mergedWorker.paymentMethod || 'BANK'),
      payroll_cycle_type: String(mergedWorker.payrollCycleType || '1_WEEK'),
      status: String(mergedWorker.status || 'ACTIVE'),
      net_salary: Number(mergedWorker.netSalary || 0),
      period_code: String(periodCode || getCurrentPeriodCodeFallback()),
      sort_order: sortOrder,
      worker_data: mergedWorker,
      updated_at: nowSaveIso,
    };

    const minimalPayload = {
      id: String(canonicalId),
      code: String(workerCode),
      name: String(mergedWorker.fullName || 'Công nhân'),
      trade: String(mergedWorker.trade || ''),
      project: String(mergedWorker.project || ''),
      bank_account: String(mergedWorker.bankAccount || ''),
      bank_name: String(mergedWorker.bankName || ''),
      daily_rate: Number(mergedWorker.dailyRate || 0),
      worker_data: mergedWorker,
      updated_at: nowSaveIso,
    };

    const ultraMinimalPayload = {
      id: String(canonicalId),
      code: String(workerCode),
      name: String(mergedWorker.fullName || 'Công nhân'),
      worker_data: mergedWorker,
      updated_at: nowSaveIso,
    };

    let workerWriteOk = false;
    let lastWorkerErr: any = null;

    const checkSingleWrite = (res: { data?: any; error: any }) => {
      if (res.error) return { error: res.error };
      if (Array.isArray(res.data) && res.data.length === 0) {
        return { error: { message: 'Supabase không ghi nhận dòng nào ở bảng seasonal_workers (kiểm tra RLS Policy).' } };
      }
      return { error: null };
    };

    const attempts: Array<() => Promise<{ error: any }>> = [
      async () => checkSingleWrite(await client.from('seasonal_workers').upsert(payload, { onConflict: 'id' }).select('id')),
      async () => checkSingleWrite(await client.from('seasonal_workers').upsert(minimalPayload, { onConflict: 'id' }).select('id')),
      async () => checkSingleWrite(await client.from('seasonal_workers').upsert(ultraMinimalPayload, { onConflict: 'id' }).select('id')),
      async () => checkSingleWrite(await client.from('seasonal_workers').upsert(ultraMinimalPayload, { onConflict: 'code' }).select('id')),
      async () => {
        const res = await client
          .from('seasonal_workers')
          .update({ worker_data: mergedWorker, updated_at: nowSaveIso })
          .eq('code', workerCode)
          .select('id');
        if (res.error) return { error: res.error };
        if (!Array.isArray(res.data) || res.data.length === 0) {
          return { error: { message: `Không tìm thấy mã ${workerCode} để cập nhật trên Supabase.` } };
        }
        return { error: null };
      },
    ];

    // Ghi hồ sơ và ngày công CÙNG LÚC (2 bảng độc lập) để điện thoại mạng chậm đỡ phải chờ thêm 1 lượt
    const writeWorkerRow = async () => {
      for (const runAttempt of attempts) {
        const res = await runAttempt();
        if (!res.error) {
          workerWriteOk = true;
          break;
        }
        lastWorkerErr = res.error;
      }
    };
    const workerWritePromise = writeWorkerRow().catch((err) => {
      lastWorkerErr = err;
    });

    // 2. Đồng bộ chi tiết ngày công vào bảng attendance_records trên Supabase (tái sử dụng đúng ID cũ của công nhân này để UPDATE an toàn cho mọi tháng!)
    if (mergedWorker.monthlyAttendance && mergedWorker.payrollCycleType !== 'TEAM') {
      const attBatch: any[] = [];
      Object.entries(mergedWorker.monthlyAttendance).forEach(([mKey, mRec]: [string, any]) => {
        const my = extractMonthYearFromKeyOrRec(mKey, mRec);
        if (!mRec || !my) return;
        const hasValidDays = isValidDailyAttendanceMap(mRec.days);
        const isTargetMonth = Boolean(targetMonthKey && mKey === targetMonthKey);
        if (!hasValidDays && !isTargetMonth) return;
        const mStr = String(my.month).padStart(2, '0');
        const attId =
          existingWorkerAttMap.get(`${my.year}_${my.month}`) ||
          `ATT-SEA-${my.year}-${mStr}-${workerCode}`;
        attBatch.push({
          id: attId,
          worker_type: 'SEASONAL',
          worker_code: workerCode,
          worker_name: String(mergedWorker.fullName || 'Công nhân'),
          project_code: String(mergedWorker.project || ''),
          month: my.month,
          year: my.year,
          period_key: `${mStr}/${my.year}`,
          total_work_days: Number(mRec.totalWorkDays || 0),
          total_ot_hours: Number(mRec.totalOtHours || 0),
          attendance_data: hasValidDays ? mRec.days : {},
          updated_at: mRec.lastSubmittedAt || nowSaveIso,
        });
      });
      if (attBatch.length > 0) {
        await upsertAttendanceRecordsSafe(client, attBatch);
      }
    }

    await workerWritePromise;

    if (!workerWriteOk) {
      const errMsg = lastWorkerErr?.message || 'Không thể ghi dữ liệu chấm công lên Supabase.';
      console.error('[Supabase Sync] syncSingleSeasonalWorker failed:', errMsg);
      return { success: false, message: errMsg, error: errMsg };
    }

    try {
      localStorage.setItem('supabase_last_synced_at', nowSaveIso);
    } catch {}
    notifyCloudSyncInstant(['seasonal_workers'], true);
    return {
      success: true,
      message: 'Đã lưu công nhân thời vụ lên Supabase.',
      mergedWorker,
    };
  } catch (e: any) {
    console.error('[Supabase Sync] syncSingleSeasonalWorker exception:', e);
    return { success: false, message: e.message || String(e), error: e.message };
  }
};

/**
 * XÓA TRIỆT ĐỂ 1 công nhân thời vụ trên Supabase Database
 * Khắc phục hoàn toàn lỗi xóa nhưng F5 lại hiện lại!
 */
export const deleteSeasonalWorkerFromSupabase = async (
  id: string,
  code?: string
): Promise<{ success: boolean; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase Client.' };

  try {
    const strId = String(id).trim();
    const strCode = code ? String(code).trim() : '';

    const { error } = await client
      .from('seasonal_workers')
      .delete()
      .eq('id', strId);

    if (strCode) {
      await client
        .from('seasonal_workers')
        .delete()
        .eq('code', strCode);
    }

    const attCodes = Array.from(new Set([strId, strCode].filter(Boolean)));
    if (attCodes.length > 0) {
      await client
        .from('attendance_records')
        .delete()
        .in('worker_code', attCodes);
    }

    if (error) {
      console.error('deleteSeasonalWorker error:', error);
      return { success: false, message: error.message, error: error.message };
    }
    return { success: true, message: `Đã xóa thợ ID ${id} khỏi Supabase Cloud.` };
  } catch (e: any) {
    return { success: false, message: e.message || String(e), error: e.message };
  }
};

/**
 * XÓA TRIỆT ĐỂ nhiều công nhân thời vụ (hàng loạt) trên Supabase Database
 */
export const deleteBatchSeasonalWorkersFromSupabase = async (
  ids: string[],
  codes?: string[]
): Promise<{ success: boolean; count: number; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, count: 0, message: 'Chưa cấu hình Supabase Client.' };
  if (ids.length === 0 && (!codes || codes.length === 0)) {
    return { success: true, count: 0, message: 'Danh sách rỗng.' };
  }

  try {
    const stringIds = ids.map((id) => String(id).trim()).filter(Boolean);
    const stringCodes = (codes || []).map((c) => String(c).trim()).filter(Boolean);

    let error: any = null;
    if (stringIds.length > 0) {
      const res = await client
        .from('seasonal_workers')
        .delete()
        .in('id', stringIds);
      error = res.error;
    }

    if (stringCodes.length > 0) {
      await client
        .from('seasonal_workers')
        .delete()
        .in('code', stringCodes);
    }

    const attCodes = Array.from(new Set([...stringIds, ...stringCodes]));
    if (attCodes.length > 0) {
      await client
        .from('attendance_records')
        .delete()
        .in('worker_code', attCodes);
    }

    if (error) {
      console.error('deleteBatchSeasonalWorkers error:', error);
      return { success: false, count: 0, message: error.message, error: error.message };
    }
    return { success: true, count: stringIds.length, message: `Đã xóa ${stringIds.length} thợ trên Supabase.` };
  } catch (e: any) {
    return { success: false, count: 0, message: e.message || String(e), error: e.message };
  }
};

/**
 * XÓA TOÀN BỘ thợ thời vụ trên Supabase
 */
export const clearAllSeasonalWorkersFromSupabase = async (
  periodCode?: string
): Promise<{ success: boolean; message: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase Client.' };

  try {
    let query = client.from('seasonal_workers').delete();
    if (periodCode) {
      query = query.eq('period_code', periodCode);
    } else {
      query = query.neq('id', '___NEVER_MATCH___');
    }
    const { error } = await query;
    if (error) {
      console.error('clearAllSeasonalWorkers error:', error);
      return { success: false, message: error.message };
    }
    return { success: true, message: 'Đã xóa toàn bộ thợ trên Supabase.' };
  } catch (e: any) {
    return { success: false, message: e.message || String(e) };
  }
};

export const EMPLOYEE_NOT_ON_CLOUD = 'EMPLOYEE_NOT_ON_CLOUD';

/**
 * Đồng bộ ngay lập tức 1 nhân viên chính thức lên Supabase
 */
export const syncSingleEmployeeToSupabase = async (
  employee: Employee,
  periodCode?: string
): Promise<{ success: boolean; message: string; error?: string; mergedEmployee?: Employee }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase Client.' };

  try {
    const empCode = String(employee.code || employee.id).trim();
    let existingRowId: string | null = null;
    let empLookupFailed = false;
    let existingEmpData: Employee | null = null;
    const existingEmpAttMap = new Map<string, string>();
    let existingEmpAttRows: any[] = [];

    try {
      const [codeRes, idRes, attRes] = await Promise.all([
        client
          .from('employees')
          .select('id, code, employee_data')
          .eq('code', empCode)
          .limit(1),
        employee.id && String(employee.id) !== empCode
          ? client
              .from('employees')
              .select('id, code, employee_data')
              .eq('id', String(employee.id))
              .limit(1)
          : Promise.resolve({ data: null }),
        client
          .from('attendance_records')
          .select('id, month, year, total_work_days, total_ot_hours, attendance_data, updated_at, worker_type')
          .eq('worker_code', empCode),
      ]);
      if ((codeRes as any).error || (idRes as any).error) {
        empLookupFailed = true;
      }
      if (codeRes.data && codeRes.data.length > 0) {
        existingRowId = codeRes.data[0].id;
        existingEmpData = codeRes.data[0].employee_data as Employee;
      } else if (idRes.data && idRes.data.length > 0) {
        existingRowId = idRes.data[0].id;
        existingEmpData = idRes.data[0].employee_data as Employee;
      }
      if (Array.isArray(attRes.data)) {
        existingEmpAttRows = attRes.data.filter(
          (r: any) => !r.worker_type || r.worker_type === 'PERMANENT'
        );
        existingEmpAttRows.forEach((r: any) => {
          if (r?.id && r?.year && r?.month) {
            const k = `${Number(r.year)}_${Number(r.month)}`;
            if (!existingEmpAttMap.has(k)) {
              existingEmpAttMap.set(k, String(r.id));
            }
          }
        });
      }
    } catch {
      empLookupFailed = true;
    }

    // KHÔNG BAO GIỜ TỰ TẠO LẠI NHÂN VIÊN: lưu 1 người chỉ được CẬP NHẬT dòng đang có trên Cloud.
    if (empLookupFailed) {
      return {
        success: false,
        message: 'Không kiểm tra được nhân viên trên Supabase Cloud, chưa ghi.',
        error: 'Không kiểm tra được nhân viên trên Supabase Cloud, chưa ghi.',
      };
    }
    if (!existingRowId) {
      return {
        success: false,
        message: `Nhân viên ${empCode} không còn trên Supabase Cloud (đã bị xóa) nên không ghi lại.`,
        error: EMPLOYEE_NOT_ON_CLOUD,
      };
    }

    const canonicalId = existingRowId || String(employee.id || empCode);

    // Nếu có dòng khác trên Supabase đang giữ id hoặc code xung đột thì xóa dòng xung đột trước khi upsert
    try {
      if (employee.id && String(employee.id) !== String(canonicalId)) {
        await client.from('employees').delete().eq('id', String(employee.id));
      }
    } catch {}

    const cleanedExisting = existingEmpData
      ? sanitizeEmployeeMonthlyAttendance(existingEmpData)
      : undefined;
    const cleanedLocal = sanitizeEmployeeMonthlyAttendance(employee);
    const samePerson =
      cleanedExisting &&
      normalizeEmpName(cleanedExisting.fullName) === normalizeEmpName(cleanedLocal.fullName);

    const targetEmpMonthKey = parsePeriodCodeToMonthKey(periodCode);
    const mergedMonthly: Record<string, any> = samePerson
      ? { ...(cleanedExisting?.monthlyAttendance || {}) }
      : {};
    existingEmpAttRows.forEach((att) => {
      if (!isValidDailyAttendanceMap(att.attendance_data)) return;
      const mNum = Number(att.month);
      const yNum = Number(att.year);
      const mKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
      const attAsRec = {
        monthKey: mKey,
        month: mNum,
        year: yNum,
        totalWorkDays: Number(att.total_work_days || 0),
        totalOtHours: Number(att.total_ot_hours || 0),
        days: att.attendance_data,
        lastSubmittedAt: att.updated_at,
        submittedBy: 'WORKER',
      };
      mergedMonthly[mKey] = mergeDailyAttendanceRecordsSafe(mergedMonthly[mKey], attAsRec, {
        isTargetSaveMonth: false,
        preferLocalOnTie: false,
      }).record;
    });

    Object.entries(cleanedLocal.monthlyAttendance || {}).forEach(([mKey, rawLocalRec]: [string, any]) => {
      if (!rawLocalRec) return;
      const originalRaw = (employee.monthlyAttendance?.[mKey] || rawLocalRec) as any;
      const isTargetSaveMonth = Boolean(targetEmpMonthKey && mKey === targetEmpMonthKey);
      mergedMonthly[mKey] = mergeDailyAttendanceRecordsSafe(mergedMonthly[mKey], originalRaw, {
        isTargetSaveMonth,
        preferLocalOnTie: true,
        defaultSubmittedBy: originalRaw?.submittedBy || 'MANUAL_USER',
      }).record;
    });

    const mergedEmployee: Employee = sanitizeEmployeeMonthlyAttendance({
      ...(samePerson ? cleanedExisting || {} : {}),
      ...cleanedLocal,
      id: String(canonicalId),
      code: empCode,
      updatedAt: Date.now(),
      monthlyAttendance: mergedMonthly,
      periodRecords: samePerson
        ? {
            ...(cleanedExisting?.periodRecords || {}),
            ...(cleanedLocal.periodRecords || {}),
          }
        : cleanedLocal.periodRecords || {},
    });

    const payload = {
      id: String(canonicalId),
      code: empCode,
      name: String(mergedEmployee.fullName || 'Nhân viên'),
      title: String(mergedEmployee.title || ''),
      department: String(mergedEmployee.department || 'Phòng ban'),
      phone: String(mergedEmployee.phone || ''),
      email: String(mergedEmployee.email || ''),
      tax_code: String(mergedEmployee.taxCode || ''),
      id_card: String(mergedEmployee.idCard || ''),
      bank_account: String(mergedEmployee.bankAccount || ''),
      bank_name: String(mergedEmployee.bankName || ''),
      join_date: String(mergedEmployee.joinDate || ''),
      status: String(mergedEmployee.status || 'ACTIVE'),
      contract_type: String(mergedEmployee.contractType || ''),
      salary_type: String(mergedEmployee.salaryType || 'MONTHLY'),
      base_salary: Number(mergedEmployee.baseSalary || 0),
      insurance_salary: Number(mergedEmployee.insuranceSalary || 0),
      standard_work_days: Number(mergedEmployee.standardWorkDays || 26),
      actual_work_days: Number(mergedEmployee.actualWorkDays || 0),
      overtime_hours: Number(mergedEmployee.overtimeHours || 0),
      overtime_pay: Number(mergedEmployee.overtimePay || 0),
      responsibility_allowance: Number(mergedEmployee.responsibilityAllowance || 0),
      project_allowance: Number(mergedEmployee.projectAllowance || 0),
      meal_allowance: Number(mergedEmployee.mealAllowance || 0),
      phone_travel_allowance: Number(mergedEmployee.phoneTravelAllowance || 0),
      kpi_bonus: Number(mergedEmployee.kpiBonus || 0),
      total_income: Number(mergedEmployee.totalIncome || 0),
      advance_payment: Number(mergedEmployee.advancePayment || 0),
      total_insurance: Number(mergedEmployee.totalInsurance || 0),
      union_fee: 0,
      net_salary: Number(mergedEmployee.netSalary || 0),
      period_code: String(periodCode || getCurrentPeriodCodeFallback()),
      employee_data: mergedEmployee,
      updated_at: new Date().toISOString(),
    };

    let { error } = await client.from('employees').upsert(payload, {
      onConflict: 'id',
    });

    if (error) {
      const retry = await client.from('employees').upsert(payload, {
        onConflict: 'code',
      });
      error = retry.error;
    }

    if (error) {
      const minimalPayload = {
        id: payload.id,
        code: payload.code,
        name: payload.name,
        department: payload.department,
        bank_account: payload.bank_account,
        bank_name: payload.bank_name,
        base_salary: payload.base_salary,
        employee_data: payload.employee_data,
        updated_at: payload.updated_at,
      };
      let { error: minErr } = await client.from('employees').upsert(minimalPayload, {
        onConflict: 'id',
      });
      if (minErr) {
        const retryMinCode = await client.from('employees').upsert(minimalPayload, {
          onConflict: 'code',
        });
        minErr = retryMinCode.error;
      }
      if (minErr) {
        const ultraPayload = {
          id: payload.id,
          code: payload.code,
          name: payload.name,
          employee_data: payload.employee_data,
          updated_at: payload.updated_at,
        };
        let ultraRes = await client.from('employees').upsert(ultraPayload, { onConflict: 'id' });
        if (ultraRes.error) {
          ultraRes = await client.from('employees').upsert(ultraPayload, { onConflict: 'code' });
        }
        minErr = ultraRes.error;
      }
      if (minErr) {
        const retryUpdate = await client
          .from('employees')
          .update({
            employee_data: payload.employee_data,
            updated_at: payload.updated_at,
          })
          .eq('code', empCode)
          .select('id');
        if (retryUpdate.error) {
          minErr = retryUpdate.error;
        } else if (!Array.isArray(retryUpdate.data) || retryUpdate.data.length === 0) {
          const insertRes = await client.from('employees').insert({
            id: payload.id,
            code: payload.code,
            employee_data: payload.employee_data,
            updated_at: payload.updated_at,
          });
          minErr = insertRes.error;
        } else {
          minErr = null;
        }
      }
      error = minErr;
    }

    if (error) {
      console.error('syncSingleEmployee error:', error);
      return { success: false, message: error.message, error: error.message };
    }

    if (mergedEmployee.monthlyAttendance) {
      const attBatch: any[] = [];
      Object.entries(mergedEmployee.monthlyAttendance).forEach(([mKey, mRec]: [string, any]) => {
        const my = extractMonthYearFromKeyOrRec(mKey, mRec);
        if (!mRec || !my) return;
        const hasValidDays = isValidDailyAttendanceMap(mRec.days);
        const isTargetMonth = Boolean(targetEmpMonthKey && mKey === targetEmpMonthKey);
        if (!hasValidDays && !isTargetMonth) return;
        const mStr = String(my.month).padStart(2, '0');
        const attId =
          existingEmpAttMap.get(`${my.year}_${my.month}`) ||
          `ATT-EMP-${my.year}-${mStr}-${empCode}`;
        attBatch.push({
          id: attId,
          worker_type: 'PERMANENT',
          worker_code: empCode,
          worker_name: String(mergedEmployee.fullName || 'Nhân viên'),
          project_code: String(mergedEmployee.department || ''),
          month: my.month,
          year: my.year,
          period_key: `${mStr}/${my.year}`,
          total_work_days: Number(mRec.totalWorkDays || 0),
          total_ot_hours: Number(mRec.totalOtHours || 0),
          attendance_data: hasValidDays ? mRec.days : {},
          updated_at: mRec.lastSubmittedAt || new Date().toISOString(),
        });
      });
      if (attBatch.length > 0) {
        await upsertAttendanceRecordsSafe(client, attBatch);
      }
    }

    localStorage.setItem('supabase_last_synced_at', new Date().toISOString());
    notifyCloudSyncInstant(['employees'], true);
    return {
      success: true,
      message: 'Đã lưu nhân viên lên Supabase.',
      mergedEmployee,
    };
  } catch (e: any) {
    return { success: false, message: e.message || String(e), error: e.message };
  }
};

/**
 * XÓA TRIỆT ĐỂ 1 nhân viên chính thức trên Supabase Database
 */
export const deleteEmployeeFromSupabase = async (
  id: string,
  code?: string
): Promise<{ success: boolean; message: string; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase Client.' };

  try {
    const strId = String(id).trim();
    const strCode = code ? String(code).trim() : '';

    const { error } = await client
      .from('employees')
      .delete()
      .eq('id', strId);

    if (strCode) {
      await client
        .from('employees')
        .delete()
        .eq('code', strCode);
    }

    const attCodes = Array.from(new Set([strId, strCode].filter(Boolean)));
    if (attCodes.length > 0) {
      await client
        .from('attendance_records')
        .delete()
        .in('worker_code', attCodes);
    }

    if (error) {
      console.error('deleteEmployee error:', error);
      return { success: false, message: error.message, error: error.message };
    }
    notifyCloudSyncInstant(['employees'], true);
    return { success: true, message: `Đã xóa nhân viên ID ${id} khỏi Supabase Cloud.` };
  } catch (e: any) {
    return { success: false, message: e.message || String(e), error: e.message };
  }
};

// =========================================================================
// KÊNH ĐỒNG BỘ TỨC THỜI (< 100ms) QUA SUPABASE REALTIME BROADCAST + POSTGRES CHANGES
// Hoạt động ngay lập tức giữa mọi trình duyệt / ứng dụng / tên miền mà KHÔNG CẦN cấu hình SQL!
// =========================================================================

const CLIENT_SYNC_INSTANCE_ID = `pnc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
type RealtimeTableChangeCallback = (
  tableName: 'company_config' | 'employees' | 'seasonal_workers',
  eventType: string,
  payload: any
) => void;

let sharedRealtimeChannel: any = null;
let sharedRealtimeReady = false;
const realtimeSubscribers = new Set<RealtimeTableChangeCallback>();

function teardownSharedRealtimeChannel() {
  if (sharedRealtimeChannel && cachedClient) {
    try {
      cachedClient.removeChannel(sharedRealtimeChannel);
    } catch {}
  }
  sharedRealtimeChannel = null;
  sharedRealtimeReady = false;
}

function ensureSharedRealtimeChannel() {
  const client = getSupabaseClient();
  if (!client) return null;
  if (sharedRealtimeChannel) return sharedRealtimeChannel;

  try {
    const notifyAll = (
      tbl: 'company_config' | 'employees' | 'seasonal_workers',
      ev: string,
      pl: any
    ) => {
      realtimeSubscribers.forEach((cb) => {
        try {
          cb(tbl, ev, pl);
        } catch {}
      });
    };

    const channel = client
      .channel('pncons-global-sync-v1', {
        config: {
          broadcast: { self: false },
        },
      })
      .on('broadcast', { event: 'pncons_saved' }, (msg: any) => {
        const sender = msg?.payload?.senderId;
        if (sender && sender === CLIENT_SYNC_INSTANCE_ID) return;
        notifyAll('company_config', 'BROADCAST', msg?.payload || {});
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'seasonal_workers' },
        (payload) => notifyAll('seasonal_workers', payload.eventType, { tables: ['seasonal_workers'], raw: payload })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_records' },
        (payload) => notifyAll('seasonal_workers', payload.eventType, { tables: ['employees', 'seasonal_workers'], raw: payload })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'employees' },
        (payload) => notifyAll('employees', payload.eventType, { tables: ['employees'], raw: payload })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'company_config' },
        (payload) => notifyAll('company_config', payload.eventType, { tables: ['company_config'], raw: payload })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'salary_advances' },
        (payload) => notifyAll('seasonal_workers', payload.eventType, { tables: ['salary_advances'], raw: payload })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'projects' },
        (payload) => notifyAll('company_config', payload.eventType, { tables: ['projects'], raw: payload })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'team_workers' },
        (payload) => notifyAll('company_config', payload.eventType, { tables: ['team_workers'], raw: payload })
      )
      .subscribe((status) => {
        sharedRealtimeReady = status === 'SUBSCRIBED';
      });

    sharedRealtimeChannel = channel;
    return channel;
  } catch (err) {
    console.warn('Failed to create shared Supabase Realtime channel:', err);
    return null;
  }
}

/**
 * Phát tín hiệu đồng bộ tức thời (~80ms qua WebSocket Broadcast) sang toàn bộ các trình duyệt / ứng dụng khác đang mở
 */
export const notifyCloudSyncInstant = (
  changedTables: string[] = ['all'],
  alsoBumpCompanyConfigStamp: boolean = false
): void => {
  const client = getSupabaseClient();
  if (!client) return;

  if (alsoBumpCompanyConfigStamp) {
    Promise.resolve(
      client
        .from('company_config')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', 'default')
    ).catch(() => {});
  }
  // Máy chủ (/api/cham-cong) không giữ kết nối realtime
  if (typeof window === 'undefined') return;

  try {
    const ch = ensureSharedRealtimeChannel();
    if (ch && sharedRealtimeReady) {
      ch.send({
        type: 'broadcast',
        event: 'pncons_saved',
        payload: {
          ts: Date.now(),
          senderId: CLIENT_SYNC_INSTANCE_ID,
          tables: changedTables,
        },
      }).catch(() => {});
    }
  } catch {}
};

/**
 * Đăng ký lắng nghe sự kiện Realtime thay đổi từ Supabase (WebSocket Broadcast <100ms + Postgres Changes)
 */
export const subscribeToSupabaseRealtime = (
  onTableChange: RealtimeTableChangeCallback
): (() => void) => {
  const client = getSupabaseClient();
  if (!client) {
    return () => {};
  }

  realtimeSubscribers.add(onTableChange);
  ensureSharedRealtimeChannel();

  return () => {
    realtimeSubscribers.delete(onTableChange);
    if (realtimeSubscribers.size === 0) {
      teardownSharedRealtimeChannel();
    }
  };
};

/**
 * Truy vấn chữ ký đồng bộ siêu nhẹ (~120 bytes, <40ms, KHÔNG quét bảng count:exact)
 * Chỉ kiểm tra khóa chính company_config(id='default') + bản ghi chấm công mới nhất từ điện thoại
 */
export const fetchCloudSyncSignature = async (): Promise<string | null> => {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const [cfgProbe, attProbe, seaProbe, empProbe] = await Promise.all([
      client
        .from('company_config')
        .select('updated_at')
        .eq('id', 'default')
        .maybeSingle(),
      client
        .from('attendance_records')
        .select('id, updated_at')
        .order('updated_at', { ascending: false })
        .limit(1),
      client
        .from('seasonal_workers')
        .select('id, updated_at')
        .order('updated_at', { ascending: false })
        .limit(1),
      client
        .from('employees')
        .select('id, updated_at')
        .order('updated_at', { ascending: false })
        .limit(1),
    ]);
    if (cfgProbe.error && attProbe.error && seaProbe.error && empProbe.error) return null;
    const cfgTs = cfgProbe.data?.updated_at ? String(cfgProbe.data.updated_at) : '';
    const attRow = Array.isArray(attProbe.data) && attProbe.data[0] ? attProbe.data[0] : null;
    const seaRow = Array.isArray(seaProbe.data) && seaProbe.data[0] ? seaProbe.data[0] : null;
    const empRow = Array.isArray(empProbe.data) && empProbe.data[0] ? empProbe.data[0] : null;
    const attSig = attRow ? `${attRow.id || ''}:${attRow.updated_at || ''}` : '';
    const seaSig = seaRow ? `${seaRow.id || ''}:${seaRow.updated_at || ''}` : '';
    const empSig = empRow ? `${empRow.id || ''}:${empRow.updated_at || ''}` : '';
    return `${cfgTs}|${attSig}|${seaSig}|${empSig}`;
  } catch {
    return null;
  }
};

const MOCK_SEASONAL_IDENTITY_MAP = new Map<string, { nameNorm: string; projNorm: string }>(
  initialSeasonalWorkers.map((w) => [
    String(w.code || '').trim().toUpperCase(),
    {
      nameNorm: normalizeEmpName(w.fullName || ''),
      projNorm: normalizeEmpName(w.project || ''),
    },
  ])
);

const MOCK_SEASONAL_NAMES = new Set(
  initialSeasonalWorkers.map((w) => normalizeEmpName(w.fullName || '')).filter(Boolean)
);

const MOCK_SEASONAL_PROJECTS = new Set(
  initialSeasonalWorkers.map((w) => normalizeEmpName(w.project || '')).filter(Boolean)
);

export const isDefaultMockSeasonalIdentity = (
  code?: string,
  fullName?: string,
  project?: string
): boolean => {
  const normName = normalizeEmpName(fullName || '');
  if (!normName) return false;
  const normCode = String(code || '').trim().toUpperCase();
  const matched = MOCK_SEASONAL_IDENTITY_MAP.get(normCode);
  if (matched && matched.nameNorm === normName) {
    return true;
  }
  if (MOCK_SEASONAL_NAMES.has(normName)) {
    const normProj = normalizeEmpName(project || '');
    if (!normProj || MOCK_SEASONAL_PROJECTS.has(normProj)) {
      return true;
    }
  }
  return false;
};

export const isDefaultMockSeasonalWorkerList = (workers: SeasonalWorker[]): boolean => {
  if (!Array.isArray(workers) || workers.length === 0) return false;
  if (workers.length > initialSeasonalWorkers.length) return false;
  return workers.every((w) =>
    isDefaultMockSeasonalIdentity(w?.code, w?.fullName, w?.project)
  );
};

export interface SupabaseHistoryRecoveryScan {
  connected: boolean;
  supabaseUrl: string;
  currentSeasonalIsMock: boolean;
  recoverableSeasonalWorkers: SeasonalWorker[];
  sourceCounts: {
    realSeasonalInTable: number;
    payrollRecords: number;
    attendanceRecords: number;
    salaryAdvances: number;
  };
  tableCounts: {
    seasonal_workers: number;
    employees: number;
    payroll_records: number;
    attendance_records: number;
    salary_advances: number;
    projects: number;
  };
  error?: string;
}

/**
 * Quét toàn bộ bảng lịch sử trên Supabase Cloud (seasonal_workers, payroll_records, attendance_records, salary_advances, projects)
 * để phát hiện và tái tạo nguyên vẹn danh sách công nhân thật, đơn giá, ngân hàng, chấm công chi tiết từng ngày
 * và các kỳ lương Tổ Đội (KL 000X) trong trường hợp bảng seasonal_workers bị ghi đè bởi 12 công nhân mẫu.
 */
export const scanRecoverableSupabaseHistory = async (
  activeMonth: number,
  activeYear: number
): Promise<SupabaseHistoryRecoveryScan> => {
  const { url } = getSupabaseConfig();
  const emptyResult: SupabaseHistoryRecoveryScan = {
    connected: false,
    supabaseUrl: url,
    currentSeasonalIsMock: false,
    recoverableSeasonalWorkers: [],
    sourceCounts: {
      realSeasonalInTable: 0,
      payrollRecords: 0,
      attendanceRecords: 0,
      salaryAdvances: 0,
    },
    tableCounts: {
      seasonal_workers: 0,
      employees: 0,
      payroll_records: 0,
      attendance_records: 0,
      salary_advances: 0,
      projects: 0,
    },
  };

  const client = getSupabaseClient();
  if (!client) {
    return { ...emptyResult, error: 'Chưa cấu hình kết nối Supabase.' };
  }

  try {
    const [seaRes, empRes, prRes, attRows, advRes, projRes] = await Promise.all([
      client.from('seasonal_workers').select('*'),
      client.from('employees').select('id, code, name'),
      client.from('payroll_records').select('*'),
      fetchAllRowsPaginated(client, 'attendance_records', '*'),
      client.from('salary_advances').select('*'),
      client.from('projects').select('id, code, name'),
    ]);

    const seaRows = Array.isArray(seaRes.data) ? seaRes.data : [];
    const empRows = Array.isArray(empRes.data) ? empRes.data : [];
    const prRows = Array.isArray(prRes.data) ? prRes.data : [];
    const advRows = Array.isArray(advRes.data) ? advRes.data : [];
    const projRows = Array.isArray(projRes.data) ? projRes.data : [];

    const tableCounts = {
      seasonal_workers: seaRows.length,
      employees: empRows.length,
      payroll_records: prRows.length,
      attendance_records: attRows.length,
      salary_advances: advRows.length,
      projects: projRows.length,
    };

    // Chuẩn hóa khóa mã công nhân để gộp trùng (vd: "PNC - TV59" -> "PNC-TV59")
    const normalizeWorkerKey = (rawCode?: string, rawName?: string): string => {
      const compact = String(rawCode || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
      if (compact) return compact;
      return `NAME:${normalizeEmpName(rawName || '')}`;
    };

    const isPermanentCode = (code: string): boolean => {
      const c = String(code || '').trim().toUpperCase();
      return /^PNC0\d{2,}/.test(c) && !c.includes('TV');
    };

    // 1. Kiểm tra các dòng đang có trong seasonal_workers
    const realSeaRows: SeasonalWorker[] = [];
    seaRows.forEach((item: any) => {
      const w = (item.worker_data || {}) as SeasonalWorker;
      const code = String(item.code || w.code || '').trim();
      const name = String(w.fullName || item.name || '').trim();
      const project = String(w.project || item.project || '').trim();
      if (!code && !name) return;
      if (isDefaultMockSeasonalIdentity(code, name, project)) return;
      realSeaRows.push({
        ...w,
        id: String(item.id || w.id || code),
        code,
        fullName: name || code,
        project,
      });
    });

    const currentSeasonalIsMock =
      seaRows.length > 0 && realSeaRows.length === 0;

    // 2. Bắt đầu map tái tạo từ tất cả nguồn dữ liệu thật
    const workerMap = new Map<string, SeasonalWorker>();
    const teamVouchersByWorkerAndMonth = new Map<string, Map<string, TeamPaymentVoucher[]>>();

    const ensureEntry = (
      rawCode: string,
      rawName: string,
      rawId?: string,
      rawProject?: string
    ): SeasonalWorker => {
      const key = normalizeWorkerKey(rawCode, rawName);
      let existing = workerMap.get(key);
      if (!existing) {
        const displayCode = String(rawCode || '').trim() || `PNC-TV${workerMap.size + 1}`;
        existing = {
          id: String(rawId || displayCode),
          code: displayCode,
          fullName: String(rawName || displayCode).trim(),
          trade: 'Thợ cơ điện',
          skillLevel: 'Thợ chính',
          project: String(rawProject || '').trim() || 'Coherent Vsip 3',
          teamName: 'Đội Thi công',
          teamLeader: '',
          joinDate: '',
          phone: '',
          idCard: '',
          bankAccount: '',
          bankName: 'Vietcombank',
          paymentMethod: 'BANK',
          payrollCycleType: '1_WEEK',
          dailyRate: 0,
          actualWorkDays: 0,
          overtimeHours: 0,
          overtimePay: 0,
          salaryByDays: 0,
          mealAllowance: 0,
          travelSafetyAllowance: 0,
          otherBonus: 0,
          totalIncome: 0,
          hasTaxCommitment: true,
          personalIncomeTax: 0,
          advancePayment: 0,
          totalDeductions: 0,
          netSalary: 0,
          status: 'ACTIVE',
          selectedForAttendance: false,
          monthlyAttendance: {},
          periodRecords: {},
          updatedAt: Date.now(),
        };
        workerMap.set(key, existing);
      } else {
        if (rawName && (!existing.fullName || existing.fullName === existing.code)) {
          existing.fullName = rawName.trim();
        }
        if (rawProject && (!existing.project || MOCK_SEASONAL_PROJECTS.has(normalizeEmpName(existing.project)))) {
          existing.project = rawProject.trim();
        }
      }
      return existing;
    };

    // Đưa các dòng thật (nếu còn trong seasonal_workers) vào trước
    realSeaRows.forEach((w) => {
      const key = normalizeWorkerKey(w.code, w.fullName);
      workerMap.set(key, {
        ...w,
        monthlyAttendance: { ...(w.monthlyAttendance || {}) },
        periodRecords: { ...(w.periodRecords || {}) },
      });
    });

    // 3. Tái tạo từ bảng payroll_records (sắp xếp cũ -> mới để bản ghi mới nhất ưu tiên)
    let matchedPayrollCount = 0;
    const sortedPr = [...prRows].sort((a: any, b: any) => {
      const ta = a?.updated_at ? new Date(a.updated_at).getTime() : 0;
      const tb = b?.updated_at ? new Date(b.updated_at).getTime() : 0;
      return ta - tb;
    });

    sortedPr.forEach((row: any) => {
      const pData = (row.payroll_data || {}) as any;
      const wType = String(row.worker_type || pData.workerType || '').toUpperCase();
      const wCode = String(row.worker_code || pData.workerCode || '').trim();
      const wName = String(row.worker_name || pData.workerName || '').trim();
      const proj = String(row.department_or_project || pData.departmentOrProject || '').trim();
      if (!wCode && !wName) return;
      if (wType === 'PERMANENT' || isPermanentCode(wCode)) return;
      if (isDefaultMockSeasonalIdentity(wCode, wName, proj)) return;
      // Bỏ qua các dòng TeamWorker tổng hợp dạng PNC-TDxx nếu không phải công nhân thời vụ
      if (/^PNC-TD\d+/i.test(wCode)) return;

      matchedPayrollCount += 1;
      const entry = ensureEntry(wCode, wName, String(row.worker_id || pData.workerId || wCode), proj);
      if (wName) entry.fullName = wName;
      if (proj && !MOCK_SEASONAL_PROJECTS.has(normalizeEmpName(proj))) {
        entry.project = proj;
      }

      const bankAcc = String(row.bank_account || pData.bankAccount || '').trim();
      const bankName = String(row.bank_name || pData.bankName || '').trim();
      const payMethod = String(row.payment_method || pData.paymentMethod || '').toUpperCase();
      if (bankAcc) entry.bankAccount = bankAcc;
      if (bankName) entry.bankName = bankName;
      if (payMethod === 'CASH' || payMethod === 'BANK') {
        entry.paymentMethod = payMethod as 'BANK' | 'CASH';
      }

      const rowId = String(row.id || '');
      const isTeamKl = rowId.startsWith('PR-TEAMKL-') || wType === 'TEAM';
      const baseRate = Number(row.base_salary_or_rate ?? pData.baseSalaryOrRate ?? 0);

      if (!isTeamKl && baseRate > 0) {
        entry.dailyRate = baseRate;
        if (entry.payrollCycleType === 'TEAM') {
          entry.payrollCycleType = '1_WEEK';
        }
      }

      if (isTeamKl) {
        if (!entry.dailyRate || entry.dailyRate <= 0) {
          entry.payrollCycleType = 'TEAM';
        }
        // Xác định ĐÚNG tháng của kỳ lương Tổ Đội. period_code thường có dạng "KL 0001 (11/2026)",
        // id có dạng "PR-TEAMKL-11_2026-...". KHÔNG được mặc định về tháng đang xem (trước đây làm
        // toàn bộ kỳ lương các tháng cũ bị dồn sang tháng hiện tại với ngày 28).
        const periodCodeStr = String(row.period_code || pData.periodCode || '');
        // Dòng lưu từ tháng bị chép nhầm vẫn mang id phiếu gốc trong payroll_data.activeVoucher -> ưu tiên tháng gốc đó.
        const origVoucherId = String(pData?.activeVoucher?.id || '');
        // Dấu tháng gốc ghi trên phiếu (periodMonth "YYYY-MM") là chính xác nhất -> ưu tiên trước mọi nguồn khác.
        const stampMatch = String(pData?.activeVoucher?.periodMonth || '').trim().match(/^(\d{4})-(\d{1,2})$/);
        const pm =
          (stampMatch ? [stampMatch[0], stampMatch[2], stampMatch[1]] : null) ||
          origVoucherId.match(/^PR-TEAMKL-(\d{1,2})_(\d{4})-/) ||
          periodCodeStr.match(/(?:^|\D)(\d{1,2})\/(\d{4})(?:\D|$)/) ||
          rowId.match(/^PR-TEAMKL-(\d{1,2})_(\d{4})-/);
        if (!pm) return;
        const mNum = Number(pm[1]);
        const yNum = Number(pm[2]);
        if (!(mNum >= 1 && mNum <= 12) || !(yNum >= 2000)) return;
        const monthKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
        const wKey = normalizeWorkerKey(entry.code, entry.fullName);
        if (!teamVouchersByWorkerAndMonth.has(wKey)) {
          teamVouchersByWorkerAndMonth.set(wKey, new Map());
        }
        const mMap = teamVouchersByWorkerAndMonth.get(wKey)!;
        const list = mMap.get(monthKey) || [];
        const notesStr = String(row.notes || pData.notes || '');
        const klMatch = notesStr.match(/KL\s*\d{3,4}/i);
        const batchCode = klMatch ? klMatch[0].toUpperCase().replace(/\s+/, ' ') : `KL ${String(list.length + 1).padStart(4, '0')}`;
        const salAmt = Number(row.salary_by_days ?? pData.salaryByDays ?? row.total_income ?? 0);
        const bonAmt = Number(row.bonuses ?? pData.bonuses ?? 0);
        const advAmt = Number(row.advance_payment ?? pData.advancePayment ?? 0);
        const taxAmt = Number(row.tax_deduction ?? pData.taxDeduction ?? 0);
        const totInc = salAmt + bonAmt;
        const netSal = Math.max(0, Number(row.net_salary ?? pData.netSalary ?? totInc - taxAmt - advAmt));
        if (salAmt > 0 || bonAmt > 0 || netSal > 0) {
          // Giữ id phiếu gốc (kể cả dạng TVOUCHER_...) để bản chép ở tháng khác được nhận ra là cùng một kỳ.
          const vId = origVoucherId || rowId || `TVOUCHER-REC-${monthKey}-${list.length + 1}`;
          if (!list.some((v) => v.id === vId)) {
            list.push({
              id: vId,
              batchCode,
              orderIndex: list.length + 1,
              paymentDate:
                String(pData?.activeVoucher?.paymentDate || '').trim() ||
                (notesStr.match(/Ngày chi:\s*(\d{4}-\d{2}-\d{2})/) || [])[1] ||
                `${yNum}-${String(mNum).padStart(2, '0')}-28`,
              project: proj || entry.project || 'Coherent Vsip 3',
              salaryByDays: salAmt,
              otherBonus: bonAmt,
              advancePayment: advAmt,
              hasTaxCommitment: taxAmt <= 0,
              personalIncomeTax: taxAmt,
              totalIncome: totInc,
              totalDeductions: taxAmt + advAmt,
              netSalary: netSal,
              notes: notesStr,
              updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
              ...(stampMatch ? { periodMonth: monthKey } : {}),
            });
            mMap.set(monthKey, list);
          }
        }
      }
    });

    // 4. Tái tạo toàn bộ chấm công chi tiết từng ngày từ attendance_records
    let matchedAttCount = 0;
    const sortedAtt = [...attRows].sort((a: any, b: any) => {
      const ta = a?.updated_at ? new Date(a.updated_at).getTime() : 0;
      const tb = b?.updated_at ? new Date(b.updated_at).getTime() : 0;
      return ta - tb;
    });

    sortedAtt.forEach((att: any) => {
      const wType = String(att.worker_type || 'SEASONAL').toUpperCase();
      const wCode = String(att.worker_code || '').trim();
      const wName = String(att.worker_name || '').trim();
      const proj = String(att.project_code || '').trim();
      const mNum = Number(att.month);
      const yNum = Number(att.year);
      if (!wCode && !wName) return;
      if (wType === 'PERMANENT' || isPermanentCode(wCode)) return;
      const isMockRow = isDefaultMockSeasonalIdentity(wCode, wName, proj);
      // Dữ liệu mẫu chỉ sinh ở tháng 09/2026 -> mọi bản chấm công tháng >= 10/2026 có ngày công hợp lệ đều là chấm công THẬT kể cả khi cột worker_name từng bị đè tên mẫu!
      const isNonSeptRealMonth = yNum > 2026 || (yNum === 2026 && mNum >= 10);
      if (isMockRow && !isNonSeptRealMonth) return;
      if (isPhantomAutoSeasonalRecord(att)) return;

      const hasDays = isValidDailyAttendanceMap(att.attendance_data);
      if (isMockRow && !hasDays) return;

      matchedAttCount += 1;
      const existingByCodeKey = workerMap.get(normalizeWorkerKey(wCode, ''));
      const entry =
        existingByCodeKey ||
        ensureEntry(wCode, isMockRow ? wCode : wName || wCode, wCode, isMockRow ? '' : proj);
      if (!isMockRow && wName && (!entry.fullName || entry.fullName === entry.code)) {
        entry.fullName = wName;
      }
      if (!isMockRow && proj && !MOCK_SEASONAL_PROJECTS.has(normalizeEmpName(proj))) {
        entry.project = proj;
      }

      if (mNum >= 1 && mNum <= 12 && yNum >= 2020) {
        const monthKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
        if (hasDays) {
          if (!entry.monthlyAttendance) entry.monthlyAttendance = {};
          const existingM = entry.monthlyAttendance[monthKey];
          const existingDaysCount = existingM?.days ? Object.keys(existingM.days).length : 0;
          const incomingDaysCount = Object.keys(att.attendance_data || {}).length;
          if (!existingM || incomingDaysCount >= existingDaysCount) {
            const rec: MonthlyAttendanceRecord = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: Number(att.total_work_days || 0),
              totalOtHours: Number(att.total_ot_hours || 0),
              days: att.attendance_data,
              lastSubmittedAt: att.updated_at || new Date().toISOString(),
              submittedBy: 'WORKER',
            };
            entry.monthlyAttendance[monthKey] = rec;
            if (entry.payrollCycleType === 'TEAM') {
              entry.payrollCycleType = '1_WEEK';
            }
          }
        }
      }
    });

    // 4b. Quét thêm cache ngày chấm công chi tiết còn lưu trên trình duyệt (pncons_mobile_days_<CODE>_<YEAR>_<MONTH>)
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const lsKey = localStorage.key(i);
          if (!lsKey || !lsKey.startsWith('pncons_mobile_days_')) continue;
          const m = lsKey.match(/^pncons_mobile_days_(.+)_(\d{4})_(\d{1,2})$/);
          if (!m) continue;
          const rawCode = m[1].trim();
          const yNum = Number(m[2]);
          const mNum = Number(m[3]);
          if (isPermanentCode(rawCode)) continue;
          const rawVal = localStorage.getItem(lsKey);
          if (!rawVal) continue;
          let daysObj: any = null;
          try {
            daysObj = JSON.parse(rawVal);
          } catch {
            continue;
          }
          if (!isValidDailyAttendanceMap(daysObj)) continue;
          const wKey = normalizeWorkerKey(rawCode, '');
          const entry = workerMap.get(wKey);
          if (!entry) continue;
          const monthKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
          if (!entry.monthlyAttendance) entry.monthlyAttendance = {};
          const existingM = entry.monthlyAttendance[monthKey];
          const existingDaysCount = existingM?.days ? Object.keys(existingM.days).length : 0;
          const incomingDaysCount = Object.keys(daysObj).length;
          if (!existingM || incomingDaysCount > existingDaysCount) {
            let tWork = 0;
            let tOt = 0;
            Object.values(daysObj).forEach((d: any) => {
              if (!d) return;
              const st = d.statusType;
              const u = Number(d.workUnits || 0);
              if (st === 'LATE') tWork += u > 0 ? u : 1;
              else if (st !== 'ABSENT' && st !== 'LEAVE' && u > 0) tWork += u;
              if (st !== 'LEAVE') tOt += Number(d.otHours || 0);
            });
            entry.monthlyAttendance[monthKey] = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: Math.round(tWork * 10) / 10,
              totalOtHours: Math.round(tOt * 10) / 10,
              days: daysObj,
              lastSubmittedAt: new Date().toISOString(),
              submittedBy: 'WORKER',
            };
            if (entry.payrollCycleType === 'TEAM') {
              entry.payrollCycleType = '1_WEEK';
            }
          }
        }
      } catch {}
    }

    // 5. Bổ sung công nhân chỉ xuất hiện trong salary_advances
    let matchedAdvCount = 0;
    advRows.forEach((adv: any) => {
      const targetType = String(adv.target_type || '').toUpperCase();
      const wCode = String(adv.worker_code || '').trim();
      const wName = String(adv.worker_name || '').trim();
      const proj = String(adv.department_or_project || '').trim();
      if (!wCode && !wName) return;
      if (targetType === 'PERMANENT' || isPermanentCode(wCode)) return;
      if (isDefaultMockSeasonalIdentity(wCode, wName, proj)) return;
      matchedAdvCount += 1;
      const entry = ensureEntry(wCode, wName || wCode, String(adv.worker_id || wCode), proj);
      if (wName && (!entry.fullName || entry.fullName === entry.code)) {
        entry.fullName = wName;
      }
      if (proj && !MOCK_SEASONAL_PROJECTS.has(normalizeEmpName(proj))) {
        entry.project = proj;
      }
    });

    // 6. Gắn lại toàn bộ Team Vouchers vào kho YYYY-MM_TEAM & đồng bộ công/lương theo tháng hiện hành
    const recoveredList: SeasonalWorker[] = [];
    workerMap.forEach((worker, wKey) => {
      const mMap = teamVouchersByWorkerAndMonth.get(wKey);
      let workingWorker: SeasonalWorker = {
        ...worker,
        periodRecords: archiveTeamVouchersInPeriodRecords(worker.periodRecords, worker),
      };
      if (mMap) {
        mMap.forEach((vouchers, monthKey) => {
          const [yStr, mStr] = monthKey.split('-');
          const yVal = Number(yStr) || activeYear;
          const mVal = Number(mStr) || activeMonth;
          const teamKey = getTeamHistoryPeriodKey(yVal, mVal);
          const existingTeamRec = workingWorker.periodRecords?.[teamKey];
          const mergedVouchers: TeamPaymentVoucher[] = [
            ...(Array.isArray(existingTeamRec?.teamVouchers) ? existingTeamRec.teamVouchers : []),
          ];
          vouchers.forEach((v) => {
            if (!mergedVouchers.some((ev) => ev.id === v.id)) {
              mergedVouchers.push(v);
            }
          });
          workingWorker = buildTeamPeriodRecordFromVouchers(
            workingWorker,
            {
              id: 'M1',
              periodKey: teamKey,
              cycleType: 'TEAM',
              label: `Lương Tổ Đội Tháng ${String(mVal).padStart(2, '0')}/${yVal}`,
              shortLabel: 'Tổ Đội',
              startDay: 1,
              endDay: 30,
              dates: [],
              maxStandardDays: 26,
              year: yVal,
              month: mVal,
            },
            mergedVouchers,
            // Tháng lấy từ period_code của dòng payroll_records có thể sai (dòng ghi từ bản chép) -> không ghi dấu tháng.
            { stampPeriodMonth: false }
          );
        });
      }
      const hydrated = syncSeasonalWorkerForMonth(
        {
          ...workingWorker,
          payrollCycleType: (worker.payrollCycleType || '1_WEEK') as SeasonalCycleType,
          periodRecords: archiveTeamVouchersInPeriodRecords(workingWorker.periodRecords, workingWorker),
          updatedAt: Date.now(),
        },
        activeMonth,
        activeYear
      );
      recoveredList.push(hydrated);
    });

    recoveredList.sort((a, b) =>
      (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' })
    );
    recoveredList.forEach((w, i) => {
      w.sortOrder = i + 1;
    });

    return {
      connected: true,
      supabaseUrl: url,
      currentSeasonalIsMock,
      recoverableSeasonalWorkers: recoveredList,
      sourceCounts: {
        realSeasonalInTable: realSeaRows.length,
        payrollRecords: matchedPayrollCount,
        attendanceRecords: matchedAttCount,
        salaryAdvances: matchedAdvCount,
      },
      tableCounts,
    };
  } catch (err: any) {
    return {
      ...emptyResult,
      error: err?.message || String(err),
    };
  }
};

/**
 * Vá tự động chấm công bị thiếu cho các công nhân đang hiện 0 công bằng cách đọc:
 * 1) Cache ngày chấm công trên trình duyệt (`pncons_mobile_days_<CODE>_<YEAR>_<MONTH>`)
 * 2) Các dòng `attendance_records` trên Supabase (bao gồm cả mã lệch khoảng trắng hoặc dòng tháng >= 10 từng bị đổi tên mẫu)
 * TUYỆT ĐỐI KHÔNG ghi đè những công nhân đã có dữ liệu ngày công!
 */
export const recoverMissingAttendanceFromLocalCacheAndCloud = async (
  currentWorkers: SeasonalWorker[],
  activeMonth: number,
  activeYear: number
): Promise<{
  updatedWorkers: SeasonalWorker[];
  recoveredCodes: string[];
}> => {
  if (!Array.isArray(currentWorkers) || currentWorkers.length === 0) {
    return { updatedWorkers: currentWorkers, recoveredCodes: [] };
  }

  const normalizeCode = (c?: string) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

  // 1. Thu thập toàn bộ cache ngày chấm công từ localStorage trình duyệt
  const localCacheByCodeMonth = new Map<string, { year: number; month: number; days: Record<string, any> }[]>();
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const lsKey = localStorage.key(i);
        if (!lsKey || !lsKey.startsWith('pncons_mobile_days_')) continue;
        const m = lsKey.match(/^pncons_mobile_days_(.+)_(\d{4})_(\d{1,2})$/);
        if (!m) continue;
        const normCode = normalizeCode(m[1]);
        const yNum = Number(m[2]);
        const mNum = Number(m[3]);
        const rawVal = localStorage.getItem(lsKey);
        if (!rawVal) continue;
        let parsedDays: any = null;
        try {
          parsedDays = JSON.parse(rawVal);
        } catch {
          continue;
        }
        if (!isValidDailyAttendanceMap(parsedDays)) continue;
        const arr = localCacheByCodeMonth.get(normCode) || [];
        arr.push({ year: yNum, month: mNum, days: parsedDays });
        localCacheByCodeMonth.set(normCode, arr);
      }
    } catch {}
  }

  // 2. Thu thập các dòng attendance_records có ngày công thật từ Supabase (nếu đã kết nối)
  const cloudAttByCodeMonth = new Map<string, { year: number; month: number; days: Record<string, any>; updatedAt?: string }[]>();
  const client = getSupabaseClient();
  if (client) {
    try {
      const data = await fetchAllRowsPaginated(client, 'attendance_records', '*');
      if (Array.isArray(data)) {
        data.forEach((att: any) => {
          if (!att || String(att.worker_type || 'SEASONAL').toUpperCase() === 'PERMANENT') return;
          if (isPhantomAutoSeasonalRecord(att)) return;
          if (!isValidDailyAttendanceMap(att.attendance_data)) return;
          const mNum = Number(att.month);
          const yNum = Number(att.year);
          if (!(mNum >= 1 && mNum <= 12 && yNum >= 2020)) return;
          const normCode = normalizeCode(att.worker_code);
          if (!normCode) return;
          const isMockRow = isDefaultMockSeasonalIdentity(att.worker_code, att.worker_name, att.project_code);
          const isNonSeptRealMonth = yNum > 2026 || (yNum === 2026 && mNum >= 10);
          if (isMockRow && !isNonSeptRealMonth) return;
          const arr = cloudAttByCodeMonth.get(normCode) || [];
          arr.push({ year: yNum, month: mNum, days: att.attendance_data, updatedAt: att.updated_at });
          cloudAttByCodeMonth.set(normCode, arr);
        });
      }
    } catch {}
  }

  const recoveredCodeSet = new Set<string>();
  const updatedWorkers = currentWorkers.map((w) => {
    if (!w || w.payrollCycleType === 'TEAM') return w;
    const normCode = normalizeCode(w.code);
    const localEntries = localCacheByCodeMonth.get(normCode) || [];
    const cloudEntries = cloudAttByCodeMonth.get(normCode) || [];
    if (localEntries.length === 0 && cloudEntries.length === 0) return w;

    let changed = false;
    const nextMonthly: Record<string, MonthlyAttendanceRecord> = { ...(w.monthlyAttendance || {}) };

    const applyEntry = (yNum: number, mNum: number, daysObj: Record<string, any>, updatedAt?: string) => {
      const monthKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
      const existingM = nextMonthly[monthKey];
      const existingCount = existingM?.days ? Object.keys(existingM.days).length : 0;
      const incomingCount = Object.keys(daysObj || {}).length;
      if (existingCount === 0 && incomingCount > 0) {
        let tWork = 0;
        let tOt = 0;
        Object.values(daysObj).forEach((d: any) => {
          if (!d) return;
          const st = d.statusType;
          const u = Number(d.workUnits || 0);
          if (st === 'LATE') tWork += u > 0 ? u : 1;
          else if (st !== 'ABSENT' && st !== 'LEAVE' && u > 0) tWork += u;
          if (st !== 'LEAVE') tOt += Number(d.otHours || 0);
        });
        nextMonthly[monthKey] = {
          monthKey,
          month: mNum,
          year: yNum,
          totalWorkDays: Math.round(tWork * 10) / 10,
          totalOtHours: Math.round(tOt * 10) / 10,
          days: daysObj,
          lastSubmittedAt: updatedAt || new Date().toISOString(),
          submittedBy: 'WORKER',
        };
        changed = true;
      }
    };

    cloudEntries.forEach((e) => applyEntry(e.year, e.month, e.days, e.updatedAt));
    localEntries.forEach((e) => applyEntry(e.year, e.month, e.days));

    if (!changed) return w;
    recoveredCodeSet.add(w.code);
    return syncSeasonalWorkerForMonth(
      {
        ...w,
        monthlyAttendance: nextMonthly,
        updatedAt: Date.now(),
      },
      activeMonth,
      activeYear
    );
  });

  return {
    updatedWorkers,
    recoveredCodes: Array.from(recoveredCodeSet),
  };
};






// =====================================================================
// SAO LƯU CLOUD & LỊCH SỬ THAY ĐỔI (bảng data_history — xem supabase_history.sql)
// =====================================================================

export const CLOUD_BACKUP_TABLES = [
  'company_config',
  'employees',
  'seasonal_workers',
  'team_workers',
  'projects',
  'payroll_records',
  'salary_advances',
  'attendance_records',
] as const;

export type CloudBackupTable = (typeof CLOUD_BACKUP_TABLES)[number];

/** Bảng hồ sơ nhân sự (supabase_hr_records.sql): sao lưu nếu đã tạo, bỏ qua nếu chưa */
export const OPTIONAL_CLOUD_BACKUP_TABLES = [
  'hr_document_types',
  'hr_person_profiles',
  'hr_documents',
  'hr_document_files',
  'hr_project_requirements',
  'hr_settings',
] as const;

/** Bảng được phép khôi phục từ data_history */
const HISTORY_RESTORABLE_TABLES: readonly string[] = [
  ...CLOUD_BACKUP_TABLES,
  'hr_person_profiles',
  'hr_documents',
  'hr_document_files',
  'hr_project_requirements',
];

/**
 * Tải NGUYÊN VẸN toàn bộ 8 bảng trên Supabase (đúng dữ liệu đang lưu trên Cloud, không phải bản trên máy này).
 */
export const exportFullCloudBackup = async (): Promise<{
  success: boolean;
  data?: { exportedAt: string; source: string; tables: Record<string, any[]> };
  counts?: Record<string, number>;
  error?: string;
}> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Chưa cấu hình Supabase.' };
  try {
    const tables: Record<string, any[]> = {};
    const counts: Record<string, number> = {};
    for (const table of CLOUD_BACKUP_TABLES) {
      const { error: probeErr } = await client.from(table).select('id').limit(1);
      if (probeErr) {
        return { success: false, error: `Không đọc được bảng ${table}: ${probeErr.message}` };
      }
      const rows = await fetchAllRowsPaginated(client, table, '*');
      tables[table] = rows;
      counts[table] = rows.length;
    }
    for (const table of OPTIONAL_CLOUD_BACKUP_TABLES) {
      const { error: probeErr } = await client.from(table).select('*').limit(1);
      if (probeErr) continue; // chưa chạy supabase_hr_records.sql
      const rows = await fetchAllRowsPaginated(client, table, '*');
      tables[table] = rows;
      counts[table] = rows.length;
    }
    return {
      success: true,
      data: { exportedAt: new Date().toISOString(), source: 'supabase', tables },
      counts,
    };
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
};

export interface DataHistoryEntry {
  id: number;
  table_name: CloudBackupTable | string;
  row_id: string;
  operation: 'UPDATE' | 'DELETE' | string;
  old_data: Record<string, any>;
  changed_at: string;
}

/**
 * Đọc các thay đổi gần nhất từ bảng data_history.
 */
export const loadRecentDataHistory = async (
  limit: number = 50,
  onlyDeletes: boolean = false
): Promise<{ success: boolean; entries: DataHistoryEntry[]; error?: string; missingTable?: boolean }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, entries: [], error: 'Chưa cấu hình Supabase.' };
  let query: any = client
    .from('data_history')
    .select('id, table_name, row_id, operation, old_data, changed_at')
    .order('changed_at', { ascending: false })
    .limit(limit);
  if (onlyDeletes) query = query.eq('operation', 'DELETE');
  const { data, error } = await query;
  if (error) {
    const missing = /data_history|does not exist|schema cache/i.test(error.message || '');
    return { success: false, entries: [], error: error.message, missingTable: missing };
  }
  return { success: true, entries: (data || []) as DataHistoryEntry[] };
};

/**
 * Khôi phục 1 dòng về đúng phiên bản cũ đã lưu trong data_history.
 * (Bản hiện tại trước khi khôi phục cũng tự được lưu vào lịch sử nhờ trigger, nên có thể hoàn tác.)
 */
export const restoreDataHistoryEntry = async (
  entry: DataHistoryEntry
): Promise<{ success: boolean; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Chưa cấu hình Supabase.' };
  if (!HISTORY_RESTORABLE_TABLES.includes(entry.table_name)) {
    return { success: false, error: `Bảng không hợp lệ: ${entry.table_name}` };
  }
  if (!entry.old_data || typeof entry.old_data !== 'object' || !entry.old_data.id) {
    return { success: false, error: 'Bản ghi lịch sử không có dữ liệu để khôi phục.' };
  }
  const row: Record<string, any> = { ...entry.old_data };
  if ('updated_at' in row) row.updated_at = new Date().toISOString();
  if (entry.table_name === 'seasonal_workers') {
    // Người dùng chủ động khôi phục công nhân đã xóa -> bỏ dấu "đã xóa" để Cloud cho thêm lại
    try {
      await client.from('pncons_deleted_workers').delete().eq('worker_id', String(row.id));
    } catch {}
  }
  const { error } = await client.from(entry.table_name).upsert(row, { onConflict: 'id' });
  if (error) return { success: false, error: error.message };
  notifyCloudSyncInstant([entry.table_name], false);
  return { success: true };
};

// =====================================================================
// TÌM & KHÔI PHỤC NGÀY CÔNG BỊ MẤT (so bản hiện tại với lịch sử data_history)
// =====================================================================

export interface LostAttendanceDay {
  day: number;
  detail: Record<string, any>;
  workUnits: number;
  otHours: number;
  savedAt: string; // thời điểm bản lịch sử còn ngày này
}

export interface LostAttendanceWorker {
  workerCode: string;
  workerName: string;
  workerType: string;
  month: number;
  year: number;
  currentWorkDays: number;
  currentOtHours: number;
  lostDays: LostAttendanceDay[];
}

const hasRealAttendanceValue = (det: any): boolean =>
  Boolean(
    det &&
      typeof det === 'object' &&
      (Number(det.workUnits || 0) > 0 || Number(det.otHours || 0) > 0 || det.statusType)
  );

const attendanceDetailValue = (det: any): { workUnits: number; otHours: number } => {
  const status = det?.statusType;
  const noWork = status === 'ABSENT' || status === 'LEAVE' || status === 'OT_ONLY';
  const workUnits = noWork
    ? 0
    : status === 'LATE' && !(Number(det?.workUnits || 0) > 0)
    ? 1
    : Number(det?.workUnits || 0);
  const otHours = status === 'ABSENT' || status === 'LEAVE' ? 0 : Number(det?.otHours || 0);
  return { workUnits, otHours };
};

/**
 * So sánh chấm công HIỆN TẠI trên Cloud (attendance_records + worker_data của thợ thời vụ)
 * với MỌI phiên bản cũ đã lưu trong data_history, để tìm những ngày từng có công / tăng ca
 * nhưng nay đã biến mất. Chỉ ĐỌC, không ghi gì.
 * Cần đã chạy supabase_history.sql (bảng data_history) trước khi xảy ra mất dữ liệu.
 */
export const scanLostAttendanceDays = async (
  months: { month: number; year: number }[]
): Promise<{ success: boolean; workers: LostAttendanceWorker[]; error?: string; missingTable?: boolean }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, workers: [], error: 'Chưa cấu hình Supabase.' };

  const out: LostAttendanceWorker[] = [];
  try {
    // Bản hiện tại của thợ thời vụ (worker_data.monthlyAttendance) — chỉ đọc mã + chấm công
    const { data: seaRows, error: seaErr } = await client
      .from('seasonal_workers')
      .select('code, worker_data');
    if (seaErr) return { success: false, workers: [], error: seaErr.message };
    const seaByCode = new Map<string, any>();
    (seaRows || []).forEach((r: any) => {
      if (r?.code) seaByCode.set(String(r.code).trim(), r.worker_data || {});
    });

    for (const { month, year } of months) {
      const mKey = `${year}-${String(month).padStart(2, '0')}`;

      const { data: curRows, error: curErr } = await client
        .from('attendance_records')
        .select('id, worker_code, worker_name, worker_type, attendance_data')
        .eq('month', month)
        .eq('year', year);
      if (curErr) return { success: false, workers: [], error: curErr.message };

      // Lịch sử của bảng chấm công trong đúng tháng này
      const histRows: any[] = [];
      for (let page = 0; page < 50; page++) {
        const from = page * 1000;
        const { data, error } = await client
          .from('data_history')
          .select('id, row_id, operation, old_data, changed_at')
          .eq('table_name', 'attendance_records')
          .eq('old_data->>month', String(month))
          .eq('old_data->>year', String(year))
          .order('changed_at', { ascending: true })
          .range(from, from + 999);
        if (error) {
          const missing = /data_history|does not exist|schema cache/i.test(error.message || '');
          return { success: false, workers: [], error: error.message, missingTable: missing };
        }
        if (!Array.isArray(data) || data.length === 0) break;
        histRows.push(...data);
        if (data.length < 1000) break;
      }

      // Ngày hiện có (gộp attendance_records + worker_data)
      const currentByCode = new Map<string, { name: string; type: string; days: Record<number, any> }>();
      (curRows || []).forEach((r: any) => {
        const code = String(r.worker_code || '').trim();
        if (!code) return;
        const entry = currentByCode.get(code) || {
          name: String(r.worker_name || ''),
          type: String(r.worker_type || ''),
          days: {},
        };
        Object.entries(r.attendance_data || {}).forEach(([k, det]) => {
          const d = Number(k);
          if (Number.isInteger(d) && d >= 1 && d <= 31 && hasRealAttendanceValue(det)) entry.days[d] = det;
        });
        currentByCode.set(code, entry);
      });
      seaByCode.forEach((wd, code) => {
        const rec = wd?.monthlyAttendance?.[mKey];
        if (!rec?.days) return;
        const entry = currentByCode.get(code) || {
          name: String(wd?.fullName || ''),
          type: 'SEASONAL',
          days: {},
        };
        Object.entries(rec.days).forEach(([k, det]) => {
          const d = Number(k);
          if (Number.isInteger(d) && d >= 1 && d <= 31 && hasRealAttendanceValue(det) && !entry.days[d]) {
            entry.days[d] = det;
          }
        });
        currentByCode.set(code, entry);
      });

      // Ngày từng có trong lịch sử (giữ bản MỚI NHẤT của từng ngày)
      const historicByCode = new Map<
        string,
        { name: string; type: string; days: Map<number, { det: any; at: string }> }
      >();
      histRows.forEach((h: any) => {
        const od = h.old_data || {};
        const code = String(od.worker_code || '').trim();
        if (!code) return;
        const entry = historicByCode.get(code) || {
          name: String(od.worker_name || ''),
          type: String(od.worker_type || ''),
          days: new Map(),
        };
        Object.entries(od.attendance_data || {}).forEach(([k, det]) => {
          const d = Number(k);
          if (!Number.isInteger(d) || d < 1 || d > 31) return;
          const v = attendanceDetailValue(det);
          if (v.workUnits > 0 || v.otHours > 0) entry.days.set(d, { det, at: String(h.changed_at) });
        });
        historicByCode.set(code, entry);
      });

      historicByCode.forEach((hist, code) => {
        const cur = currentByCode.get(code);
        const lostDays: LostAttendanceDay[] = [];
        hist.days.forEach(({ det, at }, d) => {
          if (cur && cur.days[d]) return; // ngày vẫn còn (có thể đã được sửa) -> không đụng tới
          const v = attendanceDetailValue(det);
          lostDays.push({ day: d, detail: det, workUnits: v.workUnits, otHours: v.otHours, savedAt: at });
        });
        if (lostDays.length === 0) return;
        lostDays.sort((a, b) => a.day - b.day);
        let curWork = 0;
        let curOt = 0;
        Object.values(cur?.days || {}).forEach((det) => {
          const v = attendanceDetailValue(det);
          curWork += v.workUnits;
          curOt += v.otHours;
        });
        out.push({
          workerCode: code,
          workerName: cur?.name || hist.name,
          workerType: cur?.type || hist.type || 'SEASONAL',
          month,
          year,
          currentWorkDays: Math.round(curWork * 10) / 10,
          currentOtHours: Math.round(curOt * 10) / 10,
          lostDays,
        });
      });
    }

    out.sort((a, b) => a.year - b.year || a.month - b.month || a.workerCode.localeCompare(b.workerCode));
    return { success: true, workers: out };
  } catch (e: any) {
    return { success: false, workers: [], error: e?.message || String(e) };
  }
};

/**
 * Đưa các ngày công bị mất trở lại bảng attendance_records.
 * CHỈ THÊM những ngày đang trống, không sửa / xóa bất kỳ ngày nào đang có.
 * Các máy khác khi tải về sẽ gộp theo từng ngày nên ngày khôi phục được giữ lại.
 */
export const restoreLostAttendanceDays = async (
  items: { workerCode: string; workerName: string; workerType: string; month: number; year: number; days: LostAttendanceDay[] }[]
): Promise<{ success: boolean; restoredDays: number; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, restoredDays: 0, error: 'Chưa cấu hình Supabase.' };
  let restoredDays = 0;
  try {
    for (const it of items) {
      if (!it.days.length) continue;
      const { data: rows, error } = await client
        .from('attendance_records')
        .select('*')
        .eq('worker_code', it.workerCode)
        .eq('month', it.month)
        .eq('year', it.year);
      if (error) return { success: false, restoredDays, error: error.message };
      const existing = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      const stamp = new Date().toISOString();
      const days: Record<string, any> = { ...(existing?.attendance_data || {}) };
      it.days.forEach((ld) => {
        if (hasRealAttendanceValue(days[ld.day]) || hasRealAttendanceValue(days[String(ld.day)])) return;
        days[String(ld.day)] = { ...ld.detail, day: ld.day, updatedAt: stamp };
        restoredDays += 1;
      });
      const totals = recomputeMonthlyTotalsFromDaysMap(days);
      const mStr = String(it.month).padStart(2, '0');
      const row = {
        ...(existing || {}),
        id: existing?.id || `ATT-${it.workerCode}_${it.year}_${it.month}`,
        worker_type: existing?.worker_type || it.workerType || 'SEASONAL',
        worker_code: it.workerCode,
        worker_name: existing?.worker_name || it.workerName,
        project_code: existing?.project_code || '',
        month: it.month,
        year: it.year,
        period_key: existing?.period_key || `${mStr}/${it.year}`,
        attendance_data: totals.days,
        total_work_days: totals.totalWorkDays,
        total_ot_hours: totals.totalOtHours,
        updated_at: stamp,
      };
      const ok = await upsertAttendanceRecordsSafe(client, [row]);
      if (!ok) return { success: false, restoredDays, error: `Không ghi được chấm công của ${it.workerCode}.` };
    }
    notifyCloudSyncInstant(['attendance_records', 'seasonal_workers'], false);
    return { success: true, restoredDays };
  } catch (e: any) {
    return { success: false, restoredDays, error: e?.message || String(e) };
  }
};

// =====================================================================
// CHỐT KỲ LƯƠNG (bảng pncons_period_locks — xem supabase_period_lock.sql)
// =====================================================================

export interface PeriodLockSnapshotRow {
  code: string;
  name: string;
  workDays: number;
  otHours: number;
  totalIncome: number;
  advance: number;
  netSalary: number;
}

export interface PeriodLock {
  id: string;
  label: string;
  cycle_type: string;
  dates: string[]; // YYYY-MM-DD
  worker_codes: string[];
  snapshot: { rows: PeriodLockSnapshotRow[] } | null;
  locked_at: string;
}

const isMissingLockTable = (msg?: string) => /pncons_period_locks|does not exist|schema cache/i.test(msg || '');

export const loadPeriodLocks = async (): Promise<{ success: boolean; locks: PeriodLock[]; missingTable?: boolean; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, locks: [], error: 'Chưa cấu hình Supabase.' };
  const { data, error } = await client
    .from('pncons_period_locks')
    .select('id, label, cycle_type, dates, worker_codes, snapshot, locked_at');
  if (error) return { success: false, locks: [], error: error.message, missingTable: isMissingLockTable(error.message) };
  return { success: true, locks: (data || []) as PeriodLock[] };
};

export const savePeriodLock = async (
  lock: Omit<PeriodLock, 'locked_at'>
): Promise<{ success: boolean; missingTable?: boolean; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Chưa cấu hình Supabase.' };
  const nowIso = new Date().toISOString();
  const { error } = await client
    .from('pncons_period_locks')
    .upsert({ ...lock, locked_at: nowIso, updated_at: nowIso }, { onConflict: 'id' });
  if (error) return { success: false, error: error.message, missingTable: isMissingLockTable(error.message) };
  return { success: true };
};

export const deletePeriodLock = async (id: string): Promise<{ success: boolean; error?: string }> => {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Chưa cấu hình Supabase.' };
  const { error } = await client.from('pncons_period_locks').delete().eq('id', id);
  if (error) return { success: false, error: error.message };
  return { success: true };
};
