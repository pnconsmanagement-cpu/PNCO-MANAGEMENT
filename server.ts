import express from 'express';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initialCompanyConfig, initialEmployees } from './src/data/mockPayrollData';
import { initialSeasonalWorkers } from './src/data/mockSeasonalWorkers';
import { hrDriveStatus, hrDriveUpload } from './api/hr-drive';
import chamCongHandler from './api/cham-cong.js';
import {
  sanitizeEmployeeMonthlyAttendance,
  isLegacy19MockEmployeeList,
} from './src/utils/payrollCalculator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

// Body parser
app.use(express.json({ limit: '20mb' }));

// CORS headers for all origins to ensure multi-device & link sync works
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Storage file location
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'payroll_storage.json');

// Ensure directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

interface StoredData {
  lastUpdated: number;
  isDefaultSeed?: boolean;
  config: any;
  employees: any[];
  seasonalWorkers: any[];
  projects?: any[];
  teamWorkers?: any[];
  salaryAdvances?: any[];
}

const DEFAULT_EMP_MAP = new Map<string, any>(
  initialEmployees.map((e: any) => [String(e.code || ''), e])
);
const DEFAULT_SEA_MAP = new Map<string, any>(
  initialSeasonalWorkers.map((w: any) => [String(w.code || ''), w])
);

function isUnmodifiedDefaultEmployee(e: any): boolean {
  const code = String(e?.code || '');
  const initE = DEFAULT_EMP_MAP.get(code);
  if (!initE) return false;
  if (
    String(e?.fullName || '').trim() !== String(initE.fullName || '').trim() ||
    String(e?.title || '').trim() !== String(initE.title || '').trim() ||
    String(e?.department || '').trim() !== String(initE.department || '').trim() ||
    Number(e?.baseSalary || 0) !== Number(initE.baseSalary || 0) ||
    Number(e?.insuranceSalary || 0) !== Number(initE.insuranceSalary || 0) ||
    String(e?.phone || '').trim() !== String(initE.phone || '').trim() ||
    String(e?.bankAccount || '').trim() !== String(initE.bankAccount || '').trim() ||
    String(e?.status || 'ACTIVE') !== String(initE.status || 'ACTIVE')
  ) {
    return false;
  }
  const mAtt = e?.monthlyAttendance || {};
  for (const rec of Object.values(mAtt) as any[]) {
    if (rec && rec.days && typeof rec.days === 'object' && Object.keys(rec.days).length > 0) {
      return false;
    }
    if (rec && rec.lastSubmittedAt && rec.lastSubmittedAt !== '2026-09-01T00:00:00.000Z') {
      return false;
    }
  }
  return true;
}

function isUnmodifiedDefaultSeasonal(w: any): boolean {
  const code = String(w?.code || '');
  const initW = DEFAULT_SEA_MAP.get(code);
  if (!initW) return false;
  if (w?.dailyRateUpdatedAt || w?.bankUpdatedAt) return false;
  if (
    String(w?.fullName || '').trim() !== String(initW.fullName || '').trim() ||
    String(w?.project || '').trim() !== String(initW.project || '').trim() ||
    String(w?.trade || '').trim() !== String(initW.trade || '').trim() ||
    Number(w?.dailyRate || 0) !== Number(initW.dailyRate || 0) ||
    String(w?.phone || '').trim() !== String(initW.phone || '').trim() ||
    String(w?.bankAccount || '').trim() !== String(initW.bankAccount || '').trim() ||
    String(w?.status || 'ACTIVE') !== String(initW.status || 'ACTIVE')
  ) {
    return false;
  }
  const mAtt = w?.monthlyAttendance || {};
  for (const rec of Object.values(mAtt) as any[]) {
    if (rec && rec.lastSubmittedAt && rec.lastSubmittedAt !== '2026-09-01T00:00:00.000Z') {
      return false;
    }
  }
  return true;
}

function looksLikeDefaultSeedData(payload: any): boolean {
  if (!payload || typeof payload !== 'object') return true;
  if (payload.isDefaultSeed === true) return true;
  const hasSupabase = Boolean(payload.config?.supabaseUrl && payload.config?.supabaseAnonKey);
  if (hasSupabase) return false;
  if (
    (Array.isArray(payload.projects) && payload.projects.length > 0) ||
    (Array.isArray(payload.teamWorkers) && payload.teamWorkers.length > 0) ||
    (Array.isArray(payload.salaryAdvances) && payload.salaryAdvances.length > 0)
  ) {
    return false;
  }
  const emps = Array.isArray(payload.employees) ? payload.employees : [];
  const seas = Array.isArray(payload.seasonalWorkers) ? payload.seasonalWorkers : [];
  const empMatchesDefault =
    emps.length === initialEmployees.length &&
    emps.every((e: any) => isUnmodifiedDefaultEmployee(e));
  const seaMatchesDefault =
    seas.length === initialSeasonalWorkers.length &&
    seas.every((w: any) => isUnmodifiedDefaultSeasonal(w));
  return empMatchesDefault && seaMatchesDefault;
}

function sanitizeSeasonalList(list: any[]): any[] {
  if (!Array.isArray(list)) return initialSeasonalWorkers;
  const seen = new Set<string>();
  const cleaned: any[] = [];
  for (const w of list) {
    if (!w) continue;
    const codeStr = String(w.code || '');
    // Filter out permanent employees that may have been mapped for share modal
    if (codeStr.startsWith('PNC00') || w.trade === 'Nhân viên chính thức') {
      continue;
    }
    const key = String(w.id || '') || codeStr;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(w);
  }
  return cleaned;
}

let memoryStorageCache: StoredData | null = null;

function readStorage(): StoredData {
  if (memoryStorageCache) {
    return memoryStorageCache;
  }
  try {
    if (fs.existsSync(DB_PATH)) {
      const content = fs.readFileSync(DB_PATH, 'utf-8');
      if (content.trim()) {
        const parsed = JSON.parse(content);
        const cleanedSeasonal = Array.isArray(parsed.seasonalWorkers)
          ? sanitizeSeasonalList(parsed.seasonalWorkers)
          : initialSeasonalWorkers;
        const isLegacy19 = isLegacy19MockEmployeeList(parsed.employees);
        const cleanedEmployees =
          !isLegacy19 && Array.isArray(parsed.employees) && parsed.employees.length > 0
            ? parsed.employees.map((e: any) => (e ? sanitizeEmployeeMonthlyAttendance(e) : e))
            : initialEmployees;
        const isSeedFile = parsed.isDefaultSeed === true || Number(parsed.lastUpdated || 0) <= 0 || looksLikeDefaultSeedData(parsed);
        const result: StoredData = {
          lastUpdated: isSeedFile ? 0 : (isLegacy19 ? Date.now() : Number(parsed.lastUpdated) || 0),
          isDefaultSeed: isSeedFile,
          config: parsed.config || initialCompanyConfig,
          employees: cleanedEmployees,
          seasonalWorkers: Array.isArray(parsed.seasonalWorkers) ? cleanedSeasonal : initialSeasonalWorkers,
          ...(Array.isArray(parsed.projects) ? { projects: parsed.projects } : {}),
          ...(Array.isArray(parsed.teamWorkers) ? { teamWorkers: parsed.teamWorkers } : {}),
          ...(Array.isArray(parsed.salaryAdvances) ? { salaryAdvances: parsed.salaryAdvances } : {}),
        };
        memoryStorageCache = result;
        if (isLegacy19 || (isSeedFile && (parsed.lastUpdated !== 0 || parsed.isDefaultSeed !== true))) {
          writeStorage(result);
        }
        return result;
      }
    }
  } catch (err) {
    console.error('Error reading payroll_storage.json:', err);
  }
  const defaultData: StoredData = {
    lastUpdated: 0,
    isDefaultSeed: true,
    config: initialCompanyConfig,
    employees: initialEmployees,
    seasonalWorkers: initialSeasonalWorkers,
  };
  memoryStorageCache = defaultData;
  writeStorage(defaultData);
  return defaultData;
}

function writeStorage(data: StoredData): void {
  memoryStorageCache = data;
  fs.promises
    .writeFile(DB_PATH, JSON.stringify(data, null, 2), 'utf-8')
    .catch((err) => {
      console.error('Error writing payroll_storage.json:', err);
    });
}

// ================= API ROUTES =================

// Link chấm công riêng từng người và đăng nhập quản lý (giống /api/cham-cong trên Vercel)
app.all('/api/cham-cong', (req, res) => void chamCongHandler(req, res));

// Server info & base URL
// Lưu ảnh giấy tờ nhân sự vào Google Drive (giống /api/hr-drive trên Vercel)
app.get('/api/hr-drive', (req, res) => {
  const r = hrDriveStatus();
  res.status(r.status).json(r.body);
});
app.post('/api/hr-drive', async (req, res) => {
  const r = await hrDriveUpload(req.body || {});
  res.status(r.status).json(r.body);
});

app.get('/api/server-info', (req, res) => {
  res.json({
    appUrl: process.env.APP_URL || '',
    port: PORT,
    timestamp: Date.now(),
  });
});

// Ultra-fast lightweight version check (~30 bytes, <1ms)
app.get('/api/sync-version', (req, res) => {
  const data = readStorage();
  res.json({
    lastUpdated: data.isDefaultSeed ? 0 : data.lastUpdated,
    isDefaultSeed: Boolean(data.isDefaultSeed),
  });
});

// Full state sync (GET)
app.get('/api/sync', (req, res) => {
  const data = readStorage();
  res.json(data);
});

// Persist Supabase credentials on server immediately when configured in UI
app.post('/api/supabase-config', (req, res) => {
  const { supabaseUrl, supabaseAnonKey } = req.body || {};
  const current = readStorage();
  if (supabaseUrl && supabaseAnonKey && String(supabaseUrl).startsWith('https://')) {
    const updated: StoredData = {
      ...current,
      isDefaultSeed: false,
      lastUpdated: Date.now(),
      config: {
        ...(current.config || {}),
        supabaseUrl: String(supabaseUrl).trim().replace(/\/+$/, ''),
        supabaseAnonKey: String(supabaseAnonKey).trim(),
      },
    };
    writeStorage(updated);
    return res.json({ ok: true, lastUpdated: updated.lastUpdated });
  }
  if (supabaseUrl === '' && supabaseAnonKey === '') {
    const nextCfg = { ...(current.config || {}) };
    delete nextCfg.supabaseUrl;
    delete nextCfg.supabaseAnonKey;
    const updated: StoredData = {
      ...current,
      lastUpdated: current.isDefaultSeed ? 0 : Date.now(),
      config: nextCfg,
    };
    writeStorage(updated);
    return res.json({ ok: true, lastUpdated: updated.lastUpdated });
  }
  return res.status(400).json({ ok: false });
});

// Full state sync (POST)
app.post('/api/sync', (req, res) => {
  const { config, employees, seasonalWorkers, projects, teamWorkers, salaryAdvances } = req.body;
  const current = readStorage();

  const mergedConfig =
    config !== undefined
      ? {
          ...(current.config?.supabaseUrl && current.config?.supabaseAnonKey
            ? {
                supabaseUrl: current.config.supabaseUrl,
                supabaseAnonKey: current.config.supabaseAnonKey,
              }
            : {}),
          ...config,
        }
      : current.config;

  const incomingEmpsValid =
    Array.isArray(employees) &&
    employees.length > 0 &&
    !isLegacy19MockEmployeeList(employees);

  // Never let an unmodified default mock payload mark the server storage as real user data
  if (looksLikeDefaultSeedData(req.body)) {
    return res.json({
      success: true,
      lastUpdated: current.isDefaultSeed ? 0 : current.lastUpdated,
      skippedDefaultOverwrite: true,
    });
  }

  const stripTransientAttendanceFlags = (list: any[]) =>
    list.map((item) => {
      if (!item || !item.monthlyAttendance || typeof item.monthlyAttendance !== 'object') return item;
      const cleanMonthly: Record<string, any> = {};
      Object.entries(item.monthlyAttendance).forEach(([k, rec]: [string, any]) => {
        if (!rec || typeof rec !== 'object') return;
        const { __deletedDays, __explicitClearMonth, __singleDayUpdate, ...rest } = rec;
        cleanMonthly[k] = rest;
      });
      return { ...item, monthlyAttendance: cleanMonthly };
    });

  const updated: StoredData = {
    lastUpdated: Date.now(),
    isDefaultSeed: false,
    config: mergedConfig,
    employees: incomingEmpsValid ? stripTransientAttendanceFlags(employees) : current.employees,
    seasonalWorkers:
      seasonalWorkers !== undefined
        ? stripTransientAttendanceFlags(sanitizeSeasonalList(seasonalWorkers))
        : current.seasonalWorkers,
    projects: Array.isArray(projects) ? projects : current.projects,
    teamWorkers: Array.isArray(teamWorkers) ? teamWorkers : current.teamWorkers,
    salaryAdvances: Array.isArray(salaryAdvances) ? salaryAdvances : current.salaryAdvances,
  };

  writeStorage(updated);
  res.json({ success: true, lastUpdated: updated.lastUpdated });
});

// Worker info lookup by code (supports both Seasonal Workers and Permanent Employees)
app.get('/api/worker/:code', (req, res) => {
  const code = req.params.code;
  const current = readStorage();
  let worker = (current.seasonalWorkers || []).find(
    (w: any) => w.code === code || String(w.id) === code
  );
  if (!worker) {
    const emp = (current.employees || []).find(
      (e: any) => e.code === code || String(e.id) === code
    );
    if (emp) {
      worker = {
        ...emp,
        trade: emp.title || 'Nhân viên chính thức',
        skillLevel: emp.department || 'Chính thức',
        project: emp.department || 'Văn phòng / Dự án',
        dailyRate: emp.salaryType === 'DAILY' ? emp.baseSalary : Math.round((emp.baseSalary || 0) / (emp.standardWorkDays || 26)),
        status: emp.status || 'ACTIVE',
      };
    }
  }
  res.json({ worker: worker || null, lastUpdated: current.lastUpdated });
});

// Specific endpoint for Attendance updates from Mobile App (updates both Seasonal Workers and Permanent Employees)
app.post('/api/attendance/mark', (req, res) => {
  const { worker, workerCode, year, month, days } = req.body;
  const current = readStorage();
  let workers = [...(current.seasonalWorkers || [])];
  let employees = [...(current.employees || [])];

  const mergeMonthlyAttendance = (existingMonthly: Record<string, any> = {}, incomingMonthly: Record<string, any> = {}) => {
    const mergedMonthly: Record<string, any> = { ...existingMonthly };
    const countValidDays = (daysObj: any): number => {
      if (!daysObj || typeof daysObj !== 'object') return 0;
      return Object.entries(daysObj).filter(([k, d]: [string, any]) => {
        const n = Number(k);
        return (
          Number.isInteger(n) &&
          n >= 1 &&
          n <= 31 &&
          d &&
          (Number(d.workUnits || 0) > 0 || Number(d.otHours || 0) > 0 || Boolean(d.statusType))
        );
      }).length;
    };
    const parseTs = (raw: any): number => {
      const s = String(raw || '');
      if (!s || s === '2026-09-01T00:00:00.000Z' || s === '2026-10-01T00:00:00.000Z') return 0;
      const t = new Date(s).getTime();
      return Number.isFinite(t) ? t : 0;
    };

    Object.entries(incomingMonthly).forEach(([mKey, incRec]: [string, any]) => {
      if (!incRec || typeof incRec !== 'object') return;
      const explicitClear = Boolean(incRec.__explicitClearMonth);
      const { __deletedDays, __explicitClearMonth, __singleDayUpdate, ...cleanIncRec } = incRec;
      const incDays = cleanIncRec.days && typeof cleanIncRec.days === 'object' ? cleanIncRec.days : {};
      const existingRec = mergedMonthly[mKey];
      const existingDaysCount = countValidDays(existingRec?.days);
      const incDaysCount = countValidDays(incDays);
      const exTs = parseTs(existingRec?.lastSubmittedAt);
      const incTs = parseTs(cleanIncRec.lastSubmittedAt);

      // Protect existing non-empty month from being wiped by an accidental empty/older payload unless explicitly cleared
      if (existingRec && existingDaysCount > 0 && incDaysCount === 0 && !explicitClear && incTs <= exTs) {
        return;
      }

      let tWork = 0;
      let tOt = 0;
      Object.values(incDays).forEach((d: any) => {
        if (!d) return;
        const st = d.statusType;
        const units = Number(d.workUnits || 0);
        if (st === 'LATE') {
          tWork += units > 0 ? units : 1;
        } else if (st !== 'ABSENT' && st !== 'LEAVE' && units > 0) {
          tWork += units;
        }
        tOt += Number(d.otHours || 0);
      });
      mergedMonthly[mKey] = {
        ...(existingRec || {}),
        ...cleanIncRec,
        days: incDays,
        totalWorkDays: Math.round(tWork * 10) / 10,
        totalOtHours: Math.round(tOt * 10) / 10,
      };
    });
    return mergedMonthly;
  };

  if (worker && (worker.code || worker.id)) {
    const empIdx = employees.findIndex(
      (e: any) => (worker.code && e.code === worker.code) || (worker.id && String(e.id) === String(worker.id))
    );
    const seaIdx = workers.findIndex(
      (w: any) => (worker.code && w.code === worker.code) || (worker.id && String(w.id) === String(worker.id))
    );

    if (empIdx >= 0) {
      const existingEmp = employees[empIdx];
      const mergedMonthly = mergeMonthlyAttendance(existingEmp.monthlyAttendance, worker.monthlyAttendance);
      employees[empIdx] = {
        ...existingEmp,
        actualWorkDays: worker.actualWorkDays !== undefined ? worker.actualWorkDays : existingEmp.actualWorkDays,
        overtimeHours: worker.overtimeHours !== undefined ? worker.overtimeHours : existingEmp.overtimeHours,
        selectedForAttendance:
          (Number(worker.actualWorkDays ?? existingEmp.actualWorkDays ?? 0) > 0) ||
          (Number(worker.overtimeHours ?? existingEmp.overtimeHours ?? 0) > 0),
        monthlyAttendance: mergedMonthly,
        updatedAt: Date.now(),
      };
    }

    if (seaIdx >= 0) {
      const existingSea = workers[seaIdx];
      const mergedMonthly = mergeMonthlyAttendance(existingSea.monthlyAttendance, worker.monthlyAttendance);
      const hasBankEdit = Boolean(worker.bankUpdatedAt);
      const isPlaceholderPayload = Boolean(worker.__isUrlFallback) || (Number(worker.dailyRate || 0) === 0 && Number(existingSea.dailyRate || 0) > 0);
      const effectiveRate = Number(worker.dailyRate || 0) > 0 ? Number(worker.dailyRate) : Number(existingSea.dailyRate || 0);
      const actDays = worker.actualWorkDays !== undefined ? Number(worker.actualWorkDays || 0) : Number(existingSea.actualWorkDays || 0);
      const otHrs = worker.overtimeHours !== undefined ? Number(worker.overtimeHours || 0) : Number(existingSea.overtimeHours || 0);
      const mealAll = isPlaceholderPayload ? Number(existingSea.mealAllowance || 0) : Number(worker.mealAllowance ?? existingSea.mealAllowance ?? 0);
      const travelAll = isPlaceholderPayload ? Number(existingSea.travelSafetyAllowance || 0) : Number(worker.travelSafetyAllowance ?? existingSea.travelSafetyAllowance ?? 0);
      const bonusAll = isPlaceholderPayload ? Number(existingSea.otherBonus || 0) : Number(worker.otherBonus ?? existingSea.otherBonus ?? 0);
      const advPay = isPlaceholderPayload ? Number(existingSea.advancePayment || 0) : Number(worker.advancePayment ?? existingSea.advancePayment ?? 0);
      const hasPart = actDays > 0 || otHrs > 0;
      const salDays = hasPart ? Math.round(effectiveRate * actDays) : 0;
      const otPay = hasPart
        ? (Number(worker.overtimePay || 0) > 0 && Number(worker.dailyRate || 0) > 0
            ? Number(worker.overtimePay)
            : Math.round((effectiveRate / 8) * otHrs * 1.5))
        : 0;
      const totInc = hasPart ? salDays + otPay + mealAll + travelAll + bonusAll : 0;
      const hasTaxCmt = existingSea.hasTaxCommitment ?? worker.hasTaxCommitment ?? true;
      const tax = hasPart && !hasTaxCmt && totInc >= 2000000 ? Math.round(totInc * 0.1) : 0;
      const totDed = tax + advPay;

      workers[seaIdx] = {
        ...existingSea,
        ...(isPlaceholderPayload ? {} : worker),
        id: existingSea.id,
        code: existingSea.code,
        fullName: existingSea.fullName || worker.fullName,
        trade: existingSea.trade || worker.trade,
        project: worker.project || existingSea.project,
        teamName: existingSea.teamName || worker.teamName,
        phone: existingSea.phone || worker.phone || '',
        idCard: existingSea.idCard || worker.idCard || '',
        dailyRate: effectiveRate,
        actualWorkDays: actDays,
        overtimeHours: otHrs,
        salaryByDays: salDays,
        overtimePay: otPay,
        mealAllowance: mealAll,
        travelSafetyAllowance: travelAll,
        otherBonus: bonusAll,
        totalIncome: totInc,
        hasTaxCommitment: hasTaxCmt,
        personalIncomeTax: tax,
        advancePayment: advPay,
        totalDeductions: totDed,
        netSalary: hasPart ? Math.max(0, totInc - totDed) : 0,
        selectedForAttendance: hasPart,
        bankAccount: hasBankEdit ? (worker.bankAccount || '') : (existingSea.bankAccount || worker.bankAccount || ''),
        bankName: hasBankEdit ? (worker.bankName || '') : (existingSea.bankName || worker.bankName || 'Vietcombank'),
        paymentMethod: hasBankEdit ? (worker.paymentMethod || 'BANK') : (existingSea.paymentMethod || worker.paymentMethod || 'BANK'),
        periodRecords: {
          ...(existingSea.periodRecords || {}),
          ...(worker.periodRecords || {}),
        },
        monthlyAttendance: mergedMonthly,
        updatedAt: Date.now(),
      };
    } else if (empIdx < 0 && !worker.__isUrlFallback) {
      workers.push(worker);
    }
  } else if (workerCode && days) {
    const mStr = String(month).padStart(2, '0');
    const monthKey = `${year}-${mStr}`;
    let totalWorkDays = 0;
    let totalOtHours = 0;
    Object.values(days).forEach((d: any) => {
      if (!d) return;
      const st = d.statusType;
      const units = Number(d.workUnits || 0);
      if (st === 'LATE') {
        totalWorkDays += units > 0 ? units : 1;
      } else if (st !== 'ABSENT' && st !== 'LEAVE' && units > 0) {
        totalWorkDays += units;
      }
      if (st !== 'ABSENT' && st !== 'LEAVE') {
        totalOtHours += Number(d.otHours || 0);
      }
    });
    const roundedDays = Math.round(totalWorkDays * 10) / 10;

    const seaIdx = workers.findIndex((w: any) => w.code === workerCode || String(w.id) === workerCode);
    if (seaIdx >= 0) {
      const targetWorker = { ...workers[seaIdx] };
      targetWorker.monthlyAttendance = {
        ...(targetWorker.monthlyAttendance || {}),
        [monthKey]: {
          monthKey,
          month,
          year,
          totalWorkDays: roundedDays,
          totalOtHours,
          days,
          lastSubmittedAt: new Date().toISOString(),
          submittedBy: 'WORKER',
        },
      };
      targetWorker.actualWorkDays = roundedDays;
      targetWorker.overtimeHours = totalOtHours;
      targetWorker.updatedAt = Date.now();
      workers[seaIdx] = targetWorker;
    }

    const empIdx = employees.findIndex((e: any) => e.code === workerCode || String(e.id) === workerCode);
    if (empIdx >= 0) {
      const targetEmp = { ...employees[empIdx] };
      targetEmp.monthlyAttendance = {
        ...(targetEmp.monthlyAttendance || {}),
        [monthKey]: {
          monthKey,
          month,
          year,
          totalWorkDays: roundedDays,
          totalOtHours,
          days,
          lastSubmittedAt: new Date().toISOString(),
          submittedBy: 'WORKER',
        },
      };
      targetEmp.actualWorkDays = roundedDays;
      targetEmp.overtimeHours = totalOtHours;
      targetEmp.updatedAt = Date.now();
      employees[empIdx] = targetEmp;
    }
  }

  current.seasonalWorkers = workers;
  current.employees = employees;
  current.isDefaultSeed = false;
  current.lastUpdated = Date.now();
  writeStorage(current);

  const matchedWorker =
    workers.find(
      (w: any) => (worker && (w.code === worker.code || String(w.id) === String(worker.id))) || w.code === workerCode
    ) ||
    employees.find(
      (e: any) => (worker && (e.code === worker.code || String(e.id) === String(worker.id))) || e.code === workerCode
    );

  res.json({
    success: true,
    lastUpdated: current.lastUpdated,
    worker: matchedWorker || null,
  });
});

// Single seasonal worker update
app.post('/api/seasonal-workers/update', (req, res) => {
  const { worker } = req.body;
  if (!worker) {
    return res.status(400).json({ error: 'Worker is required' });
  }

  const current = readStorage();
  let workers = [...(current.seasonalWorkers || [])];
  const idx = workers.findIndex(
    (w: any) => (worker.code && w.code === worker.code) || (worker.id && String(w.id) === String(worker.id))
  );

  if (idx >= 0) {
    workers[idx] = {
      ...workers[idx],
      ...worker,
      periodRecords: {
        ...(workers[idx].periodRecords || {}),
        ...(worker.periodRecords || {}),
      },
      monthlyAttendance: {
        ...(workers[idx].monthlyAttendance || {}),
        ...(worker.monthlyAttendance || {}),
      },
    };
  } else {
    workers.push(worker);
  }

  current.seasonalWorkers = workers;
  current.isDefaultSeed = false;
  current.lastUpdated = Date.now();
  writeStorage(current);

  res.json({ success: true, lastUpdated: current.lastUpdated });
});

// Start server with Vite or Static
async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';

  if (isDev) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn('Dist folder does not exist, falling back to Vite middleware');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[PNCONS Server] Running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
